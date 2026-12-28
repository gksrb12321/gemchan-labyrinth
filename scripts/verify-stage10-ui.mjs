/** Verify the three published copies, or pass a candidate HTML path before publishing. */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import { build } from 'esbuild';
import { browserOptions, buildPortableHtml } from './build-portable.mjs';
import * as source from '../src/engine/stage10.js';
import { createPartyBattle } from '../src/engine/partyCombat.js';
import { perform } from '../src/engine/partySkills.js';
import { mobPool } from '../src/engine/nodeGraph.js';
import { fixture, start as arenaStart } from './party-bots.mjs';
import { arena as depthArena, kits, pool } from './depth-kits.mjs';
import { gameSnapshot } from '../src/engine/save.js';

const candidate = process.argv[2];
const bundle = await readFile(candidate ?? new URL('../dist/Gemchan-Stage10-UI.html', import.meta.url));
if (!candidate) {
  for (const path of ['index.html', 'dist/index.html']) {
    const entry = await readFile(new URL('../' + path, import.meta.url));
    assert.ok(entry.equals(bundle), `${path} differs from dist/Gemchan-Stage10-UI.html. Run npm run build:stage10.`);
  }
}
assert.ok(bundle.equals(Buffer.from(await buildPortableHtml())),
  'Portable HTML differs from current sources. Run npm run build:stage10.');

// Use the shipping catalogue and compiler settings. Only the entry point changes
// for headless calls. The mobile QA script exercises the actual browser startup.
const catalogue = bundle.toString('utf8').match(/<script type="module">globalThis\.GEMCHAN_DATA = (.*);\r?\n/);
assert.ok(catalogue, 'Missing embedded game data');
const sandbox = {
  GEMCHAN_DATA: JSON.parse(catalogue[1]), URL, structuredClone, TextEncoder, TextDecoder,
};
const entry = fileURLToPath(new URL('./qa/portable-exports.mjs', import.meta.url));
const compiled = await build({
  ...browserOptions, entryPoints: [entry], format: 'iife', globalName: 'PortableVerification',
});
runInNewContext(compiled.outputFiles[0].text, sandbox, { filename: entry, timeout: 5000 });
const game = sandbox.PortableVerification;
const data = await source.loadGameData();
const bundled = await game.loadGameData();
// Copy values across realms so prototype identity doesn't affect comparisons.
const check = (actual, expected, label) => assert.deepEqual(structuredClone(actual), expected, label);
check(bundled.enemyRules, data.enemyRules, 'enemy rules');
check(bundled.skillsById, data.skillsById, 'skill catalogue');
for (const key of ['gearsById','expeditionSets','engravingsById','mutationRecipes','nodeEvents','heroes']) {
  check(bundled[key], data[key], 'catalogue '+key);
}
check(bundled.shopItems.filter(item=>item.kind==='gear'),data.shopItems.filter(item=>item.kind==='gear'),'party shop');
const newMap=game.createInitialState(bundled,{});
assert.ok(game.startRun(newMap,bundled,'B1F',{seed:85}).ok);
assert.equal(newMap.run.graph.nodes['B1F/1/2/1'].eventId,'rubble_watch');

