import { normalizeEngravings } from './engravingCraft.js';
/**
 * Versioned Save Manager (v9) with safe localStorage fallback and v1~v8 migration.
 */

import {
  LEGACY_SAVE_VERSION as CURRENT_SAVE_VERSION,
  LEGACY_SLOTS as EQUIP_SLOT_ORDER,
  PROFICIENCY_KEYS,
  normalizeProficiencyXp,
  validId,
  validPresetName,
  validateContracts,
  DEFAULT_FLOOR_SEEDS,
  FLOOR_IDS,
  createFloorRunState,
  createLegacyState as createInitialState,
  generateRandomSeed,
  isFloorUnlocked,
  markTilesVisited,
  nextUid,
} from './state.js';
import { normalizeTown, presetCount, townEffects } from './town.js';
import { restoreExpedition } from './expeditionRisk.js';
import { normalizeBooks } from './books.js';
import { clampVitals } from './stats.js';
import { normalizeSkillMastery } from './skillMastery.js';
import { modifier, affixSlots, canWear, canInscribe, getEnhanceLevel, normalizeGearTraits } from './gear.js';
import { INVENTORY_LISTS, normalizeInventoryLists } from './inventory.js';
import { restoreSurveys, restoreFloorExploration, restoreFloorTotals } from './exploration.js';
import {
  BUCKET_TO_RARITY,
  RELIC_KINDS,
  getAppraisalDistribution,
  rollAppraisalBucket,
} from './appraiser.js';
import { createSeededRng } from './mapGenerator.js';

export const SAVE_KEY = `gemchan_labyrinth_save_v${CURRENT_SAVE_VERSION}`;
export const LEGACY_SAVE_KEYS = [
  'gemchan_labyrinth_save_v8',
  'gemchan_labyrinth_save_v7',
  'gemchan_labyrinth_save_v6',
  'gemchan_labyrinth_save_v5',
  'gemchan_labyrinth_save_v4',
  'gemchan_labyrinth_save_v3',
  'gemchan_labyrinth_save_v2',
  'gemchan_labyrinth_b1f_v2',
  'gemchan_labyrinth_save_v1',
  'gemchan_labyrinth_b1f_v1',
];

const VALID_VIEWS = new Set(['dungeon', 'town', 'system', 'inventory', 'stats']);
const VALID_BLESSING_IDS = new Set(['meal', 'warmup']);
const VALID_RELIC_KINDS = new Set(RELIC_KINDS);

