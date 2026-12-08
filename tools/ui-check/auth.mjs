// Presses Log out and Log in for one OAuth provider in the running app and prints PASS / FAIL lines.
//   1. npx electron . --show --remote-debugging-port=9333
//   2. node tools/ui-check/auth.mjs <provider name, e.g. Runway> [seconds to wait for the login]
// Log in opens the browser; a person may have to approve there. It never reads tokens.
// Do not touch the settings window while this runs: the checks read whatever tab is open.
import { connect, sleep, waitForTarget } from './cdp.mjs';

const name = process.argv[2];
const waitSeconds = Number(process.argv[3] ?? 120);
if (!name) throw new Error('usage: node tools/ui-check/auth.mjs <provider name> [seconds]');
let failed = 0;

function check(label, ok, detail = '') {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${detail ? ` — ${detail}` : ''}`);
}

const panel = await connect(await waitForTarget('panel.html'));
await panel.click('#settings');
const settings = await connect(await waitForTarget('settings.html'));
await sleep(1000);
const strings = (await panel.eval(`window.creditDial.getStrings()`)).strings;

const index = await settings.eval(`[...document.querySelectorAll('#nav button')].findIndex((b) => b.textContent === ${JSON.stringify(name)})`);
if (index < 0) throw new Error(`no settings tab named ${name}`);
await settings.click(`#nav button:nth-of-type(${index + 1})`);
await sleep(300);

/** The provider's tab must still be the open one, or the button checks below read another tab. */
const onTab = () => settings.eval(`document.querySelector('#heading').textContent === ${JSON.stringify(name)}`);
const logoutEnabled = async () => (await onTab()) && settings.eval(`!document.querySelectorAll('#fields .inline button')[1].disabled`);

/** State of the provider's card: undefined when the card is not on the page. */
const cardState = () =>
  panel.eval(`(() => {
    const c = [...document.querySelectorAll('.card')].find((c) => c.querySelector('.name').textContent === ${JSON.stringify(name)});
    if (!c) return undefined;
    return {
      text: c.innerText.replace(/\\n+/g, ' | '),
      amount: c.querySelector('.amount')?.firstChild?.textContent ?? null,
      error: c.querySelector('.error')?.textContent ?? null,
      loading: c.innerText.includes(${JSON.stringify(strings.loading)}),
    };
  })()`);

/** On a small screen the cards are paged: goes to the page that holds the provider's card. */
async function goToCardPage() {
  const pagerShown = () => panel.eval(`!document.querySelector('#pager').hidden`);
  if ((await cardState()) || !(await pagerShown())) return;
  for (let i = 0; i < 20; i++) await panel.eval(`document.querySelector('#prev').click()`);
  for (let i = 0; i < 20 && !(await cardState()); i++) {
    await panel.eval(`document.querySelector('#next').click()`);
    await sleep(100);
  }
}

/**
 * Presses Refresh and waits until the card exists and is no longer loading.
 * Returns undefined when that does not happen in 30 seconds, which every check treats as a failure:
 * a card that is still loading may show values from before the refresh.
 */
async function settledCard() {
  await goToCardPage();
  await panel.click('#refresh');
  for (let i = 0; i < 60; i++) {
    await sleep(500);
    const state = await cardState();
    if (state && !state.loading) return state;
  }
  console.log('  the card did not finish loading in 30 seconds');
  return undefined;
}

check('logged in before the test', await logoutEnabled());
let state = await settledCard();
check('card shows an amount before the test', !!state?.amount, state?.text);

await settings.click('#fields .inline button:nth-of-type(2)');
await sleep(1000);
check('log out button removes the login', (await onTab()) && !(await logoutEnabled()));
state = await settledCard();
check('card asks for a login after log out', !!state && state.error === strings.errLoginRequired && !state.amount, state?.text);

await settings.click('#fields .inline button:nth-of-type(1)');
console.log(`  waiting up to ${waitSeconds}s for the browser login`);
let ok = false;
for (let i = 0; i < waitSeconds && !ok; i++) {
  await sleep(1000);
  ok = await logoutEnabled().catch(() => false);
}
check('log in button completes a login', ok);
state = await settledCard();
check('card shows an amount again after log in', ok && !!state?.amount && !state.error, state?.text);

panel.close();
settings.close();
console.log(failed ? `FAILED ${failed}` : 'ALL PASS');
process.exit(failed ? 1 : 0);
