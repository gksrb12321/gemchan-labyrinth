import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadGameData as loadPartyData, loadLegacyData as loadGameData } from '../src/engine/dataLoader.js';
import {
  LEGACY_SAVE_VERSION as CURRENT_SAVE_VERSION,
  FLOOR_IDS,
  createLegacyState,
  getFloorState,
  isFloorUnlocked,
} from '../src/engine/state.js';
import { clampVitals, getDetailedStatsBreakdown, getEffectiveStats, getEnhanceBonus } from '../src/engine/stats.js';
import {
  APPRAISAL_BUCKETS,
  APPRAISAL_COSTS,
  APPRAISAL_TABLES,
  DISMANTLE_REWARDS,
  MYTHIC_GEAR_POOL,
  appraiseRelic,
  dismantleGear,
  getAppraisalCost,
  getAppraisalDistribution,
  getAppraisalPoolForBucket,
  getRelicCandidates,
  grantUnidentifiedRelic,
  rollAppraisalBucket,
  validateAppraiserPools,
} from '../src/engine/appraiser.js';
import {
  ENHANCE_TABLE,
  INN_BLESSINGS,
  buyInnBlessing,
  buyShopItem,
  clearFracture,
  enhanceGear,
  expandGearSlot,
  getEnhanceQuote,
  getRestCost,
  purifyEngraving,
  restInTown,
  socketEngraving,
  synthesizeMutation,
  unsocketEngraving,
} from '../src/engine/workshop.js';
import { learnSkill, equipSkillToSlot } from '../src/engine/library.js';
import {
  advanceExDepth,
  getFloorExplorationStats,
  getTileChar,
  regenerateFloor,
  resolveFloorTileEvent,
  resolveTileStepIncident,
  returnToTown,
  switchFloor,
} from '../src/engine/dungeon.js';
import {
  checkCombatEnd,
  createCombatSession,
  endPlayerTurn,
  fleeCombat,
} from '../src/engine/combat.js';
import { resolveDungeonEvent } from '../src/engine/events.js';
import { claimAllCodexRewards, claimCodexReward, getMobMilestones } from '../src/engine/codex.js';
import { SAVE_KEY, createSaveManager, migrateSaveState } from '../src/engine/legacySave.js';
import { RARITY_META, getRarityBadgeClass } from '../src/ui/gearSlots.js';
import { renderDungeonView } from '../src/ui/renderDungeon.js';
import { renderTownView } from '../src/ui/renderTown.js';
import { renderWorkshopView } from '../src/ui/renderWorkshop.js';
import { renderAppraiserView } from '../src/ui/renderAppraiser.js';
import { renderCodexView } from '../src/ui/renderCodex.js';
import { renderInventoryView } from '../src/ui/renderInventory.js';
import { returnFromRun } from '../src/engine/nodeRun.js';
import { clearFloor, createTownParty } from './partyFixture.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const data = await loadGameData();

function seqRng(values) {
  let i = 0;
  return () => {
    const v = values[Math.min(i, values.length - 1)];
    i += 1;
    return v;
  };
}

function countingRng(values) {
  let calls = 0;
  const fn = () => {
    const v = values[Math.min(calls, values.length - 1)];
    calls += 1;
    return v;
  };
  return { fn, getCalls: () => calls };
}

function makeMemoryStorage() {
  const map = new Map();
  return {
    map,
    getItem(k) {
      return map.has(k) ? map.get(k) : null;
    },
    setItem(k, v) {
      map.set(k, String(v));
    },
    removeItem(k) {
      map.delete(k);
    },
  };
}

function findTile(layout, ch) {
  for (let y = 0; y < layout.height; y += 1) {
    for (let x = 0; x < layout.width; x += 1) {
      if (layout.map[y][x] === ch) return { x, y };
    }
  }
  return null;
}

