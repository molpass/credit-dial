// Takes the README picture of the panel with sample values.
//   npm run build
//   node tools/ui-check/screenshot.mjs docs/images/panel.png
// It starts its own copy of the app in English with an empty temporary data folder, so no real
// account is involved. The cards are drawn in the page with the markup of src/renderer/panel.ts.
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { connect, PORT, sleep, waitForTarget } from './cdp.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const file = process.argv[2] ?? 'docs/images/panel.png';
mkdirSync(dirname(file), { recursive: true });

const card = (name, plan, amount, unit, pct, purchased, left, sources) => `
  <section class="card">
    <div class="row"><span class="name">${name}</span><span class="plan">${plan}</span></div>
    <div class="row"><span class="amount">${amount} <span class="unit">${unit}</span></span><span class="pct">${pct}%</span></div>
    <div class="bar${pct <= 10 ? ' low' : ''}"><i data-width="${pct}%"></i></div>
    ${purchased ? `<div class="small">${purchased}</div>` : ''}
    <div class="row small"><span>${left}</span><span>Updated 10:24 AM</span></div>
    <div class="small source">Source: ${sources}</div>
  </section>`;

const html = [
  card('Higgsfield', 'ultra', '4,180', 'of 6,000 credits', 70, '', 'Resets in 12 days · Dec 21', 'allowance service · reset service'),
  card('Runway', 'Pro', '130', 'of 2,250 credits', 6, 'Purchased 34', 'Resets in 2 days · Dec 11', 'allowance service · reset observed'),
  card('ElevenLabs', 'creator', '88,400', 'of 121,000 credits', 73, '', 'Resets in 19 days · Dec 28', 'allowance service · reset service'),
  card('Firecrawl', '', '2,750', 'of 3,000 credits', 92, '', 'Resets in 5 days · Dec 14', 'allowance service · reset estimated'),
].join('');

const dataDir = mkdtempSync(join(tmpdir(), 'credit-dial-shot-'));
const electron = createRequire(import.meta.url)('electron');
const app = spawn(electron, ['.', '--show', '--lang=en-US', `--remote-debugging-port=${PORT}`], {
  cwd: root,
  env: { ...process.env, CREDIT_DIAL_DATA_DIR: dataDir },
  stdio: 'ignore',
});
try {
  const panel = await connect(await waitForTarget('panel.html'));
  await sleep(2500);
  await panel.eval(`(() => {
    document.querySelector('#cards').innerHTML = ${JSON.stringify(html)};
    // An inline style attribute is blocked by the page's content security policy.
    document.querySelectorAll('#cards .bar > i').forEach((i) => { i.style.width = i.dataset.width; });
    document.querySelector('#pager').hidden = true;
    void window.creditDial.resize(document.querySelector('#root').offsetHeight);
  })()`);
  await sleep(800);
  await panel.screenshot(file);
  console.log(`wrote ${file}`);
  panel.close();
} finally {
  app.kill();
  await sleep(1500);
  rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
}
