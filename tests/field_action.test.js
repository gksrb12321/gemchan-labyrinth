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
    assert.equal(fieldAction(combat).id,'focus');
    combat.turn = 3;
    assert.equal(fieldAction(combat).id,'ground');
    const preview = previewEndTurnDots(state,combat,data,{hold});
    assert.equal(preview.player.total, hold ? 0 : 10);
    const mp = state.mp;
    endPlayerTurn(ctx,{hold});
    assert.equal(state.hp,preview.player.hpAfter);
    assert.equal(state.mp,mp-10+data.statsConfig.combatConstants.mpRegenPerTurn);
    assert.equal(fieldAction(combat).id,'focus');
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
  assert.equal(fieldAction(session('B10F','boss_omega_bug',2).combat).id,'vent');
});

test('Every floor including EX offers one hold at 1+ AP. It never spends a cast or refunds AP', () => {
  for (const floorId of data.floorOrder) {
    const mobId = data.floors[floorId].monsters[0].id;
    const ctx = session(floorId, mobId, 0);
    const { combat } = ctx;
    assert.equal(fieldAction(combat), null);
    combat.ap = 1;
    const action = fieldAction(combat);
    assert.ok(action?.effect, floorId);
    combat.ap = 2;
    assert.deepEqual(fieldAction(combat), action);
    endPlayerTurn(ctx, {hold: true});
    assert.equal(combat.log.filter(item => item.msg.startsWith('보류 ·')).length, 1);
    assert.equal(combat.turn, 2);
    assert.equal(combat.ap, 2);
    assert.equal(combat.castSeq, 0);
    assert.equal(combat.bonusApGranted, 0);
    assert.equal(combat.heldAction, null);
  }
});

test('Common hold protects focus without reducing HP damage. B9F retains the original AP counter', () => {
  for (const hold of [false, true]) {
    const ctx = session('B9F', 'scale_knight', 1);
    const { combat, state } = ctx;
    combat.knightEmptyTurns = 1;
    combat.calcGauge = 60;
    combat.enemy.pattern = [{type:'attack', dmg:25, label:'검증'}];
    const preview = previewEndTurnDots(state, combat, data, {hold});
    const hp = state.hp;
    assert.equal(fieldAction(combat).id, 'focus');
    endPlayerTurn(ctx, {hold});
    assert.equal(state.hp, hp - preview.incomingAfterDots.hpDamage);
    assert.equal(combat.knightEmptyTurns, 0);
    assert.equal(combat.calcGauge, hold ? 60 : 30);
    assert.equal(combat.disruptedTurns > 0, !hold);
  }
});

test('B4F thaw, B5F half pierce, B7F heat, B8F transfer and B10F cycles match their previews', () => {
  const casts = [
    ['B4F', 'boss_glacia', 'thaw', {type:'freeze_slot', freezeSlot:true, dmg:0}],
    ['B5F', 'boss_gravion', 'deflect', {type:'gravity_strike', dmg:35}],
    ['B7F', 'boss_inferno', 'exhaust', {type:'attack', dmg:30}],
    ['B8F', 'formula_cutter', 'convert', {type:'sever_calc', dmg:22}],
    ['B10F', 'boss_omega_bug', 'vent', {type:'guard', dmg:0}],
    ['B10F', 'boss_omega_bug', 'ground', {type:'guard', dmg:0}],
  ];
  for (const [floor, enemy, id, intent] of casts) {
    const ctx = session(floor, enemy, 1);
    const { state, combat } = ctx;
    combat.enemy.pattern = [{label:id, ...intent}];
    combat.calcGauge = 60;
    if (id === 'deflect') combat.shield = 40;
    if (id === 'exhaust') combat.enemy.infernoStacks = 2;
    if (id === 'ground') combat.turn = 2;
    assert.equal(fieldAction(combat).id, id);
    const before = JSON.stringify([state, combat]);
    const preview = previewEndTurnDots(state, combat, data, {hold:true});
    const plain = previewEndTurnDots(state, combat, data);
    assert.equal(JSON.stringify([state, combat]), before);
    const hit = preview.incomingAfterDots;
    if (id === 'thaw') assert.ok(!hit.extraTags.includes('스킬 동결'));
    if (id === 'deflect') assert.equal(hit.shieldAbsorbed, Math.floor(hit.mitigatedDmg / 2));
    if (id === 'exhaust') assert.ok(hit.rawDmg < plain.incomingAfterDots.rawDmg);
    if (id === 'convert') assert.equal(hit.rawDmg, 22);
    if (floor === 'B10F') assert.ok(plain.player.total > preview.player.total);
    endPlayerTurn(ctx, {hold:true});
    assert.equal(state.hp, preview.player.hpAfter - hit.hpDamage, id);
    if (id === 'thaw') assert.equal(combat.frozenSkillId, null);
    if (id === 'exhaust') assert.equal(combat.enemy.infernoStacks, 1);
    if (id === 'convert') assert.equal(combat.calcGauge, 40);
  }
});
