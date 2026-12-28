import test from 'node:test';
import assert from 'node:assert/strict';

import { loadGameData } from '../src/engine/dataLoader.js';
import {
  createLegacyState,
  getActiveCurseCount,
  getFloorState,
  getSealedCurseUid,
  isActiveCurse,
  isCommonEngraving,
} from '../src/engine/state.js';
import { getDetailedStatsBreakdown, getEffectiveStats } from '../src/engine/stats.js';
import {
  APPRAISAL_BUCKETS,
  APPRAISAL_TABLES,
  COMMON_ENGRAVING_POOL,
  COMMON_GEAR_POOL,
  DISMANTLE_REWARDS,
  LOOT_FLOOR_ORDER,
  PRIMARY_DROP_TABLES,
  UNCOMMON_GEAR_POOL,
  appraiseRelic,
  dismantleGear,
  getAppraisalDistribution,
  getAppraisalPoolForBucket,
  getPrimaryDropDistribution,
  getRelicEyeMultiplier,
  grantUnidentifiedRelic,
  rollAppraisalBucket,
  rollPrimaryRelicDrop,
  validateAppraiserPools,
} from '../src/engine/appraiser.js';
import {
  checkCombatEnd,
  createCombatSession,
  useCombatSkill,
} from '../src/engine/combat.js';
import { progressEngraving } from '../src/engine/engravingHooks.js';
import { resolveFloorTileEvent, resolveTileStepIncident } from '../src/engine/dungeon.js';
import { resolveDungeonEvent } from '../src/engine/events.js';
import {
  claimAllCodexRewards,
  claimCodexReward,
  getClaimableCodexRewards,
  getCodexMasteryBonus,
} from '../src/engine/codex.js';
import { purifyEngraving, socketEngraving, synthesizeMutation } from '../src/engine/workshop.js';
import { RARITY_BADGE_CLASS, getRarityBadgeClass } from '../src/ui/gearSlots.js';

const data = await loadGameData();

function seqRng(values) {
  let i = 0;
  return () => {
    const v = values[Math.min(i, values.length - 1)];
    i += 1;
    return v;
  };
}

