/**
 * P1 uses two members and a shared inventory. Keep the R1 factory for migration,
 * legacy layout fixtures and the original balance simulator.
 */

import { generateFloorLayout } from './mapGenerator.js';
import { initialTown } from './town.js';
import { createGear } from './gear.js';

import { assembleParty } from './party.js';

export const CURRENT_SAVE_VERSION = 10;
export const LEGACY_SAVE_VERSION = 9;

export const FLOOR_MATERIAL_KEYS = Object.freeze({
  B1F: 'outer_rivet',
  B2F: 'spore_core', B3F: 'power_coil', B4F: 'frost_prism', B5F: 'gravity_lens',
  B6F: 'memory_drop', B7F: 'ash_ember', B8F: 'silent_chime', B9F: 'golden_scale',
  B10F: 'debug_fragment', EX: 'eternal_shard',
});

export const PROFICIENCY_KEYS = Object.freeze(['alchemy', 'appraisal', 'explore']);
const XP_THRESHOLDS = [0, 20, 60, 120, 200, 300];

export function normalizeProficiencyXp(value) {
  return Number.isFinite(value) ? Math.max(0, Math.min(300, Math.trunc(value))) : 0;
}

export function getProficiencyLevel(state, key) {
  if (!PROFICIENCY_KEYS.includes(key)) return 0;
  const xp = normalizeProficiencyXp(state?.proficiencies?.[key]);
  return XP_THRESHOLDS.findLastIndex((threshold) => xp >= threshold);
}

export function addProficiencyXp(state, key, amount) {
  if (!PROFICIENCY_KEYS.includes(key)) return null;
  const beforeXp = normalizeProficiencyXp(state.proficiencies?.[key]);
  const beforeLevel = getProficiencyLevel(state, key);
  if (Number.isInteger(amount) && amount > 0) {
    state.proficiencies ??= { alchemy: 0, appraisal: 0, explore: 0 };
    state.proficiencies[key] = normalizeProficiencyXp(beforeXp + amount);
  }
  return {
    beforeXp, afterXp: normalizeProficiencyXp(state.proficiencies?.[key]),
    beforeLevel, afterLevel: getProficiencyLevel(state, key),
  };
}

export function proficiencyPrice(state, key, gold) {
  const price = Math.round(gold * (100 - 3 * getProficiencyLevel(state, key)) / 100);
  return key === 'appraisal' ? Math.max(5, price) : price;
}

export function validateContracts(state, floorId, contracts) {
  if (!Array.isArray(contracts)) return 'invalid_contracts';
  if (contracts.length > 2) return 'too_many_contracts';
  for (const id of contracts) {
    if (!['fortified', 'famine', 'fury', 'fatigue'].includes(id)) return 'invalid_contract';
  }
  if (new Set(contracts).size !== contracts.length) return 'duplicate_contract';
  if (contracts.length && floorId !== 'EX' && state[`${floorId.toLowerCase()}Cleared`] !== true) {
    return 'contract_locked';
  }
  return null;
}

// A combat keeps its own snapshot, even if the expedition state later changes.
export function healingMultiplier(state, combat = null) {
  const contracts = combat ? combat.contracts : state.inDungeon && state.activeContracts;
  return contracts && contracts.includes('famine') ? 0.75 : 1;
}

export function validPresetName(name) {
  return typeof name === 'string' && name.trim().length > 0 && [...name.trim()].length <= 20;
}

export function validId(id) {
  return typeof id === 'string' && id.trim().length > 0;
}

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

export function isFloorUnlocked(state, floorId) {
  const idx = FLOOR_IDS.indexOf(floorId);
  if (idx === -1) return false;
  if (idx === 0) return true;
  const prevId = FLOOR_IDS[idx - 1];
  return Boolean(state?.[`${prevId.toLowerCase()}Cleared`]);
}

export function getFloorUnlockRequirementText(floorId) {
  const idx = FLOOR_IDS.indexOf(floorId);
  if (idx <= 0) return '';
  const prevId = FLOOR_IDS[idx - 1];
  if (prevId === 'B10F') return 'B10F 최종 보스 격파 필요';
  return `${prevId} 수문장 격파 필요`;
}

export function generateRandomSeed() {
  const cryptoObj = globalThis.crypto;
  if (cryptoObj && typeof cryptoObj.getRandomValues === 'function') {
    try {
      const buf = new Uint32Array(1);
      for (let i = 0; i < 8; i += 1) {
        cryptoObj.getRandomValues(buf);
        const val = buf[0] >>> 0;
        if (val !== 0) return val;
      }
    } catch {
      // Fall through to Math.random fallback
    }
  }
  return ((Math.floor(Math.random() * 0xffffffff) + 1) >>> 0) || 1;
}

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
    needsReroll: false,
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

export function createInitialState(data, seeds) {
  const base = createLegacyState(data?.legacy ?? data, seeds, false);
  return assembleParty(base, data);
}