test('Stage 6-1 §1: 18 base + 3 mythic rows (10k midpoints), depth 2→3 gate, pre-roll & appraisal RNG counts', () => {
  assert.equal(validateAppraiserPools(data), true);
  assert.deepEqual(MYTHIC_GEAR_POOL, ['staff_zero_point', 'mantle_infinite', 'compass_worldline']);

  // B10F/EX only mythic pool lookup; other floors return empty
  for (const fId of FLOOR_IDS) {
    const pool = getAppraisalPoolForBucket('mythicGear', fId, data);
    if (fId === 'B10F' || fId === 'EX') {
      assert.deepEqual(pool, [...MYTHIC_GEAR_POOL, 'ux_last_bell', 'ux_endless_sea', 'ux_oracle_crown']);
    } else {
      assert.deepEqual(pool, []);
    }
  }

  // 18 base rows over 10,000 midpoints
  for (const [key, expected] of Object.entries(APPRAISAL_TABLES)) {
    const [source, kind] = key.split(':');
    const dist = getAppraisalDistribution(source, kind, 'B10F');
    const counts = Object.fromEntries(APPRAISAL_BUCKETS.map((b) => [b, 0]));
    for (let i = 0; i < 10000; i += 1) {
      counts[rollAppraisalBucket(dist.weights, () => (i + 0.5) / 10000)] += 1;
    }
    assert.deepEqual(counts, expected, `Base row mismatch for ${key}`);
  }

  // 3 mythic special rows over 10,000 midpoints
  const mythicCases = [
    {
      label: 'B10F final boss_omega_bug',
      args: ['final', 'gear', 'B10F', { mobId: 'boss_omega_bug' }],
      expected: { commonGear: 3500, uncommonGear: 5480, rareGear: 700, epicGear: 250, legendaryGear: 50, commonEng: 0, cursedEng: 0, mythicGear: 20 },
    },
    {
      label: 'EX depth 3 guardian ex_eternal_warden',
      args: ['guardian', 'gear', 'EX', { mobId: 'ex_eternal_warden', dropDepth: 3 }],
      expected: { commonGear: 4200, uncommonGear: 4990, rareGear: 600, epicGear: 170, legendaryGear: 30, commonEng: 0, cursedEng: 0, mythicGear: 10 },
    },
    {
      label: 'EX depth 3 elite ex_rift_stalker',
      args: ['elite', 'gear', 'EX', { mobId: 'ex_rift_stalker', dropDepth: 3 }],
      expected: { commonGear: 5500, uncommonGear: 3997, rareGear: 400, epicGear: 90, legendaryGear: 10, commonEng: 0, cursedEng: 0, mythicGear: 3 },
    },
  ];
  for (const mc of mythicCases) {
    const dist = getAppraisalDistribution(...mc.args);
    const counts = Object.fromEntries(APPRAISAL_BUCKETS.map((b) => [b, 0]));
    for (let i = 0; i < 10000; i += 1) {
      counts[rollAppraisalBucket(dist.weights, () => (i + 0.5) / 10000)] += 1;
    }
    assert.deepEqual(counts, mc.expected, `Mythic row mismatch for ${mc.label}`);
  }

  // EX depth 2 → 3 activation & disallowed sources/missing metadata
  assert.equal(getAppraisalDistribution('guardian', 'gear', 'EX', { mobId: 'ex_eternal_warden', dropDepth: 2 }).weights.mythicGear, 0);
  assert.equal(getAppraisalDistribution('elite', 'gear', 'EX', { mobId: 'ex_rift_stalker', dropDepth: 2 }).weights.mythicGear, 0);
  assert.equal(getAppraisalDistribution('guardian', 'gear', 'EX', { mobId: 'ex_eternal_warden', dropDepth: 3 }).weights.mythicGear, 10);
  assert.equal(getAppraisalDistribution('elite', 'gear', 'EX', { mobId: 'ex_rift_stalker', dropDepth: 3 }).weights.mythicGear, 3);
  assert.equal(getAppraisalDistribution('elite', 'gear', 'B10F', { mobId: 'bug_apostle' }).weights.mythicGear, 0);
  assert.equal(getAppraisalDistribution('codex', 'gear', 'B10F', { mobId: 'boss_omega_bug' }).weights.mythicGear, 0);
  assert.equal(getAppraisalDistribution('purple', 'relic_box', 'EX', { mobId: 'ex_eternal_warden', dropDepth: 5 }).weights.mythicGear, 0);
  assert.equal(getAppraisalDistribution('final', 'gear', 'B10F', {}).weights.mythicGear, 0);

  // dropDepth frozen at combat start
  const depthState = createLegacyState(data);
  depthState.b10fCleared = true;
  depthState.exDepth = 2;
  const depthCtx = createCombatSession({ state: depthState, data, mobId: 'ex_eternal_warden', floorId: 'EX', rng: () => 0.99 });
  depthState.exDepth = 4; // mutate after combat begins
  assert.equal(depthCtx.combat.dropDepth, 2);

  // Mythic 349G fail (0 RNG/state change) vs 350G succeed (1 RNG call, 40% original and 60% local gear)
  const ms = createLegacyState(data);
  const mr = grantUnidentifiedRelic(
    ms,
    { kind: 'gear', source: 'final', floorId: 'B10F', label: '오메가 유물', mobId: 'boss_omega_bug' },
    () => 0.999
  );
  assert.equal(mr.rolledRarity, '신화');
  assert.equal(getAppraisalCost(mr), 350);
  assert.equal(mr.itemId, undefined);
  assert.equal(mr.bucket, undefined);

  // Persistence across save/load and returnToTown
  const storage = makeMemoryStorage();
  const sm = createSaveManager({ storage, data });
  ms.inDungeon = true;
  returnToTown(ms, 'appraiser');
  sm.save(ms);
  const reloaded = sm.load().state;
  const mrReloaded = reloaded.unidentifiedRelics.find((r) => r.uid === mr.uid);
  assert.equal(mrReloaded.rolledRarity, '신화');

  reloaded.gold = 349;
  const cr0 = countingRng([0.1]);
  const fail349 = appraiseRelic(reloaded, data, mr.uid, cr0.fn);
  assert.equal(fail349.ok, false);
  assert.equal(fail349.reason, 'insufficient_gold');
  assert.equal(cr0.getCalls(), 0);
  assert.equal(reloaded.gold, 349);
  assert.equal(reloaded.unidentifiedRelics.length, 1);

  reloaded.gold = 350;
  const cr1 = countingRng([0.2]);
  const ok350 = appraiseRelic(reloaded, data, mr.uid, cr1.fn);
  assert.equal(ok350.ok, true);
  assert.equal(cr1.getCalls(), 1, 'normal appraisal uses exactly 1 RNG call');
  assert.equal(ok350.itemId, 'mantle_infinite');
  assert.equal(reloaded.gold, 0);
  const grantedMythic = reloaded.inventoryGear.find((g) => g.id === 'mantle_infinite');
  assert.equal(grantedMythic.enhance, 0);
  assert.equal(grantedMythic.fractured, false);

  // relic_box uses exactly 3 RNG calls (id, shards, catalyst)
  const bs = createLegacyState(data);
  bs.gold = 200;
  const br = grantUnidentifiedRelic(bs, { kind: 'relic_box', source: 'purple', floorId: 'B5F', label: '보라' }, () => 0.6);
  assert.equal(br.rolledRarity, '고급');
  const crBox = countingRng([0.0, 0.5, 0.01]);
  const bRes = appraiseRelic(bs, data, br.uid, crBox.fn);
  assert.equal(bRes.ok, true);
  assert.equal(crBox.getCalls(), 3, 'relic_box appraisal uses exactly 3 RNG calls');
  assert.equal(bRes.gotCatalyst, true);

  // Mixed-bucket candidate weights for purple:relic_box 고급 (B5F 3600:1000 vs B1F 3660:1000)
  const b5Cands = getRelicCandidates({ kind: 'relic_box', source: 'purple', floorId: 'B5F', rolledRarity: '고급' }, data);
  const b1Cands = getRelicCandidates({ kind: 'relic_box', source: 'purple', floorId: 'B1F', rolledRarity: '고급' }, data);
  const sumW = (arr, kind) => arr.filter((c) => c.itemKind === kind).reduce((a, c) => a + c.weight, 0);
  assert.equal(Math.round(sumW(b5Cands, 'gear')), 3600);
  assert.equal(Math.round(sumW(b5Cands, 'engraving')), 1000);
  assert.equal(Math.round(sumW(b1Cands, 'gear')), 3660);
  assert.equal(Math.round(sumW(b1Cands, 'engraving')), 1000);

  // Corrupted v7 relic blocked with 0 RNG / gold / relic mutation
  const cs = createLegacyState(data);
  cs.gold = 500;
  cs.unidentifiedRelics.push(
    { uid: 'bad1', kind: 'gear', source: 'normal', floorId: 'B1F', label: '손상', rolledRarity: '손상' },
    { uid: 'bad2', kind: 'gear', source: 'normal', floorId: 'B1F', label: '위조신화', rolledRarity: '신화' }
  );
  const crBad = countingRng([0.1]);
  const bad1 = appraiseRelic(cs, data, 'bad1', crBad.fn);
  const bad2 = appraiseRelic(cs, data, 'bad2', crBad.fn);
  assert.equal(bad1.ok, false);
  assert.equal(bad1.reason, 'invalid_rarity');
  assert.equal(bad2.ok, false);
  assert.equal(bad2.reason, 'empty_pool');
  assert.equal(crBad.getCalls(), 0);
  assert.equal(cs.gold, 500);
  assert.equal(cs.unidentifiedRelics.length, 2);
});