test('C1: 10,000-slot exhaustive primary & appraisal tables, boundary rolls, relic_eye cap, and zero-loss failures', () => {
  // 1. Primary drop tables: exact cell counts for all 8 sources over 10,000 midpoints
  for (const [source, expected] of Object.entries(PRIMARY_DROP_TABLES)) {
    const counts = { gear: 0, engraving: 0, relic_box: 0, none: 0 };
    for (let i = 0; i < 10000; i += 1) {
      const mid = (i + 0.5) / 10000;
      const res = rollPrimaryRelicDrop(source, { rng: () => mid, relicEyeMult: 1.0 });
      counts[res || 'none'] += 1;
    }
    assert.deepEqual(counts, expected, `Primary table mismatch for ${source}`);
  }

  // Exact boundaries for normal (400 / 400 / 0 / 9200)
  assert.equal(rollPrimaryRelicDrop('normal', { rng: () => 0.0399 }), 'gear');
  assert.equal(rollPrimaryRelicDrop('normal', { rng: () => 0.04 }), 'engraving');
  assert.equal(rollPrimaryRelicDrop('normal', { rng: () => 0.0799 }), 'engraving');
  assert.equal(rollPrimaryRelicDrop('normal', { rng: () => 0.08 }), null);

  // relic_eye relative multipliers: normal active (5.6% / 5% cap), elite active (25.2% / 8.4%), non-stacking, non-combat unaffected
  assert.deepEqual(getPrimaryDropDistribution('normal', { relicEyeMult: 1.4 }), {
    gear: 560,
    engraving: 500,
    relic_box: 0,
    none: 8940,
  });
  assert.deepEqual(getPrimaryDropDistribution('ambush', { relicEyeMult: 1.4 }), {
    gear: 1400,
    engraving: 500,
    relic_box: 0,
    none: 8100,
  });
  assert.deepEqual(getPrimaryDropDistribution('elite', { relicEyeMult: 1.4 }), {
    gear: 2520,
    engraving: 840,
    relic_box: 0,
    none: 6640,
  });
  assert.deepEqual(getPrimaryDropDistribution('purple', { relicEyeMult: 1.4 }), {
    gear: 0,
    engraving: 0,
    relic_box: 10000,
    none: 0,
  });
  assert.deepEqual(getPrimaryDropDistribution('chest', { relicEyeMult: 1.4 }), {
    gear: 800,
    engraving: 200,
    relic_box: 0,
    none: 9000,
  });
  assert.deepEqual(getPrimaryDropDistribution('event', { relicEyeMult: 1.4 }), {
    gear: 0,
    engraving: 1000,
    relic_box: 0,
    none: 9000,
  });

  // Duplicate relic_eye does not multiply twice; purified gives 1.2x
  const reState = createLegacyState(data);
  reState.inventoryGear[0].engravings.push(
    { uid: 're_a', id: 'relic_eye', state: 'active', progress: 0 },
    { uid: 're_b', id: 'relic_eye', state: 'active', progress: 0 }
  );
  assert.equal(getRelicEyeMultiplier(reState), 1.4);
  reState.inventoryGear[0].engravings.forEach((e) => {
    e.state = 'purified';
  });
  assert.equal(getRelicEyeMultiplier(reState), 1.2);

  // noRelicDrop flag & unregistered tier warn + 0 drop (no boss promotion)
  const noDropState = createLegacyState(data);
  const noDropCtx = createCombatSession({
    state: noDropState,
    data,
    mobId: 'goblin_raider',
    floorId: 'B1F',
    rng: () => 0.0,
  });
  noDropCtx.combat.enemy.noRelicDrop = true;
  noDropCtx.combat.enemy.hp = 0;
  checkCombatEnd(noDropCtx);
  assert.equal(noDropState.unidentifiedRelics.length, 0, 'noRelicDrop forces 0 relics');

  const warnState = createLegacyState(data);
  const warnCtx = createCombatSession({
    state: warnState,
    data,
    mobId: 'goblin_raider',
    floorId: 'B1F',
    rng: () => 0.0,
  });
  warnCtx.combat.enemy.tier = '미등록등급';
  warnCtx.combat.enemy.hp = 0;
  const origWarn = console.warn;
  let warned = false;
  console.warn = () => {
    warned = true;
  };
  try {
    checkCombatEnd(warnCtx);
  } finally {
    console.warn = origWarn;
  }
  assert.equal(warned, true, 'unregistered tier logs warning');
  assert.equal(warnState.unidentifiedRelics.length, 0, 'unregistered tier drops 0 relics');

  // gremlin_thief separate catalyst drop gets relic_eye relative multiplier (0.45 * 1.4 = 0.63)
  const gState = createLegacyState(data);
  gState.inventoryGear[0].engravings.push({ uid: 're_g', id: 'relic_eye', state: 'active', progress: 0 });
  const gCtx = createCombatSession({
    state: gState,
    data,
    mobId: 'gremlin_thief',
    floorId: 'B2F',
    rng: () => 0.55,
  });
  gCtx.combat.enemy.hp = 0;
  checkCombatEnd(gCtx);
  assert.equal(gState.catalysts, 1, '0.55 < 0.45 * 1.4 (0.63) drops catalyst');

  // 2. Secondary appraisal tables: all 18 rows exact over 10,000 midpoints (at B10F where all tiers unlocked)
  for (const [key, expectedWeights] of Object.entries(APPRAISAL_TABLES)) {
    const [source, kind] = key.split(':');
    const dist = getAppraisalDistribution(source, kind, 'B10F');
    assert.deepEqual(dist.weights, expectedWeights, `Weights mismatch for ${key} at B10F`);
    const counts = Object.fromEntries(APPRAISAL_BUCKETS.map((b) => [b, 0]));
    for (let i = 0; i < 10000; i += 1) {
      const bucket = rollAppraisalBucket(dist.weights, () => (i + 0.5) / 10000);
      counts[bucket] += 1;
    }
    assert.deepEqual(counts, expectedWeights, `10k-slot counts mismatch for ${key}`);
  }

  // Floor lock fold-down: B1F elite gear -> 5500 / 4100 / 400 / 0 / 0 / 0; B4F -> 5500 / 4010 / 400 / 90 / 0 / 0
  const b1Elite = getAppraisalDistribution('elite', 'gear', 'B1F').weights;
  assert.deepEqual(b1Elite, {
    commonGear: 5500,
    uncommonGear: 4100,
    rareGear: 400,
    epicGear: 0,
    legendaryGear: 0,
    commonEng: 0,
    cursedEng: 0,
    mythicGear: 0,
  });
  const b4Elite = getAppraisalDistribution('elite', 'gear', 'B4F').weights;
  assert.deepEqual(b4Elite, {
    commonGear: 5500,
    uncommonGear: 4010,
    rareGear: 400,
    epicGear: 90,
    legendaryGear: 0,
    commonEng: 0,
    cursedEng: 0,
    mythicGear: 0,
  });

  // purple relic_box independent 5% catalyst roll (500 / 10,000) using 3 RNG calls (id, shards, catalyst)
  let catHits = 0;
  const rbState = createLegacyState(data);
  for (let i = 0; i < 10000; i += 1) {
    rbState.gold = 100;
    rbState.shards = 0;
    rbState.catalysts = 0;
    rbState.inventoryGear.length = 2;
    rbState.engravingsBag.length = 2;
    rbState.unidentifiedRelics.length = 0;
    rbState.unidentifiedRelics.push({
      uid: 'rb',
      kind: 'relic_box',
      source: 'purple',
      floorId: 'B5F',
      label: '보따리',
      rolledRarity: '일반',
    });
    const res = appraiseRelic(rbState, data, 'rb', seqRng([0.0, 0.0, (i + 0.5) / 10000]));
    assert.equal(res.ok, true);
    assert.equal(res.rewardType, 'relic_box');
    assert.equal(res.itemKind, 'gear');
    if (res.gotCatalyst) catHits += 1;
  }
  assert.equal(catHits, 500, 'relic_box catalyst chance must be exactly 5% (500/10,000)');

  // 3. Failure paths incur zero resource/state loss
  // (a) insufficient_gold (일반 costs 20G -> 19G fails)
  const f1 = createLegacyState(data);
  f1.gold = 19;
  f1.unidentifiedRelics.push({ uid: 'r1', kind: 'gear', source: 'normal', floorId: 'B1F', label: 'x', rolledRarity: '일반' });
  const snap1 = structuredClone({
    gold: f1.gold,
    shards: f1.shards,
    catalysts: f1.catalysts,
    uidSeq: f1.uidSeq,
    relics: f1.unidentifiedRelics,
    inv: f1.inventoryGear,
    bag: f1.engravingsBag,
  });
  let rngCalled = false;
  const rGold = appraiseRelic(f1, data, 'r1', () => {
    rngCalled = true;
    return 0;
  });
  assert.equal(rGold.ok, false);
  assert.equal(rGold.reason, 'insufficient_gold');
  assert.equal(rngCalled, false);
  assert.deepEqual(
    {
      gold: f1.gold,
      shards: f1.shards,
      catalysts: f1.catalysts,
      uidSeq: f1.uidSeq,
      relics: f1.unidentifiedRelics,
      inv: f1.inventoryGear,
      bag: f1.engravingsBag,
    },
    snap1
  );

  // (b) invalid_kind
  const f2 = createLegacyState(data);
  f2.gold = 100;
  f2.unidentifiedRelics.push({ uid: 'r2', kind: 'unknown_kind', source: 'normal', floorId: 'B1F', label: 'x', rolledRarity: '일반' });
  const rKind = appraiseRelic(f2, data, 'r2', () => {
    rngCalled = true;
    return 0;
  });
  assert.equal(rKind.ok, false);
  assert.equal(rKind.reason, 'invalid_kind');
  assert.equal(rngCalled, false);
  assert.equal(f2.gold, 100);
  assert.equal(f2.unidentifiedRelics.length, 1);

  // (c) empty_pool
  const f3 = createLegacyState(data);
  f3.gold = 100;
  f3.unidentifiedRelics.push({ uid: 'r3', kind: 'gear', source: 'normal', floorId: 'B1F', label: 'x', rolledRarity: '일반' });
  const emptyData = { ...data, gearsById: {} };
  const rEmpty = appraiseRelic(f3, emptyData, 'r3', () => 0.1);
  assert.equal(rEmpty.ok, false);
  assert.equal(rEmpty.reason, 'empty_pool');
  assert.equal(f3.gold, 100);
  assert.equal(f3.unidentifiedRelics.length, 1);
  assert.equal(f3.inventoryGear.length, 2);
  assert.equal(f3.uidSeq, 20);
});

