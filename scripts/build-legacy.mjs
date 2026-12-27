/** Bundle the older modular UI for regression checks without replacing the Stage 10 game. */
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
let html = await readFile('index.legacy.html', 'utf8');
for (const [link,path] of html.matchAll(/<link rel="stylesheet" href="([^"]+)" \/>/g)) {
  const css = await readFile(path, 'utf8');
  html = html.replace(link, () => '<style>' + css + '</style>');
}
const encoded = (await readFile('assets/city.png')).toString('base64');
// CSS custom properties have a token-length limit. Use a short URL even in the portable build.
const artwork = `const city = new Blob([Uint8Array.from(atob('${encoded}'), c => c.charCodeAt(0))], {type:'image/png'});
document.documentElement.style.setProperty('--city', 'url(' + URL.createObjectURL(city) + ')');`;
html = html.replace('url("../assets/city.png")', 'none').replace('</head>', () => '<script>' + artwork + '</script></head>');
const inline = 'globalThis.GEMCHAN_DATA = ' + JSON.stringify(data).replaceAll('<', '\\u003c') + ';\n' + js.outputFiles[0].text;
html = html.replace('<script type="module" src="./src/main.js"></script>',
  () => '<script type="module">' + inline.replace(/<\/script/gi, '<\\/script') + '</script>');
await writeFile(output + '/index.legacy.html', html);
console.log('dist/index.legacy.html', Buffer.byteLength(html), 'bytes');
