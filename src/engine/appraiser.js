/**
 * Stage 6-1 Appraiser & Gear Dismantle engine.
 * - Primary 10,000-slot drop tables by explicit source (combat / chest / purple / event).
 * - Secondary 10,000-slot appraisal tables by (source, kind) with floor-cumulative unlocks and 6th tier (신화).
 * - Pre-rolled relic rarity at creation (`grantUnidentifiedRelic`); appraisal draws item ID within that rarity only.
 * - Safe transactional appraisal: validates location, relic, kind, rarity, gold, and non-empty candidate pool before mutating state.
 * - Dismantle spare unequipped gear into 40% gold + mana shards while returning socketed engravings.
 */

import { findEquippedEngraving, getAllEquippedEngravings, isCommonEngraving, nextUid } from './state.js';

export const RELIC_KINDS = Object.freeze(['gear', 'engraving', 'relic_box']);
const VALID_RELIC_KIND_SET = new Set(RELIC_KINDS);

export const RARITY_ORDER = Object.freeze(['일반', '고급', '희귀', '영웅', '전설', '신화']);

export const APPRAISAL_COSTS = Object.freeze({
  일반: 20,
  고급: 35,
  희귀: 60,
  영웅: 110,
  전설: 200,
  신화: 350,
});

export function isValidRarity(rarity) {
  return typeof rarity === 'string' && Object.hasOwn(APPRAISAL_COSTS, rarity);
}

export function getAppraisalCost(relicOrRarity) {
  const rarity = typeof relicOrRarity === 'string' ? relicOrRarity : relicOrRarity?.rolledRarity;
  return isValidRarity(rarity) ? APPRAISAL_COSTS[rarity] : null;
}

export const DISMANTLE_REWARDS = Object.freeze({
  일반: { gold: 6, shards: 3 },
  고급: { gold: 9, shards: 5 },
  희귀: { gold: 14, shards: 7 },
  영웅: { gold: 28, shards: 14 },
  전설: { gold: 48, shards: 24 },
  신화: { gold: 90, shards: 45 },
});

export const LOOT_FLOOR_ORDER = Object.freeze([
  'B1F',
  'B2F',
  'B3F',
  'B4F',
  'B5F',
  'B6F',
  'B7F',
  'B8F',
  'B9F',
  'B10F',
  'EX',
]);

export const APPRAISAL_BUCKETS = Object.freeze([
  'commonGear',
  'uncommonGear',
  'rareGear',
  'epicGear',
  'legendaryGear',
  'commonEng',
  'cursedEng',
  'mythicGear',
]);

const BUCKET_GEAR_RARITY = Object.freeze({
  commonGear: '일반',
  uncommonGear: '고급',
  rareGear: '희귀',
  epicGear: '영웅',
  legendaryGear: '전설',
  mythicGear: '신화',
});

export const BUCKET_TO_RARITY = Object.freeze({
  commonGear: '일반',
  uncommonGear: '고급',
  rareGear: '희귀',
  epicGear: '영웅',
  legendaryGear: '전설',
  commonEng: '고급',
  cursedEng: '희귀',
  mythicGear: '신화',
});

const COMBAT_DROP_SOURCES = new Set(['normal', 'ambush', 'elite', 'guardian', 'final']);

export const PRIMARY_DROP_TABLES = Object.freeze({
  normal: Object.freeze({ gear: 400, engraving: 400, relic_box: 0, none: 9200 }),
  ambush: Object.freeze({ gear: 1000, engraving: 500, relic_box: 0, none: 8500 }),
  elite: Object.freeze({ gear: 1800, engraving: 600, relic_box: 0, none: 7600 }),
  guardian: Object.freeze({ gear: 3000, engraving: 1000, relic_box: 0, none: 6000 }),
  final: Object.freeze({ gear: 4000, engraving: 1200, relic_box: 0, none: 4800 }),
  purple: Object.freeze({ gear: 0, engraving: 0, relic_box: 10000, none: 0 }),
  chest: Object.freeze({ gear: 800, engraving: 200, relic_box: 0, none: 9000 }),
  event: Object.freeze({ gear: 0, engraving: 1000, relic_box: 0, none: 9000 }),
});

