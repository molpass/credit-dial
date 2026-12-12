// Takes the README pictures of the panel with sample values.
//   npm run build
//   node tools/ui-check/screenshot.mjs docs/images/panel.png
//   node tools/ui-check/screenshot.mjs docs/images/panel-ko.png --ko
//   node tools/ui-check/screenshot.mjs docs/images/panel-ko-v03.png --ko --v03
// It starts its own copy of the app with an empty temporary data folder, so no real account is
// involved. The cards are drawn in the page with the markup of src/renderer/panel.ts.
// --v03 shows the lines added in version 0.3: plan credits used up (purchased credits as the big
// number), a grant that has not come yet, a temporary error, and a login asked for on the card.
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

const ko = process.argv.includes('--ko');
const v03 = process.argv.includes('--v03');
const L = ko
  ? { updated: '10:24 조회', source: '출처', of: (n) => `/ ${n} 크레딧` }
  : { updated: 'Updated 10:24 AM', source: 'Source', of: (n) => `of ${n} credits` };

const card = (name, plan, amount, unit, pct, purchased, left, sources, extra = '') => `
  <section class="card">
    <div class="row"><span class="name">${name}</span><span class="plan">${plan}</span></div>
    ${amount ? `<div class="row"><span class="amount">${amount} <span class="unit">${unit}</span></span><span class="pct">${pct}%</span></div>
    <div class="bar${pct <= 10 ? ' low' : ''}"><i data-width="${pct}%"></i></div>` : ''}
    ${purchased ? `<div class="small">${purchased}</div>` : ''}
    <div class="row small"><span>${left}</span><span>${L.updated}</span></div>
    ${sources ? `<div class="small source">${L.source}: ${sources}</div>` : ''}
    ${extra}
  </section>`;

const en = [
  card('Higgsfield', 'ultra', '4,180', L.of('6,000'), 70, '', 'Resets in 12 days · Dec 21', 'allowance service · reset service'),
  card('Runway', 'Pro', '130', L.of('2,250'), 6, 'Purchased 34', 'Resets in 2 days · Dec 11', 'allowance service · reset observed'),
  card('ElevenLabs', 'creator', '88,400', L.of('121,000'), 73, '', 'Resets in 19 days · Dec 28', 'allowance service · reset service'),
  card('Firecrawl', '', '2,750', L.of('3,000'), 92, '', 'Resets in 5 days · Dec 14', 'allowance service · reset estimated'),
];
const koCards = [
  card('Higgsfield', 'ultra', '4,180', L.of('6,000'), 70, '', '초기화까지 12일 · 12월 21일', '제공량 서비스 제공 · 초기화일 서비스 제공'),
  card('Runway', 'Pro', '130', L.of('2,250'), 6, '구매 34', '초기화까지 2일 · 12월 11일', '제공량 서비스 제공 · 초기화일 관측'),
  card('ElevenLabs', 'creator', '88,400', L.of('121,000'), 73, '', '초기화까지 19일 · 12월 28일', '제공량 서비스 제공 · 초기화일 서비스 제공'),
  card('Firecrawl', '', '2,750', L.of('3,000'), 92, '', '초기화까지 5일 · 12월 14일', '제공량 서비스 제공 · 초기화일 추정'),
];
const koV03 = [
  card('Higgsfield', 'ultra', '', '', 0, '', '', '', '<div class="error">로그인이 필요합니다.</div><div class="row login"><button class="primary">로그인</button></div>'),
  card('Runway', 'Pro', '3,037', '구매 크레딧', 0, '요금제 0 / 2,250', '1월 9일', '제공량 직접 입력 · 초기화일 관측',
    '<div class="small notice">초기화일이 지났지만 아직 지급되지 않았습니다. 지급이 하루쯤 늦을 수 있습니다.</div>'),
  card('ElevenLabs', 'creator', '88,400', L.of('121,000'), 73, '', '초기화까지 19일 · 12월 28일', '제공량 서비스 제공 · 초기화일 서비스 제공',
    '<div class="error">일시적 오류 · 다시 시도 중</div>'),
  card('Firecrawl', '', '2,750', L.of('3,000'), 92, '', '초기화까지 5일 · 12월 14일', '제공량 서비스 제공 · 초기화일 추정'),
];
const html = (ko ? (v03 ? koV03 : koCards) : en).join('');

const dataDir = mkdtempSync(join(tmpdir(), 'credit-dial-shot-'));
const electron = createRequire(import.meta.url)('electron');
const app = spawn(electron, ['.', '--show', ko ? '--lang=ko-KR' : '--lang=en-US', `--remote-debugging-port=${PORT}`], {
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
    document.querySelector('#update').hidden = true;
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