test('Stage 6-1 §1: 3 Mythic passives, duplicate acc non-stacking passive, rarity labels & no 100% relic wording', async () => {
  const s = createLegacyState(data);
  s.inventoryGear.push(
    { uid: 'mw', id: 'staff_zero_point', extraSlots: 0, enhance: 0, fractured: false, engravings: [] },
    { uid: 'ma', id: 'mantle_infinite', extraSlots: 0, enhance: 0, fractured: false, engravings: [] },
    { uid: 'mc1', id: 'compass_worldline', extraSlots: 0, enhance: 2, fractured: false, engravings: [] },
    { uid: 'mc2', id: 'compass_worldline', extraSlots: 0, enhance: 1, fractured: false, engravings: [] }
  );
  s.equipped = { weapon: 'mw', armor: 'ma', acc1: 'mc1', acc2: 'mc2' };

  const bd = getDetailedStatsBreakdown(s, data);
  assert.equal(bd.final.overclockMultiplier, 2.2);
  // Base + enhance stats stack for both compasses (maxMp: 11+11 = 22 + staff 12)
  assert.equal(bd.gearBonus.maxMp, 12 + 11 + 11);

  const ctx = createCombatSession({ state: s, data, mobId: 'goblin_raider', floorId: 'B1F', rng: () => 0.99 });
  assert.equal(ctx.combat.shield, 32, 'mantle_infinite grants +32 start shield');
  assert.equal(ctx.combat.calcGauge, 25, 'duplicate compass_worldline passive applies +25 only once');

  // Cap at 100 when combined with EX (+25) + capsule (+30) + warmup (+20)
  s.carryCalcGauge = 50;
  s.runBlessing = { id: 'warmup', remaining: 1 };
  const ctxCap = createCombatSession({ state: s, data, mobId: 'ex_rift_stalker', floorId: 'EX', rng: () => 0.99 });
  assert.equal(ctxCap.combat.calcGauge, 100);

  // Rarity labels and reward popup still use the six established tiers.
  assert.deepEqual(Object.keys(RARITY_META), ['일반', '고급', '희귀', '영웅', '전설', '신화']);
  assert.equal(getRarityBadgeClass('신화'), 'r-mythic');
  const rp = await fs.readFile(path.join(ROOT, 'src/ui/rewardPopup.js'), 'utf8');
  assert.ok(rp.includes("mythic: '신화'"));

  // No 100% relic guarantee wording in EX/ambush/dungeon
  const exJson = await fs.readFile(path.join(ROOT, 'data/floors/ex.json'), 'utf8');
  const ambushJson = await fs.readFile(path.join(ROOT, 'data/ambush_mobs.json'), 'utf8');
  assert.ok(!exJson.includes('100%') && !exJson.includes('relicDropChance'));
  assert.ok(!ambushJson.includes('100%'));
});

