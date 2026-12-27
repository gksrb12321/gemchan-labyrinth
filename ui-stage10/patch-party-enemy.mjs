import { createHash } from 'node:crypto';
import { basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

// These names belong to the supplied minified module. A new base needs a new mapping.
const moduleHash = 'ccbf6d63d583cbfaedfa5a147b722bab3b6dd451ba8776fab3931f31c9966074';
const dependencies = {
  turnOrder: 'scheduleSpeedEffect=No',
  tactics: 'responseForMove=nr',
  combat: 'getAxiomPhase=nt, getOmegaPhase=br',
  waves: 'waveAttacks=Qi, waveIntent=Yi, CORE=Bn',
  chasers: 'chaserIntent=_i, chaserIncoming=$i',
  state: 'hasGear=G',
  party: 'member=ee, memberView=ne',
  stats: 'getEffectiveStats=C',
};
const bindings = {
  statuses: 'kr', partyStats: 'Ua', mitigate: 'wo', scaleEnemy: 'Va', selectIntent: 'xr',
  targetsOf: 'Sn', splitHit: 'ah', waveView: 'lh', incoming: 'yt', addCondition: 'tt', enemyShield: 'Ka',
};

export async function patchPartyEnemy(js) {
  const hash = createHash('sha256').update(js.replaceAll('\r\n', '\n')).digest('hex');
  if (hash !== moduleHash) throw Error('Review the Stage 10 engine bindings for this new UI bundle');
  const start = js.indexOf('var kr=()=>({poison:0,');
  const end = js.indexOf('function Kt(e,n){let t=Yn(e.seed,"battle"', start);
  if (start < 0 || end <= start) throw Error('Cannot locate the embedded partyEnemy module');

  // Reuse the UI's engine dependencies. Only partyEnemy itself is rebuilt from source.
  const { outputFiles } = await build({
    stdin: {
      contents: `export { ${Object.keys(bindings)} } from './partyEnemy.js';`,
      resolveDir: fileURLToPath(new URL('../src/engine/', import.meta.url)),
    },
    plugins: [{
      name: 'embedded-engine',
      setup(builder) {
        builder.onLoad({ filter: /.*/ }, ({ path }) => {
          const name = basename(path, '.js');
          if (name === 'partyEnemy') return;
          if (!Object.hasOwn(dependencies, name)) throw Error('Missing engine binding for ' + path);
          return { contents: `export const ${dependencies[name]};` };
        });
      },
    }],
    bundle: true, format: 'iife', globalName: 'stage10PartyEnemy',
    target: 'es2022', charset: 'utf8', minify: true, write: false,
  });
  const aliases = Object.entries(bindings).map(([name, local]) => name + ':' + local);
  const code = outputFiles[0].text + `const {${aliases}} = stage10PartyEnemy;\n`;
  return js.slice(0, start) + code + js.slice(end);
}