// Replay the reported retarget and check the rendered choices, log and details.
function verifyCombatText() {
  const arena = fixture(data, 'B1F');
  const action = (s, ...args) => {
    const cmd = source.commandFor(s, ...args);
    const result = game.applyAction(s, arena.d, cmd);
    assert.ok(result.ok, result.reason);
  };
  const text = markup => markup.replace(/<[^>]*>/g, '').replace(/\s+/g,' ').trim();
  const render = (s, skill=null) => game.renderCombat(s, arena.d, {skill});
  const aim = (s, id) => {
    const option = render(s,'shield').split('data-target="'+id+'">')[1]?.split('</button>')[0];
    assert.ok(option, 'Missing guard choice for '+id);
    return text(option);
  };

  const s = arenaStart(arena,'shard_mole',1);
  action(s,'cast','burst');
  action(s,'hold');
  const before = structuredClone(s);
  const option = aim(s,'gptchan');
  assert.match(option, /표적 변경 → 젬쨩/);
  assert.match(option, /젬쨩 HP 80 → 0/);
  assert.match(option, /젬쨩 위협 15 → 23/);
  assert.match(aim(s,'gemchan'), /젬쨩 HP 80 → 30/);
  check(s,before,'Rendering combat must be pure');
  action(s,'cast','shield','gptchan');
  const log = game.actionLog(game.snapshot(before),game.snapshot(s),'위상 결계');
  assert.ok(log.some(entry=>entry.text.includes('지피쨩 → 젬쨩')));

  const normal = arenaStart(arena,'goblin_raider',1);
  action(normal,'cast','shield','gptchan');
  const b = normal.run.battle;
  const hit = source.incoming(normal,arena.d,b,'gptchan');
  const shown = game.readIntent(normal,arena.d);
  assert.equal(shown.value,'HP −'+hit.maxLoss);
  assert.match(text(render(normal)), /흡수 38/);
  assert.match(text(game.details(normal,arena.d)), /방어막 흡수 38/);
  b.intent.snapshot.pierceShield = true;
  assert.match(aim(normal,'gptchan'), /관통/);
  b.unit.gptchan.shield = Math.floor(source.getEffectiveStats(normal,arena.d,'gptchan').maxHp*.6);
  assert.match(aim(normal,'gptchan'), /방어막 한도/);
  b.intent.target='all';
  assert.match(aim(normal,'gemchan'),/전체 공격.*젬쨩 HP.*지피쨩 HP/);
  b.intent.cancelled=true;
  assert.match(aim(normal,'gemchan'), /공격 취소/);
  assert.doesNotMatch(aim(normal,'gemchan'), /표적 변경/);

  const gp = arenaStart(arena,'shard_mole',1);
  action(gp,'end');
  action(gp,'cast','gp_wall','gemchan');
  assert.match(text(render(gp)),/재사용 대기 현재 R1 · R3에 가능/);
  gp.run.battle.round++;
  assert.match(text(render(gp)),/재사용 대기 다음 라운드 · R3에 가능/);
  gp.run.battle.round++;
  assert.doesNotMatch(text(render(gp)), /재사용 대기/);
}
verifyCombatText();

let scaled = 0, battles = 0, incoming = 0, previews = 0;
function start(engine, db, floor) {
  const state = engine.createInitialState(db, {});
  for (const id of db.floorOrder) {
    if (id === floor) break;
    state[id.toLowerCase() + 'Cleared'] = true;
  }
  assert.ok(engine.startRun(state, db, floor, { seed: 315 }).ok);
  return state;
}

// UI-only fields describe the instant after the skill, before the next actor moves.
function expectedPreview(state, cmd) {
  const result = source.preview(state, data, cmd);
  if (!result.valid) return result;
  const draft = gameSnapshot(state), b = draft.run.battle;
  b.actionSeq++;
  perform(draft, data, b, cmd, source.quoteAction(state, data, cmd), true);
  result.enemyShieldAfter = b.enemy.shield;
  result.allies = Object.fromEntries(draft.party.map(({ id, hp, mp }) => {
    const { shield, gauge, threat } = b.unit[id];
    return [id, { hp, mp, shield, gauge, threat }];
  }));
  return result;
}

function verifyBattle(floor, mobId, kind, opener) {
  const label = [floor, kind, mobId, opener].join(' / ');
  const s = start(source, data, floor), ui = start(game, bundled, floor);
  const options = { mobId, kind, opener, seed: 832, after: { receiptId: 'verify' }, practice: true };
  createPartyBattle(s, data, options);
  game.createPartyBattle(ui, bundled, options);
  battles++;
  for (let slot = 0; slot < 2; slot++) {
    const b = s.run.battle, shown = ui.run.battle;
    check(shown, b, label + ' battle');
    for (const hero of s.party) {
      check(game.incoming(ui, bundled, shown, hero.id), source.incoming(s, data, b, hero.id),
        label + ' incoming ' + hero.id);
      incoming++;
    }
    const actor = source.member(s, b.actor);
    for (const id of actor.equippedSkills) {
      const target = data.skillsById[id].target === 'ally' ? actor.id : undefined;
      const cmd = source.commandFor(s, 'cast', id, target);
      const prediction = game.previewAction(ui, bundled, cmd);
      check(prediction, expectedPreview(s, cmd), label + ' preview ' + id);
      if (prediction.valid) previews++;
    }
    const end = source.commandFor(s, 'end');
    check(game.applyAction(ui, bundled, end), source.applyAction(s, data, end), label + ' end slot');
  }
  check(ui.run.battle, s.run.battle, label + ' next intent');
  check(ui.party, s.party, label + ' party after enemy action');
}

