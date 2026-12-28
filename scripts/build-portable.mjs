/** Single-file, offline party UI. Build only from source, even on a clean checkout. */
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, transform } from 'esbuild';
import { DATA_FILES } from '../src/engine/dataLoader.js';
import { supplyDescriptions } from '../src/portable/copy/supplies.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const portable = resolve(root, 'src/portable');
const read = path => readFile(resolve(portable, path), 'utf8');

export const browserOptions = {
  bundle: true, write: false, platform: 'browser', format: 'esm',
  target: 'es2022', charset: 'utf8', minify: true,
  // The embedded catalogue takes precedence over the optional Node fallback.
  external: ['node:*'], define: { 'import.meta.url': '"file:///"' },
  supported: { 'inline-script': false },
};

async function catalogue() {
  const paths = Object.values(DATA_FILES);
  if (new Set(paths).size !== paths.length) throw Error('Duplicate catalogue path');
  const data = Object.fromEntries(await Promise.all(paths.map(async path => {
    const content = await readFile(resolve(root, 'data', path), 'utf8');
    return [path, JSON.parse(content)];
  })));
  for (const [id, desc] of Object.entries(supplyDescriptions)) {
    const item = data[DATA_FILES.shop].shopItems.find(entry => entry.id === id);
    if (!item) throw Error(`Missing supply ${id}`);
    item.desc = desc;
  }
  return JSON.stringify(data).replaceAll('<', '\\u003c');
}

// Only the static shell declares slots. Never scan the compiled JS, CSS or data
// for placeholders. CSS order and whitespace belong to the HTML template.
async function assemble(shell, script) {
  const seen = new Set();
  const parts = shell.split(/\{\{([^{}]+)\}\}/);
  const output = await Promise.all(parts.map(async (part, index) => {
    if (index % 2 === 0) return part;
    if (seen.has(part)) throw Error(`Duplicate shell slot: ${part}`);
    seen.add(part);
    if (part === 'game') return script;
    if (!/^[a-z-]+\.css$/.test(part)) throw Error(`Unknown shell slot: ${part}`);
    const sheet = await read(`styles/${part}`);
    if (/<\/style/i.test(sheet)) throw Error(`Unsafe closing style tag in ${part}`);
    return sheet;
  }));
  if (!seen.has('game') || seen.size < 2) throw Error('Missing game or CSS in shell.html');
  return output.join('');
}

export async function buildPortableHtml() {
  const [shell, json, bundle] = await Promise.all([
    read('shell.html'),
    catalogue(),
    build({ ...browserOptions, entryPoints: [resolve(portable, 'main.js')] }),
  ]);
  if (bundle.outputFiles.length !== 1) throw Error('Expected one offline script');
  const script = `globalThis.GEMCHAN_DATA = ${json};\n${bundle.outputFiles[0].text}`;
  if (/<\/script/i.test(script)) throw Error('Unsafe closing script tag');
  await transform(script, { format: 'esm', target: 'es2022' });
  return assemble(shell, script);
}

// Stage every copy before replacing the published files. Pages is last.
export async function publishPortable(directory = root) {
  const html = await buildPortableHtml();
  const outputs = ['dist/Gemchan-Stage10-UI.html', 'dist/index.html', 'index.html'];
  await mkdir(resolve(directory, 'dist'), { recursive: true });
  const pending = new Map();
  try {
    for (const path of outputs) {
      const destination = resolve(directory, path);
      const temp = `${destination}.${process.pid}.tmp`;
      pending.set(destination, temp);
      await writeFile(temp, html);
    }
    for (const [destination, temp] of pending) await rename(temp, destination);
  } finally {
    for (const temp of pending.values()) await rm(temp, { force: true });
  }
  console.log(outputs.join(', '), Buffer.byteLength(html), 'bytes each');
}

if (import.meta.main) await publishPortable(process.argv[2]);
