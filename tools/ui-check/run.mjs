// Starts its own copy of the app, clicks through it and prints PASS / FAIL lines.
//   npm run build
//   node tools/ui-check/run.mjs <folder for screenshots> [--real-copy]
//
// The app runs with CREDIT_DIAL_DATA_DIR set to a new temporary folder, so the user's settings,
// keys and logins are never opened for writing, and the user's own running app is not involved.
//   default      an empty folder: first run, choosing services, order, key entry, removing.
//                The key typed is a made-up string; the service rejects it and nothing is spent.
//   --real-copy  a copy of the user's data folder: the cards with real values. The copy is
//                deleted afterwards. Nothing is typed, logged in or logged out, and OAuth tokens
//                are not refreshed (CREDIT_DIAL_NO_TOKEN_REFRESH).
import { spawn } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { connect, PORT, sleep, waitForTarget } from './cdp.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const shots = process.argv[2] ?? '.';
const realCopy = process.argv.includes('--real-copy');
mkdirSync(shots, { recursive: true });

const dataDir = mkdtempSync(join(tmpdir(), 'credit-dial-check-'));
if (realCopy) {
  // "Local State" holds the key that decrypts secrets.json for this Windows user.
  const real = join(process.env.APPDATA, 'credit-dial');
  for (const name of ['settings.json', 'secrets.json', 'state.json', 'Local State']) {
    if (existsSync(join(real, name))) cpSync(join(real, name), join(dataDir, name));
  }
}
const readData = (name) => (existsSync(join(dataDir, name)) ? JSON.parse(readFileSync(join(dataDir, name), 'utf8')) : undefined);

const electron = createRequire(import.meta.url)('electron');
const app = spawn(electron, ['.', '--show', `--remote-debugging-port=${PORT}`], {
  cwd: root,
  // The copy never refreshes an OAuth token, so the logins of the user's own app stay valid.
  env: { ...process.env, CREDIT_DIAL_DATA_DIR: dataDir, ...(realCopy ? { CREDIT_DIAL_NO_TOKEN_REFRESH: '1' } : {}) },
  stdio: 'ignore',
});
let exited = false;
app.on('exit', (code) => {
  exited = true;
  console.log(`app exited (code ${code})`);
});

let failed = 0;
function check(name, ok, detail = '') {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
}

const overflow = `(() => { const d = document.documentElement; const p = document.querySelector('.pane'); return { w: d.scrollWidth - d.clientWidth, h: d.scrollHeight - d.clientHeight, pane: p ? p.scrollHeight - p.clientHeight : 0 }; })()`;
const fits = (o) => o.w <= 0 && o.h <= 0 && o.pane <= 0;
const cardTexts = `[...document.querySelectorAll('.card')].map((c) => c.innerText.replace(/\\n+/g, ' | '))`;
const text = (selector) => `(document.querySelector(${JSON.stringify(selector)})?.textContent ?? '')`;
const rowIds = `[...document.querySelectorAll('.service')].map((r) => r.dataset.id)`;

async function checkTabs(settings, prefix) {
  const count = await settings.eval(`document.querySelectorAll('#nav button').length`);
  check('settings has four tabs', count === 4, `${count} tabs`);
  for (let i = 0; i < count; i++) {
    await settings.click(`#nav button:nth-of-type(${i + 1})`);
    await sleep(250);
    const name = await settings.eval(text('#heading'));
    const o = await settings.eval(overflow);
    check(`settings tab "${name}" has no overflow`, fits(o), JSON.stringify(o));
    await settings.screenshot(join(shots, `${prefix}-settings-${i}.png`));
  }
}

