/** One self-contained Stage 10 build for downloads, local hosting and GitHub Pages. */
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { transform } from 'esbuild';
import { bindEngine } from '../ui-stage10/bind-engine.mjs';
import { patchBooks } from '../ui-stage10/patch-books.mjs';
import { patchGear } from '../ui-stage10/patch-gear.mjs';
import { patchEvents } from '../ui-stage10/patch-events.mjs';
import { patchExpedition } from "../ui-stage10/patch-expedition.mjs";
import { patchCombat } from '../ui-stage10/patch-combat.mjs';
import { patchFusion } from '../ui-stage10/patch-fusion.mjs';
import { patchStats } from '../ui-stage10/patch-stats.mjs';
import { patchUI } from '../ui-stage10/patch-ui.mjs';

const file = path => new URL('../' + path, import.meta.url);
const original = await readFile(file('ui-stage10/Gemchan-Stage10-UI.html'), 'utf8');
const moduleTag = /<script type="module">globalThis\.GEMCHAN_DATA = (.*);\r?\n([\s\S]*?)<\/script>/;
const match = original.match(moduleTag);
if (!match) throw Error('Missing Stage 10 data or module');

// The UI edition explains the existing consumables in two-hero terminology.
const data = JSON.parse(match[1]);
const supplies = new Map(data['shop.json'].shopItems.map(item=>[item.id,item.desc]));
for (const path of Object.keys(data)) {
  data[path] = JSON.parse(await readFile(file('data/' + path), 'utf8'));
}
for (const item of data['shop.json'].shopItems) if (supplies.has(item.id)) item.desc=supplies.get(item.id);
const json = JSON.stringify(data).replaceAll('<', '\\u003c');
const {view, module:engine} = await bindEngine(match[2]);
const inline = `<script type="module">globalThis.GEMCHAN_DATA = ${json};\n${view}</script>`;
const base = patchUI(original.replace(moduleTag, () => inline));
const clarity = patchFusion(patchStats(patchCombat(base)));
const patched = patchExpedition(patchEvents(patchGear(patchBooks(clarity))));
const html = patched.replace(moduleTag, (_,catalog,ui) =>
  `<script type="module">globalThis.GEMCHAN_DATA = ${catalog};\n${engine}${ui}</script>`);

// Parse the final module after the UI edits before replacing the last good build.
const finalModule = html.match(moduleTag);
if (!finalModule) throw Error('Stage 10 module was removed by a UI patch');
await transform(finalModule[2], { format: 'esm', target: 'es2022' });
const outputs = ['dist/Gemchan-Stage10-UI.html', 'dist/index.html', 'index.html'];
await mkdir(file('dist/'), { recursive: true });
// Stage every copy before replacing existing files. Publish the Pages entry last.
const pending = new Map();
try {
  for (const output of outputs) {
    const temp = file(`${output}.${process.pid}.tmp`);
    pending.set(file(output), temp);
    await writeFile(temp, html);
  }
  for (const [destination, temp] of pending) await rename(temp, destination);
} finally {
  for (const temp of pending.values()) await rm(temp, { force: true });
}
console.log(outputs.join(', '), Buffer.byteLength(html), 'bytes each');
