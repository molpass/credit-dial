// Prints the cards of the running app, presses Refresh, and prints them again.
//   node tools/ui-check/cards.mjs
import { connect, sleep, waitForTarget } from './cdp.mjs';

const panel = await connect(await waitForTarget('panel.html'));
const cards = `[...document.querySelectorAll('.card')].map((c) => c.innerText.replace(/\\n+/g, ' | '))`;
for (const c of await panel.eval(cards)) console.log(`before: ${c}`);
await panel.click('#refresh');
await sleep(Number(process.argv[2] ?? 6000));
for (const c of await panel.eval(cards)) console.log(`after:  ${c}`);
panel.close();
