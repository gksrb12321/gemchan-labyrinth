import { recoveryRate } from './engravingEffects.js';
/**
 * Multi-floor Dungeon engine (B1F~B10F + EX Eternal Corridor), node-link edition:
 * - (x, y) is a ROOM on a 6x6 / 7x7 grid; you can only move along `layout.links`,
 * - new rooms are entered one at a time, already entered rooms can be fast-travelled to,
 * - plain rooms pay out exactly once; every revisit is a flavour line with zero resource change,
 * - room/elite/boss/ending resolution keeps the same return shapes as the tile version.
 */

import {
  FLOOR_IDS,
  addProficiencyXp,
  getProficiencyLevel,
  healingMultiplier,
  validateContracts,
  createFloorRunState,
  generateRandomSeed,
  getActiveCurseCount,
  getFloorState,
  getFloorUnlockRequirementText,
  isFloorUnlocked,
  markTilesVisited,
} from './state.js';
import { getEffectiveStats } from './stats.js';
import { beginExpedition, endExpedition, pursuer } from './expeditionRisk.js';
import { resolveDungeonEvent } from './events.js';
import { placeEventPacks, resolvePackedEvent, restorePackedMap } from './eventPack.js';
import { tryDropSkillBook } from './library.js';
import { pickDialogue } from './dataLoader.js';
import { grantUnidentifiedRelic } from './appraiser.js';
import { innMenu } from './workshop.js';
import { townEffects } from './town.js';
import { recordSurvey, recordFloorExploration } from './exploration.js';
import { roomMonster } from './tactics.js';

export { getFloorExplorationStats } from './exploration.js';

export const VALID_FLOORS = [...FLOOR_IDS];

const NODE_MAP_VERSION = 2;

export const MOB_TILE_MAP = Object.freeze({
  m: 'goblin_raider',
  s: 'mirror_slime',
  v: 'spore_vine',
  h: 'corroded_homunculus',
  l: 'mana_leech',
  d: 'overvolt_drone',
  f: 'frost_skeleton',
  g: 'gravity_eye',
  r: 'rift_hound',
  w: 'curse_wraith',
  i: 'mirror_wisp',
  p: 'ash_pyro',
  k: 'bell_silencer',
  q: 'formula_cutter',
  n: 'scale_knight',
  b: 'bug_apostle',
  x: 'ex_rift_stalker',
});

export const EVENT_TILES = new Set([
  'N',
  'C',
  'D',
  'A',
  'T',
  'L',
  'H',
  'E',
  'P',
  'B',
  '?',
  ...Object.keys(MOB_TILE_MAP),
]);

/** Multiplier for the gold/shards found in plain rooms on the first visit (Stage 6-1: 40%). */
const ROOM_LOOT_SCALE = 0.4;

const roomKey = (x, y) => `${x},${y}`;

function floorIdOf(state, floorOrLayout) {
  if (typeof floorOrLayout === 'string') return floorOrLayout;
  return floorOrLayout?.floorId || state.currentFloor || 'B1F';
}

function markRoomEntered(fState, x, y) {
  fState.flags.roomsEntered[roomKey(x, y)] = true;
  markTilesVisited(fState, x, y);
}

/**
 * Returns the floor state, converting a pre-5.5 tile-map save in place the first time it is seen.
 * One-off rewards already taken (elite, chest, spring, boss) stay taken after the conversion.
 */
export function ensureNodeFloor(state, floorId = state.currentFloor || 'B1F') {
  const fState = getFloorState(state, floorId);
  if (!fState.flags) fState.flags = {};
  const { flags } = fState;
  const hasNodeLayout = Array.isArray(fState.layout?.links);
  if (hasNodeLayout && flags.mapVersion === NODE_MAP_VERSION && flags.roomsEntered) return fState;

  if (!hasNodeLayout) {
    fState.layout = createFloorRunState(floorId, fState.seed || fState.layout?.seed || 1000).layout;
  }
  const { layout } = fState;
  const isRoom = (key) => {
    const [x, y] = key.split(',').map(Number);
    return (layout.map[y]?.[x] ?? '#') !== '#';
  };
  const pos = fState.playerPos;
  const isStale =
    !hasNodeLayout ||
    !pos ||
    !isRoom(roomKey(pos.x, pos.y)) ||
    Object.keys({ ...fState.visitedTiles, ...flags.stepIncidents }).some((key) => !isRoom(key));

  if (isStale) {
    // Old coordinates mean nothing on the new grid
    fState.playerPos = { ...layout.spawnPos };
    fState.visitedTiles = {};
    flags.mobsCleared = {};
    flags.clearedTiles = {};
    flags.stepIncidents = {};
    flags.roomSpecials = {};
    flags.gateOpen = false;
  }
  if (!flags.mobsCleared) flags.mobsCleared = {};
  if (!flags.clearedTiles) flags.clearedTiles = {};
  if (!flags.stepIncidents) flags.stepIncidents = {};
  fState.visitedTiles = {};
  flags.roomsEntered = {};
  flags.mapVersion = NODE_MAP_VERSION;
  markRoomEntered(fState, layout.spawnPos.x, layout.spawnPos.y);
  markRoomEntered(fState, fState.playerPos.x, fState.playerPos.y);
  return fState;
}

/**
 * Moves the player back to the floor spawn room without re-triggering room events or incidents.
 */
export function returnPlayerToFloorSpawn(state, floorId = state.currentFloor || 'B1F') {
  const fState = getFloorState(state, floorId);
  if (!fState?.layout?.spawnPos) return fState;
  const hasNodeLayout = Array.isArray(fState.layout.links);
  if (hasNodeLayout) ensureNodeFloor(state, floorId);
  const spawn = fState.layout.spawnPos;
  const spawnKey = roomKey(spawn.x, spawn.y);
  fState.playerPos = { x: spawn.x, y: spawn.y };
  if (!fState.flags) fState.flags = {};
  if (!fState.flags.stepIncidents) fState.flags.stepIncidents = {};
  fState.flags.stepIncidents[spawnKey] = true;
  if (hasNodeLayout) {
    markRoomEntered(fState, spawn.x, spawn.y);
  } else {
    markTilesVisited(fState, spawn.x, spawn.y);
  }
  return fState;
}

function getLayout(state, floorOrLayout) {
  if (floorOrLayout?.map && Array.isArray(floorOrLayout.links)) return floorOrLayout;
  return ensureNodeFloor(state, floorIdOf(state, floorOrLayout)).layout;
}

function getActiveFlags(state, floorOrLayout) {
  const fId = floorIdOf(state, floorOrLayout);
  if (state.floorStates?.[fId]) return state.floorStates[fId].flags;
  return state.flags || {};
}

export function isMistTile(floorState, x, y) {
  const key = roomKey(x, y);
  if (floorState?.flags?.ventilation?.clear?.includes(key)) return false;
  return Boolean(floorState?.layout?.mistTiles?.[key]);
}

export function isZoneTile(floorState, x, y) {
  if (floorState?.floorId === 'B2F') return isMistTile(floorState, x, y);
  return Boolean(
    floorState?.layout?.zoneTiles?.[`${x},${y}`] || floorState?.layout?.mistTiles?.[`${x},${y}`]
  );
}

const FLOOR_ZONE_CHAR = Object.freeze({
  B2F: '~',
  B3F: '^',
  B4F: '*',
  B5F: '@',
  B6F: '=',
  B7F: '%',
  B8F: '!',
  B9F: '$',
  B10F: '&',
  EX: '+',
});

export const FLOOR_BASE_CHARS = new Set(['.', '~', '^', '*', '@', '=', '%', '!', '$', '&', '+', 'W']);

/** Room chars that never held a monster, event or landmark. */
const PLAIN_ROOM_CHARS = new Set([...FLOOR_BASE_CHARS].filter((ch) => ch !== 'W'));