function row(arr) {
  return Object.freeze({
    commonGear: arr[0],
    uncommonGear: arr[1],
    rareGear: arr[2],
    epicGear: arr[3],
    legendaryGear: arr[4],
    commonEng: arr[5],
    cursedEng: arr[6],
    mythicGear: arr[7] ?? 0,
  });
}

// Column order: [commonGear, uncommonGear, rareGear, epicGear, legendaryGear, commonEng, cursedEng, mythicGear]
export const APPRAISAL_TABLES = Object.freeze({
  'normal:gear': row([8500, 1500, 0, 0, 0, 0, 0]),
  'chest:gear': row([8500, 1500, 0, 0, 0, 0, 0]),
  'ambush:gear': row([6500, 3500, 0, 0, 0, 0, 0]),
  'elite:gear': row([5500, 4000, 400, 90, 10, 0, 0]),
  'guardian:gear': row([4200, 5000, 600, 170, 30, 0, 0]),
  'final:gear': row([3500, 5500, 700, 250, 50, 0, 0]),
  'normal:engraving': row([0, 0, 0, 0, 0, 10000, 0]),
  'ambush:engraving': row([0, 0, 0, 0, 0, 10000, 0]),
  'chest:engraving': row([0, 0, 0, 0, 0, 10000, 0]),
  'elite:engraving': row([0, 0, 0, 0, 0, 9500, 500]),
  'guardian:engraving': row([0, 0, 0, 0, 0, 9200, 800]),
  'final:engraving': row([0, 0, 0, 0, 0, 9000, 1000]),
  'event:gear': row([5500, 4100, 320, 70, 10, 0, 0]),
  'event:engraving': row([0, 0, 0, 0, 0, 9400, 600]),
  'purple:relic_box': row([5100, 3600, 240, 50, 10, 1000, 0]),
  'codex:gear': row([6000, 4000, 0, 0, 0, 0, 0]),
  'legacy:gear': row([7500, 2500, 0, 0, 0, 0, 0]),
  'legacy:engraving': row([0, 0, 0, 0, 0, 10000, 0]),
  'legacy:relic_box': row([5500, 3500, 0, 0, 0, 1000, 0]),
});

// Low-tier pools shared across all floors (starting gears staff_novice / robe_academy excluded)
export const COMMON_GEAR_POOL = Object.freeze([
  'staff_oak',
  'wand_copper',
  'dagger_iron',
  'tome_worn',
  'robe_linen',
  'vest_leather',
  'cloak_traveler',
  'coat_padded',
  'ring_glass',
  'charm_wood',
  'pin_brass',
  'band_cloth',
]);

export const UNCOMMON_GEAR_POOL = Object.freeze([
  'staff_silver',
  'blade_steel',
  'rod_quartz',
  'mace_ironwood',
  'robe_mage',
  'armor_brigandine',
  'cloak_scout',
  'coat_reinforced',
  'ring_silver_atk',
  'pendant_mana',
  'boots_feather',
  'brooch_iron',
]);

export const COMMON_ENGRAVING_POOL = Object.freeze([
  'c_atk_1',
  'c_atk_2',
  'c_calc_1',
  'c_calc_2',
  'c_agi_1',
  'c_def_1',
  'c_hp_1',
  'c_mp_1',
  'c_crit_1',
  'c_dodge_1',
  'c_shield_1',
  'c_gold_1',
]);