test('Stage 6-1 §2: 40% economy, Inn rest cost/guards, Inn blessings lifecycle', () => {
  // Combat gold/shards spot checks
  const cases = [
    ['goblin_raider', 'B1F', 9, 4],
    ['boss_gravion', 'B5F', 160, 62],
    ['boss_omega_bug', 'B10F', 480, 180],
  ];
  for (const [mobId, floorId, expG, expS] of cases) {
    const s = createLegacyState(data);
    s.gold = 0;
    s.shards = 0;
    const ctx = createCombatSession({ state: s, data, mobId, floorId, rng: () => 0.99 });
    ctx.combat.enemy.hp = 0;
    checkCombatEnd(ctx);
    assert.equal(s.gold, expG, `${mobId} gold`);
    assert.equal(s.shards, expS, `${mobId} shards`);
  }

  // B1F room gold 3-4 / shards 2-3
  const rs = createLegacyState(data);
  const f1 = getFloorState(rs, 'B1F');
  const plain = findTile(f1.layout, '.');
  rs.gold = 0;
  rs.shards = 0;
  resolveTileStepIncident({ state: rs, data, floorId: 'B1F', x: plain.x, y: plain.y, rng: seqRng([0.1, 0.0]) });
  assert.ok(rs.gold >= 3 && rs.gold <= 4, `B1F room gold ${rs.gold}`);
  delete f1.flags.stepIncidents[`${plain.x},${plain.y}`];
  resolveTileStepIncident({ state: rs, data, floorId: 'B1F', x: plain.x, y: plain.y, rng: seqRng([0.35, 0.0]) });
  assert.ok(rs.shards >= 2 && rs.shards <= 3, `B1F room shards ${rs.shards}`);

  // Event combat bonus gold (32G / 44G)
  const es1 = createLegacyState(data);
  es1.gold = 0;
  const kModal = resolveDungeonEvent({ eventId: 'evt_cursed_knight', state: es1, data, floorState: getFloorState(es1, 'B3F'), tileKey: '1,1', rng: () => 0.99 });
  kModal.choices[0].action().onWin();
  assert.equal(es1.gold, 32);

  const es2 = createLegacyState(data);
  es2.gold = 0;
  const gModal = resolveDungeonEvent({ eventId: 'evt_ghost_researcher', state: es2, data, floorState: getFloorState(es2, 'B6F'), tileKey: '2,2', rng: () => 0.99 });
  gModal.choices[0].action().onWin();
  assert.equal(es2.gold, 44);

  // Codex totals (normal 54/26, warden 80/37)
  const cs = createLegacyState(data);
  cs.gold = 0;
  cs.shards = 0;
  cs.codex.seenMobs.goblin_raider = { encounters: 5, kills: 5 };
  assert.equal(getMobMilestones(data.monstersById.goblin_raider).length, 3);
  claimAllCodexRewards(cs, data, () => 0.1);
  assert.equal(cs.gold, 54);
  assert.equal(cs.shards, 26);

  const ws = createLegacyState(data);
  ws.gold = 0;
  ws.shards = 0;
  ws.codex.seenMobs.mirror_warden = { encounters: 3, kills: 3 };
  claimAllCodexRewards(ws, data, () => 0.1);
  assert.equal(ws.gold, 80);
  assert.equal(ws.shards, 37);

  // All 6 dismantle reward tiers
  assert.deepEqual(DISMANTLE_REWARDS, {
    일반: { gold: 6, shards: 3 },
    고급: { gold: 9, shards: 5 },
    희귀: { gold: 14, shards: 7 },
    영웅: { gold: 28, shards: 14 },
    전설: { gold: 48, shards: 24 },
    신화: { gold: 90, shards: 45 },
  });

  // Appraisal costs
  assert.deepEqual(APPRAISAL_COSTS, {
    일반: 20,
    고급: 35,
    희귀: 60,
    영웅: 110,
    전설: 200,
    신화: 350,
  });

  // Inn rest costs & guards
  const inn = createLegacyState(data);
  assert.equal(getRestCost(inn), 0);
  inn.b1fCleared = true;
  assert.equal(getRestCost(inn), 3);
  inn.b2fCleared = inn.b3fCleared = inn.b4fCleared = inn.b5fCleared = inn.b6fCleared = inn.b7fCleared = inn.b8fCleared = inn.b9fCleared = true;
  assert.equal(getRestCost(inn), 27);
  inn.b10fCleared = true;
  assert.equal(getRestCost(inn), 30);

  // Already full -> no charge
  inn.gold = 50;
  inn.winStreak = 4;
  clampVitals(inn, data);
  const fullSt = getEffectiveStats(inn, data);
  inn.hp = fullSt.maxHp;
  inn.mp = fullSt.maxMp;
  const fullRes = restInTown(inn, data);
  assert.equal(fullRes.ok, false);
  assert.equal(fullRes.reason, 'already_full');
  assert.equal(inn.gold, 50);
  assert.equal(inn.winStreak, 4);

  // Insufficient gold -> no charge
  inn.hp = 10;
  inn.gold = 29;
  const brokeRes = restInTown(inn, data);
  assert.equal(brokeRes.ok, false);
  assert.equal(brokeRes.reason, 'insufficient_gold');
  assert.equal(inn.gold, 29);

  // Success charges 30G, restores HP/MP, resets winStreak
  inn.gold = 50;
  const restOk = restInTown(inn, data);
  assert.equal(restOk.ok, true);
  assert.equal(inn.gold, 20);
  assert.equal(inn.hp, fullSt.maxHp);
  assert.equal(inn.mp, fullSt.maxMp);
  assert.equal(inn.winStreak, 0);

  // Inn blessings: single booking, transfer on switchFloor, 3 uses including flee, cleared on returnToTown
  assert.equal(INN_BLESSINGS.meal.cost, 35);
  assert.equal(INN_BLESSINGS.warmup.cost, 40);
  inn.gold = 100;
  assert.equal(buyInnBlessing(inn, 'meal').ok, true);
  assert.equal(inn.gold, 65);
  assert.equal(buyInnBlessing(inn, 'warmup').ok, false, 'duplicate blessing blocked');
  assert.equal(inn.gold, 65);
  assert.equal(switchFloor(inn, 'B1F').ok, true);
  assert.equal(inn.pendingBlessing, null);
  assert.deepEqual(inn.runBlessing, { id: 'meal', remaining: 3 });

  const c1 = createCombatSession({ state: inn, data, mobId: 'goblin_raider', floorId: 'B1F', rng: () => 0.99 });
  assert.equal(c1.combat.shield, 18);
  assert.equal(inn.runBlessing.remaining, 2);
  fleeCombat(c1); // fleeing still consumed 1 charge
  assert.equal(inn.runBlessing.remaining, 2);
  returnToTown(inn, 'hub');
  assert.equal(inn.runBlessing, null);
});