export function getTileChar(state, floorOrLayout, x, y) {
  const { map } = getLayout(state, floorOrLayout);
  const fId = floorIdOf(state, floorOrLayout);
  const fState = state.floorStates?.[fId];
  const flags = getActiveFlags(state, floorOrLayout);
  const key = `${x},${y}`;
  const ch = map[y]?.[x] ?? '#';
  const zoneCh = FLOOR_ZONE_CHAR[fId];
  const baseFloor = zoneCh && isZoneTile(fState, x, y) ? zoneCh : '.';

  if (fState?.layout?.packedMap?.[key]) return flags.clearedTiles?.[key] ? baseFloor : '?';
  if (ch === 'L' && flags.gateOpen) return baseFloor;
  if (ch === 'E' && flags.eliteDead) return baseFloor;
  if (ch === 'B' && flags.bossDead) return baseFloor;
  if (MOB_TILE_MAP[ch] && flags.mobsCleared?.[key]) return baseFloor;
  if (['N', 'C', 'A', 'T', '?', 'D'].includes(ch) && flags.clearedTiles?.[key]) return baseFloor;
  if (ch === 'P' && flags.chestOpen) return baseFloor;
  if (ch === 'H' && flags.springUsed) return baseFloor;
  return ch;
}

/** True when (x, y) is a room. Whether you may enter it from here is `canEnterRoom`. */
export function isWalkable(state, floorOrLayout, x, y) {
  return getTileChar(state, floorOrLayout, x, y) !== '#';
}

/** Link state between two rooms: 'open', 'locked' (shortcut gate still shut) or null (no link). */
export function getLinkState(state, floorOrLayout, x1, y1, x2, y2) {
  const a = roomKey(x1, y1);
  const b = roomKey(x2, y2);
  const link = getLayout(state, floorOrLayout).links.find(
    (l) => (l.a === a && l.b === b) || (l.a === b && l.b === a)
  );
  if (!link) return null;
  return link.gate && !getActiveFlags(state, floorOrLayout).gateOpen ? 'locked' : 'open';
}

export function isRoomEntered(state, floorOrLayout, x, y) {
  return Boolean(getActiveFlags(state, floorOrLayout).roomsEntered?.[roomKey(x, y)]);
}

function isHostileRoom(state, floorOrLayout, x, y) {
  const ch = getTileChar(state, floorOrLayout, x, y);
  return ch === 'E' || ch === 'B' || Boolean(MOB_TILE_MAP[ch]);
}

/**
 * One-room move check. An unbeaten monster blocks the way forward:
 * from its room you can only step back into rooms you have already entered.
 */
export function canEnterRoom(state, floorOrLayout, fromX, fromY, toX, toY) {
  if (getLinkState(state, floorOrLayout, fromX, fromY, toX, toY) !== 'open') return false;
  return (
    isRoomEntered(state, floorOrLayout, toX, toY) ||
    !isHostileRoom(state, floorOrLayout, fromX, fromY)
  );
}

const ROOM_DIRS = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];

/**
 * Shortest route along the links (name and signature kept from the tile version).
 * - Unentered room: only reachable when directly linked to (sx, sy).
 * - Entered room: fast travel through entered rooms that have nothing left to trigger.
 * - `{ ignoreFog: true }` ignores both rules and only respects links and the gate
 *   (for map connectivity tests and simulators).
 */
export function findPathAStar(state, floorOrLayout, sx, sy, tx, ty, { ignoreFog = false } = {}) {
  if (!isWalkable(state, floorOrLayout, tx, ty)) return null;
  if (sx === tx && sy === ty) return [];

  const startKey = roomKey(sx, sy);
  const targetKey = roomKey(tx, ty);
  const cameFrom = new Map([[startKey, null]]);
  const queue = [{ x: sx, y: sy }];

  for (let i = 0; i < queue.length; i += 1) {
    const cur = queue[i];
    const curKey = roomKey(cur.x, cur.y);
    for (const [dx, dy] of ROOM_DIRS) {
      const nx = cur.x + dx;
      const ny = cur.y + dy;
      const nKey = roomKey(nx, ny);
      if (cameFrom.has(nKey)) continue;

      if (ignoreFog) {
        if (getLinkState(state, floorOrLayout, cur.x, cur.y, nx, ny) !== 'open') continue;
      } else {
        if (!canEnterRoom(state, floorOrLayout, cur.x, cur.y, nx, ny)) continue;
        const entered = isRoomEntered(state, floorOrLayout, nx, ny);
        if (nKey === targetKey) {
          if (!entered && curKey !== startKey) continue;
        } else if (!entered || EVENT_TILES.has(getTileChar(state, floorOrLayout, nx, ny))) {
          continue;
        }
      }

      cameFrom.set(nKey, curKey);
      if (nKey === targetKey) {
        const path = [];
        for (let key = nKey; key !== startKey; key = cameFrom.get(key)) {
          const [px, py] = key.split(',').map(Number);
          path.unshift({ x: px, y: py });
        }
        return path;
      }
      queue.push({ x: nx, y: ny });
    }
  }

  return null;
}

const SAFE_EVENTS = new Set(['evt_warm_spring', 'evt_purify_pool']);
const REWARD_EVENTS = new Set(['evt_twin_chests', 'evt_relic_case', 'evt_collapsing_vault']);

/** Orb colour of a room: 'normal' | 'danger' | 'reward' | 'event' | 'safe' | 'cleared'. */
export function getRoomOrb(state, floorOrLayout, x, y) {
  const ch = getTileChar(state, floorOrLayout, x, y);
  if (ch === 'W' || MOB_TILE_MAP[ch]) return 'normal';
  if (ch === 'E' || ch === 'B') return 'danger';
  if (ch === 'P') return 'reward';
  if (ch === 'H') return 'safe';
  if (ch === 'L') return 'event';
  if (EVENT_TILES.has(ch)) {
    const layout = getLayout(state, floorOrLayout);
    const packed = layout.packedMap?.[roomKey(x, y)];
    if (packed) return packed.startsWith('chest_') ? 'reward' : 'event';
    const eventId = layout.eventMap?.[roomKey(x, y)];
    if (SAFE_EVENTS.has(eventId)) return 'safe';
    return REWARD_EVENTS.has(eventId) ? 'reward' : 'event';
  }
  // Plain floor: either a plain room not entered yet, or a room with nothing left in it
  const wasPlain = PLAIN_ROOM_CHARS.has(getLayout(state, floorOrLayout).map[y][x]);
  return wasPlain && !isRoomEntered(state, floorOrLayout, x, y) ? 'normal' : 'cleared';
}

/**
 * Moves the player exactly ONE room along an open link and returns the room's char.
 */
export function stepOneTile(state, floorOrLayout, step) {
  const floorId = floorIdOf(state, floorOrLayout);
  const fState = ensureNodeFloor(state, floorId);
  const { x: px, y: py } = fState.playerPos;
  if (!step || !canEnterRoom(state, fState.layout, px, py, step.x, step.y)) {
    return { moved: false, tile: null, x: px, y: py };
  }
  const key = roomKey(step.x, step.y);
  const firstVisit = !fState.flags.roomsEntered[key];
  const firstPlain = firstVisit && state.inDungeon && state.currentFloor === floorId
    && PLAIN_ROOM_CHARS.has(fState.layout.map[step.y][step.x])
    && !fState.flags.stepIncidents[key];
  if (firstPlain && state.expedition?.noise === 3 && pursuitTile(state, step.x, step.y)) {
    // Claim the normal-room incident before saving the combat entry point.
    state.expedition.pursuitActive = true;
  }
  fState.playerPos = { x: step.x, y: step.y };
  markRoomEntered(fState, step.x, step.y);
  if (firstVisit) recordFloorExploration(state, floorId);
  if (firstPlain) addProficiencyXp(state, 'explore', 1);
  const tile = getTileChar(state, fState.layout, step.x, step.y);
  return {
    moved: true,
    tile,
    isMajorEvent: EVENT_TILES.has(tile),
    x: step.x,
    y: step.y,
  };
}