// High-tier gear cumulative unlock table (first-unlock floor only; EX sits after B10F)
export const FLOOR_GEAR_UNLOCKS = Object.freeze({
  B1F: Object.freeze({
    rare: Object.freeze([
      'dagger_mana',
      'staff_crystal',
      'coat_phase',
      'watch_broken',
      'ring_pain',
      'hammer_rebel',
      'glasses_researcher',
    ]),
    epic: Object.freeze([]),
    legendary: Object.freeze([]),
  }),
  B2F: Object.freeze({
    rare: Object.freeze(['wand_venom', 'cape_alchemist', 'flask_alchemist']),
    epic: Object.freeze(['bracelet_leech', 'staff_abyss']),
    legendary: Object.freeze([]),
  }),
  B3F: Object.freeze({
    rare: Object.freeze(['tome_overload', 'cloak_shadow', 'capacitor_overvolt']),
    epic: Object.freeze(['staff_astra', 'rapier_flash', 'vestment_blood', 'spring_perpetual']),
    legendary: Object.freeze([]),
  }),
  B4F: Object.freeze({
    rare: Object.freeze(['coat_cryo', 'brooch_spellblade', 'charm_phase']),
    epic: Object.freeze([]),
    legendary: Object.freeze([]),
  }),
  B5F: Object.freeze({
    rare: Object.freeze([]),
    epic: Object.freeze(['plate_mirror', 'necklace_taboo', 'locket_purifier', 'dice_gambler']),
    legendary: Object.freeze(['staff_hourglass']),
  }),
  B6F: Object.freeze({
    rare: Object.freeze([]),
    epic: Object.freeze(['cloak_silence']),
    legendary: Object.freeze(['ring_abyss_seal']),
  }),
  B7F: Object.freeze({
    rare: Object.freeze([]),
    epic: Object.freeze([]),
    legendary: Object.freeze(['book_bug_notes', 'restraint_runaway', 'robe_scales', 'ribbon_gemchan']),
  }),
  B8F: Object.freeze({
    rare: Object.freeze([]),
    epic: Object.freeze([]),
    legendary: Object.freeze(['grimoire_blank']),
  }),
  B9F: Object.freeze({ rare: Object.freeze([]), epic: Object.freeze([]), legendary: Object.freeze([]) }),
  B10F: Object.freeze({ rare: Object.freeze([]), epic: Object.freeze([]), legendary: Object.freeze([]) }),
  EX: Object.freeze({ rare: Object.freeze([]), epic: Object.freeze([]), legendary: Object.freeze([]) }),
});

// Dedicated Mythic pool (separated from general cumulative unlocks; B10F & EX only)
export const MYTHIC_GEAR_POOL = Object.freeze([
  'staff_zero_point',
  'mantle_infinite',
  'compass_worldline',
]);

// Cursed engraving cumulative unlock table (24 base cursed engravings only)
export const FLOOR_CURSED_ENG_UNLOCKS = Object.freeze({
  B1F: Object.freeze([
    'overload',
    'glass_cannon',
    'unstable_amp',
    'blade_flash',
    'counter_barrier',
    'mana_siphon',
    'breaker_wedge',
    'wraith_step',
  ]),
  B2F: Object.freeze(['status_converter', 'toxin_inject', 'pain_circuit']),
  B3F: Object.freeze([
    'runaway_chant',
    'mana_compress',
    'mad_chain',
    'weakness_sight',
    'flame_engrave',
    'iron_price',
    'blitz_tempo',
    'executioner_verdict',
  ]),
  B4F: Object.freeze(['frost_shackle', 'relic_eye']),
  B5F: Object.freeze(['phys_convert', 'deaths_edge', 'taboo_greed']),
  B6F: Object.freeze([]),
  B7F: Object.freeze([]),
  B8F: Object.freeze([]),
  B9F: Object.freeze([]),
  B10F: Object.freeze([]),
  EX: Object.freeze([]),
});

function toSlot(rng) {
  const val = rng();
  if (!Number.isFinite(val)) return 0;
  return Math.max(0, Math.min(9999, Math.floor(val * 10000)));
}

function getCumulativeGearIds(floorId, rarityKey) {
  const idx = LOOT_FLOOR_ORDER.indexOf(floorId);
  if (idx === -1) return [];
  const seen = new Set();
  const list = [];
  for (let i = 0; i <= idx; i += 1) {
    const fId = LOOT_FLOOR_ORDER[i];
    for (const id of FLOOR_GEAR_UNLOCKS[fId]?.[rarityKey] || []) {
      if (!seen.has(id)) {
        seen.add(id);
        list.push(id);
      }
    }
  }
  return list;
}

