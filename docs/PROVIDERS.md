# Adding a provider

A provider is one file in `src/providers/` plus one line in the registration list. Nothing else in the app needs to change: the panel card, the settings tab, alerts and storage are all driven by the provider object.

## 1. Check that a balance can be read

Use only an official API or an official MCP server. Do not read browser cookies, scrape the web app, or call private endpoints.

For an MCP server, call only a tool that reads the balance. Tools that create or change anything (`generate_*`, `create_*`, `upscale_*`, `edit_*`, …) spend credits and must never be called, not even in tests.

`tools/probe/run.cjs` shows what a service really returns. It knows the four built-in services; add the new one to its `SERVERS` table (MCP) or to `probeApi` (API key) first:

```
npm run build
npx electron tools/probe/run.cjs <id>                    # API-key provider, key from the environment
npx electron tools/probe/run.cjs <id> --tools            # MCP provider: log in and list the tools
npx electron tools/probe/run.cjs <id> --balance          # MCP provider: run the provider's own balance query
```

## 2. Write the module

`src/providers/<id>.ts` exports one `Provider` (see `src/providers/types.ts`):

| Field | Meaning |
|---|---|
| `id` | Lower-case identifier. Used in settings and storage keys |
| `name` | Name shown on the card |
| `unit` | `'credits'` or `'characters'` |
| `auth` | `{ kind: 'apiKey', keyHelpUrl }` or `{ kind: 'mcpOAuth', serverUrl }` |
| `manual` | Set it only when the service does not report the monthly allowance or the reset date. The settings tab then asks the user for them. `defaultMonthlyQuota`, `defaultCycle` (`'monthly'` or `'days30'`) and `resetClock` (`'utc'` or `'local'`) are the defaults |
| `resetAlertDefault` | `false` when unused credits roll over, so a "reset soon" alert would be noise |
| `fetchRaw(ctx)` | Makes the request and returns the raw response. `ctx.apiKey` or `ctx.callTool` is filled in by the main process |
| `parse(raw)` | Pure function from the raw response to `Usage`. Throw `ParseError` when the shape is not understood; never guess a number |

`Usage` is `{ plan?, remaining, limit?, planRemaining?, purchasedRemaining?, resetAt? }`. Fill `planRemaining` and `purchasedRemaining` only when the service splits plan credits from purchased credits; the card then shows both and the ratio bar uses the plan credits.

A minimal API-key provider:

```ts
import { asNumber, getJson, type Provider } from './types';

export const example: Provider = {
  id: 'example',
  name: 'Example',
  unit: 'credits',
  auth: { kind: 'apiKey', keyHelpUrl: 'https://example.com/settings/api-keys' },
  resetAlertDefault: true,
  fetchRaw: (ctx) => getJson(ctx, 'https://api.example.com/v1/usage', { Authorization: `Bearer ${ctx.apiKey}` }),
  parse(raw) {
    const data = raw as { remaining?: unknown; limit?: unknown } | null;
    // asNumber throws ParseError when the field is missing or not a number.
    const remaining = asNumber(data?.remaining, 'remaining');
    return { remaining, limit: typeof data?.limit === 'number' ? data.limit : undefined };
  },
};
```

For an MCP provider, `fetchRaw` is `(ctx) => ctx.callTool!('<tool name>', {})` and `parse` receives `{ text, structured? }`. Prefer the structured content and keep a text fallback. The OAuth flow (dynamic client registration, PKCE, loopback redirect, token storage and refresh) is shared in `src/main/mcpOAuth.ts`; a provider does not implement any of it.

## 3. Register it

Add the provider to the array in `src/providers/index.ts`. The order of the array is the order of the cards.

## 4. Test it

- Save a recorded response as `tests/fixtures/<id>.json`. Remove account e-mail addresses, workspace names, identifiers and URLs that contain them, and change the amounts.
- Add a `describe` block to `tests/providers.test.ts`: the recorded response, a response with fields missing (must throw `ParseError`), and for MCP providers that only the balance tool is called.
- Run `npm test`, `npm run typecheck` and `npm run lint`.

## 5. Document it

Add the service to the table in `README.md` (both the English and the Korean section), including what the user has to type in by hand.
