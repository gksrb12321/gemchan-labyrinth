/** Rebuild the supplied Stage 10 UI as a self-contained file, separately from dist/index.html. */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { transform } from 'esbuild';
import { patchPartyEnemy } from '../ui-stage10/patch-party-enemy.mjs';
import { patchUI } from '../ui-stage10/patch-ui.mjs';

const file = path => new URL('../' + path, import.meta.url);
const original = await readFile(file('ui-stage10/Gemchan-Stage10-UI.html'), 'utf8');
const moduleTag = /<script type="module">globalThis\.GEMCHAN_DATA = (.*);\r?\n([\s\S]*?)<\/script>/;
const match = original.match(moduleTag);
if (!match) throw Error('Missing Stage 10 data or module');

// Preserve the UI edition's own shop descriptions and unrelated catalogues.
const data = JSON.parse(match[1]);
for (const path of ['stage10/enemies.json', 'stage10/skills.json', 'skills.json']) {
  if (!Object.hasOwn(data, path)) throw Error('Missing embedded catalogue: ' + path);
  data[path] = JSON.parse(await readFile(file('data/' + path), 'utf8'));
}
const json = JSON.stringify(data).replaceAll('<', '\\u003c');
const engine = await patchPartyEnemy(match[2]);
const inline = `<script type="module">globalThis.GEMCHAN_DATA = ${json};\n${engine}</script>`;
const html = await patchUI(original.replace(moduleTag, () => inline));

// Parse the final module after the UI edits before replacing the last good build.
const finalModule = html.match(moduleTag);
if (!finalModule) throw Error('Stage 10 module was removed by a UI patch');
await transform(finalModule[2], { format: 'esm', target: 'es2022' });
const output = 'dist/Gemchan-Stage10-UI.html';
await mkdir(file('dist/'), { recursive: true });
await writeFile(file(output), html);
console.log(output, Buffer.byteLength(html), 'bytes');