function fnv1a32(str) {
  let h = 0x811c9dc5;
  const text = String(str);
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

function hasFloorProgress(floorState) {
  if (!floorState) return false;
  const flags = floorState.flags || {};
  if (
    flags.gateOpen ||
    flags.springUsed ||
    flags.eliteDead ||
    flags.bossDead ||
    flags.chestOpen ||
    flags.seniorHelped ||
    (flags.dispenserHeat || 0) > 0
  ) {
    return true;
  }
  if (Object.keys(flags.clearedTiles || {}).length > 0) return true;
  if (Object.keys(flags.mobsCleared || {}).length > 0) return true;
  if (Object.keys(flags.stepIncidents || {}).length > 0) return true;
  if (Object.keys(flags.roomsEntered || {}).length > 1) return true;
  if (Object.keys(floorState.visitedTiles || {}).length > 1) return true;
  if (
    floorState.playerPos &&
    floorState.layout?.spawnPos &&
    (floorState.playerPos.x !== floorState.layout.spawnPos.x ||
      floorState.playerPos.y !== floorState.layout.spawnPos.y)
  ) {
    return true;
  }
  return false;
}

function bytesToBase64(bytes) {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(b64) {
  if (typeof Buffer !== 'undefined') {
    return new Uint8Array(Buffer.from(b64, 'base64'));
  }
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function encodeSaveCode(state) {
  const payload = { ...state, saveVersion: state.saveVersion || CURRENT_SAVE_VERSION };
  const json = JSON.stringify(payload);
  const bytes = new TextEncoder().encode(json);
  return bytesToBase64(bytes);
}

function normalizePreset(preset) {
  if (!validPresetName(preset?.name)) return null;
  const { equipped, equippedSkills } = preset;
  if (!equipped || !EQUIP_SLOT_ORDER.every((key) => Object.hasOwn(equipped, key) &&
    (equipped[key] === null || validId(equipped[key])))) return null;
  if (!Array.isArray(equippedSkills) || equippedSkills.length !== 4 || ![...equippedSkills].every(validId)) return null;
  return {
    name: preset.name.trim(),
    equipped: Object.fromEntries(EQUIP_SLOT_ORDER.map((key) => [key, equipped[key]])),
    equippedSkills: [...equippedSkills],
  };
}

export function migrateSaveState(raw, data) {
  if (!raw || typeof raw !== 'object') {
    throw new Error('세이브 객체가 비어 있습니다.');
  }
  if (!Number.isInteger(raw.saveVersion) || raw.saveVersion < 1 || raw.saveVersion > CURRENT_SAVE_VERSION) {
    throw new Error('saveVersion이 누락되었거나 올바르지 않습니다.');
  }

  const src = structuredClone(raw);
  const sourceVersion = src.saveVersion;
  const defaults = createInitialState(data, {});
  const migrated = {
    ...defaults,
    ...src,
    saveVersion: CURRENT_SAVE_VERSION,
    equipped: {
      ...defaults.equipped,
      ...(src.equipped || {}),
    },
    materials: {
      ...defaults.materials,
      ...(src.materials || {}),
    },
  };

  const legacy = sourceVersion < 9 || src.rulesRevision !== 'R1';
  migrated.rulesRevision = 'R1';
  for (const key of ['stones','metal']) migrated[key] = Number.isSafeInteger(src[key]) && src[key] >= 0 ? src[key] : 0;
  migrated.seedMode =
    sourceVersion <= 6 ? 'random' : src.seedMode === 'fixed' ? 'fixed' : 'random';

  if (migrated.endingCleared) {
    migrated.b10fCleared = true;
  }

  if (typeof migrated.inventoryTab !== 'string' || !Object.hasOwn(INVENTORY_LISTS, migrated.inventoryTab)) {
    migrated.inventoryTab = 'gear';
  }
  migrated.inventoryLists = normalizeInventoryLists(src.inventoryLists);
  if (!EQUIP_SLOT_ORDER.includes(migrated.selectedEquippedSlot)) migrated.selectedEquippedSlot = null;
  // In v8 the same gear could be inspected from the paperdoll or a duplicate grid cell.
  const wornSlot = EQUIP_SLOT_ORDER.find((key) => migrated.equipped[key] &&
    migrated.selectedInvItem === `gear:${migrated.equipped[key]}`);
  if (wornSlot) {
    migrated.selectedInvItem = null;
    migrated.selectedEquippedSlot = wornSlot;
  }
  if (!['all', 'weapon', 'armor', 'acc'].includes(migrated.gearSlotFilter)) migrated.gearSlotFilter = 'all';
  if (!['all', 'weapon', 'armor', 'acc'].includes(migrated.workshopSlotFilter)) migrated.workshopSlotFilter = 'all';
  if (!['all', 'weapon', 'armor', 'acc'].includes(migrated.shopGearSlotFilter)) migrated.shopGearSlotFilter = 'all';
  if (!['floors', 'monsters', 'recipes'].includes(migrated.codexTab)) migrated.codexTab = 'floors';
  if (!migrated.townFacility) migrated.townFacility = 'hub';
  if (!migrated.shopFilter) migrated.shopFilter = 'all';
  if (!FLOOR_IDS.includes(migrated.currentFloor)) migrated.currentFloor = 'B1F';

  // Resolve view, tab, and inDungeon strictly per v6-or-earlier vs v7 rules
  if (sourceVersion <= 6) {
    const rawWasDungeon = src.view === 'dungeon' || (!src.view && src.tab === 'dungeon');
    if (!src.view && src.tab === 'workshop') {
      migrated.townFacility = 'workshop';
    }
    if (rawWasDungeon && isFloorUnlocked(migrated, migrated.currentFloor)) {
      migrated.inDungeon = true;
      migrated.view = 'dungeon';
      migrated.tab = 'dungeon';
    } else {
      migrated.inDungeon = false;
      migrated.view = 'town';
      migrated.tab = 'town';
    }
  } else {
    if (!src.view) {
      if (src.tab === 'workshop') {
        migrated.view = 'town';
        migrated.townFacility = 'workshop';
      } else if (VALID_VIEWS.has(src.tab)) {
        migrated.view = src.tab;
      } else {
        migrated.view = 'town';
      }
    } else if (!VALID_VIEWS.has(migrated.view)) {
      migrated.view = 'town';
    }
    migrated.tab = migrated.view;
    migrated.inDungeon = Boolean(src.inDungeon && isFloorUnlocked(migrated, migrated.currentFloor));
  }

  const rawFloors = src.floorStates && typeof src.floorStates === 'object' ? src.floorStates : {};
  migrated.floorStates = {};
  for (const fId of FLOOR_IDS) {
    const existing = rawFloors[fId];
    if (!existing || !existing.layout?.map) {
      const seed =
        migrated.seedMode === 'fixed' ? DEFAULT_FLOOR_SEEDS[fId] : generateRandomSeed();
      migrated.floorStates[fId] = createFloorRunState(fId, seed);
      continue;
    }

    existing.flags = {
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
      ...(existing.flags || {}),
    };
    if (!existing.visitedTiles || typeof existing.visitedTiles !== 'object') {
      existing.visitedTiles = {};
      if (existing.playerPos) {
        markTilesVisited(existing, existing.playerPos.x, existing.playerPos.y);
      }
    }

    if (sourceVersion <= 6) {
      if (fId !== 'EX' && migrated[`${fId.toLowerCase()}Cleared`]) {
        existing.flags.bossDead = true;
      }
      if (migrated.inDungeon && migrated.currentFloor === fId) {
        existing.needsReroll = false;
      } else if (hasFloorProgress(existing)) {
        existing.needsReroll = true;
      } else {
        existing.needsReroll = Boolean(existing.needsReroll);
      }
    } else {
      existing.needsReroll = Boolean(existing.needsReroll);
    }
    migrated.floorStates[fId] = existing;
  }

  if (!Array.isArray(migrated.unidentifiedRelics)) migrated.unidentifiedRelics = [];
  if (!Array.isArray(migrated.discoveredRecipes)) migrated.discoveredRecipes = [];
  if (!Array.isArray(migrated.stepFeed)) migrated.stepFeed = [];
  const mergedMutations = Array.from(
    new Set([...(migrated.discoveredRecipes || []), ...(src.codex?.discoveredMutations || [])])
  );
  migrated.codex = {
    seenMobs: { ...(src.codex?.seenMobs || {}) },
    floorTotals: restoreFloorTotals(src.codex?.floorTotals),
    floorExploration: restoreFloorExploration(migrated, src.codex?.floorExploration, sourceVersion),
    discoveredMutations: mergedMutations,
    claimedRewards: { ...(src.codex?.claimedRewards || {}) },
  };
  restoreSurveys(migrated,legacy ? {} : src.codex?.surveys);
  if (typeof migrated.antidotes !== 'number') migrated.antidotes = 1;
  if (typeof migrated.manaPotions !== 'number') migrated.manaPotions = 0;
  if (typeof migrated.etherAmpoules !== 'number') migrated.etherAmpoules = 0;
  if (typeof migrated.unstableManaDrinks !== 'number') migrated.unstableManaDrinks = 0;
  if (typeof migrated.chantElixirs !== 'number') migrated.chantElixirs = 0;
  migrated.stabilizers =
    Number.isFinite(Number(migrated.stabilizers)) && Number(migrated.stabilizers) >= 0
      ? Math.trunc(Number(migrated.stabilizers))
      : 0;
  migrated.suppressants =
    Number.isFinite(Number(migrated.suppressants)) && Number(migrated.suppressants) >= 0
      ? Math.trunc(Number(migrated.suppressants))
      : 0;
  normalizeTown(migrated);
  migrated.extractedAffixes=(Array.isArray(src.extractedAffixes)?src.extractedAffixes:[])
    .filter(m=>modifier(data,m?.id) && [1,2,3].includes(m.tier)).map(({id,tier})=>({id,tier}));
  const inn = townEffects(migrated,'inn');
  const validBlessing = id => VALID_BLESSING_IDS.has(id) || (!!inn.unlockBlessing && id === inn.unlockBlessing.id);
  migrated.pendingBlessing =
    sourceVersion <= 6
      ? null
      : validBlessing(src.pendingBlessing)
        ? src.pendingBlessing
        : null;
  migrated.runBlessing =
    sourceVersion >= 7 &&
    migrated.inDungeon &&
    src.runBlessing &&
    validBlessing(src.runBlessing.id) &&
    Number.isFinite(Number(src.runBlessing.remaining)) &&
    Math.trunc(Number(src.runBlessing.remaining)) > 0
      ? { id: src.runBlessing.id, remaining: Math.trunc(Number(src.runBlessing.remaining)) }
      : null;

  const second = src.extraBlessing;
  migrated.extraBooking = !migrated.inDungeon && inn.maxBookedBlessings===2 && migrated.pendingBlessing &&
    validBlessing(src.extraBooking) && migrated.pendingBlessing!==src.extraBooking ? src.extraBooking : null;
  migrated.extraBlessing = migrated.inDungeon && inn.maxBookedBlessings===2 && second &&
    validBlessing(second.id) && second.id !== migrated.runBlessing?.id && Number.isInteger(second.remaining) && second.remaining>0
      ? {id:second.id,remaining:Math.min(4,second.remaining)} : null;
  if (typeof migrated.carryCalcGauge !== 'number') migrated.carryCalcGauge = 0;
  if (typeof migrated.carryShield !== 'number') migrated.carryShield = 0;
  if (typeof migrated.exDepth !== 'number' || migrated.exDepth < 1) migrated.exDepth = 1;
  if (typeof migrated.exMaxDepth !== 'number' || migrated.exMaxDepth < 1) migrated.exMaxDepth = migrated.exDepth;
  if (typeof migrated.winStreak !== 'number') migrated.winStreak = 0;

  // Backfill skillBooks array (deduplicated & validated against loaded skills)
  if (!Array.isArray(migrated.skillBooks)) {
    migrated.skillBooks = [];
  } else {
    migrated.skillBooks = Array.from(
      new Set(
        migrated.skillBooks.filter((id) =>
          typeof id === 'string' && (!data?.skillsById || Object.hasOwn(data.skillsById, id))
        )
      )
    );
  }

  // Backfill missing engraving UIDs once on load for Ring of Abyss Seal deterministic targeting
  if (Array.isArray(migrated.engravingsBag)) {
    for (const eng of migrated.engravingsBag) {
      if (eng && !eng.uid) eng.uid = nextUid(migrated, 'e');
    }
  }
  migrated.inventoryGear = Array.isArray(migrated.inventoryGear)
    ? migrated.inventoryGear.filter((g) => g && typeof g === 'object' && !Array.isArray(g))
    : [];
  for (const gear of migrated.inventoryGear) {
    if (legacy) {
      // The old quality was a bonus counter, not a percentage. Never penalize an old item.
      Object.assign(gear, normalizeGearTraits({affixId: sourceVersion >= 9 ? gear.affixId : null}));
      gear.freeReforge = true;
      delete gear.affixes;
    } else {
      Object.assign(gear, normalizeGearTraits(gear));
      gear.freeReforge = gear.freeReforge === true;
      if (gear.affixes) gear.affixes = affixSlots(gear,data);
    }
    if (sourceVersion < 9 || !canInscribe(data, gear, gear.inscription)) delete gear.inscription;
    if (!canWear(migrated,gear)) {
      for (const key of EQUIP_SLOT_ORDER) if (migrated.equipped[key] === gear.uid) migrated.equipped[key] = null;
    }
    gear.enhance = getEnhanceLevel(gear);
    gear.fractured = Boolean(gear.fractured);
    gear.locked = sourceVersion >= 8 && gear.locked === true;
    const sockets = Array.isArray(gear.engravings) ? gear.engravings : [gear.engravings];
    gear.engravings = sockets.filter((eng) => validId(eng?.id));
    for (const eng of gear.engravings) {
      if (!eng.uid) eng.uid = nextUid(migrated, 'e');
    }
  }

  // Unidentified relic migration: deterministic FNV-1a roll using legacy 18 rows (no mythic, no label inference)
  for (const relic of migrated.unidentifiedRelics) {
    if (!relic || typeof relic !== 'object') continue;
    if (Object.hasOwn(relic, 'targetSlot') && relic.targetSlot === undefined) relic.targetSlot = null;
    if (!relic.uid) relic.uid = nextUid(migrated, 'r');
    if (sourceVersion <= 6) {
      if (VALID_RELIC_KINDS.has(relic.kind)) {
        const dist = getAppraisalDistribution(relic.source, relic.kind, relic.floorId);
        const hashInput = [relic.uid, relic.source ?? '', relic.kind ?? '', relic.floorId ?? ''].join('|');
        const rng = createSeededRng(fnv1a32(hashInput));
        const bucket = dist ? rollAppraisalBucket(dist.weights, rng) : null;
        relic.rolledRarity = (bucket && BUCKET_TO_RARITY[bucket]) || '일반';
      }
    }
    // For v7+, keep relic.rolledRarity verbatim (corrupted values remain blocked on appraisal).
  }

  // Backfill Library skill fields when migrating from v1/v2 saves
  if (!Array.isArray(migrated.unlockedSkills) || migrated.unlockedSkills.length === 0) {
    migrated.unlockedSkills = [...defaults.unlockedSkills];
  } else if (data?.skillsById) {
    migrated.unlockedSkills = [...new Set(migrated.unlockedSkills.filter(id => typeof id === 'string' && Object.hasOwn(data.skillsById, id)))];
    if (migrated.unlockedSkills.length === 0) {
      migrated.unlockedSkills = [...defaults.unlockedSkills];
    }
  }

  if (!Array.isArray(migrated.equippedSkills) || migrated.equippedSkills.length === 0) {
    migrated.equippedSkills = [...defaults.equippedSkills];
  } else if (data?.skillsById) {
    migrated.equippedSkills = migrated.equippedSkills.filter(
      (id) => Boolean(data.skillsById[id]) && migrated.unlockedSkills.includes(id)
    );
    for (const fallbackId of defaults.equippedSkills) {
      if (migrated.equippedSkills.length >= (data.maxEquippedSkills || 4)) break;
      if (!migrated.equippedSkills.includes(fallbackId)) {
        if (!migrated.unlockedSkills.includes(fallbackId)) {
          migrated.unlockedSkills.push(fallbackId);
        }
        migrated.equippedSkills.push(fallbackId);
      }
    }
  }

  if (data?.skillsById) normalizeSkillMastery(migrated, data);

  const v8 = sourceVersion >= 8;
  migrated.presets = Array.from({length:presetCount(migrated)},(_,i) =>
    v8 && Array.isArray(src.presets) ? normalizePreset(src.presets[i]) : null
  );
  normalizeEngravings(migrated,data);
  migrated.proficiencies = Object.fromEntries(PROFICIENCY_KEYS.map((key) =>
    [key, v8 ? normalizeProficiencyXp(src.proficiencies?.[key]) : 0]
  ));
  migrated.activeContracts =
    v8 && src.inDungeon === true && migrated.inDungeon && FLOOR_IDS.includes(src.currentFloor) &&
    !validateContracts(migrated, src.currentFloor, src.activeContracts)
      ? [...src.activeContracts] : [];

  if (data?.statsConfig && data?.gearsById) {
    clampVitals(migrated, data);
  }

  migrated.carryEnemyShield = Number.isSafeInteger(src.carryEnemyShield) && src.carryEnemyShield > 0 ? src.carryEnemyShield : 0;
  delete migrated.tacticalMode;
  restoreExpedition(migrated);
  normalizeBooks(migrated, data);
  return migrated;
}

export function decodeSaveCode(text, data) {
  const trimmed = (text || '').trim();
  if (!trimmed) {
    throw new Error('세이브 코드가 비어 있습니다.');
  }

  let parsed = null;
  if (trimmed.startsWith('{')) {
    parsed = JSON.parse(trimmed);
  } else {
    const bytes = base64ToBytes(trimmed);
    const json = new TextDecoder().decode(bytes);
    parsed = JSON.parse(json);
  }

  return migrateSaveState(parsed, data);
}

export function createSaveManager({
  storage = typeof globalThis !== 'undefined' ? getDefaultStorage() : null,
  key = SAVE_KEY,
  legacyKeys = LEGACY_SAVE_KEYS,
  data = null,
} = {}) {
  let storageAvailable = Boolean(storage);
  let lastError = null;
  let memoryBackup = null;

  function save(state) {
    const serialized = JSON.stringify({
      ...state,
      saveVersion: CURRENT_SAVE_VERSION,
    });
    memoryBackup = serialized;

    if (!storage) {
      storageAvailable = false;
      return { ok: false, fallback: 'memory', error: 'storage_unavailable' };
    }

    try {
      storage.setItem(key, serialized);
      storageAvailable = true;
      lastError = null;
      return { ok: true, fallback: null, error: null };
    } catch (err) {
      storageAvailable = false;
      lastError = err?.message || String(err);
      return { ok: false, fallback: 'memory', error: lastError };
    }
  }

  function load() {
    if (!storage) {
      storageAvailable = false;
      if (memoryBackup) {
        return { ok: true, state: migrateSaveState(JSON.parse(memoryBackup), data), source: 'memory' };
      }
      return { ok: false, state: null, source: 'none' };
    }

    try {
      let raw = storage.getItem(key);
      let loadedFromLegacy = false;
      if (!raw && Array.isArray(legacyKeys)) {
        for (const lk of legacyKeys) {
          raw = storage.getItem(lk);
          if (raw) {
            loadedFromLegacy = true;
            break;
          }
        }
      }
      storageAvailable = true;
      lastError = null;
      if (!raw) return { ok: false, state: null, source: 'empty' };
      const parsed = JSON.parse(raw);
      const migrated = migrateSaveState(parsed, data);
      if (loadedFromLegacy || parsed.saveVersion < CURRENT_SAVE_VERSION || parsed.rulesRevision !== 'R1') {
        save(migrated);
      }
      return { ok: true, state: migrated, source: 'storage' };
    } catch (err) {
      storageAvailable = false;
      lastError = err?.message || String(err);
      if (memoryBackup) {
        try {
          return {
            ok: true,
            state: migrateSaveState(JSON.parse(memoryBackup), data),
            source: 'memory',
          };
        } catch {
          return { ok: false, state: null, source: 'error', error: lastError };
        }
      }
      return { ok: false, state: null, source: 'error', error: lastError };
    }
  }

  function clear() {
    memoryBackup = null;
    if (!storage) return;
    try {
      storage.removeItem(key);
      for (const lk of legacyKeys || []) {
        storage.removeItem(lk);
      }
    } catch (err) {
      storageAvailable = false;
      lastError = err?.message || String(err);
    }
  }

  return {
    save,
    load,
    clear,
    encode: encodeSaveCode,
    decode: (code) => decodeSaveCode(code, data),
    getStatus: () => ({
      saveVersion: CURRENT_SAVE_VERSION,
      storageAvailable,
      lastError,
    }),
  };
}

function getDefaultStorage() {
  try {
    return globalThis.localStorage || null;
  } catch {
    return null;
  }
}