export function stepAlongPath(state, floorOrLayout, path) {
  const fState = ensureNodeFloor(state, floorIdOf(state, floorOrLayout));

  if (!path || path.length === 0) {
    return { moved: false, stoppedTile: null, x: fState.playerPos.x, y: fState.playerPos.y };
  }

  let moved = false;
  for (const step of path) {
    const res = stepOneTile(state, fState.layout, step);
    if (!res.moved) break;
    moved = true;
    if (res.isMajorEvent) {
      return { moved: true, stoppedTile: res.tile, x: res.x, y: res.y };
    }
  }

  return {
    moved,
    stoppedTile: getTileChar(state, fState.layout, fState.playerPos.x, fState.playerPos.y),
    x: fState.playerPos.x,
    y: fState.playerPos.y,
  };
}

const FLOOR_HAZARD_FLAVOR = Object.freeze({
  B1F: '무너진 천장 낙석',
  B2F: '바닥 포자 주머니 파열',
  B3F: '과전압 배선 누전 스파크',
  B4F: '살얼음 냉기 분출',
  B5F: '국소 중력 왜곡 파동',
  B6F: '침수된 기억의 소용돌이',
  B7F: '바닥 화로 불티 비산',
  B8F: '잔류 무음 공명 충격',
  B9F: '심판정 황금 추 흔들림',
  B10F: '근원 코드 버그 노이즈',
  EX: '영원 균열 시공 파열',
});

const FLOOR_LORE_QUIPS = Object.freeze({
  B1F: '벽에 고대 수련생 낙서가 있네? 풋, 나보다 마력 제어 못했구나~',
  B2F: '유리 온실 배관에 연금술 흔적이 짙어. 포자만 조심하면 보물 천지네!',
  B3F: '동력 코일이 윙윙 울리고 있어... 연산 회로가 저절로 예열되는 느낌이야!',
  B4F: '서고 바닥이 꽁꽁 얼어붙었어. 발끝에 마력 둘러 두길 잘했지~',
  B5F: '한 걸음마다 발이 붕 뜨네? 중력 반전 타이밍만 읽으면 껌이지!',
  B6F: '물웅덩이에 낯선 마도사의 기억 조각이 비쳐... 쓸 만한 술식만 훔쳐 갈래♡',
  B7F: '열기 때문에 리본이 다 뜨끈해졌잖아! 빨리 털고 나가자!',
  B8F: '발소리조차 먹히는 무음 회랑... 내 천재적 물리 검술을 보여 줄 때네!',
  B9F: '황금 천칭이 내 발걸음 무게까지 재고 있어. 공리 따위 부숴 버리지 뭐~',
  B10F: '디버그 제로 코어의 맥동이 발바닥까지 전해져! 드디어 끝을 보겠네♡',
  EX: '끝없는 영원 균열... 전설 장비랑 촉매가 발에 채이는 파밍 천국이야♡',
});

const FLOOR_AMBUSH_MOB = Object.freeze({
  B1F: 'goblin_raider',
  B2F: 'spore_vine',
  B3F: 'mana_leech',
  B4F: 'frost_skeleton',
  B5F: 'rift_hound',
  B6F: 'curse_wraith',
  B7F: 'ash_pyro',
  B8F: 'bell_silencer',
  B9F: 'scale_knight',
  B10F: 'bug_apostle',
  EX: 'ex_rift_stalker',
});

function pushStepFeed(state, entry) {
  if (!entry.quiet) recordSurvey(state,entry.floorId,'finds',entry.kind);
  if (!Array.isArray(state.stepFeed)) state.stepFeed = [];
  state.stepFeed.unshift(entry);
  if (state.stepFeed.length > 6) state.stepFeed.pop();
}

const REVISIT_QUIPS = Object.freeze([
  '여긴 아까 싹 털었잖아~ 먼지밖에 안 남았거든?',
  '왔던 길 또 왔네? 설마 길 잃은 거 아니지~?',
  '바닥을 아무리 노려봐도 더 나올 건 없어. 나 천재라서 이미 다 챙겼단 말이야♡',
  '조용하네... 내 발소리만 울리니까 괜히 으스스하잖아.',
  '이 방은 디버깅 완료! 다음 방으로 가자, 다음 방!',
  '왔다 갔다 해도 운동밖에 안 되거든? 풋, 다리 아파~',
  '리본 고쳐 매기 딱 좋은 방이네. 자, 다시 출발!',
]);

/** Flavour-only line for rooms with nothing left. Must never touch gold, shards, HP, MP or calc. */
function resolveQuietRoom(state, floorId, x, y, rng) {
  const quips = [...REVISIT_QUIPS, FLOOR_LORE_QUIPS[floorId]].filter(Boolean);
  const text = quips[Math.min(quips.length - 1, Math.floor(rng() * quips.length))];
  const entry = { floorId, x, y, kind: 'lore', icon: '💬', text, quiet: true };
  // Consecutive quiet steps (fast travel) replace each other so they don't flush the feed
  if (state.stepFeed?.[0]?.quiet) state.stepFeed.shift();
  pushStepFeed(state, entry);
  return { ...entry, haltWalk: false };
}

/**
 * Room incident for plain rooms.
 * - First visit to a plain room: loot, shards, resonance, heal, trap, rare relic or an ambush.
 * - Anything else (revisit, entrance, beaten monster, finished event): one flavour line, nothing gained.
 */