function getCumulativeCursedEngIds(floorId) {
  const idx = LOOT_FLOOR_ORDER.indexOf(floorId);
  if (idx === -1) return [];
  const seen = new Set();
  const list = [];
  for (let i = 0; i <= idx; i += 1) {
    const fId = LOOT_FLOOR_ORDER[i];
    for (const id of FLOOR_CURSED_ENG_UNLOCKS[fId] || []) {
      if (!seen.has(id)) {
        seen.add(id);
        list.push(id);
      }
    }
  }
  return list;
}

export function getRelicEyeMultiplier(state) {
  const equipped = getAllEquippedEngravings(state).filter((e) => e.id === 'relic_eye');
  if (equipped.length === 0) return 1.0;
  if (equipped.some((e) => e.state !== 'purified')) return 1.4;
  return findEquippedEngraving(state, 'relic_eye') ? 1.2 : 1.0;
}

export function getPrimaryDropDistribution(source, { relicEyeMult = 1.0 } = {}) {
  const base = PRIMARY_DROP_TABLES[source];
  if (!base) return null;
  const isCombat = COMBAT_DROP_SOURCES.has(source);
  const mult = isCombat ? relicEyeMult : 1.0;
  const gear = Math.round(base.gear * mult);
  let engraving = Math.round(base.engraving * mult);
  if (source === 'normal' || source === 'ambush') {
    engraving = Math.min(500, engraving);
  }
  const relic_box = base.relic_box;
  const none = Math.max(0, 10000 - gear - engraving - relic_box);
  return { gear, engraving, relic_box, none };
}

export function rollPrimaryRelicDrop(source, { rng = Math.random, relicEyeMult = 1.0 } = {}) {
  const dist = getPrimaryDropDistribution(source, { relicEyeMult });
  if (!dist) return null;
  const roll = toSlot(rng);
  if (roll < dist.gear) return 'gear';
  if (roll < dist.gear + dist.engraving) return 'engraving';
  if (roll < dist.gear + dist.engraving + dist.relic_box) return 'relic_box';
  return null;
}

export function getAppraisalDistribution(source, kind, floorId, { mobId, dropDepth } = {}) {
  if (!VALID_RELIC_KIND_SET.has(kind)) return null;
  const validFloor = LOOT_FLOOR_ORDER.includes(floorId);
  const key = source ? `${source}:${kind}` : null;
  const effectiveSource =
    validFloor && key && Object.hasOwn(APPRAISAL_TABLES, key) ? source : 'legacy';
  const weights = { ...APPRAISAL_TABLES[`${effectiveSource}:${kind}`] };

  // Intentional floor locks fold epic/legendary probability down into uncommonGear (only when configured pool is empty).
  if (validFloor) {
    if (getCumulativeGearIds(floorId, 'epic').length === 0 && weights.epicGear > 0) {
      weights.uncommonGear += weights.epicGear;
      weights.epicGear = 0;
    }
    if (getCumulativeGearIds(floorId, 'legendary').length === 0 && weights.legendaryGear > 0) {
      weights.uncommonGear += weights.legendaryGear;
      weights.legendaryGear = 0;
    }

    // Mythic slots shift strictly out of uncommonGear for eligible combat gear drops only.
    if (kind === 'gear' && effectiveSource !== 'legacy') {
      const depthNum = Number(dropDepth);
      if (floorId === 'B10F' && effectiveSource === 'final' && mobId === 'boss_omega_bug') {
        weights.uncommonGear -= 20;
        weights.mythicGear = (weights.mythicGear || 0) + 20;
      } else if (
        floorId === 'EX' &&
        effectiveSource === 'guardian' &&
        mobId === 'ex_eternal_warden' &&
        Number.isFinite(depthNum) &&
        depthNum >= 3
      ) {
        weights.uncommonGear -= 10;
        weights.mythicGear = (weights.mythicGear || 0) + 10;
      } else if (
        floorId === 'EX' &&
        effectiveSource === 'elite' &&
        mobId === 'ex_rift_stalker' &&
        Number.isFinite(depthNum) &&
        depthNum >= 3
      ) {
        weights.uncommonGear -= 3;
        weights.mythicGear = (weights.mythicGear || 0) + 3;
      }
    }
  }

  return { effectiveSource, weights };
}