test('Stage 6-1 §3: Enhancement +5/+10 cumulative costs, roll boundaries, stabilizer, fracture, and shop validation', () => {
  const s = createLegacyState(data);
  s.gold = 5000;
  s.shards = 2000;
  s.catalysts = 10;
  for (const mKey of Object.keys(s.materials)) s.materials[mKey] = 5;

  // +1..+5 cumulative = 520G / 325◆ / 0 cat, 0 RNG calls
  const wUid = s.equipped.weapon;
  const zeroRng = countingRng([0.99]);
  for (let i = 0; i < 5; i += 1) {
    const r = enhanceGear(s, data, wUid, { expectedLevel: i }, zeroRng.fn);
    assert.equal(r.ok, true);
    assert.equal(r.outcome, 'success');
  }
  assert.equal(zeroRng.getCalls(), 0, '+1..+5 must make zero RNG calls');
  assert.equal(5000 - s.gold, 520);
  assert.equal(2000 - s.shards, 325);
  assert.equal(10 - s.catalysts, 0);

  s.stones = 10;
  for (let i = 5; i < 10; i += 1) {
    const r = enhanceGear(s, data, wUid, { expectedLevel: i }, () => 0.0);
    assert.equal(r.ok, true);
    assert.equal(r.outcome, 'success');
  }
  assert.equal(5000 - s.gold, 1036);
  assert.equal(2000 - s.shards, 685);
  assert.equal(10 - s.catalysts, 0);
  assert.deepEqual(getEnhanceBonus({stats:{atk:18,calc:4}},10), { maxHp: 0, maxMp: 0, atk: 13, calc: 3, agi: 0, def: 0 });
  assert.deepEqual(getEnhanceBonus({stats:{maxHp:43,def:10}},10), { maxHp: 30, maxMp: 0, atk: 0, calc: 0, agi: 0, def: 7 });
  assert.deepEqual(getEnhanceBonus({stats:{maxMp:14,calc:3,agi:4}},10), { maxHp: 0, maxMp: 10, atk: 0, calc: 2, agi: 3, def: 0 });

  // No free-heal on armor enhance raising maxHp
  s.hp = 20;
  const aUid = s.equipped.armor;
  const hpBefore = s.hp;
  const aRes = enhanceGear(s, data, aUid, { expectedLevel: 0 });
  assert.equal(aRes.ok, true);
  assert.equal(s.hp, hpBefore, 'maxHp increase must not free-heal current HP');

  // expectedLevel mismatch = zero cost / zero RNG
  const goldSnap = s.gold;
  const mm = enhanceGear(s, data, aUid, { expectedLevel: 0 }, zeroRng.fn);
  assert.equal(mm.ok, false);
  assert.equal(mm.reason, 'level_mismatch');
  assert.equal(s.gold, goldSnap);
  assert.equal(zeroRng.getCalls(), 0);

  // +10 boundaries: success at <45%, then fracture at <30% conditional on failure
  const setupNine = (stabilizers = 0) => {
    const st = createLegacyState(data);
    st.gold = 2000;
    st.shards = 1000;
    st.catalysts = 5;
    st.stabilizers = stabilizers;
    st.suppressants = 2;
    for (const mKey of Object.keys(st.materials)) st.materials[mKey] = 2;
    st.inventoryGear[0].enhance = 9;
    return st;
  };

  const b1 = setupNine(0);
  assert.equal(enhanceGear(b1, data, b1.equipped.weapon, { expectedLevel: 9 }, () => 0.4499).outcome, 'success');
  assert.equal(b1.inventoryGear[0].enhance, 10);

  const b2 = setupNine(0);
  assert.equal(enhanceGear(b2, data, b2.equipped.weapon, { expectedLevel: 9 }, seqRng([0.45,0.30])).outcome, 'failure');
  assert.equal(b2.inventoryGear[0].enhance, 9);

  const b3 = setupNine(0);
  assert.equal(enhanceGear(b3, data, b3.equipped.weapon, { expectedLevel: 9 }, seqRng([0.99,0.31])).outcome, 'failure');
  assert.equal(b3.inventoryGear[0].enhance, 9);

  // Stabilizer is consumed by a prevented fracture
  const b4 = setupNine(1);
  const pRes = enhanceGear(b4, data, b4.equipped.weapon, { expectedLevel: 9, useStabilizer: true }, seqRng([0.70,0.2999]));
  assert.equal(pRes.outcome, 'protected');
  assert.equal(b4.inventoryGear[0].enhance, 9);
  assert.equal(b4.stabilizers, 0);

  const b5 = setupNine(1);
  const defBefore = getEffectiveStats(b5, data).def;
  const fRes = enhanceGear(b5, data, b5.equipped.weapon, { expectedLevel: 9, useStabilizer: false }, seqRng([0.70,0.2999]));
  assert.equal(fRes.outcome, 'fracture');
  assert.equal(b5.inventoryGear[0].enhance, 9);
  assert.equal(b5.inventoryGear[0].fractured, true);
  assert.equal(b5.stabilizers, 1, 'unused stabilizer stays in inventory');
  assert.equal(getEffectiveStats(b5, data).def, defBefore - 3, 'fractured gear applies DEF -3');

  // Fractured blocks re-enhance; clearFracture repairs it and restores DEF
  const blocked = enhanceGear(b5, data, b5.equipped.weapon, { expectedLevel: 9 }, () => 0.0);
  assert.equal(blocked.ok, false);
  assert.equal(blocked.reason, 'fractured');
  const rep = clearFracture(b5, data, b5.equipped.weapon);
  assert.equal(rep.ok, true);
  assert.equal(b5.suppressants, 1);
  assert.equal(b5.inventoryGear[0].fractured, false);
  assert.equal(getEffectiveStats(b5, data).def, defBefore);

  assert.equal(ENHANCE_TABLE[6].stones,1);
  assert.equal(b5.inventoryGear[0].stability,5);

  // Shop kind validation before payment + buy stabilizer/suppressant
  const sh = createLegacyState(data);
  sh.gold = 500;
  const badData = { ...data, shopById: { ...data.shopById, bad_item: { id: 'bad_item', kind: 'bogus', cost: 50, currency: 'gold' } } };
  const badBuy = buyShopItem(sh, badData, 'bad_item');
  assert.equal(badBuy.ok, false);
  assert.equal(badBuy.reason, 'invalid_kind');
  assert.equal(sh.gold, 500, 'invalid_kind must not deduct gold');
  assert.equal(buyShopItem(sh, data, 'shop_stabilizer').ok, true);
  assert.equal(buyShopItem(sh, data, 'shop_suppressant').ok, true);
  assert.equal(sh.stabilizers, 1);
  assert.equal(sh.suppressants, 1);
  assert.equal(sh.gold, 500 - 80 - 45);
});