export function resolveTileStepIncident({
  state,
  data,
  floorId = state.currentFloor || 'B1F',
  x,
  y,
  rng = Math.random,
}) {
  const fState = ensureNodeFloor(state, floorId);
  const key = roomKey(x, y);
  const isPlainRoom = PLAIN_ROOM_CHARS.has(fState.layout.map[y]?.[x]);
  if (!isPlainRoom || fState.layout.packedMap?.[key] || fState.flags.stepIncidents[key]) {
    return resolveQuietRoom(state, floorId, x, y, rng);
  }
  fState.flags.stepIncidents[key] = true;
  if (state.expedition?.pursuitActive && fState.playerPos.x === x && fState.playerPos.y === y) {
    const combat = pursuitEncounter(state);
    if (combat) return { floorId, x, y, kind:'ambush', text:combat.gem.text, haltWalk:true, combat };
  }

  const st = getEffectiveStats(state, data);
  const floorIdx = Math.max(1, FLOOR_IDS.indexOf(floorId) + 1);
  const roll = rng();

  // First visit to this plain room: guaranteed lively micro-event!
  if (roll < 0.24) {
    const goldGain = Math.round(
      (5 + floorIdx * 2 + Math.floor(rng() * (4 + floorIdx))) * ROOM_LOOT_SCALE
    );
    state.gold += goldGain;
    const entry = {
      floorId,
      x,
      y,
      kind: 'loot',
      icon: '🪙',
      text: `바닥 잔해 속에서 ${goldGain}G 주웠다!`,
    };
    pushStepFeed(state, entry);
    return { ...entry, haltWalk: false };
  }

  if (roll < 0.44) {
    const shardGain = Math.round(
      (3 + Math.floor(floorIdx * 1.3) + Math.floor(rng() * 4)) * ROOM_LOOT_SCALE
    );
    state.shards += shardGain;
    const entry = {
      floorId,
      x,
      y,
      kind: 'loot',
      icon: '◆',
      text: `결정화된 마력 파편 +${shardGain} 채집!`,
    };
    pushStepFeed(state, entry);
    return { ...entry, haltWalk: false };
  }

  if (roll < 0.58) {
    const mpGain = 5 + Math.floor(floorIdx / 2);
    const calcGain = 8 + Math.min(8, floorIdx);
    state.mp = Math.min(st.maxMp, state.mp + mpGain);
    state.carryCalcGauge = Math.min(100, (state.carryCalcGauge || 0) + calcGain);
    const entry = {
      floorId,
      x,
      y,
      kind: 'buff',
      icon: '🔮',
      text: `잔류 술식 공명! MP +${mpGain}, 다음 전투 연산 +${calcGain}!`,
    };
    pushStepFeed(state, entry);
    return { ...entry, haltWalk: false };
  }

  if (roll < 0.7) {
    const healAmt = Math.round((5 + floorIdx) * healingMultiplier(state));
    if (state.hp < st.maxHp) {
      state.hp = Math.min(st.maxHp, state.hp + healAmt);
      const entry = {
        floorId,
        x,
        y,
        kind: 'buff',
        icon: '🌿',
        text: `숨겨진 마력 이끼 발견! HP +${healAmt} 회복!`,
      };
      pushStepFeed(state, entry);
      return { ...entry, haltWalk: false };
    }
    const bonusG = Math.round((6 + floorIdx) * ROOM_LOOT_SCALE);
    state.gold += bonusG;
    const entry = {
      floorId,
      x,
      y,
      kind: 'lore',
      icon: '💬',
      text: `${FLOOR_LORE_QUIPS[floorId]} (+${bonusG}G)`,
    };
    pushStepFeed(state, entry);
    return { ...entry, haltWalk: false };
  }

  if (roll < 0.83) {
    const hazardName = FLOOR_HAZARD_FLAVOR[floorId] || '미세 함정';
    const evadeChance = Math.min(0.85, 0.35 + st.dodgeChance + 0.03 * getProficiencyLevel(state, 'explore'));
    if (rng() < evadeChance) {
      const sh = Math.round((4 + Math.floor(floorIdx / 2)) * ROOM_LOOT_SCALE);
      state.shards += sh;
      const entry = {
        floorId,
        x,
        y,
        kind: 'buff',
        icon: '💨',
        text: `[${hazardName}] 가볍게 회피! 역추출 파편 +${sh}`,
      };
      pushStepFeed(state, entry);
      return {
        ...entry,
        haltWalk: false,
        gem: {
          mood: 'smug',
          text: pickDialogue(data, 'trap_disarm', { fallback: entry.text }),
        },
      };
    }
    const dmg = Math.min(Math.max(1, state.hp - 1), 3 + Math.floor(floorIdx * 0.7));
    state.hp = Math.max(1, state.hp - dmg);
    const entry = {
      floorId,
      x,
      y,
      kind: 'hazard',
      icon: '⚠️',
      text: `[${hazardName}] 발동! HP -${dmg} (살짝 스쳤어!)`,
    };
    pushStepFeed(state, entry);
    return {
      ...entry,
      haltWalk: false,
      gem: {
        mood: 'panic',
        text: pickDialogue(data, 'trap_hit', { fallback: entry.text }),
      },
    };
  }

  if (roll < 0.92) {
    // Rare dungeon floor farming find — unidentified gear or engraving relic (chest source: 80/20)!
    const kind = rng() < 0.8 ? 'gear' : 'engraving';
    const label =
      kind === 'gear' ? `${floorId} 바닥 발굴 장비 유물` : `${floorId} 바닥 발굴 각인 결정`;
    const relic = grantUnidentifiedRelic(
      state,
      {
        kind,
        source: 'chest',
        floorId,
        label,
      },
      rng
    );
    const entry = {
      floorId,
      x,
      y,
      kind: 'relic',
      icon: '💎',
      text: `대박 발굴!! [${label}] (${relic?.rolledRarity || '일반'}) 획득! (감정소에서 확인)`,
    };
    pushStepFeed(state, entry);
    return {
      ...entry,
      relicLabel: label,
      relicRarity: relic?.rolledRarity || '일반',
      haltWalk: false,
      gem: {
        mood: 'happy',
        text: pickDialogue(data, 'loot_rare', {
          fallback: `발밑에 파묻혀 있던 [${label}]을 주웠어♡ 상점 없이도 파밍 맛 제대로지?`,
        }),
      },
    };
  }

  // 8% Sudden room ambush -> halts walking immediately and starts combat!
  const ambushRoll = rng();
  let mobId = FLOOR_AMBUSH_MOB[floorId] || 'goblin_raider';
  if (ambushRoll < 0.2 && floorId !== 'B1F') mobId = 'gold_slime';
  else if (ambushRoll < 0.4) mobId = 'gremlin_thief';

  const mobName = data?.monstersById?.[mobId]?.name || mobId;
  const entry = {
    floorId,
    x,
    y,
    kind: 'ambush',
    icon: '⚔️',
    text: `돌발 기습!! 숨어 있던 [${mobName}] 출현!`,
  };
  pushStepFeed(state, entry);
  return {
    ...entry,
    haltWalk: true,
    combat: {
      type: 'combat',
      mobId,
      floorId,
      inToxicMist: floorId === 'B2F' && isMistTile(fState, x, y),
      gem: {
        mood: 'panic',
        text: `꺄악!! 빈 방인 줄 알았는데 [${mobName}]이(가) 튀어나왔잖아!! 잡아서 파밍 재료로 써 버리자!`,
      },
    },
  };
}

export function switchFloor(state, floorId, { contracts = [], data } = {}) {
  if (!VALID_FLOORS.includes(floorId)) {
    return {
      ok: false,
      reason: 'invalid_floor',
      gem: { mood: 'annoyed', text: '존재하지 않는 층이야!' },
    };
  }
  if (!isFloorUnlocked(state, floorId)) {
    const req = getFloorUnlockRequirementText(floorId);
    return {
      ok: false,
      reason: 'floor_locked',
      gem: { mood: 'annoyed', text: `아직 잠긴 층이야! (${req})` },
    };
  }
  if (state.inDungeon) {
    return {
      ok: false,
      reason: 'already_in_dungeon',
      gem: { mood: 'annoyed', text: '이미 던전 탐사 중이거든? 다른 층으로 가려면 도시로 귀환하거나 보스를 꺾어!' },
    };
  }

  const reason = validateContracts(state, floorId, contracts);
  if (reason) return { ok: false, reason };
  const fState = getFloorState(state, floorId);
  if (fState.needsReroll) {
    regenerateFloor(state, floorId, undefined, { force: true });
  } else {
    ensureNodeFloor(state, floorId);
  }

  placeEventPacks(getFloorState(state, floorId), data, PLAIN_ROOM_CHARS);
  state.currentFloor = floorId;
  state.inDungeon = true;
  beginExpedition(state);
  recordFloorExploration(state, floorId);
  state.activeContracts = [...contracts];
  state.view = 'dungeon';
  state.tab = 'dungeon';

  const menu=innMenu(state);
  const activate=id=>menu[id] ? {id,remaining:menu[id].uses} : null;
  state.runBlessing=activate(state.pendingBlessing);
  state.extraBlessing=activate(state.extraBooking);
  state.pendingBlessing=state.extraBooking=null;
  state.bossWelcomeUsed=false;
  const cap=4+(townEffects(state,'inn').expeditionPotionCapAdd || 0);
  state.storedPotions=Math.max(0,state.potions-cap);
  state.potions-=state.storedPotions;

  const quips = {
    B1F: { mood: 'smug', text: '지하 1층 [무너진 외곽 회랑]으로 이동했어!' },
    B2F: {
      mood: 'smug',
      text: '지하 2층 [부식된 연금 온실] 진입! 녹색 독안개 방에서 전투 시 매 턴 독 2중첩이 쌓여~',
    },
    B3F: {
      mood: 'overclock',
      text: '지하 3층 [폭주한 마력 기관실] 도착! 3턴마다 MP 10 증발이니까 마나 순환 세팅 챙겨!',
    },
    B4F: {
      mood: 'smug',
      text: '지하 4층 [얼어붙은 영창 보존고] 진입! AP를 0까지 싹 쓰면 냉기가 쌓여서 동결되니까 템포 조절해 봐♡',
    },
    B5F: {
      mood: 'overclock',
      text: '지하 5층 [뒤틀린 중력 관측실] 진입! 홀수 턴 보호막 -50% / 짝수 턴 회피 2배 — 타이밍 예술로 굴려 보자♡',
    },
    B6F: {
      mood: 'smug',
      text: '지하 6층 [침수된 기억 저수조] 도착! 활성 저주가 공명해서 피해·연산이 같이 뛰니까 리스크 관리 잘해~',
    },
    B7F: {
      mood: 'panic',
      text: '으앗 뜨거워!! 지하 7층 [소각된 실패작 폐기장]! 회복 -40% + 매 턴 화상이니까 극딜로 녹여!!',
    },
    B8F: {
      mood: 'overclock',
      text: '지하 8층 [무음의 결계 회랑] 진입!! 짝수 턴 순수 마법 반감 & 침묵 지대야! 물리 스킬이나 [물리 변환 술식]이 해답이야♡',
    },
    B9F: {
      mood: 'overclock',
      text: '지하 9층 [황금 비율의 심판정] 진입! 전투마다 황금 공리가 선포돼. 천칭 기사·자동인형·액시엄 전부 논파해 주지♡',
    },
    B10F: {
      mood: 'overclock',
      text: '드디어 최심부 지하 10층 [디버그 제로 코어]!! 3페이즈 최종 보스 [오메가 버그] 디버깅 결전이야!!',
    },
    EX: {
      mood: 'overclock',
      text: `EX 심층 균열 [폐기된 영원회랑 · 심도 ${state.exDepth || 1}] 돌입!! 무한 심도 전설·신화 파밍 시작하자♡`,
    },
  };
  return { ok: true, floorId, gem: quips[floorId], activeContracts: [...state.activeContracts] };
}

