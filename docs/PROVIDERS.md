# Adding a provider

A provider is one file in `src/providers/` plus one line in the registration list. Nothing else in the app needs to change: the panel card, the service list, the settings page, alerts and storage are all driven by the provider object.

## Rules for including a service

A service is included only when all four hold:

1. Its official documentation describes an API (or an official MCP server tool) that returns the remaining balance, or the usage and limit of the billing period.
2. One key issued to the user (or a read-only management key) is enough to call it. For MCP servers: the user's own login.
3. The call is read-only and costs nothing.
4. The response was checked with a real account.

Never used, now or later: browser cookies, private or dashboard-internal endpoints, login files of other apps. Usage limits of subscription assistants (Claude, ChatGPT and Codex, Gemini, Grok, Suno) are out of scope for that reason.

For an MCP server, call only tools whose `readOnlyHint` is `true` in `tools/list`, and write their names as constants in the provider module. Tools that create or change anything (`generate_*`, `create_*`, `upscale_*`, `edit_*`, …) spend credits and must never be called, not even in tests. No code takes a tool name as input.

## 1. Check that a balance can be read

`tools/probe/run.cjs` shows what a service really returns. Add the new service to its `SERVERS` table (MCP) or to `probeApi` (API key) first:

```
npm run build
npx electron tools/probe/run.cjs <id>                    # API-key provider, key from the environment
npx electron tools/probe/run.cjs <id> --tools            # MCP provider: log in and list the tools
npx electron tools/probe/run.cjs <id> --balance          # MCP provider: run the provider's own balance query
npx electron tools/probe/run.cjs <id> --cycle            # MCP provider: run the provider's own records query
```

The probe never prints keys or tokens. Do not paste a raw response into a document without removing personal values.

## 2. Write the module

`src/providers/<id>.ts` exports one `Provider` (see `src/providers/types.ts`):

| Field | Meaning |
|---|---|
| `id` | Lower-case identifier. Used in settings and storage keys |
| `name` | Name shown on the card, as text. No logos |
| `unit` | `'credits'`, `'characters'` or `'usd'` |
| `group` | `'subscription'` (a monthly allowance that resets) or `'prepaid'` (a balance that only goes down) |
| `auth` | `{ kind: 'apiKey', keyHelpUrl }` or `{ kind: 'mcpOAuth', serverUrl }` |
| `manual` | Optional defaults: `defaultMonthlyQuota` (last-resort allowance, shown as source "default"), and `defaultCycle` / `resetClock` for a reset date the user types |
| `resetAlertDefault` | `false` when unused credits roll over, so a "reset soon" alert would be noise |
| `observeReset` | `true` when the service does not report the reset time: the app then records the moment the balance returns to 90% or more of the allowance |
| `fetchRaw(ctx)` | Makes the request and returns the raw response. `ctx.apiKey` or `ctx.callTool` is filled in by the main process |
| `parse(raw)` | Pure function from the raw response to `Usage`. Throw `ParseError` when the shape is not understood; never guess a number |
| `fetchCycle(ctx, known)` | Optional second read-only query for the allowance and the reset rhythm (`{ quota?, anchorAt, periodMs }`). Not run on every check; see "Value sources" |

`Usage` is `{ plan?, remaining, limit?, planRemaining?, purchasedRemaining?, resetAt?, periodStart?, periodEnd? }`.

- Fill `planRemaining` and `purchasedRemaining` only when the service splits plan credits from purchased credits. The card's big number, bar and alerts then use the plan credits, and purchased credits get their own line.
- Fill `resetAt` when the service reports the next reset. Fill `periodStart` and `periodEnd` instead when it reports a billing period that may be a year long while credits reset monthly.

## Value sources

The monthly allowance and the next reset are resolved in `src/core/cards.ts`, in this order. The card and the settings page show the source.

| Value | 1 | 2 | 3 | 4 | 5 |
|---|---|---|---|---|---|
| Allowance | typed by the user | `usage.limit` (service) | `fetchCycle` quota (service) | `manual.defaultMonthlyQuota` (default) | |
| Next reset | date typed by the user | `usage.resetAt` (service) | `fetchCycle` anchor + period (service) | observed reset, same day and time every month (observed) | monthly date inside `periodStart`…`periodEnd` (estimated) |