export function createLegacyState(data, seeds, layouts = true) {
  const isFixed = seeds !== undefined && seeds !== null && typeof seeds === 'object';
  const seedMode = isFixed ? 'fixed' : 'random';
  const pickSeed = (floorId) =>
    isFixed ? (seeds[`seed${floorId}`] ?? DEFAULT_FLOOR_SEEDS[floorId]) : generateRandomSeed();

  const base = data?.statsConfig?.baseStatsLv1 || { maxHp: 80, maxMp: 50 };
  const unlockedSkills = data
    ? data.skills.filter((s) => s.unlockedByDefault && s.owner !== 'gptchan').map((s) => s.id)
    : ['bolt', 'shield', 'blade', 'burst', 'focus_pulse'];
  const equippedSkills = data
    ? [...data.defaultEquippedSkills]
    : ['bolt', 'shield', 'blade', 'burst'];

  const starterRobeMp = data?.gearsById?.robe_academy?.stats?.maxMp || 0;
  const starterRobeHp = data?.gearsById?.robe_academy?.stats?.maxHp || 0;

  return {
    saveVersion: LEGACY_SAVE_VERSION,
    seedMode,
    inDungeon: false,
    presets: [null, null, null],
    proficiencies: { alchemy: 0, appraisal: 0, explore: 0 },
    activeContracts: [],
    view: 'town',
    tab: 'town',
    inventoryTab: 'gear',
    inventoryLists: {},
    selectedEquippedSlot: null,
    selectedInvItem: null,
    inspectTab: 'summary',
    statsTab: 'numbers',
    selectedStatKey: null,
    selectedDerivedKey: null,
    gearSlotFilter: 'all',
    workshopSlotFilter: 'all',
    shopGearSlotFilter: 'all',
    codexTab: 'floors',
    townFacility: 'hub',
    workshopSubView: 'menu',
    appraiserSubView: 'appraise',
    librarySubView: 'loadout',
    selectedSkillSlot: 0,
    selectedLibrarySkillId: null,
    librarySkillDetail: false,
    selectedWorkshopGearUid: null,
    selectedWorkshopEngUid: null,
    workshopRecipeIdx: null,
    craftSlot: 'weapon',
    craftFloorId: null,
    sortieFloorId: null,
    sortieContracts: [],
    shopSubView: 'potions',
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
    floorStates: !layouts ? {} : {
      B1F: createFloorRunState('B1F', pickSeed('B1F')),
      B2F: createFloorRunState('B2F', pickSeed('B2F')),
      B3F: createFloorRunState('B3F', pickSeed('B3F')),
      B4F: createFloorRunState('B4F', pickSeed('B4F')),
      B5F: createFloorRunState('B5F', pickSeed('B5F')),
      B6F: createFloorRunState('B6F', pickSeed('B6F')),
      B7F: createFloorRunState('B7F', pickSeed('B7F')),
      B8F: createFloorRunState('B8F', pickSeed('B8F')),
      B9F: createFloorRunState('B9F', pickSeed('B9F')),
      B10F: createFloorRunState('B10F', pickSeed('B10F')),
      EX: createFloorRunState('EX', pickSeed('EX')),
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
    stabilizers: 0,
    suppressants: 0,
    pendingBlessing: null,
    runBlessing: null,
    carryCalcGauge: 0,
    carryShield: 0,
    carryEnemyShield: 0,
    ...initialTown(),
    rulesRevision: 'R1', stones: 0, metal: 0,
    trackedBook: null,
    bookWins: {},
    stepFeed: [],
    expedition: null,
    materialPity: {},
    materials: {
      outer_rivet: 0,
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
      floorExploration: {},
      floorTotals: {},
      discoveredMutations: [],
      claimedRewards: {},
    },

    inventoryGear: [
      createGear('g1', 'staff_novice'),
      createGear('g2', 'robe_academy'),
    ],
    equipped: { weapon: 'g1', armor: 'g2', acc1: null, acc2: null },
    engravingsBag: [
      { uid: 'e1', id: 'breaker_wedge', state: 'active', progress: 0 },
      { uid: 'e2', id: 'blade_flash', state: 'active', progress: 0 },
    ],
    unidentifiedRelics: [],
    skillBooks: [],
    skillMastery: {},
    unlockedSkills,
    equippedSkills,
    uidSeq: 20,
  };
}

export const LEGACY_SLOTS = Object.freeze(['weapon', 'armor', 'acc1', 'acc2']);
export const EQUIP_SLOT_ORDER = Object.freeze([...LEGACY_SLOTS,'core']);

export function getFloorState(state, floorId = state.currentFloor || 'B1F') {
  if (!state.floorStates) state.floorStates = {};
  if (!state.floorStates[floorId]) {
    const seed =
      state.seedMode === 'fixed' ? (DEFAULT_FLOOR_SEEDS[floorId] || 1042) : generateRandomSeed();
    state.floorStates[floorId] = createFloorRunState(floorId, seed);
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
    const gear = state.inventoryGear.find((g) => g?.uid === uid);
    if (gear) list.push(gear);
  }
  return list;
}

export function getAllEquippedEngravings(state) {
  const list = [];
  for (const gear of getAllEquippedGear(state)) {
    if (!Array.isArray(gear.engravings)) continue;
    for (const eng of gear.engravings) {
      if (eng) list.push(eng);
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
  if (state.party?.some(m=>m.unlockedSkills.includes(skillId)) || state.unlockedSkills?.includes(skillId)) {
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
  return getAllEquippedEngravings(state).reduce((n,e) =>
    n + (isActiveCurse(e,data) ? data.engravingsById[e.id].activeCurseCount ?? 1 : 0), 0);
}

export function getSealedCurseTarget(state, data) {
  if (!hasGear(state, 'ring_abyss_seal')) return null;
  for (const slotKey of EQUIP_SLOT_ORDER) {
    const uid = state.equipped?.[slotKey];
    if (!uid) continue;
    const gear = state.inventoryGear.find((g) => g?.uid === uid);
    if (!gear) continue;
    const engs = gear.engravings || [];
    for (let engIndex = 0; engIndex < engs.length; engIndex += 1) {
      const eng = engs[engIndex];
      if (isActiveCurse(eng, data) && !data.engravingsById[eng.id].forbidden) {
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