test('C2: pool integrity, floor locks, starter/mutation exclusion, legacy fallback, and clean common text', () => {
  assert.equal(validateAppraiserPools(data), true);
  assert.throws(() => validateAppraiserPools({ ...data, gearsById: { ...data.gearsById, staff_oak: undefined } }));

  // Pool exact sizes & exclusion of starter gears and mutations
  assert.equal(COMMON_GEAR_POOL.length, 12);
  assert.equal(UNCOMMON_GEAR_POOL.length, 12);
  assert.equal(COMMON_ENGRAVING_POOL.length, 12);
  assert.ok(!COMMON_GEAR_POOL.includes('staff_novice'));
  assert.ok(!COMMON_GEAR_POOL.includes('robe_academy'));

  // Low-tier sources never grant rare+ gear or cursed engravings on any floor
  for (const floorId of LOOT_FLOOR_ORDER) {
    for (const src of ['normal', 'ambush', 'chest', 'codex']) {
      const gWeights = getAppraisalDistribution(src, 'gear', floorId).weights;
      assert.equal(gWeights.rareGear + gWeights.epicGear + gWeights.legendaryGear, 0);
      assert.equal(gWeights.cursedEng, 0);
    }
    for (const src of ['normal', 'ambush', 'chest']) {
      const eWeights = getAppraisalDistribution(src, 'engraving', floorId).weights;
      assert.equal(eWeights.cursedEng, 0);
    }
    const pWeights = getAppraisalDistribution('purple', 'relic_box', floorId).weights;
    assert.equal(pWeights.cursedEng, 0, 'purple relic_box never yields cursed engravings');
  }

  // Floor lock verification
  assert.equal(getAppraisalPoolForBucket('epicGear', 'B1F', data).length, 0);
  assert.equal(getAppraisalPoolForBucket('legendaryGear', 'B1F', data).length, 0);
  assert.equal(getAppraisalPoolForBucket('legendaryGear', 'B4F', data).length, 0);
  assert.deepEqual(getAppraisalPoolForBucket('legendaryGear', 'B5F', data), ['staff_hourglass']);
  const b10Leg = getAppraisalPoolForBucket('legendaryGear', 'B10F', data);
  const exLeg = getAppraisalPoolForBucket('legendaryGear', 'EX', data);
  const legacyLeg = getAppraisalPoolForBucket('legendaryGear', 'B10F', data.legacy);
  assert.equal(legacyLeg.length, 16);
  assert.deepEqual(b10Leg, [...legacyLeg, 'gp_vow', 'gp_atlas',
    'exp_hush_weapon', 'exp_hush_armor', 'exp_hush_acc',
    'exp_verdict_weapon', 'exp_verdict_armor', 'exp_verdict_acc']);
  assert.ok(b10Leg.includes('ring_abyss_seal'));
  assert.deepEqual(exLeg, b10Leg);

  // Legacy fallback for missing/invalid source or invalid floor (label cannot escalate source!)
  const legState = createLegacyState(data);
  legState.gold = 300;
  legState.currentFloor = 'B10F';
  const gl1 = grantUnidentifiedRelic(legState, { kind: 'gear', floorId: 'B10F', label: '전설 보따리' }, () => 0.99);
  const gl2 = grantUnidentifiedRelic(legState, { kind: 'engraving', source: 'bogus', floorId: 'B10F', label: '전설 각인' }, () => 0.99);
  const gl3 = grantUnidentifiedRelic(legState, { kind: 'gear', source: 'final', floorId: 'INVALID_FLOOR', label: '오염층' }, () => 0.99);
  assert.equal(gl1.rolledRarity, '고급');
  assert.equal(gl2.rolledRarity, '고급');
  assert.equal(gl3.rolledRarity, '고급');
  assert.equal(getAppraisalDistribution(undefined, 'gear', 'B10F').effectiveSource, 'legacy');
  assert.equal(getAppraisalDistribution('bogus', 'engraving', 'B10F').effectiveSource, 'legacy');
  assert.equal(getAppraisalDistribution('final', 'gear', 'INVALID_FLOOR').effectiveSource, 'legacy');
  const lr1 = appraiseRelic(legState, data, gl1.uid, () => 0.99);
  assert.ok(UNCOMMON_GEAR_POOL.includes(lr1.itemId), 'missing source uses legacy common/uncommon only');
  const lr2 = appraiseRelic(legState, data, gl2.uid, () => 0.99);
  assert.ok(COMMON_ENGRAVING_POOL.includes(lr2.itemId), 'invalid source engraving uses commonEng only');
  assert.ok(!lr2.gem.text.includes('저주') && !lr2.gem.text.includes('변이'), 'common engraving text omits curse/mutation');
  const lr3 = appraiseRelic(legState, data, gl3.uid, () => 0.99);
  assert.ok(UNCOMMON_GEAR_POOL.includes(lr3.itemId), 'invalid floor uses legacy common/uncommon only');

  // Verify no mutated engraving ever appears in engraving pools
  for (const floorId of LOOT_FLOOR_ORDER) {
    for (const bucket of ['commonEng', 'cursedEng']) {
      for (const id of getAppraisalPoolForBucket(bucket, floorId, data)) {
        assert.equal(data.engravingsById[id].mutated, false);
      }
    }
  }
});

