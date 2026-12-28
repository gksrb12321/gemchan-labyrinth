import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { patchStats } from '../ui-stage10/patch-stats.mjs';
import { patchFusion } from '../ui-stage10/patch-fusion.mjs';
import { bindEngine } from '../ui-stage10/bind-engine.mjs';

// Drive the portable edition's actual selectors, quotes and actions. No dist or
// browser dependency, and no test-only crafting implementation.
const file = new URL('../ui-stage10/Gemchan-Stage10-UI.html', import.meta.url);
const html = await readFile(file, 'utf8');
const [moduleTag,catalog,js] = html.match(/<script type="module">globalThis\.GEMCHAN_DATA = (.*);\r?\n([\s\S]*?)<\/script>/);
const {view,module:engine} = await bindEngine(js);
const data = JSON.parse(catalog);
for (const path of Object.keys(data)) {
  data[path]=JSON.parse(await readFile(new URL('../data/'+path,import.meta.url),'utf8'));
}
const portable=html.replace(moduleTag,()=>`<script type="module">${view}</script>`);
const patched=patchFusion(patchStats(portable));
const script=patched.match(/<script type="module">([\s\S]*?)<\/script>/)[1];
export const ui = runInNewContext(engine+script
  .replace(/yb\(\);\s*$/, '({load:Td,start:sa,home:zy,gear:ju,engrave:Gu,row:Uu,inspect:Ku,statPage:ky,breakdown:ni,hero:ye,enhance:Oy})'),
  { GEMCHAN_DATA:data, URL, structuredClone, TextEncoder, TextDecoder }, {timeout:5000});