export function returnToTown(state, facility = 'hub') {
  const floorId = state.currentFloor || 'B1F';
  recordFloorExploration(state, floorId);
  const prevFloor = state.floorStates?.[floorId];
  const oldSeed = prevFloor?.layout?.seed ?? prevFloor?.seed;
  if (!state.floorStates) state.floorStates = {};
  const resetFloor = createFloorRunState(floorId, oldSeed);
  resetFloor.needsReroll = true;
  state.floorStates[floorId] = resetFloor;

  state.stepFeed = [];
  state.runBlessing = state.extraBlessing = null;
  state.potions += state.storedPotions || 0;
  state.storedPotions=0;
  state.bossWelcomeUsed=false;
  state.exDepth = 1;
  endExpedition(state);
  state.inDungeon = false;
  state.activeContracts = [];
  state.view = 'town';
  state.tab = 'town';
  state.townFacility = facility || 'hub';
  return {
    ok: true,
    floorId,
    facility: state.townFacility,
    gem: { mood: 'happy', text: '미궁도시로 무사히 귀환했어! 획득한 보상은 전부 안전하게 챙겨 뒀어♡' },
  };
}

export function regenerateFloor(state, floorId = state.currentFloor, newSeed, { force = false } = {}) {
  if (state.inDungeon && !force) {
    return {
      ok: false,
      reason: 'in_dungeon',
      gem: { mood: 'annoyed', text: '탐사 중에는 층 구조를 바꿀 수 없어! 도시로 귀환한 뒤 다시 출정해 줘~' },
    };
  }
  const fState = getFloorState(state, floorId);
  const prevSeed = fState.layout?.seed ?? fState.seed ?? 1000;
  let nextFloor = null;
  if (newSeed !== undefined && newSeed !== null) {
    nextFloor = createFloorRunState(floorId, newSeed);
  } else if (state.seedMode === 'fixed') {
    nextFloor = createFloorRunState(floorId, prevSeed + 173);
  } else {
    for (let attempt = 0; attempt < 16; attempt += 1) {
      const candidate = createFloorRunState(floorId, generateRandomSeed());
      nextFloor = candidate;
      if (candidate.layout.seed !== prevSeed) break;
    }
  }
  nextFloor.needsReroll = false;
  recordFloorExploration(state, floorId);
  state.floorStates[floorId] = nextFloor;
  ensureNodeFloor(state, floorId);
  recordFloorExploration(state, floorId);
  return {
    ok: true,
    floorId,
    layoutLabel: state.floorStates[floorId].layout.layoutLabel,
    gem: {
      mood: 'happy',
      text: `${floorId} 지형 재탐색 완료! [${state.floorStates[floorId].layout.layoutLabel}] — 방 구조랑 파밍 배치가 싹 바뀌었어♡`,
    },
  };
}

export function advanceExDepth(state, data) {
  if (!state.inDungeon || state.currentFloor !== 'EX') {
    return {
      ok: false,
      reason: 'not_in_ex',
      gem: { mood: 'annoyed', text: 'EX 영원회랑 탐사 중에만 심도를 내릴 수 있어!' },
    };
  }
  const fState = getFloorState(state, 'EX');
  if (!fState.flags?.bossDead) {
    return {
      ok: false,
      reason: 'boss_alive',
      gem: { mood: 'annoyed', text: '먼저 이 심도의 파수 기둥을 꺾어야 다음 심도가 열려!' },
    };
  }
  state.exDepth = (state.exDepth || 1) + 1;
  state.exMaxDepth = Math.max(state.exMaxDepth || 1, state.exDepth);
  const res = regenerateFloor(state, 'EX', undefined, { force: true });
  if (res.ok) {
    placeEventPacks(getFloorState(state, 'EX'), data, PLAIN_ROOM_CHARS);
    if (state.expedition) {
      state.expedition.noise = 0;
      state.expedition.pursuerDefeated = false;
    }
  }
  return {
    ...res,
    exDepth: state.exDepth,
    exMaxDepth: state.exMaxDepth,
    gem: {
      mood: 'overclock',
      text: `EX 심층 균열 [심도 ${state.exDepth}] 새 구역 전개!! (${res.layoutLabel})${
        state.exDepth >= 3 ? ' 이제 신화 유물도 노려 볼 수 있어♡' : ''
      }`,
    },
  };
}

function rollSpecialMob(state, data, floorId, rng) {
  if (getActiveCurseCount(state, data) >= 2 && rng() < 0.16) return 'curse_mass';
  if (['B6F', 'B7F', 'B8F', 'B9F', 'B10F', 'EX'].includes(floorId) && rng() < 0.08) {
    return 'gemchan_doppel';
  }
  if (floorId !== 'B1F' && rng() < 0.07) return 'gold_slime';
  return null;
}