test('Stage 6-1 §4: Floor unlocks, inDungeon guards, boss rematch, EX depth, seeds & inactive exploration stats', () => {
  const s = createLegacyState(data, { seedB1F: 777, seedB2F: 888 });
  const sDup = createLegacyState(data, { seedB1F: 777, seedB2F: 888 });
  assert.equal(s.seedMode, 'fixed');
  assert.equal(s.inDungeon, false);
  assert.equal(s.view, 'town');
  assert.equal(s.tab, 'town');
  assert.deepEqual(s.floorStates.B1F.layout.map, sDup.floorStates.B1F.layout.map);

  // Random mode invokes crypto.getRandomValues
  let rngCalls = 0;
  const origCrypto = globalThis.crypto;
  const mockCrypto = {
    getRandomValues(arr) {
      rngCalls += 1;
      arr[0] = 1000 + rngCalls;
      return arr;
    },
  };
  Object.defineProperty(globalThis, 'crypto', { value: mockCrypto, configurable: true });
  try {
    const rndState = createLegacyState(data);
    assert.equal(rndState.seedMode, 'random');
    assert.equal(rngCalls, 11, '11 floors each draw a seed from crypto.getRandomValues');
  } finally {
    Object.defineProperty(globalThis, 'crypto', { value: origCrypto, configurable: true });
  }

  // Locked floors blocked
  assert.equal(isFloorUnlocked(s, 'B1F'), true);
  assert.equal(isFloorUnlocked(s, 'B2F'), false);
  assert.equal(isFloorUnlocked(s, 'EX'), false);
  assert.equal(isFloorUnlocked(s, 'INVALID'), false);
  assert.equal(switchFloor(s, 'B2F').reason, 'floor_locked');
  assert.equal(switchFloor(s, 'EX').reason, 'floor_locked');
  assert.equal(s.inDungeon, false);

  // Inactive floor exploration returns 0%
  assert.equal(getFloorExplorationStats(s, 'B1F').pct, 0);

  // Enter B1F -> block mid-dungeon floor switch & all town-only ops
  assert.equal(switchFloor(s, 'B1F').ok, true);
  assert.equal(s.inDungeon, true);
  assert.equal(switchFloor(s, 'B1F').reason, 'already_in_dungeon');
  assert.equal(regenerateFloor(s, 'B1F').reason, 'in_dungeon');
  assert.equal(restInTown(s, data).reason, 'in_dungeon');
  assert.equal(buyInnBlessing(s, 'meal').reason, 'in_dungeon');
  assert.equal(buyShopItem(s, data, 'shop_potion').reason, 'in_dungeon');
  assert.equal(enhanceGear(s, data, s.equipped.weapon).reason, 'in_dungeon');
  assert.equal(clearFracture(s, data, s.equipped.weapon).reason, 'in_dungeon');
  assert.equal(expandGearSlot(s, data, s.equipped.weapon).reason, 'in_dungeon');
  assert.equal(socketEngraving(s, data, s.equipped.weapon, 'e1').reason, 'in_dungeon');
  assert.equal(unsocketEngraving(s, data, s.equipped.weapon, 'e1').reason, 'in_dungeon');
  assert.equal(purifyEngraving(s, data, 'e1').reason, 'in_dungeon');
  assert.equal(synthesizeMutation(s, data, 0).reason, 'in_dungeon');
  assert.equal(appraiseRelic(s, data, 'r1').reason, 'in_dungeon');
  assert.equal(dismantleGear(s, data, 'g1').reason, 'in_dungeon');
  assert.equal(claimCodexReward(s, data, 'goblin_raider', 0).reason, 'in_dungeon');
  assert.equal(claimAllCodexRewards(s, data).reason, 'in_dungeon');
  assert.equal(learnSkill(s, data, 'venom_needle').reason, 'in_dungeon');
  assert.equal(equipSkillToSlot(s, data, 0, 'focus_pulse').reason, 'in_dungeon');

  // Boss rematch respawns B and prevents duplicate catalyst
  const f1 = getFloorState(s, 'B1F');
  const bPos = findTile(f1.layout, 'B');
  const bModal1 = resolveFloorTileEvent({ state: s, data, floorId: 'B1F', tile: 'B', x: bPos.x, y: bPos.y });
  bModal1.choices[0].action().onWin();
  assert.equal(s.b1fCleared, true);
  assert.equal(s.catalysts, 1);
  assert.equal(getTileChar(s, f1.layout, bPos.x, bPos.y), '.', 'boss tile clears after kill');

  // Calling onWin twice in same run doesn't duplicate catalyst
  bModal1.choices[0].action().onWin();
  assert.equal(s.catalysts, 1);

  // Return to town resets floor & sets needsReroll, preserves unlocks; re-entry spawns fresh B without 2nd catalyst
  s.runBlessing = { id: 'meal', remaining: 2 };
  s.stepFeed.push({ floorId: 'B1F', x: 0, y: 0, kind: 'loot', icon: '🪙', text: 'test' });
  const runStats = getFloorExplorationStats(s, 'B1F');
  returnToTown(s, 'hub');
  assert.equal(s.inDungeon, false);
  assert.equal(s.runBlessing, null);
  assert.equal(s.stepFeed.length, 0);
  assert.equal(s.b1fCleared, true);
  assert.equal(s.floorStates.B1F.needsReroll, true);
  assert.equal(getFloorExplorationStats(s, 'B1F').pct, 0, 'the live map resets');
  assert.deepEqual(s.codex.floorExploration.B1F, runStats, 'the codex retains the expedition record');

  assert.equal(switchFloor(s, 'B1F').ok, true);
  const f1New = getFloorState(s, 'B1F');
  assert.equal(f1New.needsReroll, false);
  assert.equal(f1New.flags.bossDead, false);
  const bPos2 = findTile(f1New.layout, 'B');
  assert.equal(getTileChar(s, f1New.layout, bPos2.x, bPos2.y), 'B');
  const bModal2 = resolveFloorTileEvent({ state: s, data, floorId: 'B1F', tile: 'B', x: bPos2.x, y: bPos2.y });
  bModal2.choices[0].action().onWin();
  assert.equal(s.catalysts, 1, 'rematch must not grant duplicate catalyst');

  // EX advanceExDepth keeps remaining runBlessing
  returnToTown(s, 'hub');
  s.b10fCleared = true;
  s.pendingBlessing = 'meal';
  assert.equal(switchFloor(s, 'EX').ok, true);
  assert.equal(advanceExDepth(s).reason, 'boss_alive');
  s.floorStates.EX.flags.bossDead = true;
  assert.equal(advanceExDepth(s).ok, true);
  assert.equal(s.exDepth, 2);
  assert.deepEqual(s.runBlessing, { id: 'meal', remaining: 3 });
});