export function rollAppraisalBucket(weights, rng = Math.random) {
  const roll = toSlot(rng);
  let cursor = 0;
  for (const bucket of APPRAISAL_BUCKETS) {
    const w = weights[bucket] || 0;
    if (w <= 0) continue;
    cursor += w;
    if (roll < cursor) return bucket;
  }
  return null;
}

export function grantUnidentifiedRelic(state, meta, rng = Math.random) {
  if (!meta || !VALID_RELIC_KIND_SET.has(meta.kind)) return null;
  const dist = getAppraisalDistribution(meta.source, meta.kind, meta.floorId, {
    mobId: meta.mobId,
    dropDepth: meta.dropDepth,
  });
  if (!dist) return null;
  const bucket = rollAppraisalBucket(dist.weights, rng);
  const rolledRarity = (bucket && BUCKET_TO_RARITY[bucket]) || '일반';
  if (!Array.isArray(state.unidentifiedRelics)) state.unidentifiedRelics = [];

  const relic = {
    uid: nextUid(state, 'r'),
    kind: meta.kind,
    source: meta.source,
    floorId: meta.floorId,
    label: meta.label,
    rolledRarity,
  };
  if (meta.mobId !== undefined && meta.mobId !== null) relic.mobId = meta.mobId;
  if (meta.dropDepth !== undefined && meta.dropDepth !== null) relic.dropDepth = meta.dropDepth;

  state.unidentifiedRelics.push(relic);
  return relic;
}

export function getAppraisalPoolForBucket(bucket, floorId, data) {
  const gearsById = data?.gearsById || {};
  const engravingsById = data?.engravingsById || {};

  if (bucket === 'commonGear') {
    return COMMON_GEAR_POOL.filter((id) => gearsById[id]?.rarity === '일반');
  }
  if (bucket === 'uncommonGear') {
    return UNCOMMON_GEAR_POOL.filter((id) => gearsById[id]?.rarity === '고급');
  }
  if (bucket === 'rareGear') {
    return getCumulativeGearIds(floorId, 'rare').filter((id) => gearsById[id]?.rarity === '희귀');
  }
  if (bucket === 'epicGear') {
    return getCumulativeGearIds(floorId, 'epic').filter((id) => gearsById[id]?.rarity === '영웅');
  }
  if (bucket === 'legendaryGear') {
    return getCumulativeGearIds(floorId, 'legendary').filter((id) => gearsById[id]?.rarity === '전설');
  }
  if (bucket === 'mythicGear') {
    if (floorId !== 'B10F' && floorId !== 'EX') return [];
    return MYTHIC_GEAR_POOL.filter((id) => gearsById[id]?.rarity === '신화');
  }
  if (bucket === 'commonEng') {
    return COMMON_ENGRAVING_POOL.filter((id) => isCommonEngraving(engravingsById[id]));
  }
  if (bucket === 'cursedEng') {
    return getCumulativeCursedEngIds(floorId).filter((id) => {
      const db = engravingsById[id];
      return Boolean(
        db &&
          db.mutated === false &&
          db.tier !== 'common' &&
          typeof db.curseDesc === 'string' &&
          db.curseDesc.trim() !== ''
      );
    });
  }
  return [];
}

export function getRelicCandidates(relic, data) {
  if (!relic || !VALID_RELIC_KIND_SET.has(relic.kind) || !isValidRarity(relic.rolledRarity)) {
    return [];
  }
  const dist = getAppraisalDistribution(relic.source, relic.kind, relic.floorId, {
    mobId: relic.mobId,
    dropDepth: relic.dropDepth,
  });
  if (!dist) return [];

  const candidates = [];
  for (const bucket of APPRAISAL_BUCKETS) {
    if (BUCKET_TO_RARITY[bucket] !== relic.rolledRarity) continue;
    const bucketWeight = dist.weights[bucket] || 0;
    if (bucketWeight <= 0) continue;
    const pool = getAppraisalPoolForBucket(bucket, relic.floorId, data);
    if (pool.length === 0) return [];
    const itemKind = Object.hasOwn(BUCKET_GEAR_RARITY, bucket) ? 'gear' : 'engraving';
    const eachWeight = bucketWeight / pool.length;
    for (const itemId of pool) {
      candidates.push({ bucket, itemKind, itemId, weight: eachWeight });
    }
  }
  return candidates;
}