export function resolveFloorTileEvent({
  state,
  data,
  floorId = state.currentFloor || 'B1F',
  tile,
  x,
  y,
  rng = Math.random,
}) {
  const fState = ensureNodeFloor(state, floorId);
  const key = roomKey(x, y);
  const inToxicMist = floorId === 'B2F' && isMistTile(fState, x, y);

  // A finished room never resolves twice, even if the caller passes a stale tile char
  const isFinished =
    fState.layout.map[y]?.[x] === tile && getTileChar(state, fState.layout, x, y) !== tile;
  if (isFinished) return { type: 'none' };
  if (fState.layout.packedMap?.[key]) {
    return resolvePackedEvent({ state, data, floorState: fState, tileKey: key, rng, inToxicMist });
  }

  // Special Ambushes on regular monster tiles
  if (MOB_TILE_MAP[tile]) {
    // Rolled once per room, so fleeing and re-entering can't fish for a rare monster
    if (!fState.flags.roomSpecials) fState.flags.roomSpecials = {};
    if (!(key in fState.flags.roomSpecials)) {
      fState.flags.roomSpecials[key] = rollSpecialMob(state, data, floorId, rng);
    }
    const special = fState.flags.roomSpecials[key];
    if (special === 'curse_mass') {
      return {
        type: 'combat',
        mobId: 'curse_mass',
        floorId,
        inToxicMist,
        gem: {
          mood: 'overclock',
          text: '어라라?! 활성 저주에 이끌려서 [폭주한 저주 덩어리]가 난입했어!! 처치하면 저주 1개 즉시 실전 극복이야♡',
        },
        onWin: () => {
          fState.flags.mobsCleared[key] = true;
        },
      };
    }
    if (special === 'gemchan_doppel') {
      return {
        type: 'combat',
        mobId: 'gemchan_doppel',
        floorId,
        inToxicMist,
        gem: {
          mood: 'overclock',
          text: '잠깐, 나랑 똑같이 생긴 [거울 속 젬쨩]이 난입했잖아?! 짭퉁은 박살 내고 촉매 챙기자!!',
        },
        onWin: () => {
          fState.flags.mobsCleared[key] = true;
        },
      };
    }
    if (special === 'gold_slime') {
      return {
        type: 'combat',
        mobId: 'gold_slime',
        floorId,
        inToxicMist,
        gem: {
          mood: 'happy',
          text: '오오!! 초희귀 [황금 마력 슬라임] 난입!! HP 6(모든 피해 1 고정)이니까 다단타로 3턴 안에 털어♡',
        },
        onWin: () => {
          fState.flags.mobsCleared[key] = true;
        },
      };
    }

    return {
      type: 'combat',
      mobId: roomMonster(state, data, fState.layout, x, y, MOB_TILE_MAP[tile]),
      floorId,
      inToxicMist,
      onWin: () => {
        fState.flags.mobsCleared[key] = true;
      },
    };
  }

  // Floor Elites
  if (tile === 'E') {
    const eliteConfig = {
      B1F: {
        mobId: 'rust_sentinel',
        title: '⚠️ B1F 정예: 녹슨 심층 파수병 (2층급)',
        body: '보라색 봉인 상자 앞을 거대한 중갑 파수병이 지키고 있다. (HP 225 / 강타 52 예고)',
      },
      B2F: {
        mobId: 'vial_chimera',
        title: '⚠️ B2F 정예: 시험관 키메라',
        body: 'HP 50% 이하 시 독을 흡수해 공격력 1.75배로 폭주하는 변이 실험체!',
      },
      B3F: {
        mobId: 'reactor_overseer',
        title: '⚠️ B3F 정예: 폭주 동력 감독관',
        body: '고압 전자 방벽을 두른 기관실 수호자. 보호막 유지 중 공격력 +30% & MP 강탈!',
      },
      B4F: {
        mobId: 'ice_golem',
        title: '⚠️ B4F 정예: 얼음 결정 골렘',
        body: '첫 3타 직접 피해를 1로 고정하는 [빙결 갑각] 보유! 삼연 마력침 같은 다단 타격으로 깨뜨려라!',
      },
      B5F: {
        mobId: 'gravity_eye',
        title: '⚠️ B5F 관측 수호자: 중력 왜곡 눈알',
        body: '보호막을 100% 관통하는 특이점 중력 빔 예고! 짝수 턴 회피 2배나 선제 폭딜로 끊어 내라!',
      },
      B6F: {
        mobId: 'gemchan_doppel',
        title: '⚠️ B6F 심층 환영: 거울 속 젬쨩 (도플갱어)',
        body: '플레이어의 공격과 마법 반사, 오버클럭을 그대로 모방하는 쌍둥이 환영! 처치 시 심연의 촉매 +1!',
      },
      B7F: {
        mobId: 'furnace_guard',
        title: '⚠️ B7F 정예: 용광로 수호병 (DEF 45)',
        body: '철벽 방어(DEF 45)! 하지만 치명타를 맞으면 장갑이 파괴되어 2턴간 받는 피해가 2배로 뛴다!',
      },
      B8F: {
        mobId: 'formula_cutter',
        title: '⚠️ B8F 정예: 술식 절단자',
        body: '연산 게이지가 50 이상일 때 절단당하면 게이지가 0이 되며 그 수치만큼 직격 피해를 입는다!',
      },
      B9F: {
        mobId: 'gold_automaton',
        title: '⚠️ B9F 정예: 황금 자동인형',
        body: '홀수 턴 순수 마법 -85% ↔ 짝수 턴 물리 -85% 면역 스위칭! 턴에 맞춰 물리·마법을 교차 투입하라!',
      },
      B10F: {
        mobId: 'gold_automaton',
        title: '⚠️ B10F 코어 정예: 황금 자동인형 (코어형)',
        body: '디버그 제로 코어 보라 상자를 수호하는 면역 스위칭 정예!',
      },
      EX: {
        mobId: 'ex_rift_stalker',
        title: `⚠️ EX 정예(심도 ${state.exDepth || 1}): 균열의 영원 추적자`,
        body: '짝수 턴 회피 +50% + 보호막 관통 기습! (심도 3+ 신화 장비 유물 출현 가능)',
      },
    }[floorId];

    const eliteId = roomMonster(state, data, fState.layout, x, y, eliteConfig.mobId);
    const variant = eliteId !== eliteConfig.mobId ? data.monstersById[eliteId] : null;
    return {
      type: 'modal',
      gem: { mood: 'panic', text: '자, 잠깐! 저 녀석 체급이 장난 아닌데?! 진짜 정면 승부 걸 거야?!' },
      title: variant ? `⚠️ ${floorId} 변종 조우 · ${variant.name}` : eliteConfig.title,
      body: variant ? `HP ${variant.maxHp} · DEF ${variant.def}\n${variant.tactic}` : eliteConfig.body,
      choices: [
        {
          label: '⚔️ 정면으로 도전한다!',
          cls: 'btn-danger',
          action: () => ({
            type: 'combat',
            mobId: eliteId,
            eliteRoom: true,
            floorId,
            inToxicMist,
            onWin: () => {
              fState.flags.eliteDead = true;
              recordSurvey(state,floorId);
            },
          }),
        },
        {
          label: '💨 입구 쪽으로 전략적 후퇴',
          action: () => {
            returnPlayerToFloorSpawn(state, floorId);
            return {
              type: 'message',
              gem: { mood: 'panic', text: '이, 이건 도망이 아니라 전략적 후퇴거든?! 세팅 다시 깎고 오자!' },
            };
          },
        },
      ],
    };
  }

  // Floor Bosses (including B9F Axiom, B10F 3-Phase Omega Bug Ending, and EX Eternal Warden!)
  if (tile === 'B') {
    const bossConfig = {
      B1F: {
        mobId: 'mirror_warden',
        title: '👑 B1F 수문장: 거울 결계 파수꾼',
        body: '2턴마다 마법 반사 결계와 보호막을 전개한다. 물리 스킬로 결계를 부수자!',
        introGem: { mood: 'smug', text: '고작 1층 문지기 따위, 마법 반사만 물리 스킬로 깨고 싹 밀어 버리지~' },
        winGem: { mood: 'happy', text: '푸흡! B1F 수문장 디버깅 완료♡ B2F 온실로 내려가 보자~' },
        flag: 'b1fCleared',
      },
      B2F: {
        mobId: 'boss_venoma',
        title: "👑 B2F 수문장: 온실의 여왕 '베노마'",
        body: '매 턴 독안개 농도 상승! 3단계 도달 시 78 극딜 [맹독 개화]. 베노마의 결계 파쇄로 환기하라!',
        introGem: { mood: 'overclock', text: '온실의 여왕 [베노마] 등장! 독안개 3단계 전에 결계 깨서 환기시켜♡' },
        winGem: { mood: 'overclock', text: 'B2F [베노마] 격파!! 이제 B3F 마력 기관실로 가자♡' },
        flag: 'b2fCleared',
      },
      B3F: {
        mobId: 'boss_proto03',
        title: "👑 B3F 수문장: 폭주 동력핵 '프로토타입-03'",
        body: '보스도 연산 게이지(0~100)를 충전해 오버클럭 광선(피해 68)을 쏜다! 치명타·결계 파쇄·술식 교란파로 보스의 연산 게이지를 깎아라!',
        introGem: { mood: 'overclock', text: '보스 주제에 연산 게이지를 써?! 누가 진짜 오버클럭의 천재인지 거울전으로 보여 주지♡' },
        winGem: { mood: 'overclock', text: 'B3F [프로토타입-03] 셧다운 완료!! 드디어 B4F 영창 보존고 개방이야♡' },
        flag: 'b3fCleared',
      },
      B4F: {
        mobId: 'boss_glacia',
        title: "👑 B4F 수문장: 영구동토의 사서 '글라시아'",
        body: '2턴마다 플레이어 스킬 슬롯 1칸을 동결 봉인한다! 잔여 AP 관리와 화상·다단 덱으로 돌파하라!',
        introGem: { mood: 'smug', text: '스킬 슬롯 하나 얼린다고 이 천재 젬쨩님이 멈출 줄 알았어~? 4슬롯 전부 최강으로 채워 왔거든♡' },
        winGem: { mood: 'overclock', text: 'B4F 영구동토의 사서 [글라시아] 완벽 디버깅!! 이제 B5F 중력 관측실로 내려가자♡' },
        flag: 'b4fCleared',
      },
      B5F: {
        mobId: 'boss_gravion',
        title: "👑 B5F 수문장: 중력 사령관 '그라비온'",
        body: '홀수 턴 보호막 관통 ↔ 짝수 턴 회피 무시(필중)를 교차 시전한다! 턴 기우에 맞춰 방어와 폭딜을 스위칭하라!',
        introGem: { mood: 'overclock', text: '홀수 턴엔 피하고 짝수 턴엔 막으라고? 좋아, 중력 계산쯤이야 내 암산으로 씹어 먹어 주지♡' },
        winGem: { mood: 'overclock', text: 'B5F [그라비온] 중력 반전 파훼 완료!! B6F 기억 저수조로 가자♡' },
        flag: 'b5fCleared',
      },
      B6F: {
        mobId: 'boss_mirage',
        title: "👑 B6F 수문장: 가라앉은 기억의 마녀 '미라주'",
        body: 'HP 50% 이하 시 환영 분신 2체를 소환해 받는 피해를 50% 감쇄한다! 치명타 2회로 분신을 간파·붕괴시켜라!',
        introGem: { mood: 'smug', text: '분신 따위로 나를 속이겠다고? 치명타 두 방이면 가짜는 싹 다 증발하거든~' },
        winGem: { mood: 'overclock', text: 'B6F 기억의 마녀 [미라주] 격파!! 이제 B7F 소각 폐기장으로 돌입이야♡' },
        flag: 'b6fCleared',
      },
      B7F: {
        mobId: 'boss_inferno',
        title: "👑 B7F 수문장: 폐기장 소각로 '인페르노 코어'",
        body: '11턴 타임어택!! 2턴마다 적 DEF가 깎이고 공격력이 최대 4중첩(+60%) 상승한다. 11턴 과열 폭격(120) 전에 녹여 버려라!',
        introGem: { mood: 'overclock', text: '11턴 타임어택 극딜 레이스?! 내 유리대포 오버클럭 화력 뽐내기에 딱 좋은 무대잖아♡' },
        winGem: { mood: 'overclock', text: 'B7F [인페르노 코어] 11턴 내 완전 소각 완료!! B8F 무음 회랑으로 가자♡' },
        flag: 'b7fCleared',
      },
      B8F: {
        mobId: 'boss_inquisitor',
        title: '👑 B8F 수문장: 무음의 대심문관',
        body: '순수 마법 상시 -40% 감쇄 + 한 턴 마법 2연타 시 즉시 침묵 반격! 마검사·물리 변환·결계 파쇄 빌드의 시험대!',
        introGem: { mood: 'overclock', text: '마법을 봉인하는 대심문관이라... 후훗, 물리 변환까지 마스터한 천재 앞에서 무용지물이거든♡' },
        winGem: { mood: 'overclock', text: 'B8F [무음의 대심문관] 격파!! 이제 황금 비율의 심판정 B9F가 눈앞이야♡' },
        flag: 'b8fCleared',
      },
      B9F: {
        mobId: 'boss_axiom',
        title: "👑 B9F 수문장: 황금률의 집행자 '액시엄'",
        body: 'HP 페이즈마다 황금 공리를 선포한다! (1P: 3행동째 반격 18 (턴당 1회) / 2P: 보호막 관통 / 3P: 비치명타 -50% · 치명타 +40%)',
        introGem: { mood: 'overclock', text: '황금률의 공리? 규율 따위 내 천재적 반례 하나로 싹 뒤집어 주지♡' },
        winGem: { mood: 'overclock', text: 'B9F [액시엄] 논파 완료!! 드디어 최심부 B10F [디버그 제로]로 내려가자!!' },
        flag: 'b9fCleared',
      },
      B10F: {
        mobId: 'boss_omega_bug',
        title: "🏆 B10F 최종 보스: 근원 술식 '오메가 버그'",
        body: '3페이즈 최종 결전! 1P(반사+독) → 2P(보스 오버클럭+임시 저주) → 3P(내 활성 저주 복사!). 격파 시 엔딩 & EX 영원회랑 정식 해금!',
        introGem: { mood: 'overclock', text: '고대 마도사들이 봉인하고 도망친 최종 결함 [오메가 버그]... 이 아카데미 수석 젬쨩님이 오늘 완벽 디버깅 끝내 줄게!!' },
        winGem: { mood: 'overclock', text: '🎉 [오메가 버그] 완전 디버깅 성공!! 젬쨩의 미궁도시 전 층 클리어! 이제 무한 심도 EX 영원회랑까지 싹 털어 보자♡' },
        flag: 'b10fCleared',
      },
      EX: {
        mobId: 'ex_eternal_warden',
        title: `🌌 EX 수호자 (심도 ${state.exDepth || 1}): 영원회랑의 파수 기둥`,
        body: '심도에 비례해 강해지는 엔드게임 수호자! 격파 후 [⬇️ 다음 층으로 내려가기]로 다음 심도에 진입할 수 있다. 심연의 촉매 +1!',
        introGem: { mood: 'overclock', text: `영원회랑 심도 ${state.exDepth || 1} 수호자 등장! 끝없이 파밍해서 최강 빌드 한계까지 찍어 보자♡` },
        winGem: { mood: 'overclock', text: `EX 영원회랑 심도 ${state.exDepth || 1} 수호자 격파!! 심연의 촉매 +1 획득! 다음 심도로 내려갈 준비됐지?` },
        flag: null,
      },
    }[floorId];

    const variant = data.tacticalVariants?.[bossConfig.mobId]?.[0];
    const challenge = (mob = null) => ({
      type: 'combat',
      mobId: mob?.id || bossConfig.mobId,
      floorId,
      inToxicMist: floorId === 'B2F',
      onWin: () => {
        if (fState.flags.bossDead) return;
        fState.flags.bossDead = true;
        recordSurvey(state,floorId);
        if (bossConfig.flag) {
          const firstClear = !state[bossConfig.flag];
          state[bossConfig.flag] = true;
          if (firstClear) state.catalysts += 1;
          if (floorId === 'B10F') {
            const firstEnding = !state.endingCleared;
            state.endingCleared = true;
            if (firstClear && firstEnding) {
              state.pendingEndingModal = true;
            }
          }
        } else if (floorId === 'EX') {
          state.catalysts += 1;
        }
      },
      winGem: mob
        ? { mood: 'overclock', text: `${floorId} [${mob.name}] 격파! 수문장을 넘어섰어♡` }
        : bossConfig.winGem,
    });
    return {
      type: 'modal',
      gem: bossConfig.introGem,
      title: bossConfig.title,
      body: variant
        ? `${bossConfig.body}\n\n다른 상대 · ${variant.name}\n${variant.tactic}\n둘 중 한 명을 격파하면 이 층을 돌파합니다.`
        : bossConfig.body,
      choices: [
        {
          label: variant ? `⚔️ ${data.monstersById[bossConfig.mobId].name}` : '⚔️ 수문장 디버깅 개시!',
          cls: 'btn-primary',
          action: () => challenge(),
        },
        ...(variant ? [{
          label: `⚔️ ${variant.name}`,
          cls: 'btn-gold',
          action: () => challenge(variant),
        }] : []),
        { label: '일단 물러난다', action: () => ({ type: 'none' }) },
      ],
    };
  }

  // Shortcut Lever
  if (tile === 'L' && !fState.flags.gateOpen) {
    fState.flags.gateOpen = true;
    recordSurvey(state,floorId);
    return {
      type: 'message',
      gem: {
        mood: 'happy',
        text: pickDialogue(data, 'explore_shortcut', {
          fallback: `철컥! ${floorId} 숏컷 통로(🚧)가 열렸어! 이제 훨씬 짧은 동선으로 오갈 수 있어♡`,
        }),
      },
    };
  }

  // Healing Spring
  if (tile === 'H' && !fState.flags.springUsed) {
    let healMult = 1.0;
    healMult *= recoveryRate(state,data);
    const hpRatio = 0.5 * healMult * healingMultiplier(state);
    const pctLabel = hpRatio * 100;
    return {
      type: 'modal',
      title: '💧 맑은 마력 샘 (1회용)',
      body: `맑은 마력수가 찰랑거린다. HP와 MP를 회복할 수 있다.${
        healMult < 1 ? '\n(※ 회복 효율 저하 저주 활성 중)' : ''
      }`,
      choices: [
        {
          label: `💧 마시고 회복하기 (HP +${pctLabel}% / MP +50%)\n다음 적 보호막 +12`,
          disabled: state.hp >= getEffectiveStats(state, data).maxHp && state.mp >= getEffectiveStats(state, data).maxMp,
          cls: 'btn-primary',
          action: () => {
            const st = getEffectiveStats(state, data);
            if (fState.flags.springUsed || (state.hp >= st.maxHp && state.mp >= st.maxMp)) return { type: 'none' };
            fState.flags.springUsed = true;
            state.carryEnemyShield = (state.carryEnemyShield || 0) + 12;
            state.hp = Math.min(st.maxHp, state.hp + Math.round(st.maxHp * hpRatio));
            state.mp = Math.min(st.maxMp, state.mp + Math.round(st.maxMp * 0.5));
            return { type: 'message', gem: { mood: 'happy', text: '후아~ 살 것 같다! 이제 수문장 때려잡으러 가자!' } };
          },
        },
        { label: '아껴 둔다', action: () => ({ type: 'none' }) },
      ],
    };
  }

  // Purple Sealed Chest: issues exactly 1 unidentified relic_box (source: 'purple') per Spec 2.2
  if (tile === 'P' && !fState.flags.chestOpen) {
    fState.flags.chestOpen = true;
    recordSurvey(state,floorId);
    const droppedBook = tryDropSkillBook(state, data, { floorId, source: 'purple', rng });
    const bookNote = droppedBook ? ` + [📘 스킬북: ${droppedBook.name}]` : '';
    const label = `${floorId} 봉인 보라 보따리`;
    const relic = grantUnidentifiedRelic(
      state,
      {
        kind: 'relic_box',
        source: 'purple',
        floorId,
        label,
      },
      rng
    );
    const gemLine = pickDialogue(data, 'loot_rare', {
      fallback: `${floorId} 보라 상자 개봉! [${label}] (${relic?.rolledRarity || '일반'}) 1개 획득${bookNote}! 감정소에서 확인해 보자♡`,
    });
    return {
      type: 'message',
      reward: {
        source: 'chest',
        title: `${floorId} 보라 상자 개봉`,
        items: [
          {
            type: 'relic',
            name: label,
            rarity: relic?.rolledRarity || '일반',
            desc: '감정소에서 개봉',
            amount: 1,
          },
          ...(droppedBook
            ? [{ type: 'skillbook', name: droppedBook.name, desc: '도시에서 가방을 열어 바로 습득', amount: 1 }]
            : []),
        ],
        gemLine,
      },
      gem: {
        mood: 'overclock',
        text: `${floorId} 보라 상자 개봉! [${label}] (${relic?.rolledRarity || '일반'}) 1개 획득${bookNote}! 감정소에서 확인해 보자♡`,
      },
    };
  }

  const mappedEventId = fState.layout.eventMap?.[key];
  if (mappedEventId) {
    return resolveDungeonEvent({ eventId: mappedEventId, state, data, floorState: fState, tileKey: key, rng });
  }

  return { type: 'none' };
}

