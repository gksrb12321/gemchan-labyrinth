import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { loadGameData } from '../src/engine/dataLoader.js';
import { createInitialState, createFloorRunState, EQUIP_SLOT_ORDER } from '../src/engine/state.js';
import { createSeededRng } from '../src/engine/mapGenerator.js';
import { getEffectiveStats } from '../src/engine/stats.js';
import { MOB_TILE_MAP, resolveFloorTileEvent } from '../src/engine/dungeon.js';
import {
  createCombatSession, endPlayerTurn, useCombatSkill, getEnemyIntent,
  previewPlayerSkillEffect, previewEndTurnDots, previewEnemyIncomingDamage,
  checkCombatEnd, fleeCombat,
} from '../src/engine/combat.js';
import { renderCombatView } from '../src/ui/renderCombat.js';

const data = await loadGameData();
const initial = createInitialState(data, {});
const fresh = () => ({ ...structuredClone(initial), tacticalMode: true });
const fixed = () => 0.99;
const fixture = (file) => readFile(new URL('../balance/' + file, import.meta.url), 'utf8').then(JSON.parse);

test('Tactical roster · 67 enemies, 35 variants reachable on seeded maps with no rerolls', () => {
  const state = fresh();
  const found = new Set();
  assert.equal(data.allMonsters.filter(m => m.reactions).length, 67);
  for (const floorId of data.floorOrder.slice(0, 10)) {
    state.currentFloor = floorId;
    for (let seed = 1; seed <= 16; seed++) {
      const f = createFloorRunState(floorId, seed);
      state.floorStates[floorId] = f;
      f.layout.map.forEach((row, y) => [...row].forEach((tile, x) => {
        if (!MOB_TILE_MAP[tile] && tile !== 'B' && tile !== 'E') return;
        const resolve = (rng) => resolveFloorTileEvent({ state, data, tile, floorId, x, y, rng });
        const first = resolve(fixed);
        const ids = (event) => event.type === 'combat'
          ? [event.mobId] : event.choices.slice(0, -1).map(choice => choice.action().mobId);
        assert.deepEqual(ids(first), ids(resolve(() => 0)));
        for (const id of ids(first)) {
          const mob = data.monstersById[id];
          if (mob.baseId) {
            assert.equal(mob.floorId, floorId);
            found.add(id);
          }
        }
      }));
    }
  }
  assert.equal(found.size, 35);
});

test('A tactical final boss grants the same ending exactly once, with its own codex entry', () => {
  const state = fresh();
  state.currentFloor = 'B10F';
  const floor = state.floorStates.B10F;
  const y = floor.layout.map.findIndex(row => row.includes('B'));
  const x = floor.layout.map[y].indexOf('B');
  const event = resolveFloorTileEvent({ state, data, tile: 'B', x, y });
  const boss = event.choices[1].action();
  assert.equal(boss.mobId, 'boss_null_crown');
  const ctx = createCombatSession({ state, data, ...boss, rng: fixed });
  ctx.combat.enemy.hp = 0;
  checkCombatEnd(ctx);
  const count = state.catalysts;
  boss.onWin();
  checkCombatEnd(ctx);
  assert.equal(count, initial.catalysts + 1);
  assert.equal(state.catalysts, count);
  assert.equal(state.b10fCleared && state.endingCleared && state.pendingEndingModal, true);
  assert.equal(state.codex.seenMobs.boss_null_crown.kills, 1);
});

test('Tactical previews are pure, keep the telegraph, and reflect posture, response, and fatigue', () => {
  const state = fresh();
  const ctx = createCombatSession({ state, data, mobId: 'goblin_raider', rng: fixed });
  const { combat } = ctx;
  const move = getEnemyIntent(combat);
  const before = JSON.stringify([state, combat]);
  const preview = previewPlayerSkillEffect(state, combat, 'bolt', data);
  const box = { innerHTML: '', querySelectorAll: () => [] };
  renderCombatView(box, ctx);
  assert.match(box.innerHTML, /대응 · 1 AP 마법/);
  assert.equal(JSON.stringify([state, combat]), before);
  assert.equal(preview.tactic.points, 32);
  useCombatSkill(ctx, 'bolt');
  assert.equal(getEnemyIntent(combat), move);
  assert.equal(combat.enemy.hp, preview.enemyHpAfter);
  assert.equal(combat.tactics.posture, 32);
  assert.equal(previewEnemyIncomingDamage(state, data, combat).rawDmg, 9);
  const repeat = previewPlayerSkillEffect(state, combat, 'bolt', data);
  assert.equal(repeat.tactic.fatigue, 0.9);
  assert.equal(repeat.tactic.responds, false);
  useCombatSkill(ctx, 'bolt');
  const hp = state.hp;
  const expected = previewEndTurnDots(state, combat, data).incomingAfterDots;
  endPlayerTurn(ctx);
  assert.equal(hp - state.hp, expected.hpDamage);
  assert.equal(combat.tactics.reason, 'repeat');
  assert.equal(combat.tactics.cursor, 1);
  useCombatSkill(ctx, 'shield');
  assert.equal(combat.tactics.posture, 45);
  assert.equal(previewEnemyIncomingDamage(state, data, combat).intent.type, 'stagger');
  const beforeEnd = JSON.stringify([state, combat]);
  previewEndTurnDots(state, combat, data);
  assert.equal(JSON.stringify([state, combat]), beforeEnd);
  endPlayerTurn(ctx);
  assert.equal(combat.tactics.exposed, true);
  assert.equal(combat.tactics.posture, 0);
  assert.equal(combat.tactics.reason, null);
  assert.equal(getEnemyIntent(combat).type, 'charge');
  assert.equal(previewPlayerSkillEffect(state, combat, 'blade', data).tactic.power, 1.5);
});