for (const floor of data.floorOrder) {
  for (const kind of ['battle', 'elite', 'boss', 'pursuer']) {
    const mobs = kind === 'pursuer' ? [data.chasersByFloor[floor]].filter(Boolean) : mobPool(data, floor, kind);
    for (const { id } of mobs) {
      const options = { kind, depth: floor === 'EX' ? 3 : 1, contracts: ['fury', 'fortified'] };
      check(game.scaleEnemy(bundled, id, floor, options), source.scaleEnemy(data, id, floor, options),
        floor + ' scaling ' + id);
      scaled++;
      if (['B1F', 'B2F', 'B3F'].includes(floor)) {
        for (const opener of ['none', 'ambush', 'scout']) verifyBattle(floor, id, kind, opener);
      }
    }
  }
}
console.log(`Stage 10 UI verified: ${scaled} scaled enemies, ${battles} B1–B3 battles, ${incoming} damage forecasts, ${previews} skill previews`);

// Read and equip each non-starter on its actual owner using the portable API.
// Compare the same command before and after advancing the initiative queue.
const titles=Object.values(data.signatures).filter(sk=>sk.requiresSkillBook);
assert.equal(titles.length,28);
for (const {id,owner,target,name} of titles) {
  const makeState=(engine,db)=>{
    const s=engine.createInitialState(db,{});
    s.skillBooks.push(id);
    assert.ok(engine.useSkillBook(s,db,id).ok);
    assert.ok(engine.equipSkill(s,db,owner,0,id).ok);
    assert.ok(engine.startRun(s,db,'B1F',{seed:322}).ok);
    assert.ok(engine.move(s,db,engine.nextNodes(s)[0].id,s.revision).ok);
    assert.ok(engine.chooseOption(s,db,s.run.pending.receiptId,'fight',null,s.revision).ok);
    if (owner==='gptchan') assert.ok(engine.applyAction(s,db,engine.commandFor(s,'end')).ok);
    return s;
  };
  const s=makeState(source,data),ui=makeState(game,bundled);
  assert.equal(s.run.battle.actor,owner);
  const markup=game.renderCombat(ui,bundled,{skill:target==='ally'?id:null});
  assert.ok(markup.includes(name),id+' missing from combat');
  assert.doesNotMatch(markup,/NaN|undefined/);
  const cmd=source.commandFor(s,'cast',id,target==='ally'?'gptchan':undefined);
  const forecast=game.previewAction(ui,bundled,cmd);
  assert.ok(forecast.valid,id+' '+forecast.reason);
  check(forecast,expectedPreview(s,cmd),id+' preview');
  const result=game.applyAction(ui,bundled,cmd);
  assert.ok(result.ok);
  check(result,source.applyAction(s,data,cmd),id+' cast');
  check(ui.run,s.run,id+' turn');
  check(ui.party,s.party,id+' party');
}
console.log('Stage 12 catalogues, map and 28 skill book loadouts, previews and casts verified.');

let depthChecks=0;
for (const [i,[frontier]] of kits.slice(0,8).entries()) {
  for (const floor of [frontier,data.floorOrder[i+2]]) {
    for (const kind of ['battle','elite','pursuer','boss']) {
      const f=depthArena(data,i,floor,kind);
      for (const mobId of pool(data,floor,kind)) {
        const s=structuredClone(f.s),ui=structuredClone(f.s);
        const settings={mobId,kind,seed:12001,after:{receiptId:'verify'},practice:true};
        createPartyBattle(s,data,settings);
        game.createPartyBattle(ui,bundled,settings);
        const label=[frontier,floor,kind,mobId].join('/');
        check(ui.run.battle,s.run.battle,label+' opening');
        assert.doesNotMatch(game.renderCombat(ui,bundled,{}),/NaN|undefined/,label);
        const actor=s.run.battle.actor;
        const cmd=source.commandFor(s,'cast',actor==='gemchan'?'blade':'gp_bash');
        const preview=game.previewAction(ui,bundled,cmd);
        assert.ok(preview.valid,label);
        check(preview,expectedPreview(s,cmd),label+' forecast');
        check(game.applyAction(ui,bundled,cmd),source.applyAction(s,data,cmd),label+' cast');
        check(ui.run.battle,s.run.battle,label+' after cast');
        depthChecks++;
      }
    }
  }
}
console.log('Equipped party UI verified for '+depthChecks+' frontier and revisit encounters.');