async function firstRun() {
  // Nothing is set up: the settings window opens by itself on the list of services.
  const settings = await connect(await waitForTarget('settings.html#services'));
  const panel = await connect(await waitForTarget('panel.html'));
  await sleep(1500);
  check('first run opens the service list', (await settings.eval(text('#nav button[aria-selected="true"]'))) !== '' && (await settings.eval(rowIds)).length >= 4);
  const ids = await settings.eval(rowIds);
  console.log(`  services: ${ids.join(', ')}`);
  check('no service is ticked at first', (await settings.eval(`document.querySelectorAll('.service input:checked').length`)) === 0);
  check('no settings file before anything is chosen', readData('settings.json') === undefined);
  check('panel offers to choose services', (await panel.eval(`!!document.querySelector('#choose')`)) === true);
  let o = await panel.eval(overflow);
  check('empty panel has no overflow', fits(o), JSON.stringify(o));
  await panel.screenshot(join(shots, 'first-panel.png'));
  await settings.screenshot(join(shots, 'first-services.png'));

  // Add a service: tick it, open its page, type a key, save.
  const id = ids.includes('firecrawl') ? 'firecrawl' : ids[0];
  const row = `.service[data-id="${id}"]`;
  await settings.click(`${row} input`);
  await sleep(700);
  check('ticking a service saves it', readData('settings.json')?.providers?.[id]?.enabled === true);
  check('a ticked service without a key is not shown yet', (await panel.eval(cardTexts)).length === 0);
  await settings.click(`${row} .setup`);
  await sleep(300);
  o = await settings.eval(overflow);
  check('service page has no overflow', fits(o), JSON.stringify(o));
  await settings.eval(`(() => { const i = document.querySelector('input[type=password]'); i.value = 'ui-check-not-a-real-key'; i.dispatchEvent(new Event('input')); })()`);
  await settings.click('input[type=password] + button');
  await sleep(4000);
  check('saving a key stores it encrypted', Object.keys(readData('secrets.json') ?? {}).includes(`key.${id}`) && !JSON.stringify(readData('secrets.json')).includes('ui-check-not-a-real-key'));
  const cards = await panel.eval(cardTexts);
  check('the service appears in the panel after the key is saved', cards.length === 1, cards.join(' || '));
  await settings.screenshot(join(shots, 'first-service-page.png'));
  await settings.click('#back');
  await sleep(300);

  // Order: move the first service down, and back.
  const before = await settings.eval(rowIds);
  await settings.click(`.service[data-id="${before[0]}"] .tools button:nth-of-type(2)`);
  await sleep(700);
  const moved = await settings.eval(rowIds);
  check('moving a service down changes the order', moved[0] === before[1] && moved[1] === before[0] && readData('settings.json').order[0] === before[1], moved.join(', '));
  await settings.click(`.service[data-id="${before[0]}"] .tools button:nth-of-type(1)`);
  await sleep(700);
  check('moving it up restores the order', (await settings.eval(rowIds))[0] === before[0]);

  await checkTabs(settings, 'first');
  await settings.click('#nav button:nth-of-type(3)');
  await sleep(300);

  // Remove the service: untick, then answer the question about its key.
  await settings.click(`${row} input`);
  await sleep(700);
  check('unticking a service with a key asks about the key', (await settings.eval(`!!document.querySelector('#confirm')`)) === true);
  o = await settings.eval(overflow);
  check('the question fits the window', fits(o), JSON.stringify(o));
  await settings.screenshot(join(shots, 'first-remove.png'));
  check('the service left the panel', (await panel.eval(cardTexts)).length === 0);
  await settings.click('#confirm button:nth-of-type(1)');
  await sleep(700);
  check('choosing Delete removes the key', !Object.keys(readData('secrets.json') ?? {}).includes(`key.${id}`));
  check('the service stays turned off', readData('settings.json').providers[id].enabled === false);
  panel.close();
  settings.close();
}

async function withRealCopy() {
  // Settings written by an earlier version: no first-run window, the same services as before.
  const panel = await connect(await waitForTarget('panel.html'));
  await sleep(7000);
  let cards = await panel.eval(cardTexts);
  check('panel shows the cards of the existing settings', cards.length > 0, `${cards.length} cards`);
  for (const c of cards) console.log(`  card: ${c}`);
  let o = await panel.eval(overflow);
  check('panel has no overflow', fits(o), JSON.stringify(o));
  await panel.click('#refresh');
  await sleep(300);
  const during = await panel.eval(`document.querySelector('#refresh').disabled`);
  await sleep(7000);
  const after = await panel.eval(`document.querySelector('#refresh').disabled`);
  check('refresh button starts a query and finishes', during === true && after === false, `disabled during=${during} after=${after}`);
  cards = await panel.eval(cardTexts);
  for (const c of cards) console.log(`  card: ${c}`);
  await panel.screenshot(join(shots, 'real-panel.png'));
  console.log(`  state: ${JSON.stringify(Object.fromEntries(Object.entries(readData('state.json')?.last ?? {}).map(([id, v]) => [id, v.learned ?? {}])))}`);

  await panel.click('#settings');
  const settings = await connect(await waitForTarget('settings.html'));
  await sleep(1000);
  await checkTabs(settings, 'real');
  await settings.click('#nav button:nth-of-type(3)');
  await sleep(300);
  const ids = await settings.eval(rowIds);
  for (const id of ids.slice(0, 6)) {
    await settings.click(`.service[data-id="${id}"] .setup`);
    await sleep(300);
    o = await settings.eval(overflow);
    const hints = await settings.eval(`[...document.querySelectorAll('.hint')].map((h) => h.textContent)`);
    check(`service page "${id}" has no overflow`, fits(o), hints.join(' / '));
    await settings.screenshot(join(shots, `real-service-${id}.png`));
    await settings.click('#back');
    await sleep(200);
  }
  panel.close();
  settings.close();
}

try {
  await (realCopy ? withRealCopy() : firstRun());
} catch (err) {
  failed++;
  console.log(`FAIL stopped: ${err.message}${exited ? ' (the app had exited)' : ''}`);
} finally {
  app.kill();
  await sleep(1500);
  rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
}
console.log(failed ? `FAILED ${failed}` : 'ALL PASS');
process.exit(failed ? 1 : 0);