A typed value wins because the user typed it to correct the others. When nothing applies the card says the value is unknown; no date is invented. The "reset soon" alert is not sent while the reset is unknown.

`fetchCycle` is run only when nothing is stored (at most once a day while nothing is found), when the balance went up since the last check, or when the reset computed from the stored records has passed. Returning `known` means the records did not change.

## How each built-in service is read

**Higgsfield** — `balance` on every check. `transactions` (`size: 100`; `cursor` is a position in the list, so the search can jump) under the conditions above, in the background (`searchCycle` in `src/providers/higgsfield.ts`): it reads until the newest grant, records older than 40 days, or 60 calls with 250 ms between them; a search cut short stores where it stopped and the next one jumps back there by time. A time the app saw the balance come back is used to jump close to the grant. An item counts as the subscription's monthly grant when `action` is `"grant"` and `display_name` contains "Subscription" (any letter case); its `credits` is the allowance and its `created_at` the start of the cycle. The period is the gap between the two newest such grants when that gap is 27 to 32 days, otherwise 30 days (one grant only, or a gap left by a plan change). Limits: other plans, promotions or languages may use another name, in which case nothing is found and the user types the values; a bonus whose name also contains "Subscription" would be taken for the monthly grant; with more than 6,000 transactions in the last 40 days a search takes more than one try. Leftover credits can exceed the allowance: the ratio is capped at 100% and the number is shown as it is.

**Runway** — `show_plans_and_credits` only. It reports plan credits, purchased credits and the plan's monthly allowance, but not the billing day. `whoami` was checked and has no billing date either (workspace and model availability only). The reset is observed: plan credits went up between two checks at most 48 hours apart and are now at 90% or more of the allowance (when they already were at 90% or more, they must reach the full allowance, so that a small refund is not taken for a reset). The time of the later check is stored and repeated monthly. Until then the reset is unknown.

**ElevenLabs** — `GET /v1/user/subscription`. `character_limit` includes rolled-over credits.

**Firecrawl** — `GET /v2/team/credit-usage`. On yearly billing `billingPeriodEnd` is a year away while plan credits reset monthly (docs.firecrawl.dev/billing), so the next reset is estimated as the first "`billingPeriodStart` + k months" after now, never later than `billingPeriodEnd`; a period of 35 days or less ends at `billingPeriodEnd`. The same observation as Runway replaces the estimate once a reset was seen. Without both ends of the billing period no date is estimated. A credit pack bought while below 90% looks like a reset to the observation.

## 3. Register it

Add the provider to the array in `src/providers/index.ts`. New services start turned off; the user ticks them in Settings → Services.

## 4. Test it

- Save a recorded response as `tests/fixtures/<id>.json`. Remove account e-mail addresses, workspace names, identifiers and URLs that contain them, and change the amounts.
- Add a `describe` block to `tests/providers.test.ts`: the recorded response, a response with fields missing (must throw `ParseError`), and for MCP providers that only the named read-only tools are called.
- Run `npm test`, `npm run typecheck`, `npm run lint` and `node tools/ui-check/run.mjs <folder>`.

## 5. Document it

Add the service to the tables in `README.md` (English and Korean), with the exact API or tool names the app calls.

## Worked example: an API-key provider with a prepaid balance

This walks through Stability AI, whose documentation was checked but whose response was **not** checked with a real account. It is therefore not in the app; do step 1 with a real key before registering it.

1. Documentation: `GET https://api.stability.ai/v1/user/balance`, header `Authorization: Bearer <key>`, response `{"credits": 0.63}` ("The balance of the account/organization associated with the API key"). Read-only, rate-limited to 150 requests per 10 seconds, no cost stated.
2. Add `stability` to `probeApi` in `tools/probe/run.cjs` with the environment variable `STABILITY_API_KEY`, run the probe, and compare the real response with the documentation.
3. Write `src/providers/stability.ts`:

```ts
import { asNumber, getJson, type Provider } from './types';

export const stability: Provider = {
  id: 'stability',
  name: 'Stability AI',
  unit: 'credits',
  // A balance that only goes down: the card shows the amount and the time of the last check,
  // with no bar and no reset line. The low-balance alert uses the amount the user types.
  group: 'prepaid',
  auth: { kind: 'apiKey', keyHelpUrl: 'https://<the page where the service issues API keys>' },
  resetAlertDefault: false,
  fetchRaw: (ctx) => getJson(ctx, 'https://api.stability.ai/v1/user/balance', { Authorization: `Bearer ${ctx.apiKey ?? ''}` }),
  parse(raw) {
    // asNumber throws ParseError when the field is missing or not a number.
    return { remaining: asNumber((raw as { credits?: unknown } | null)?.credits, 'credits') };
  },
};
```

4. Register it, add a fixture and tests, add it to the README tables.

Note for prepaid cards: the panel prints the balance of a `'prepaid'` provider as US dollars. A prepaid balance in another unit (Stability credits, for example) needs the unit to be printed instead; make that change together with the first such provider and check it on screen.

## Candidates: documentation checked, real account not checked

Checked on 2026-12-09 against the official documentation only. None is in the app. "Key" is the kind of key the documentation requires.

| Service | Request | Key | Balance in the response | Documentation |
|---|---|---|---|---|
| OpenRouter | `GET https://openrouter.ai/api/v1/credits` | Management key (a normal key gets 403); can be created read-only | `data.total_credits - data.total_usage` (USD) | openrouter.ai/docs/api/api-reference/credits/get-credits |
| OpenRouter (per key) | `GET https://openrouter.ai/api/v1/key` | Normal key | `data.limit_remaining` of that key's own limit, not the account balance | openrouter.ai/docs/api-reference/api-keys/get-current-key |
| DeepInfra | `GET https://api.deepinfra.com/payment/checklist` | Key with the `billing:read` scope | `-stripe_balance` ("Negative value indicates funds ready-to-spend"); unit not stated | docs.deepinfra.com/api-reference/billing/get-checklist.md |
| fal | `GET https://api.fal.ai/v1/account/billing?expand=credits`, header `Authorization: Key <key>` | Key with `billing:usage:read` | `credits.current_balance`, `credits.currency` | fal.ai/docs/platform-apis/v1/account/billing.md |
| Stability AI | `GET https://api.stability.ai/v1/user/balance` | Normal key | `credits` | docs.stability.ai/api-reference/user/account-balance.md |
| xAI | `GET https://management-api.x.ai/v1/billing/teams/{team_id}/prepaid/balance` | Management key, plus the team id | `total.val` in USD cents; sign convention not documented | docs.grok.com/developers/rest-api-reference/management/billing |
| DeepSeek | `GET https://api.deepseek.com/user/balance` | Normal key | `balance_infos[].total_balance` with `currency` (CNY or USD) | api-docs.deepseek.com/api/get-user-balance |
| Novita | `GET https://api.novita.ai/openapi/v1/billing/balance/detail` | Normal key | `availableBalance`, unit 1/10000 USD | docs.novita.ai/api-reference/basic-get-user-balance |
| Runware | `POST https://api.runware.ai/v1`, body `[{"taskType":"accountManagement","taskUUID":"<uuid>","operation":"getDetails"}]` | Normal key | `balance`; unit not stated | runware.ai/docs/models-api/account-management.md |

Not candidates:

| Service | Reason | Documentation |
|---|---|---|
| OpenAI API | Spend only (`GET /v1/organization/costs`, admin key). No documented balance endpoint | developers.openai.com API reference, organization costs |
| Anthropic API | Spend only (usage and cost reports, Admin API key of an organization; daily, not real-time). No documented balance endpoint | platform.claude.com/docs/en/manage-claude/usage-cost-api |
| Replicate | `GET /v1/account` returns the account name only. Billing is on the account page | replicate.com/docs/reference/http |
| Fireworks, Together AI | Spend only | docs.fireworks.ai/api-reference/get-billing-summary.md, docs.together.ai/reference/billing-usage.md |

Points to settle with a real account before adding one: the unit and sign of the balance (DeepInfra, xAI), whether a management key with write permission is acceptable for a read-only tool (xAI has no read-only variant), and whether the per-key limit is useful when the account balance needs a management key (OpenRouter).