export function validateAppraiserPools(data) {
  const gearIds = new Set();
  for (const g of data?.gears || []) {
    if (gearIds.has(g.id)) {
      throw new Error(`Duplicate gear id in DB: ${g.id}`);
    }
    gearIds.add(g.id);
  }

  const engIds = new Set();
  for (const e of data?.engravings || []) {
    if (engIds.has(e.id)) {
      throw new Error(`Duplicate engraving id in DB: ${e.id}`);
    }
    engIds.add(e.id);
  }

  const checkGearList = (ids, expectedRarity, label) => {
    const seen = new Set();
    for (const id of ids) {
      if (seen.has(id)) throw new Error(`Duplicate gear id in ${label}: ${id}`);
      seen.add(id);
      const db = data?.gearsById?.[id];
      if (!db) throw new Error(`Missing gear id in DB referenced by ${label}: ${id}`);
      if (db.rarity !== expectedRarity) {
        throw new Error(
          `Gear rarity mismatch in ${label}: ${id} expected ${expectedRarity}, got ${db.rarity}`
        );
      }
    }
  };

  checkGearList(COMMON_GEAR_POOL, '일반', 'COMMON_GEAR_POOL');
  checkGearList(UNCOMMON_GEAR_POOL, '고급', 'UNCOMMON_GEAR_POOL');
  checkGearList(getCumulativeGearIds('EX', 'rare'), '희귀', 'FLOOR_GEAR_UNLOCKS.rare');
  checkGearList(getCumulativeGearIds('EX', 'epic'), '영웅', 'FLOOR_GEAR_UNLOCKS.epic');
  checkGearList(getCumulativeGearIds('EX', 'legendary'), '전설', 'FLOOR_GEAR_UNLOCKS.legendary');
  checkGearList(MYTHIC_GEAR_POOL, '신화', 'MYTHIC_GEAR_POOL');

  const nonMythicSet = new Set([
    ...COMMON_GEAR_POOL,
    ...UNCOMMON_GEAR_POOL,
    ...getCumulativeGearIds('EX', 'rare'),
    ...getCumulativeGearIds('EX', 'epic'),
    ...getCumulativeGearIds('EX', 'legendary'),
  ]);
  for (const id of MYTHIC_GEAR_POOL) {
    if (nonMythicSet.has(id)) {
      throw new Error(`Mythic gear must be separated from general pools: ${id}`);
    }
  }

  const seenCommonEng = new Set();
  for (const id of COMMON_ENGRAVING_POOL) {
    if (seenCommonEng.has(id)) throw new Error(`Duplicate engraving id in COMMON_ENGRAVING_POOL: ${id}`);
    seenCommonEng.add(id);
    const db = data?.engravingsById?.[id];
    if (!db) throw new Error(`Missing engraving id in DB referenced by COMMON_ENGRAVING_POOL: ${id}`);
    if (!isCommonEngraving(db)) {
      throw new Error(`Engraving in COMMON_ENGRAVING_POOL is not valid common engraving: ${id}`);
    }
  }

  const seenCursedEng = new Set();
  for (const id of getCumulativeCursedEngIds('EX')) {
    if (seenCursedEng.has(id)) throw new Error(`Duplicate engraving id in FLOOR_CURSED_ENG_UNLOCKS: ${id}`);
    seenCursedEng.add(id);
    const db = data?.engravingsById?.[id];
    if (!db) throw new Error(`Missing engraving id in DB referenced by FLOOR_CURSED_ENG_UNLOCKS: ${id}`);
    if (db.mutated || db.tier === 'common' || typeof db.curseDesc !== 'string' || !db.curseDesc.trim()) {
      throw new Error(`Engraving in FLOOR_CURSED_ENG_UNLOCKS is not valid cursed engraving: ${id}`);
    }
  }

  for (const [key, weights] of Object.entries(APPRAISAL_TABLES)) {
    const sum = APPRAISAL_BUCKETS.reduce((acc, b) => acc + (weights[b] || 0), 0);
    if (sum !== 10000) throw new Error(`APPRAISAL_TABLES[${key}] must sum to 10000 (got ${sum})`);
  }

  for (const [src, rowObj] of Object.entries(PRIMARY_DROP_TABLES)) {
    const sum = rowObj.gear + rowObj.engraving + rowObj.relic_box + rowObj.none;
    if (sum !== 10000) throw new Error(`PRIMARY_DROP_TABLES[${src}] must sum to 10000 (got ${sum})`);
  }

  return true;
}