test('C3: codex mastery decoupled from claims, exact reward totals, codex gear relic restricted, zero re-claim', () => {
  const state = createLegacyState(data);
  state.gold = 100;
  state.shards = 0;
  state.catalysts = 0;
  state.codex.seenMobs.goblin_raider = { encounters: 5, kills: 5 };
  state.codex.seenMobs.mirror_warden = { encounters: 3, kills: 3 };
  state.codex.seenMobs.mimic_greed = { encounters: 3, kills: 3 };

  // Mastery already 20% (not 30%) before claiming anything
  assert.equal(getCodexMasteryBonus(state, data, 'goblin_raider'), 0.2);
  assert.equal(getCodexMasteryBonus(state, data, 'mirror_warden'), 0.2);

  // Claim tier 0 individually for both, then batch claim twice
  assert.equal(claimCodexReward(state, data, 'goblin_raider', 0).ok, true);
  assert.equal(claimCodexReward(state, data, 'mirror_warden', 0).ok, true);
  const gAfter0 = state.gold;
  const sAfter0 = state.shards;
  assert.equal(gAfter0, 100 + 14 + 48);
  assert.equal(sAfter0, 6 + 21);

  const firstBatch = claimAllCodexRewards(state, data);
  assert.equal(firstBatch.ok, true);
  assert.equal(firstBatch.count, 7); // goblin(2) + warden(2) + mimic(3)

  // Totals (0.4x): goblin 54G/26◆, warden 80G/37◆/+1 catalyst/+1 codex gear, mimic 64G/30◆/+1 catalyst/+1 codex gear
  assert.equal(state.gold, 298);
  assert.equal(state.shards, 93);
  assert.equal(state.catalysts, 2);
  assert.equal(state.unidentifiedRelics.length, 2);
  for (const r of state.unidentifiedRelics) {
    assert.equal(r.source, 'codex');
    assert.equal(r.kind, 'gear');
    const dist = getAppraisalDistribution(r.source, r.kind, r.floorId).weights;
    assert.equal(dist.commonGear, 6000);
    assert.equal(dist.uncommonGear, 4000);
    assert.equal(dist.rareGear + dist.epicGear + dist.legendaryGear, 0);
  }

  // Second batch claim yields 0, mastery stays 20%
  const snap = { gold: state.gold, shards: state.shards, catalysts: state.catalysts, relics: state.unidentifiedRelics.length };
  const secondBatch = claimAllCodexRewards(state, data);
  assert.equal(secondBatch.ok, false);
  assert.equal(secondBatch.count, 0);
  assert.equal(getClaimableCodexRewards(state, data).length, 0);
  assert.deepEqual(
    { gold: state.gold, shards: state.shards, catalysts: state.catalysts, relics: state.unidentifiedRelics.length },
    snap
  );
  assert.equal(getCodexMasteryBonus(state, data, 'goblin_raider'), 0.2);
  assert.equal(getCodexMasteryBonus(state, data, 'mirror_warden'), 0.2);
});