test('Stage 6-1 §5: Save v6→v9 migration, deterministic FNV-1a relic roll, uncapped gear, auto-save & UI smoke checks', async () => {
  const baseV6 = createLegacyState(data, { seedB1F: 101, seedB2F: 202 });
  const rawV6 = {
    ...baseV6,
    saveVersion: 6,
    view: 'dungeon',
    tab: 'dungeon',
    currentFloor: 'B2F',
    b1fCleared: true,
    endingCleared: true,
    inventoryGear: [
      { uid: 'g_bad', id: 'staff_novice', enhance: 99, fractured: 1 },
      { uid: 'g_neg', id: 'robe_academy', enhance: -5 },
    ],
    unidentifiedRelics: [
      { uid: 'r_leg', kind: 'gear', source: 'final', floorId: 'B10F', label: '신화 보따리' },
    ],
  };
  // Mark B1F progressed so non-active floor gets needsReroll=true
  rawV6.floorStates.B1F.flags.roomsEntered = { '0,0': true, '1,0': true };
  rawV6.floorStates.B1F.flags.bossDead = false;
  const rawSnapshot = structuredClone(rawV6);

  const m1 = migrateSaveState(rawV6, data);
  const m2 = migrateSaveState(rawV6, data);
  assert.deepEqual(rawV6, rawSnapshot, 'migrateSaveState must not mutate caller raw object');
  assert.equal(m1.saveVersion, CURRENT_SAVE_VERSION);
  assert.equal(m1.seedMode, 'random');
  assert.equal(m1.inDungeon, true, 'unlocked active dungeon floor continues');
  assert.equal(m1.b10fCleared, true, 'endingCleared backfills b10fCleared');
  assert.equal(m1.floorStates.B1F.flags.bossDead, true, 'cleared floor backfills bossDead');
  assert.equal(m1.floorStates.B1F.needsReroll, true, 'inactive progressed floor marked needsReroll');
  assert.equal(m1.floorStates.B2F.needsReroll, false, 'active floor stays intact');
  assert.equal(m1.inventoryGear[0].enhance, 99, 'enhance above +10 survives even without an engravings array');
  assert.equal(m1.inventoryGear[0].fractured, true);
  assert.equal(m1.inventoryGear[1].enhance, 0, 'negative enhance clamped to 0');
  assert.equal(m1.inventoryGear[1].fractured, false);
  assert.equal(m1.unidentifiedRelics[0].rolledRarity, m2.unidentifiedRelics[0].rolledRarity, 'FNV-1a relic roll deterministic');
  assert.notEqual(m1.unidentifiedRelics[0].rolledRarity, '신화', 'v<=6 migration must not retroactively roll mythic');

  // Auto-save v9 on legacy load
  const storage = makeMemoryStorage();
  storage.setItem('gemchan_labyrinth_save_v6', JSON.stringify(rawV6));
  const sm = createSaveManager({ storage, data });
  const loaded = sm.load();
  assert.equal(loaded.ok, true);
  assert.ok(storage.getItem(SAVE_KEY), 'loading legacy v6 save must immediately persist v9');

  // UI smoke checks
  const container = { innerHTML: '' };
  const partyData = await loadPartyData();
  const uiState = createTownParty(partyData, { seedB1F: 100 });
  renderDungeonView(container, uiState, partyData);
  assert.ok(container.innerHTML.includes('id="floor-select-screen"'));
  assert.ok(container.innerHTML.includes('B2F'));
  assert.ok(container.innerHTML.includes('disabled'));

  clearFloor(uiState, partyData);
  renderDungeonView(container, uiState, partyData);
  assert.ok(!container.innerHTML.includes('floor-select-screen'));
  assert.match(container.innerHTML, /data-action="run-descend" data-floor="B2F"/);
  assert.ok(container.innerHTML.includes('도시로 귀환'));

  assert.equal(returnFromRun(uiState, partyData).ok, true);
  Object.assign(uiState, { townFacility: 'hub', stabilizers: 0, suppressants: 0, catalysts: 0 });
  uiState.unidentifiedRelics.push({ uid: 'rc', kind: 'gear', source: 'normal', floorId: 'B1F', label: '손상유물', rolledRarity: '손상' });
  uiState.inventoryGear[0].enhance = 3;
  uiState.inventoryGear[0].fractured = true;
  renderTownView(container, uiState, partyData);
  assert.ok(container.innerHTML.includes('buy-blessing'));
  assert.match(container.innerHTML, /id="fac-workshop"/);
  assert.doesNotMatch(container.innerHTML, /id="ws-menu-/);
  uiState.townFacility = 'workshop';
  renderTownView(container, uiState, partyData);
  assert.match(container.innerHTML, /data-action="facility-sub" data-sub="engrave"/);
  assert.match(container.innerHTML, /data-action="clear-fracture"/);
  assert.doesNotMatch(container.innerHTML, /data-action="expand-slot"/);
  uiState.workshopSubView = 'expand';
  renderWorkshopView(container, uiState, partyData);
  assert.match(container.innerHTML, /data-action="expand-slot"/);
  assert.match(container.innerHTML, />각인 슬롯 \+1</);
  renderAppraiserView(container, uiState, partyData);
  assert.ok(container.innerHTML.includes('감정 불가'));
  renderCodexView(container, uiState, partyData);
  assert.ok(container.innerHTML.includes('B2F 수문장 격파 필요'));
  uiState.inventoryTab = 'consumables';
  uiState.stabilizers = 1;
  uiState.suppressants = 1;
  renderInventoryView(container, uiState, partyData);
  assert.ok(container.innerHTML.includes('강화 안정제'));
  assert.ok(container.innerHTML.includes('과부하 억제제'));
});