export function appraiseRelic(state, data, relicUid, rng = Math.random) {
  if (state?.inDungeon) {
    return {
      ok: false,
      reason: 'in_dungeon',
      gem: { mood: 'annoyed', text: '던전 탐사 중엔 감정소를 이용할 수 없어! 도시로 귀환한 뒤에 감정해 줘~' },
    };
  }
  const list = state.unidentifiedRelics || [];
  const idx = list.findIndex((r) => r.uid === relicUid);
  if (idx === -1) return { ok: false, reason: 'not_found' };

  const relic = list[idx];
  if (!VALID_RELIC_KIND_SET.has(relic.kind)) {
    return {
      ok: false,
      reason: 'invalid_kind',
      gem: { mood: 'annoyed', text: '이 유물은 종류를 알 수 없어서 감정할 수 없어. 일단 그대로 보관해 둘게!' },
    };
  }

  if (!isValidRarity(relic.rolledRarity)) {
    return {
      ok: false,
      reason: 'invalid_rarity',
      gem: { mood: 'annoyed', text: '유물의 등급 정보가 손상되어 감정할 수 없어. 그대로 안전하게 보관해 둘게!' },
    };
  }

  const cost = getAppraisalCost(relic);
  if ((state.gold || 0) < cost) {
    return {
      ok: false,
      reason: 'insufficient_gold',
      gem: { mood: 'annoyed', text: `감정비 ${cost}G가 모자라잖아~ 던전 좀 더 털고 와!` },
    };
  }

  const candidates = getRelicCandidates(relic, data);
  if (candidates.length === 0) {
    return {
      ok: false,
      reason: 'empty_pool',
      gem: { mood: 'annoyed', text: '감정 후보 풀이 비어 있어! 골드랑 유물은 그대로 돌려줄게.' },
    };
  }

  const totalWeight = candidates.reduce((acc, c) => acc + c.weight, 0);
  const rawRoll = rng();
  const safeRoll = Number.isFinite(rawRoll) ? Math.max(0, Math.min(0.999999999999, rawRoll)) : 0;
  const target = safeRoll * totalWeight;
  let chosen = candidates[candidates.length - 1];
  let cursor = 0;
  for (const cand of candidates) {
    cursor += cand.weight;
    if (target < cursor) {
      chosen = cand;
      break;
    }
  }

  const { bucket, itemKind, itemId } = chosen;
  const isGearBucket = itemKind === 'gear';

  // Commit cost, relic removal, and reward only after all checks succeed.
  state.gold -= cost;
  list.splice(idx, 1);

  if (isGearBucket) {
    state.inventoryGear.push({
      uid: nextUid(state, 'g'),
      id: itemId,
      extraSlots: 0,
      enhance: 0,
      fractured: false,
      engravings: [],
    });
  } else {
    state.engravingsBag.push({ uid: nextUid(state, 'e'), id: itemId, state: 'active', progress: 0 });
  }

  if (relic.kind === 'relic_box') {
    const shardsBonus = 18 + Math.min(13, Math.floor(Math.max(0, rng()) * 14));
    state.shards += shardsBonus;
    const gotCatalyst = toSlot(rng) < 500;
    if (gotCatalyst) state.catalysts += 1;

    if (isGearBucket) {
      const gdb = data.gearsById[itemId];
      return {
        ok: true,
        rewardType: 'relic_box',
        itemKind,
        bucket,
        itemId,
        rolledRarity: relic.rolledRarity,
        shardsBonus,
        gotCatalyst,
        gem: {
          mood: ['영웅', '전설', '신화'].includes(gdb.rarity) ? 'overclock' : 'happy',
          text: `보따리 개봉!! [${gdb.name}] (${gdb.rarity}) + 파편 ${shardsBonus}${
            gotCatalyst ? ' + 심연의 촉매 1개!!' : '!'
          }`,
        },
      };
    }

    const edb = data.engravingsById[itemId];
    const isCommon = bucket === 'commonEng';
    return {
      ok: true,
      rewardType: 'relic_box',
      itemKind,
      bucket,
      itemId,
      rolledRarity: relic.rolledRarity,
      shardsBonus,
      gotCatalyst,
      gem: {
        mood: isCommon ? 'happy' : 'overclock',
        text: isCommon
          ? `보따리 개봉!! 기초 각인 [${edb.name}] (${edb.optDesc}) + 파편 ${shardsBonus}${
              gotCatalyst ? ' + 심연의 촉매 1개!!' : '!'
            }`
          : `보따리 개봉!! 각인 [${edb.name}] + 파편 ${shardsBonus}${
              gotCatalyst ? ' + 심연의 촉매 1개!!' : '!'
            }`,
      },
    };
  }

  if (isGearBucket) {
    const gdb = data.gearsById[itemId];
    return {
      ok: true,
      rewardType: 'gear',
      itemKind,
      bucket,
      itemId,
      rolledRarity: relic.rolledRarity,
      gem: {
        mood: ['영웅', '전설', '신화'].includes(gdb.rarity) ? 'overclock' : 'happy',
        text: `감정 완료! [${gdb.name}] (${gdb.rarity})가 튀어나왔어♡ 가방이나 공방에서 바로 껴 봐!`,
      },
    };
  }

  const edb = data.engravingsById[itemId];
  const isCommon = bucket === 'commonEng';
  return {
    ok: true,
    rewardType: 'engraving',
    itemKind,
    bucket,
    itemId,
    rolledRarity: relic.rolledRarity,
    gem: {
      mood: isCommon ? 'happy' : 'smug',
      text: isCommon
        ? `감별 완료! 기초 각인 [${edb.name}] (${edb.optDesc}) 획득! 공방에서 바로 장비에 전승해 봐♡`
        : `후훗, 각인 [${edb.name}] 감별 완료! 저주째로 굴릴지 변이 시킬지 머리 좀 써 보자~`,
    },
  };
}

