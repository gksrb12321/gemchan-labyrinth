import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { loadGameData } from '../src/engine/dataLoader.js';
import { createLegacyState, createFloorRunState, LEGACY_SLOTS as EQUIP_SLOT_ORDER } from '../src/engine/state.js';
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
const initial = createLegacyState(data, {});
const fresh = () => structuredClone(initial);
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
  assert.equal(repeat.tactic.fatigue, 1);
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

test('Replay all 40 supplied boss input traces under integrated combat rules', async () => {
  const { floors } = await fixture('builds.json');
  const samples = await fixture('results/examples.json');
  assert.equal(samples.length, 40);
  // The historical damage totals assume universal fatigue, a B1F penalty
  // and no element combos. Reuse recorded inputs and seeds with R1 results.
  const replay = (data) => {
    const results = [];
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
      let castCount = 0, reactions = 0, breaks = 0;
      for (const step of trace) {
        if (combat.resolved) break;
        const label = id + '/' + result.bot + ' T' + step.turn;
        assert.equal(combat.turn, step.turn, label);
        if (step.turn === 1) {
          assert.equal(getEnemyIntent(combat).label, step.intent, label);
          assert.equal(combat.tactics.answer, step.answer, label);
        }
        if (combat.tactics.reason) reactions++;
        const intent = getEnemyIntent(combat);
        for (const action of step.actions) {
          if (combat.resolved) break;
          const ap = combat.ap;
          const before = JSON.stringify(combat);
          const preview = previewPlayerSkillEffect(state, combat, action, data);
          assert.equal(JSON.stringify(combat), before, label);
          const used = useCombatSkill(ctx, action);
          assert.equal(used.ok, preview.ok, label);
          if (!used.ok) {
            assert.equal(used.reason, preview.reason);
            continue;
          }
          castCount++;
          assert.equal(getEnemyIntent(combat), intent, label);
          assert.equal(preview.tactic?.fatigue ?? 1, 1);
          assert.ok(combat.tactics.posture <= combat.tactics.threshold, label);
          // The recorded bots decline refunds. Normal players keep them.
          combat.ap = Math.min(combat.ap, ap - data.skillsById[action].ap);
        }
        if (!combat.resolved) {
          if (combat.tactics.posture === combat.tactics.threshold) breaks++;
          endPlayerTurn(ctx);
        }
      }
      results.push([combat.outcome, castCount, reactions, breaks, combat.enemy.hp]);
    }
    return results;
  };
  // Per roster | W = victory, L = defeat, - = recording ended during battle.
  function summarize(rows) {
    const count = i => rows.reduce((sum, row) => sum + row[i], 0);
    return {
      outcomes: rows.map(([outcome]) => ({victory: 'W', defeat: 'L', null: '-'})[outcome]).join(''),
      casts: count(1), reactions: count(2), breaks: count(3),
      remainingHp: rows.map(row => row[4]).filter(hp => hp > 0),
    };
  }
  const results = replay({...data,gears:data.legacy.gears,gearsById:data.legacy.gearsById});
  assert.deepEqual(summarize(results.slice(0, 20)), {
    outcomes: 'WWLW-WWW-WLWLWWWWW-L', casts: 311, reactions: 63, breaks: 26,
    remainingHp: [271,297,698,600,415,580,1599],
  });
  assert.deepEqual(summarize(results.slice(20)), {
    outcomes: 'WWLWLWWWWWLWLWWWWW-W', casts: 315, reactions: 57, breaks: 25,
    remainingHp: [286,171,645,199,1087],
  });
  const enhanced = replay(data);
  assert.deepEqual(summarize(enhanced.slice(0, 20)), {
    outcomes: 'WW-W-WWW-W-W-WWWWWWL', casts: 270, reactions: 56, breaks: 22,
    remainingHp: [232,135,546,442,77,1681],
  });
  assert.deepEqual(summarize(enhanced.slice(20)), {
    outcomes:'WWLWWWWWWW-WWWWWWWWW', casts:270, reactions:56, breaks:22,
    remainingHp:[250,305],
  });
});

test('Fatigue only applies under 식지 않는 손 and ends as soon as a different skill is cast', () => {
  for (const fatigue of [true, false]) {
    const state = fresh();
    state.inDungeon = true;
    state.activeContracts = fatigue ? ['fatigue'] : [];
    const ctx = createCombatSession({ state, data, mobId:'mirror_warden', rng:fixed });
    const { combat } = ctx;
    const preview = skill => previewPlayerSkillEffect(state, combat, skill, data);
    const first = preview('bolt');
    assert.equal(first.tactic.fatigue, 1);
    assert.ok(useCombatSkill(ctx, 'bolt').ok);
    const next = preview('bolt');
    assert.equal(next.tactic.fatigue, fatigue ? 0.6 : 1);
    assert.equal(next.mainDamage < first.mainDamage, fatigue);
    assert.equal(next.notes.some(n => n.includes('반복 피로')), fatigue);
    assert.ok(useCombatSkill(ctx, 'bolt').ok);
    assert.equal(combat.enemy.hp, next.enemyHpAfter);
    endPlayerTurn(ctx);
    assert.equal(preview('bolt').tactic.fatigue, fatigue ? 0.6 : 1);
    assert.ok(useCombatSkill(ctx, 'shield').ok);
    assert.equal(preview('bolt').tactic.fatigue, 1);
  }
});

test('Normal, elite, boss and EX posture thresholds. Correct counters include variable intent damage', () => {
  const actual = new Set();
  for (const mob of data.allMonsters) {
    const ctx = createCombatSession({ state:fresh(), data, mobId:mob.id, floorId:mob.codexFloor || 'B1F', rng:fixed });
    const t = ctx.combat.tactics;
    const threshold = ['수문장', '최종 보스'].includes(mob.tier) ? 100 : mob.tier === '정예' ? 75 : 45;
    actual.add(t.threshold);
    assert.equal(t.threshold, threshold, mob.id);
    assert.ok(['defense', 'magic', 'physical', 'burst'].includes(t.answer), mob.id);
  }
  assert.deepEqual(actual, new Set([45,75,100]));
  const ctx = createCombatSession({state:fresh(), data, mobId:'goblin_raider', rng:fixed});
  const { state, combat } = ctx;
  combat.enemy.pattern = [{type:'poison_detonate', dmg:19, perPoisonDmg:6, label:'기폭'}];
  combat.playerPoison = 3;
  assert.equal(previewEnemyIncomingDamage(state, data, combat).rawDmg, 37);
  useCombatSkill(ctx, 'bolt');
  assert.equal(combat.tactics.posture, 5 + 27);
  assert.equal(previewEnemyIncomingDamage(state, data, combat).rawDmg, Math.round(37 * 0.6));
});
