// Presses Log out and Log in for one OAuth provider in the running app and prints PASS / FAIL lines.
//   1. npx electron . --show --remote-debugging-port=9333
//   2. node tools/ui-check/auth.mjs <provider name, e.g. Runway> [seconds to wait for the login]
// Log in opens the browser; a person may have to approve there. It never reads tokens.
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

const index = await settings.eval(`[...document.querySelectorAll('#nav button')].findIndex((b) => b.textContent === ${JSON.stringify(name)})`);
if (index < 0) throw new Error(`no settings tab named ${name}`);
await settings.click(`#nav button:nth-of-type(${index + 1})`);
await sleep(300);

const logoutEnabled = () => settings.eval(`!document.querySelectorAll('#fields .inline button')[1].disabled`);
const card = () => panel.eval(`[...document.querySelectorAll('.card')].map((c) => c.innerText.replace(/\\n+/g, ' | ')).find((t) => t.startsWith(${JSON.stringify(name)}))`);
const hasError = () => panel.eval(`[...document.querySelectorAll('.card')].some((c) => c.querySelector('.name').textContent === ${JSON.stringify(name)} && c.querySelector('.error'))`);

check('logged in before the test', await logoutEnabled());
console.log(`  card: ${await card()}`);

await settings.click('#fields .inline button:nth-of-type(2)');
await sleep(1000);
check('log out button removes the login', !(await logoutEnabled()));
await panel.click('#refresh');
await sleep(3000);
check('card asks for a login after log out', await hasError());
console.log(`  card: ${await card()}`);

await settings.click('#fields .inline button:nth-of-type(1)');
console.log(`  waiting up to ${waitSeconds}s for the browser login`);
let ok = false;
for (let i = 0; i < waitSeconds && !ok; i++) {
  await sleep(1000);
  ok = await logoutEnabled().catch(() => false);
}
check('log in button completes a login', ok);
await sleep(5000);
check('card shows values again after log in', ok && !(await hasError()));
console.log(`  card: ${await card()}`);

panel.close();
settings.close();
console.log(failed ? `FAILED ${failed}` : 'ALL PASS');
process.exit(failed ? 1 : 0);