export function dismantleGear(state, data, gearUid) {
  if (state?.inDungeon) {
    return {
      ok: false,
      reason: 'in_dungeon',
      gem: { mood: 'annoyed', text: '던전 탐사 중엔 분해소를 이용할 수 없어! 도시로 귀환한 뒤에 이용해 줘~' },
    };
  }
  const isEquipped = Object.values(state.equipped || {}).includes(gearUid);
  if (isEquipped) {
    return {
      ok: false,
      reason: 'equipped',
      gem: { mood: 'annoyed', text: '지금 입고 있는 장비를 분해할 순 없잖아! 먼저 벗고 와~' },
    };
  }

  const idx = state.inventoryGear.findIndex((g) => g.uid === gearUid);
  if (idx === -1) return { ok: false, reason: 'not_found' };

  const gear = state.inventoryGear[idx];
  const db = data.gearsById[gear.id];
  const reward = DISMANTLE_REWARDS[db?.rarity] || DISMANTLE_REWARDS.일반;

  // Safely return all socketed engravings to bag before destroying gear!
  let returnedCount = 0;
  for (const eng of gear.engravings || []) {
    state.engravingsBag.push(eng);
    returnedCount += 1;
  }

  state.inventoryGear.splice(idx, 1);
  state.gold += reward.gold;
  state.shards += reward.shards;

  return {
    ok: true,
    gold: reward.gold,
    shards: reward.shards,
    returnedEngravings: returnedCount,
    gem: {
      mood: 'happy',
      text: `[${db?.name || gear.id}] 분해 완료! 골드 +${reward.gold}, 파편 +${reward.shards}${
        returnedCount > 0 ? ` (장착 각인 ${returnedCount}개 안전 회수!)` : ''
      }`,
    },
  };
}
