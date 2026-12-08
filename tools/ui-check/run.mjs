// Clicks through the running app and prints PASS / FAIL lines.
//   1. npx electron . --show --remote-debugging-port=9333
//   2. node tools/ui-check/run.mjs <folder for screenshots>
// It presses Refresh, opens Settings, visits every tab, checks that nothing overflows (no scroll
// bar is needed), saves a changed setting and restores it. It never types or reads secrets.
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { connect, sleep, waitForTarget } from './cdp.mjs';

const shots = process.argv[2] ?? '.';
mkdirSync(shots, { recursive: true });
const settingsFile = join(process.env.APPDATA, 'credit-dial', 'settings.json');
let failed = 0;

function check(name, ok, detail = '') {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
}

const overflow = `(() => { const d = document.documentElement; return { w: d.scrollWidth - d.clientWidth, h: d.scrollHeight - d.clientHeight }; })()`;
const cardTexts = `[...document.querySelectorAll('.card')].map((c) => c.innerText.replace(/\\n+/g, ' | '))`;

const panel = await connect(await waitForTarget('panel.html'));
await sleep(4000);
let cards = await panel.eval(cardTexts);
check('panel shows cards', cards.length > 0, `${cards.length} cards`);
for (const c of cards) console.log(`  card: ${c}`);
let o = await panel.eval(overflow);
check('panel has no overflow', o.w <= 0 && o.h <= 0, JSON.stringify(o));

await panel.click('#refresh');
await sleep(300);
const during = await panel.eval(`document.querySelector('#refresh').disabled`);
await sleep(6000);
const after = await panel.eval(`document.querySelector('#refresh').disabled`);
check('refresh button starts a query and finishes', during === true && after === false, `disabled during=${during} after=${after}`);
cards = await panel.eval(cardTexts);
for (const c of cards) console.log(`  card: ${c}`);
await panel.screenshot(join(shots, 'panel.png'));

await panel.click('#settings');
const settings = await connect(await waitForTarget('settings.html'));
await sleep(1000);
const tabCount = await settings.eval(`document.querySelectorAll('#nav button').length`);
check('settings opens with tabs', tabCount >= 3, `${tabCount} tabs`);
for (let i = 0; i < tabCount; i++) {
  await settings.click(`#nav button:nth-of-type(${i + 1})`);
  await sleep(250);
  const name = await settings.eval(`document.querySelector('#heading').textContent`);
  o = await settings.eval(overflow);
  const inner = await settings.eval(`(() => { const p = document.querySelector('.pane'); return p.scrollHeight - p.clientHeight; })()`);
  check(`settings tab "${name}" has no overflow`, o.w <= 0 && o.h <= 0 && inner <= 0, JSON.stringify({ ...o, pane: inner }));
  await settings.screenshot(join(shots, `settings-${i}.png`));
}

// Save: flip "check automatically" to another value, save, read the file, then restore it.
await settings.click('#nav button:nth-of-type(1)');
await sleep(250);
const before = existsSync(settingsFile) ? JSON.parse(readFileSync(settingsFile, 'utf8')).refreshMinutes : 30;
const target = before === 60 ? 30 : 60;
const setSelect = (v) => `(() => { const s = document.querySelectorAll('#fields select')[1]; s.value = '${v}'; s.dispatchEvent(new Event('change')); })()`;
await settings.eval(setSelect(target));
await settings.click('#save');
await sleep(800);
const saved = JSON.parse(readFileSync(settingsFile, 'utf8')).refreshMinutes;
check('settings save writes the file', saved === target, `refreshMinutes ${before} -> ${saved}`);
await settings.eval(setSelect(before));
await settings.click('#save');
await sleep(800);
check('settings restore', JSON.parse(readFileSync(settingsFile, 'utf8')).refreshMinutes === before);

panel.close();
settings.close();
console.log(failed ? `FAILED ${failed}` : 'ALL PASS');
process.exit(failed ? 1 : 0);
