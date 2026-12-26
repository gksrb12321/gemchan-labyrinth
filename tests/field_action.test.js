import test from 'node:test';
import assert from 'node:assert/strict';
import { loadGameData } from '../src/engine/dataLoader.js';
import { createInitialState } from '../src/engine/state.js';
import { createCombatSession, endPlayerTurn, fieldAction, previewEndTurnDots } from '../src/engine/combat.js';
import { renderCombatView } from '../src/ui/renderCombat.js';

const data = await loadGameData();
function session(floorId, mobId, ap) {
  const state = createInitialState(data, {});
  state.currentFloor = floorId;
  const ctx = createCombatSession({ state, data, mobId, floorId, inToxicMist:floorId==='B2F',rng:()=>0.99 });
  // Isolate imminent field effects from all independent enemy attacks.
  ctx.combat.enemy.pattern = [{type:'guard', dmg:0, label:'대기'}];
  ctx.combat.ap = ap;
  return ctx;
}

test('B2F · holding 1 AP stops new mist stacks but cannot remove existing poison, carry AP or cast a free spell', () => {
  for (const ap of [0,1,2]) {
    const ctx = session('B2F','spore_vine',ap);
    const {state,combat} = ctx;
    combat.playerPoison = 1;
    assert.equal(fieldAction(combat)?.id, ap ? 'vent' : undefined);
    const before = JSON.stringify([state,combat]);
    const plain = previewEndTurnDots(state, combat, data);
    const held = previewEndTurnDots(state, combat, data, {hold:true});
    assert.equal(plain.player.total, 9);
    assert.equal(held.player.total, ap ? 3 : 9);
    const box = {innerHTML:'',querySelectorAll:()=>[]};
    renderCombatView(box, ctx);
    assert.equal(box.innerHTML.includes('보류 없이 턴 종료'), !!ap);
    assert.equal(box.innerHTML.includes('data-hold="yes"'), !!ap);
    assert.equal(JSON.stringify([state,combat]),before);
    endPlayerTurn(ctx, {hold:true});
    assert.equal(state.hp,held.player.hpAfter);
    assert.equal(combat.playerPoison, ap ? 0 : 2);
    assert.equal(combat.ap,2);
    assert.equal(combat.turn,2);
    assert.equal(combat.skillsCastThisTurn,0);
  }
});

test('B3F · grounding only cancels the third-turn HP damage. Mana is lost in either case', () => {
  for (const hold of [true,false]) {
    const ctx = session('B3F','mana_leech',1);
    const {state,combat} = ctx;
    assert.equal(fieldAction(combat),null);
    combat.turn = 3;
    assert.equal(fieldAction(combat).id,'ground');
    const preview = previewEndTurnDots(state,combat,data,{hold});
    assert.equal(preview.player.total, hold ? 0 : 10);
    const mp = state.mp;
    endPlayerTurn(ctx,{hold});
    assert.equal(state.hp,preview.player.hpAfter);
    assert.equal(state.mp,mp-10+data.statsConfig.combatConstants.mpRegenPerTurn);
    assert.equal(fieldAction(combat),null);
  }
});

test('B7F · exhaust preserves this burn tick and removes just the next field stack', () => {
  for (const hold of [true,false]) {
    const ctx = session('B7F','furnace_guard',2);
    const {state,combat} = ctx;
    combat.playerBurn = 3;
    assert.equal(fieldAction(combat).id,'exhaust');
    const preview = previewEndTurnDots(state,combat,data,{hold});
    assert.equal(preview.player.total,12);
    assert.equal(preview.nextEffects.includes('다음 턴 화상 +1'),!hold);
    endPlayerTurn(ctx,{hold});
    assert.equal(state.hp,preview.player.hpAfter);
    assert.equal(combat.playerBurn,hold ? 2 : 3);
    combat.resolved = true;
    assert.equal(fieldAction(combat),null);
  }
  assert.equal(fieldAction(session('B10F','boss_omega_bug',2).combat),null);
});