test('Event aftermath persists on escape, clears at settlement, and dense mist spares the B2F guardian', () => {
  const state = fresh();
  state.currentFloor = 'B2F';
  state.inDungeon = true;
  const f = state.floorStates.B2F;
  const pos = f.playerPos;
  f.flags.ventilation = { dense: [pos.x + ',' + pos.y] };
  state.carryEnemyShield = 15;
  const fight = (mobId) => createCombatSession({ state, data, mobId, rng: fixed, inToxicMist: true });
  let ctx = fight('rot_dandelion');
  assert.equal(ctx.combat.enemy.shield, 15);
  assert.equal(previewEndTurnDots(state, ctx.combat, data).player.parts[0].mistAdded, 3);
  fleeCombat(ctx);
  ctx = fight('boss_briar_queen');
  assert.equal(ctx.combat.enemy.shield, 15);
  assert.equal(ctx.combat.mistPoisonPerTurn, 2);
  ctx.combat.enemy.hp = 0;
  checkCombatEnd(ctx);
  assert.equal(state.carryEnemyShield, 0);
  state.carryEnemyShield = 9;
  ctx = fight('graft_mantis');
  state.hp = 0;
  checkCombatEnd(ctx);
  assert.equal(state.carryEnemyShield, 0);
});

test('Replay the 40 supplied boss traces against actual tactical execution', async () => {
  const { floors } = await fixture('builds.json');
  const samples = await fixture('results/examples.json');
  assert.equal(samples.length, 40);
  for (const { result, trace } of samples) {
    const { id, floor, seed } = result;
    const build = floors[floor];
    const state = fresh();
    state.lv = build.lv;
    state.currentFloor = floor;
    state.inventoryGear = build.gear.map((id, i) => {
      const uid = 'item' + i;
      state.equipped[EQUIP_SLOT_ORDER[i]] = uid;
      return { id, uid, enhance: build.plus, engravings: [] };
    });
    build.engravings.forEach(([id, status], i) => {
      state.inventoryGear[i % 4].engravings.push({ id, state: status, uid: 'eng' + i, progress: 0 });
    });
    const stats = getEffectiveStats(state, data);
    state.hp = stats.maxHp;
    state.mp = stats.maxMp;
    const ctx = createCombatSession({ state, data, mobId: id, rng: createSeededRng(seed) });
    const { combat } = ctx;
    let winHp;
    ctx.bus.on('onKill', () => { winHp = state.hp; }, { priority: 1000 });
    for (const step of trace) {
      const label = id + '/' + result.bot + ' T' + step.turn;
      assert.equal(combat.tactics.reason || 'cycle', step.reason, label);
      assert.equal(combat.tactics.answer, step.answer, label);
      assert.equal(getEnemyIntent(combat).label, step.intent, label);
      assert.equal(state.mp, step.mpStart, label);
      assert.equal(combat.calcGauge, step.calcStart, label);
      for (const action of step.actions) {
        const ap = combat.ap;
        assert.ok(useCombatSkill(ctx, action).ok, label + ' ' + action);
        // The recorded bots decline refunds. Normal players keep them.
        combat.ap = Math.min(combat.ap, ap - data.skillsById[action].ap);
      }
      assert.equal(combat.tactics.posture, step.posture[1], label + ' posture');
      if (!combat.resolved) endPlayerTurn(ctx);
      assert.equal(combat.outcome, step.outcome, label);
      assert.equal(combat.enemy.hp, step.enemy[1], label + ' enemy HP');
      assert.equal(combat.outcome === 'defeat' ? 0 : winHp ?? state.hp, step.hp[1], label + ' HP');
    }
  }
});
