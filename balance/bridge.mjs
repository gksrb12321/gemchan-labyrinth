// JSON-lines adapter. No policy, random rolls or damage formula are reimplemented here.
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';

const root = pathToFileURL(resolve(process.argv[2]) + '/');
const engine = name => import(new URL('src/engine/' + name + '.js', root));
const { loadGameData } = await engine('dataLoader');
const { createInitialState } = await engine('state');
const { getEffectiveStats } = await engine('stats');
const { createSeededRng } = await engine('mapGenerator');
const { createCombatSession, useCombatSkill, endPlayerTurn, getEffectiveSkillCost } = await engine('combat');
const data = await loadGameData();
assert.equal(data.statsConfig.baseStatsLv1.ap, 2);
assert.equal(data.maxEquippedSkills, 4);
const initial = createInitialState(data, {});
let ctx, stats, strict, victoryHP;
function start({mob, floor, seed, build, fixedRoll, strictAp=true}) {
  const state = structuredClone(initial);
  strict = strictAp;
  if (build) {
    state.lv = build.lv;
    state.inventoryGear = [];
    state.equipped = {};
    for (const [index,id] of build.gear.entries()) {
      const gear = data.gearsById[id];
      const slot = ['weapon','armor','acc1','acc2'][index];
      assert.equal(gear.slot, slot.slice(0,3) === 'acc' ? 'acc' : slot);
      const uid = 'item' + index;
      const item = { id, uid, extraSlots:0, enhance:build.plus, fractured:false, engravings:[] };
      state.equipped[slot] = uid;
      state.inventoryGear.push(item);
    }
    for (const [i,pair] of build.engravings.entries()) {
      const [id,condition] = pair;
      assert.ok(data.engravingsById[id]);
      const item = state.inventoryGear[i%4];
      assert.ok(item.engravings.length < data.gearsById[item.id].slots);
      item.engravings.push({id, state:condition, uid:'eng'+i, progress:0});
    }
    state.equippedSkills = build.skills;
    assert.equal(new Set(build.skills).size,4);
    for (const id of build.skills) {
      const sk = data.skillsById[id];
      assert.ok(sk.reqLv <= state.lv && sk.unlockedByDefault);
    }
  }
  state.currentFloor = floor;
  stats = getEffectiveStats(state,data);
  state.hp = stats.maxHp;
  state.mp = stats.maxMp;
  data.floors[floor].monstersById[mob.id] = mob;
  // Combat.js's automatic B2F boss check otherwise only recognizes boss_venoma.
  ctx = createCombatSession({state,data,floorId:floor,mobId:mob.id,
    inToxicMist:floor==='B2F' && mob.passive==='venoma_mist',
    rng:fixedRoll == null ? createSeededRng(seed) : ()=>fixedRoll});
  victoryHP = null;
  ctx.bus.on('onKill',()=>{victoryHP = state.hp;},{id:'sim_hp',priority:1000});
  return snapshot();
}

function snapshot() {
  const {state:s, combat:c, bus} = ctx;
  const e = c.enemy;
  assert.equal(bus.loopGuardHits || 0, 0);
  for (const x of [s.hp,s.mp,e.hp,c.ap,c.calcGauge,e.shield]) assert.ok(Number.isFinite(x));
  const costs = {};
  if (!c.resolved) {
    for (const id of s.equippedSkills) {
      const skill = data.skillsById[id];
      if (c.frozenSkillId === id || (c.playerSilenced && skill.kind === 'magic')) continue;
      const {ap,mp} = getEffectiveSkillCost(s,c,skill,data);
      if(c.ap>=ap && s.mp>=mp) costs[id]=[ap,mp];
    }
  }
  return {turn:c.turn, hp:c.outcome==='defeat'?0:(victoryHP??s.hp), maxHp:stats.maxHp, mp:s.mp,maxMp:stats.maxMp,
    ap:c.ap, shield:c.shield, calc:c.calcGauge, poison:c.playerPoison, burn:c.playerBurn,
    ehp:e.hp, esh:e.shield, reflect:e.reflect, ecalc:e.calcGauge, armor:e.iceShell,
    outcome:c.outcome, axiom:c.b9fAxiom?.id, costs, atk:stats.atk};
}
function handle(q) {
  if(q.op==='start') return start(q);
  const {combat:c} = ctx;
  if(q.intent) c.enemy.pattern = [q.intent]; // single immutable telegraph for this turn
  if(q.op==='cast') {
    const sk = data.skillsById[q.id];
    const before = c.ap;
    const ratio = sk.atkRatio;
    try {
      if(ratio) {
        assert.ok(q.power>0);
        sk.atkRatio = ratio*q.power;
      }
      const result = useCombatSkill(ctx,q.id);
      assert.ok(result.ok, q.id + ' ' + result.reason);
      // Strict budget: decline a blade critical's AP refund. Native AP penalties still operate.
      if(strict) c.ap = Math.min(c.ap,before-sk.ap);
    } finally { if(ratio) sk.atkRatio=ratio; }
  } else if(q.op==='end') {
    if(q.mpGain) ctx.state.mp = Math.min(stats.maxMp,ctx.state.mp + q.mpGain);
    endPlayerTurn(ctx);
  } else throw Error('Unknown op ' + q.op);
  return snapshot();
}
for await (const line of createInterface({input:process.stdin,crlfDelay:Infinity})) {
  try { process.stdout.write(JSON.stringify(handle(JSON.parse(line)))+'\n'); }
  catch(err) { process.stdout.write(JSON.stringify({error:err.stack})+'\n'); }
}