test('Step C extras: uncommon badge/dismantle, purple chest P, all event sources, and all 12 common engravings exclusion + effects', () => {
  // 1. Uncommon badge & dismantle reward
  assert.equal(RARITY_BADGE_CLASS['고급'], 'rarity-uncommon');
  assert.equal(getRarityBadgeClass('고급'), 'rarity-uncommon');
  assert.deepEqual(DISMANTLE_REWARDS['고급'], { gold: 9, shards: 5 });
  const disState = createLegacyState(data);
  disState.gold = 0;
  disState.shards = 0;
  disState.inventoryGear.push({ uid: 'gu1', id: 'staff_silver', extraSlots: 0, enhance: 0, fractured: false, engravings: [] });
  const disRes = dismantleGear(disState, data, 'gu1');
  assert.equal(disRes.ok, true);
  assert.equal(disRes.gold, 9);
  assert.equal(disRes.shards, 5);

  // 2. Purple chest P across ALL floors gives exactly 1 source='purple' kind='relic_box' (no gear/eng/catalyst)
  for (const floorId of LOOT_FLOOR_ORDER) {
    const s = createLegacyState(data);
    const fState = getFloorState(s, floorId);
    fState.flags.chestOpen = false;
    const gearBefore = s.inventoryGear.length;
    const engBefore = s.engravingsBag.length;
    const catBefore = s.catalysts;
    const res = resolveFloorTileEvent({ state: s, data, floorId, tile: 'P', x: 0, y: 0, rng: () => 0.01 });
    assert.equal(res.type, 'message', `${floorId} purple chest must not ambush into mimic`);
    assert.equal(s.inventoryGear.length, gearBefore, `${floorId} P grants no immediate gear`);
    assert.equal(s.engravingsBag.length, engBefore, `${floorId} P grants no immediate engraving`);
    assert.equal(s.catalysts, catBefore, `${floorId} P grants no immediate catalyst`);
    assert.equal(s.unidentifiedRelics.length, 1);
    assert.equal(s.unidentifiedRelics[0].source, 'purple');
    assert.equal(s.unidentifiedRelics[0].kind, 'relic_box');
    assert.equal(s.unidentifiedRelics[0].floorId, floorId);
    // Re-opening yields nothing
    resolveFloorTileEvent({ state: s, data, floorId, tile: 'P', x: 0, y: 0, rng: () => 0.01 });
    assert.equal(s.unidentifiedRelics.length, 1);
  }

  // 3. Plain room excavation tags source='chest'
  const digState = createLegacyState(data);
  const f1 = getFloorState(digState, 'B1F');
  let plain = null;
  for (let y = 0; y < f1.layout.height && !plain; y += 1) {
    for (let x = 0; x < f1.layout.width && !plain; x += 1) {
      if (f1.layout.map[y][x] === '.' && (x !== f1.layout.spawnPos.x || y !== f1.layout.spawnPos.y)) {
        plain = { x, y };
      }
    }
  }
  const inc = resolveTileStepIncident({ state: digState, data, floorId: 'B1F', ...plain, rng: () => 0.88 });
  assert.equal(inc.kind, 'relic');
  assert.equal(digState.unidentifiedRelics[0].source, 'chest');

  // 4. All 11 relic-granting events tag expected source
  const expectedEventSources = [
    ['evt_blood_altar', 0, 'event', 0.1],
    ['evt_whisper_statue', 0, 'event', 0.1],
    ['evt_cursed_knight', 1, 'event', 0.1],
    ['evt_twin_chests', 1, 'chest', 0.9],
    ['evt_relic_case', 0, 'chest', 0.9],
    ['evt_collapsing_vault', 0, 'chest', 0.1],
    ['evt_lost_junior', 0, 'chest', 0.1],
    ['evt_mana_converter', 0, 'purple', 0.1],
    ['evt_goblin_merchant', 0, 'purple', 0.1],
    ['evt_ghost_researcher', 0, 'purple', 0.1],
    ['evt_space_rift', 0, 'purple', 0.1],
  ];
  for (const [eventId, choiceIdx, expSource, rollVal] of expectedEventSources) {
    const es = createLegacyState(data);
    es.gold = 200;
    es.hp = 100;
    es.mp = 100;
    es.potions = 2;
    es.inventoryGear[0].engravings.push({ uid: 'ov_e', id: 'overload', state: 'active', progress: 0 });
    const fState = getFloorState(es, 'B5F');
    const modal = resolveDungeonEvent({ eventId, state: es, data, floorState: fState, tileKey: '4,4', rng: () => rollVal });
    const out = modal.choices[choiceIdx].action();
    if (out.type === 'combat' && typeof out.onWin === 'function') out.onWin();
    assert.equal(es.unidentifiedRelics.length, 1, `${eventId} must push 1 relic`);
    assert.equal(es.unidentifiedRelics[0].source, expSource, `${eventId} must tag source=${expSource}`);
  }

  // 5. All 12 common engravings excluded from curse count, ring seal, purify, overcome, mutation
  const excState = createLegacyState(data);
  excState.gold = 200;
  excState.shards = 200;
  excState.inventoryGear.push({ uid: 'ring_s', id: 'ring_abyss_seal', extraSlots: 12, engravings: [] });
  excState.equipped.acc1 = 'ring_s';
  const ringObj = excState.inventoryGear.find((g) => g.uid === 'ring_s');
  COMMON_ENGRAVING_POOL.forEach((id, idx) => {
    const inst = { uid: `ce_${idx}`, id, state: 'active', progress: 0 };
    assert.equal(isCommonEngraving(inst, data), true);
    assert.equal(isActiveCurse(inst, data), false);
    ringObj.engravings.push(inst);
  });
  assert.equal(getActiveCurseCount(excState, data), 0);
  assert.equal(getSealedCurseUid(excState, data), null);
  assert.equal(getEffectiveStats(excState, data).overcomeCount, 0);
  assert.equal(purifyEngraving(excState, data, 'ce_0').ok, false);
  const ppModal = resolveDungeonEvent({
    eventId: 'evt_purify_pool',
    state: excState,
    data,
    floorState: getFloorState(excState, 'B1F'),
    tileKey: '3,3',
  });
  assert.equal(ppModal.choices[0].disabled, true);
  const exCtx = createCombatSession({ state: excState, data, mobId: 'curse_mass', floorId: 'B1F', rng: () => 0.99 });
  progressEngraving(exCtx, 'c_atk_1', 99);
  assert.equal(ringObj.engravings[0].state, 'active', 'progressEngraving must not auto-overcome target=0 common');
  exCtx.combat.enemy.hp = 1;
  useCombatSkill(exCtx, 'bolt');
  assert.ok(ringObj.engravings.every((e) => e.state === 'active'), 'curse_mass must not overcome common engravings');
  assert.equal(synthesizeMutation({ ...excState, engravingsBag: [{ uid: 'm1', id: 'c_atk_1', state: 'active', progress: 0 }] }, data, 0).ok, false);

  // Socketing message omits curse wording
  const sockState = createLegacyState(data);
  sockState.inventoryGear[0].extraSlots = 1;
  sockState.engravingsBag.push({ uid: 'c_msg', id: 'c_atk_1', state: 'active', progress: 0 });
  const sockRes = socketEngraving(sockState, data, sockState.equipped.weapon, 'c_msg');
  assert.equal(sockRes.ok, true);
  assert.ok(!sockRes.gem.text.includes('저주'));

  // 6. Common engraving stat, crit, dodge, shield (pre-B5F halve), and gold (pre-round) bonuses
  const baseState = createLegacyState(data);
  const baseSt = getEffectiveStats(baseState, data);
  const statState = createLegacyState(data);
  statState.inventoryGear[0].extraSlots = 12;
  const host = statState.inventoryGear[0];
  ['c_atk_1', 'c_atk_2', 'c_calc_1', 'c_calc_2', 'c_agi_1', 'c_def_1', 'c_hp_1', 'c_mp_1', 'c_crit_1', 'c_dodge_1'].forEach(
    (id, i) => host.engravings.push({ uid: `cs_${i}`, id, state: 'active', progress: 0 })
  );
  const bd = getDetailedStatsBreakdown(statState, data);
  assert.equal(bd.final.atk, baseSt.atk + 6);
  assert.equal(bd.final.calc, baseSt.calc + 9);
  assert.equal(bd.final.agi, baseSt.agi + 3);
  assert.equal(bd.final.def, baseSt.def + 2);
  assert.equal(bd.final.maxHp, baseSt.maxHp + 17);
  assert.equal(bd.final.maxMp, baseSt.maxMp + 8);
  const cc = data.statsConfig.combatConstants;
  assert.ok(Math.abs(bd.final.critChance - Math.min(0.95, cc.baseCritChance + bd.final.calc * cc.critPerCalc + 0.04)) < 1e-9);
  assert.ok(Math.abs(bd.final.dodgeChance - Math.min(0.75, bd.final.agi * cc.dodgePerAgi + 0.04)) < 1e-9);

  // c_shield_1 applied before B5F odd-turn halving
  const shBase = createLegacyState(data);
  const shBuff = createLegacyState(data);
  shBuff.inventoryGear[0].extraSlots = 1;
  shBuff.inventoryGear[0].engravings.push({ uid: 'cs_sh', id: 'c_shield_1', state: 'active', progress: 0 });
  const cSh0 = createCombatSession({ state: shBase, data, mobId: 'gravity_eye', floorId: 'B5F', rng: () => 0.99 });
  const cSh1 = createCombatSession({ state: shBuff, data, mobId: 'gravity_eye', floorId: 'B5F', rng: () => 0.99 });
  useCombatSkill(cSh0, 'shield');
  useCombatSkill(cSh1, 'shield');
  const rawShield = Math.round(
    getEffectiveStats(shBase, data).atk * (data.skillsById.shield.shieldAtkRatio || 0.9) +
      getEffectiveStats(shBase, data).def * (data.skillsById.shield.shieldDefRatio || 1.5)
  );
  assert.equal(cSh0.combat.shield, Math.max(1, Math.round(rawShield * 0.5)));
  assert.equal(cSh1.combat.shield, Math.max(1, Math.round(Math.round(rawShield * 1.1) * 0.5)));

  // c_gold_1 applied before final rounding
  const gBase = createLegacyState(data);
  const gBuff = createLegacyState(data);
  gBuff.inventoryGear[0].extraSlots = 1;
  gBuff.inventoryGear[0].engravings.push({ uid: 'cs_g', id: 'c_gold_1', state: 'active', progress: 0 });
  const g0Before = gBase.gold;
  const g1Before = gBuff.gold;
  const cg0 = createCombatSession({ state: gBase, data, mobId: 'goblin_raider', floorId: 'B1F', rng: () => 0.99 });
  const cg1 = createCombatSession({ state: gBuff, data, mobId: 'goblin_raider', floorId: 'B1F', rng: () => 0.99 });
  const enemyGold = cg0.combat.enemy.gold;
  cg0.combat.enemy.hp = 0;
  cg1.combat.enemy.hp = 0;
  checkCombatEnd(cg0);
  checkCombatEnd(cg1);
  assert.equal(gBase.gold - g0Before, Math.round(enemyGold * 0.4));
  assert.equal(gBuff.gold - g1Before, Math.round(enemyGold * 1.1 * 0.4));
});
