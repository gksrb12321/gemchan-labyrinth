/** Portable edition. All catalogue data, CSS and modules are local to one file. */
import { build } from 'esbuild';
import { readFile, readdir, mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
const output = 'dist';
await mkdir(output, {recursive:true});
const data = {};
for (const path of await readdir('data', {recursive:true})) {
  if (!path.endsWith('.json') || ['b1f_sample.json','events.schema.json'].includes(path)) continue;
  data[path.replaceAll('\\', '/')] = JSON.parse(await readFile(resolve('data', path), 'utf8'));
}
const js = await build({
  entryPoints:['src/main.js'], bundle:true, format:'esm', platform:'browser', target:'es2022',
  external:['node:*'], write:false, minify:true, charset:'utf8',
});
let html = await readFile('index.html', 'utf8');
for (const [link,path] of html.matchAll(/<link rel="stylesheet" href="([^"]+)" \/>/g)) {
  const css = await readFile(path, 'utf8');
  html = html.replace(link, () => '<style>' + css + '</style>');
}
const inline = 'globalThis.GEMCHAN_DATA = ' + JSON.stringify(data).replaceAll('<', '\\u003c') + ';\n' + js.outputFiles[0].text;
html = html.replace('<script type="module" src="./src/main.js"></script>',
  () => '<script type="module">' + inline.replace(/<\/script/gi, '<\\/script') + '</script>');
await writeFile(output + '/index.html', html);
console.log('dist/index.html', Buffer.byteLength(html), 'bytes');