export function resolveB1FTileEvent(args) {
  return resolveFloorTileEvent({ ...args, floorId: 'B1F' });
}

/** Pending choices are derived from position, not serialized event handlers. */
export function resumePackedEvent(state, data) {
  if (!state.inDungeon) return null;
  const floorState = ensureNodeFloor(state, state.currentFloor);
  restorePackedMap(floorState, data, PLAIN_ROOM_CHARS);
  const {x, y} = floorState.playerPos;
  const tileKey = roomKey(x, y);
  if (!floorState.layout.packedMap?.[tileKey] || floorState.flags.clearedTiles[tileKey]) return null;
  return resolvePackedEvent({state, data, floorState, tileKey, inToxicMist: isMistTile(floorState, x, y)});
}


/** A hunt can replace the random incident of a fresh plain room only. */
export function pursuitTile(state, x, y) {
  const trip = state.expedition;
  if (!trip || trip.noise < 2 || trip.pursuerDefeated || state.currentFloor === 'EX') return false;
  const floor = getFloorState(state);
  const key = roomKey(x, y);
  return PLAIN_ROOM_CHARS.has(floor.layout.map[y]?.[x]) && !floor.layout.packedMap?.[key] &&
    !floor.flags.roomsEntered[key] && !floor.flags.stepIncidents[key];
}

export function pursuitEncounter(state) {
  if (!state.inDungeon || !state.expedition) return null;
  const hunter = pursuer(state);
  if (!hunter.ready) return null;
  const { floorId, mobId, name, gold, shards } = hunter;
  const floor = getFloorState(state, floorId);
  const { x, y } = floor.playerPos;
  return {
    type: 'combat', floorId, mobId, pursuit: true,
    inToxicMist: floorId === 'B2F' && isMistTile(floor, x, y),
    gem: { mood: 'panic', text: hunter.gemDialogue?.appear || '소음 3! ' + name + ' 등장! 미감정 장비와 추가 ' + gold + 'G · 파편 ' + shards + '개를 노려 봐!' },
    winGem: { mood: 'happy', text: hunter.gemDialogue?.defeat || name + ' 격파! 추격 전리품은 우리 거야. 이 지도에선 이제 안전해!' },
  };
}
