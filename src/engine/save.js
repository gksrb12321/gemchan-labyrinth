/**
 * Versioned Save Manager (v6) with safe localStorage fallback and v1~v5 seamless migration.
 */

import {
  CURRENT_SAVE_VERSION,
  DEFAULT_FLOOR_SEEDS,
  FLOOR_IDS,
  createFloorRunState,
  createInitialState,
  markTilesVisited,
  nextUid,
} from './state.js';

export const SAVE_KEY = 'gemchan_labyrinth_save_v6';
export const LEGACY_SAVE_KEYS = [
  'gemchan_labyrinth_save_v5',
  'gemchan_labyrinth_save_v4',
  'gemchan_labyrinth_save_v3',
  'gemchan_labyrinth_save_v2',
  'gemchan_labyrinth_b1f_v2',
];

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

export function migrateSaveState(raw, data) {
  if (!raw || typeof raw !== 'object') {
    throw new Error('세이브 객체가 비어 있습니다.');
  }
  if (typeof raw.saveVersion !== 'number' || raw.saveVersion < 1) {
    throw new Error('saveVersion이 누락되었거나 올바르지 않습니다.');
  }

  const defaults = createInitialState(data);
  const migrated = {
    ...defaults,
    ...raw,
    saveVersion: CURRENT_SAVE_VERSION,
    equipped: {
      ...defaults.equipped,
      ...(raw.equipped || {}),
    },
    materials: {
      ...defaults.materials,
      ...(raw.materials || {}),
    },
  };

  if (!raw.view) {
    if (raw.tab === 'workshop') {
      migrated.view = 'town';
      migrated.townFacility = 'workshop';
    } else if (['dungeon', 'town', 'system', 'inventory', 'stats'].includes(raw.tab)) {
      migrated.view = raw.tab;
    } else {
      migrated.view = 'dungeon';
    }
  }
  if (!migrated.inventoryTab) migrated.inventoryTab = 'gear';
  if (!['all', 'weapon', 'armor', 'acc'].includes(migrated.gearSlotFilter)) migrated.gearSlotFilter = 'all';
  if (!['all', 'weapon', 'armor', 'acc'].includes(migrated.workshopSlotFilter)) migrated.workshopSlotFilter = 'all';
  if (!['all', 'weapon', 'armor', 'acc'].includes(migrated.shopGearSlotFilter)) migrated.shopGearSlotFilter = 'all';
  if (!['floors', 'monsters', 'recipes'].includes(migrated.codexTab)) migrated.codexTab = 'floors';
  if (!migrated.townFacility) migrated.townFacility = 'hub';
  if (!migrated.shopFilter) migrated.shopFilter = 'all';
  if (!FLOOR_IDS.includes(migrated.currentFloor)) migrated.currentFloor = 'B1F';

  migrated.floorStates = migrated.floorStates || {};
  for (const fId of FLOOR_IDS) {
    const existing = migrated.floorStates[fId];
    if (!existing || !existing.layout?.map) {
      migrated.floorStates[fId] = createFloorRunState(fId, DEFAULT_FLOOR_SEEDS[fId]);
    } else {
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
    }
  }

  if (!Array.isArray(migrated.unidentifiedRelics)) migrated.unidentifiedRelics = [];
  if (!Array.isArray(migrated.discoveredRecipes)) migrated.discoveredRecipes = [];
  if (!Array.isArray(migrated.stepFeed)) migrated.stepFeed = [];
  const mergedMutations = Array.from(
    new Set([...(migrated.discoveredRecipes || []), ...(raw.codex?.discoveredMutations || [])])
  );
  migrated.codex = {
    seenMobs: { ...(raw.codex?.seenMobs || {}) },
    discoveredMutations: mergedMutations,
    claimedRewards: { ...(raw.codex?.claimedRewards || {}) },
  };
  if (typeof migrated.antidotes !== 'number') migrated.antidotes = 1;
  if (typeof migrated.manaPotions !== 'number') migrated.manaPotions = 0;
  if (typeof migrated.etherAmpoules !== 'number') migrated.etherAmpoules = 0;
  if (typeof migrated.unstableManaDrinks !== 'number') migrated.unstableManaDrinks = 0;
  if (typeof migrated.chantElixirs !== 'number') migrated.chantElixirs = 0;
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
          typeof id === 'string' && (!data?.skillsById || Boolean(data.skillsById[id]))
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
  if (Array.isArray(migrated.inventoryGear)) {
    for (const gear of migrated.inventoryGear) {
      if (!gear || !Array.isArray(gear.engravings)) continue;
      for (const eng of gear.engravings) {
        if (eng && !eng.uid) eng.uid = nextUid(migrated, 'e');
      }
    }
  }

  // Backfill Library skill fields when migrating from v1/v2 saves
  if (!Array.isArray(migrated.unlockedSkills) || migrated.unlockedSkills.length === 0) {
    migrated.unlockedSkills = [...defaults.unlockedSkills];
  } else if (data?.skillsById) {
    migrated.unlockedSkills = migrated.unlockedSkills.filter((id) => Boolean(data.skillsById[id]));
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
      if (!raw && Array.isArray(legacyKeys)) {
        for (const lk of legacyKeys) {
          raw = storage.getItem(lk);
          if (raw) break;
        }
      }
      storageAvailable = true;
      lastError = null;
      if (!raw) return { ok: false, state: null, source: 'empty' };
      const parsed = JSON.parse(raw);
      return { ok: true, state: migrateSaveState(parsed, data), source: 'storage' };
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
