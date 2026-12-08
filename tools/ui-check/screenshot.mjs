// Takes the README picture of the panel with sample values instead of the real account values.
//   1. npx electron . --show --remote-debugging-port=9333 --lang=en-US
//   2. node tools/ui-check/screenshot.mjs docs/images/panel.png
// The cards are redrawn in the page with the same markup that src/renderer/panel.ts produces.
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { connect, sleep, waitForTarget } from './cdp.mjs';

const file = process.argv[2] ?? 'docs/images/panel.png';
mkdirSync(dirname(file), { recursive: true });

const card = (name, plan, amount, unit, pct, split, left) => `
  <section class="card">
    <div class="row"><span class="name">${name}</span><span class="plan">${plan}</span></div>
    <div class="row"><span class="amount">${amount} <span class="unit">${unit}</span></span><span class="pct">${pct}%</span></div>
    <div class="bar${pct <= 10 ? ' low' : ''}"><i style="width:${pct}%"></i></div>
    ${split ? `<div class="small">${split}</div>` : ''}
    <div class="row small"><span>${left}</span><span>Updated 10:24 AM</span></div>
  </section>`;

const html = [
  card('Higgsfield', 'ultra', '4,180', 'of 6,000 credits', 70, '', 'Resets in 12 days · Dec 21'),
  card('Runway', 'Pro', '164', 'of 2,250 credits', 6, 'Plan 130 · Purchased 34', 'Resets in 2 days · Dec 11'),
  card('ElevenLabs', 'creator', '88,400', 'of 121,000 characters', 73, '', 'Resets in 19 days · Dec 28'),
  card('Firecrawl', '', '2,750', 'of 3,000 credits', 92, '', 'Resets in 5 days · Dec 14'),
].join('');

const panel = await connect(await waitForTarget('panel.html'));
await sleep(3000);
await panel.eval(`(() => {
  document.querySelector('#cards').innerHTML = ${JSON.stringify(html)};
  // inline width is blocked by the page's style policy, so set it through the style object
  document.querySelectorAll('#cards .bar > i').forEach((i) => { i.style.width = i.getAttribute('style').replace('width:', ''); });
  document.querySelector('#pager').hidden = true;
  void window.creditDial.resize(document.querySelector('#root').offsetHeight);
})()`);
await sleep(800);
await panel.screenshot(file);
console.log(`wrote ${file}`);
panel.close();
