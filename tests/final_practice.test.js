import test from 'node:test';
import assert from 'node:assert/strict';
import { loadGameData } from '../src/engine/dataLoader.js';
import { createLegacyState } from '../src/engine/state.js';
import { practiceQuote, startPractice } from '../src/engine/practice.js';
import { useCombatSkill, toggleBloodChant, endPlayerTurn, fleeCombat, checkCombatEnd } from '../src/engine/combat.js';
import { openPracticeArena, renderBookTracking } from '../src/ui/bookTracking.js';
import { encodeSaveCode, decodeSaveCode } from '../src/engine/legacySave.js';

const data = await loadGameData();
const initial = createLegacyState(data);
function campaign(level = 5, shards = 75) {
  const s = structuredClone(initial);
  Object.assign(s, { view:'town', townFacility:'library', shards });
  s.townUpgrades.library = level;
  return s;
}
const fixed = () => 0.99;

test('모의전실 · gate, funds, unavailable target and cancel never charge', () => {
  const s = campaign(4);
  assert.doesNotMatch(renderBookTracking(s,data),/practice-arena/);
  const id = 'goblin_raider';
  assert.equal(startPractice(s,data,id).reason,'locked');
  s.townUpgrades.library = 5;
  assert.match(renderBookTracking(s,data),/practice-arena/);
  s.inDungeon = true;
  assert.equal(startPractice(s,data,id).reason,'in_dungeon');
  s.inDungeon = false;
  for(const bad of ['missing','boss_omega_bug']) assert.equal(startPractice(s,data,bad).reason,'unavailable_mob');
  assert.equal(s.shards,75);
  let choices;
  const modal = {open: (title, body, items) => { choices = items; }};
  openPracticeArena(modal,s,data,()=>assert.fail('unexpected start'));
  choices[0].onSelect();
  choices[0].onSelect();
  assert.match(choices[0].label,/모의전 시작 · ◆40/);
  assert.equal(s.shards,75);
  s.shards = 39;
  assert.equal(startPractice(s,data,id).reason,'insufficient_shards');
  assert.equal(s.shards,39);
});

test('모의전실 · paid clone starts a real encounter, spends isolated resources and awards nothing', () => {
  const s = campaign();
  const expected = structuredClone(s);
  expected.shards -= 40;
  const {ctx,cost} = startPractice(s,data,'goblin_raider',{rng:fixed});
  assert.equal(cost,40);
  assert.ok(ctx.combat.practice);
  assert.notEqual(ctx.state.inventoryGear,s.inventoryGear);
  assert.deepEqual(ctx.state.codex,s.codex);
  assert.ok(toggleBloodChant(ctx).active);
  assert.ok(useCombatSkill(ctx,'bolt').ok);
  assert.ok(ctx.state.hp < s.hp);
  assert.ok(useCombatSkill(ctx,'potion').ok);
  assert.equal(ctx.state.potions,s.potions-1);
  for(let i=0; i<6 && !ctx.combat.resolved; i++) {
    if (ctx.combat.ap > 0) useCombatSkill(ctx,'bolt');
    else endPlayerTurn(ctx);
  }
  assert.equal(ctx.combat.outcome,'victory');
  assert.deepEqual(ctx.state.codex,s.codex);
  assert.deepEqual(ctx.state.skillMastery,s.skillMastery);
  assert.equal(ctx.state.shards,s.shards);
  assert.equal(ctx.state.gold,s.gold);
  assert.equal(ctx.state.exp,s.exp);
  assert.deepEqual(s,expected);
  assert.equal(decodeSaveCode(encodeSaveCode(s),data).shards,35);
  assert.equal(practiceQuote(s).reason,'insufficient_shards');
});

test('모의전실 · defeat and voluntary exit consume one fee without campaign penalties or rewards', () => {
  for(const outcome of ['defeat','fled']) {
    const s = campaign(5,40);
    const expected = structuredClone(s);
    expected.shards = 0;
    const {ctx}=startPractice(s,data,'mirror_warden',{rng:fixed});
    if(outcome === 'fled') assert.ok(fleeCombat(ctx).fled);
    else { ctx.state.hp=0; assert.ok(checkCombatEnd(ctx)); }
    assert.equal(ctx.combat.outcome,outcome);
    assert.ok(checkCombatEnd(ctx));
    assert.deepEqual(ctx.state.codex,s.codex);
    assert.deepEqual(s,expected);
  }
});
