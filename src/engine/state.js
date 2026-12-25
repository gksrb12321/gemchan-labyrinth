/**
 * Canonical game state factory (v6) supporting all 11 zones (B1F~B10F + EX Eternal Corridor),
 * step-by-step exploration feed, Codex kill milestone rewards, slot-separated equipment filters,
 * farming-only relics, and Ending/EX endgame state.
 */

import { generateFloorLayout } from './mapGenerator.js';

export const CURRENT_SAVE_VERSION = 6;

export const FLOOR_IDS = Object.freeze([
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

export const DEFAULT_FLOOR_SEEDS = Object.freeze({
  B1F: 1042,
  B2F: 2089,
  B3F: 3137,
  B4F: 4219,
  B5F: 5311,
  B6F: 6427,
  B7F: 7537,
  B8F: 8647,
  B9F: 9753,
  B10F: 10861,
  EX: 11971,
});

export function markTilesVisited(floorState, x, y) {
  if (!floorState?.layout?.map) return;
  if (!floorState.visitedTiles) floorState.visitedTiles = {};
  const map = floorState.layout.map;
  const h = map.length;
  const w = map[0]?.length || 0;
  if (x < 0 || y < 0 || x >= w || y >= h) return;
  if (map[y][x] === '#') return;
  floorState.visitedTiles[`${x},${y}`] = true;
}

export function createFloorRunState(floorId, seed) {
  const layout = generateFloorLayout(floorId, seed ?? DEFAULT_FLOOR_SEEDS[floorId] ?? 1042);
  const fState = {
    floorId,
    seed: layout.seed,
    layout,
    playerPos: { x: layout.spawnPos.x, y: layout.spawnPos.y },
    visitedTiles: {},
    flags: {
      gateOpen: false,
      springUsed: false,
      eliteDead: false,
      bossDead: false,
      chestOpen: false,
      dispenserHeat: 0,
      seniorHelped: false,
      clearedTiles: {},
      mobsCleared: {},
      stepIncidents: {},
    },
  };
  markTilesVisited(fState, layout.spawnPos.x, layout.spawnPos.y);
  return fState;
}

export function createInitialState(data, seeds = {}) {
  const base = data?.statsConfig?.baseStatsLv1 || { maxHp: 80, maxMp: 50 };
  const unlockedSkills = data
    ? data.skills.filter((s) => s.unlockedByDefault).map((s) => s.id)
    : ['bolt', 'shield', 'blade', 'burst', 'focus_pulse'];
  const equippedSkills = data
    ? [...data.defaultEquippedSkills]
    : ['bolt', 'shield', 'blade', 'burst'];

  const starterRobeMp = data?.gearsById?.robe_academy?.stats?.maxMp || 0;
  const starterRobeHp = data?.gearsById?.robe_academy?.stats?.maxHp || 0;

  return {
    saveVersion: CURRENT_SAVE_VERSION,
    view: 'dungeon',
    tab: 'dungeon',
    inventoryTab: 'gear',
    gearSlotFilter: 'all',
    workshopSlotFilter: 'all',
    shopGearSlotFilter: 'all',
    codexTab: 'floors',
    townFacility: 'hub',
    shopFilter: 'all',
    showLegend: false,

    currentFloor: 'B1F',
    b1fCleared: false,
    b2fCleared: false,
    b3fCleared: false,
    b4fCleared: false,
    b5fCleared: false,
    b6fCleared: false,
    b7fCleared: false,
    b8fCleared: false,
    b9fCleared: false,
    b10fCleared: false,
    endingCleared: false,
    pendingEndingModal: false,
    exDepth: 1,
    exMaxDepth: 1,
    floorStates: {
      B1F: createFloorRunState('B1F', seeds.seedB1F ?? DEFAULT_FLOOR_SEEDS.B1F),
      B2F: createFloorRunState('B2F', seeds.seedB2F ?? DEFAULT_FLOOR_SEEDS.B2F),
      B3F: createFloorRunState('B3F', seeds.seedB3F ?? DEFAULT_FLOOR_SEEDS.B3F),
      B4F: createFloorRunState('B4F', seeds.seedB4F ?? DEFAULT_FLOOR_SEEDS.B4F),
      B5F: createFloorRunState('B5F', seeds.seedB5F ?? DEFAULT_FLOOR_SEEDS.B5F),
      B6F: createFloorRunState('B6F', seeds.seedB6F ?? DEFAULT_FLOOR_SEEDS.B6F),
      B7F: createFloorRunState('B7F', seeds.seedB7F ?? DEFAULT_FLOOR_SEEDS.B7F),
      B8F: createFloorRunState('B8F', seeds.seedB8F ?? DEFAULT_FLOOR_SEEDS.B8F),
      B9F: createFloorRunState('B9F', seeds.seedB9F ?? DEFAULT_FLOOR_SEEDS.B9F),
      B10F: createFloorRunState('B10F', seeds.seedB10F ?? DEFAULT_FLOOR_SEEDS.B10F),
      EX: createFloorRunState('EX', seeds.seedEX ?? DEFAULT_FLOOR_SEEDS.EX),
    },

    lv: 1,
    exp: 0,
    hp: base.maxHp + starterRobeHp,
    mp: base.maxMp + starterRobeMp,
    gold: 60,
    shards: 25,
    catalysts: 0,
    potions: 2,
    antidotes: 1,
    manaPotions: 0,
    etherAmpoules: 0,
    unstableManaDrinks: 0,
    chantElixirs: 0,
    carryCalcGauge: 0,
    carryShield: 0,
    stepFeed: [],
    materials: {
      spore_core: 0,
      power_coil: 0,
      frost_prism: 0,
      gravity_lens: 0,
      memory_drop: 0,
      ash_ember: 0,
      silent_chime: 0,
      golden_scale: 0,
      debug_fragment: 0,
      eternal_shard: 0,
    },
    winStreak: 0,
    discoveredRecipes: [],
    codex: {
      seenMobs: {},
      discoveredMutations: [],
      claimedRewards: {},
    },

    inventoryGear: [
      { uid: 'g1', id: 'staff_novice', extraSlots: 0, engravings: [] },
      { uid: 'g2', id: 'robe_academy', extraSlots: 0, engravings: [] },
    ],
    equipped: { weapon: 'g1', armor: 'g2', acc1: null, acc2: null },
    engravingsBag: [
      { uid: 'e1', id: 'breaker_wedge', state: 'active', progress: 0 },
      { uid: 'e2', id: 'blade_flash', state: 'active', progress: 0 },
    ],
    unidentifiedRelics: [],
    skillBooks: [],
    unlockedSkills,
    equippedSkills,
    uidSeq: 20,
  };
}

export const EQUIP_SLOT_ORDER = Object.freeze(['weapon', 'armor', 'acc1', 'acc2']);

export function getFloorState(state, floorId = state.currentFloor || 'B1F') {
  if (!state.floorStates) state.floorStates = {};
  if (!state.floorStates[floorId]) {
    state.floorStates[floorId] = createFloorRunState(
      floorId,
      DEFAULT_FLOOR_SEEDS[floorId] || 1042
    );
  }
  return state.floorStates[floorId];
}

export function nextUid(state, prefix) {
  state.uidSeq = (state.uidSeq || 20) + 1;
  return `${prefix}${state.uidSeq}`;
}

export function getAllEquippedGear(state) {
  const list = [];
  for (const slotKey of EQUIP_SLOT_ORDER) {
    const uid = state.equipped?.[slotKey];
    if (!uid) continue;
    const gear = state.inventoryGear.find((g) => g.uid === uid);
    if (gear) list.push(gear);
  }
  return list;
}

export function getAllEquippedEngravings(state) {
  const list = [];
  for (const gear of getAllEquippedGear(state)) {
    for (const eng of gear.engravings || []) {
      list.push(eng);
    }
  }
  return list;
}

export function hasGear(state, gearId) {
  return getAllEquippedGear(state).some((g) => g.id === gearId);
}

export function hasSkillBook(state, skillId) {
  return Array.isArray(state?.skillBooks) && state.skillBooks.includes(skillId);
}

export function grantSkillBook(state, skillId) {
  if (!Array.isArray(state.skillBooks)) state.skillBooks = [];
  if (Array.isArray(state.unlockedSkills) && state.unlockedSkills.includes(skillId)) {
    return { added: false, reason: 'already_unlocked' };
  }
  if (state.skillBooks.includes(skillId)) {
    return { added: false, reason: 'already_owned' };
  }
  state.skillBooks.push(skillId);
  return { added: true, skillId };
}

export function findEquippedEngraving(state, engId) {
  return getAllEquippedEngravings(state).find((e) => e.id === engId) || null;
}

export function isCommonEngraving(engOrDb, data) {
  const db =
    typeof engOrDb === 'string'
      ? data?.engravingsById?.[engOrDb]
      : data?.engravingsById?.[engOrDb?.id] || engOrDb;
  if (!db || db.tier !== 'common' || db.mutated) return false;
  return typeof db.curseDesc !== 'string' || db.curseDesc.trim() === '';
}

export function isActiveCurse(eng, data) {
  if (!eng || eng.state !== 'active') return false;
  const db = data?.engravingsById?.[eng.id];
  if (!db || db.mutated || isCommonEngraving(db)) return false;
  return typeof db.curseDesc === 'string' && db.curseDesc.trim() !== '';
}

export function getActiveCurseCount(state, data) {
  return getAllEquippedEngravings(state).filter((e) => isActiveCurse(e, data)).length;
}

export function getSealedCurseTarget(state, data) {
  if (!hasGear(state, 'ring_abyss_seal')) return null;
  for (const slotKey of EQUIP_SLOT_ORDER) {
    const uid = state.equipped?.[slotKey];
    if (!uid) continue;
    const gear = state.inventoryGear.find((g) => g.uid === uid);
    if (!gear) continue;
    const engs = gear.engravings || [];
    for (let engIndex = 0; engIndex < engs.length; engIndex += 1) {
      const eng = engs[engIndex];
      if (isActiveCurse(eng, data)) {
        return {
          uid: eng.uid ?? null,
          eng,
          gear,
          slotKey,
          engIndex,
          db: data.engravingsById[eng.id],
        };
      }
    }
  }
  return null;
}

export function getSealedCurseUid(state, data) {
  return getSealedCurseTarget(state, data)?.uid ?? null;
}

export function isCursePenaltyActive(state, data, eng) {
  if (!isActiveCurse(eng, data)) return false;
  const target = getSealedCurseTarget(state, data);
  if (!target) return true;
  if (eng.uid != null && target.uid != null) return eng.uid !== target.uid;
  return eng !== target.eng;
}

export function hasActiveCursePenalty(state, data, engId) {
  return getAllEquippedEngravings(state).some(
    (e) => e.id === engId && isCursePenaltyActive(state, data, e)
  );
}
