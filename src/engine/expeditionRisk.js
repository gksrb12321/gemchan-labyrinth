import { townEffects } from './town.js';
/** The expedition purse mirrors the unspent part of the player's total balance.
 * Event payments spend trip earnings first. When an expense cuts into the
 * original purse we reduce its safe balance before the next reward arrives. */
import { FLOOR_IDS, FLOOR_MATERIAL_KEYS } from './state.js';

import { floorChaser } from './chasers.js';

const natural = (value, fallback = 0) => Number.isSafeInteger(value) && value >= 0 ? value : fallback;

export function beginExpedition(state) {
  state.expedition = {
    safeGold: state.gold, safeShards: state.shards, protectedUid: null,
    noise: 0, pursuerDefeated: false,
  };
}

export function settleSpending(state) {
  const trip = state.expedition;
  if (!trip) return;
  trip.safeGold = Math.min(trip.safeGold, state.gold);
  trip.safeShards = Math.min(trip.safeShards, state.shards);
}

export function endExpedition(state) {
  for (const relic of state.unidentifiedRelics || []) if (relic?.risky) delete relic.risky;
  state.expedition = null;
}

export function protectionLimit(state) {
  return 1+(townEffects(state,'appraiser').protectedRelicSlotsAdd || 0);
}
export function protectRelic(state, uid) {
  const trip = state.expedition;
  if (!state.inDungeon || !trip || !uid ||
      !state.unidentifiedRelics.some(r => r?.risky === true && r.uid === uid)) return false;
  const ids = [trip.protectedUid,trip.protectedUid2].filter(Boolean);
  if(ids.includes(uid)) ids.splice(ids.indexOf(uid),1);
  else ids.push(uid);
  const [first,second]=ids.slice(-protectionLimit(state));
  trip.protectedUid=first || null;
  if(second) trip.protectedUid2=second;
  else delete trip.protectedUid2;
  return true;
}

export function backpack(state) {
  const trip = state.expedition;
  const gold = trip ? Math.max(0, state.gold - trip.safeGold) : 0;
  const shards = trip ? Math.max(0, state.shards - trip.safeShards) : 0;
  const protectedUid = trip?.protectedUid;
  const marked = (state.unidentifiedRelics || []).filter(r => r?.risky === true);
  const protectedRelics = [protectedUid,trip?.protectedUid2].slice(0,protectionLimit(state))
    .map(id=>marked.find(r=>id && r.uid===id)).filter(Boolean);
  const protectedRelic = protectedRelics[0];
  const risky = marked.filter(r => !protectedRelics.includes(r));
  const exempt = !trip || !state.b1fCleared;
  const lost = {
    gold: exempt ? 0 : Math.floor(gold * 3 / 10),
    shards: exempt ? 0 : Math.floor(shards * 3 / 10),
    relic: exempt ? null : risky.at(-1) || null,
  };
  return { gold, shards, protectedRelic, protectedRelics, risky, lost, exempt };
}

export function settleDefeat(state) {
  const { lost, exempt } = backpack(state);
  state.gold -= lost.gold;
  state.shards -= lost.shards;
  if (lost.relic) state.unidentifiedRelics.splice(state.unidentifiedRelics.indexOf(lost.relic), 1);
  endExpedition(state);
  if (exempt) return '강제 귀환! 첫 수문장 격파 전까지는 패배해도 전리품을 잃지 않아.';
  const relic = lost.relic ? ' · [' + lost.relic.label + '] 1개' : '';
  return '강제 귀환! 배낭 손실 ' + lost.gold + 'G · 파편 ' + lost.shards + '개' + relic + '. 나머지는 무사해!';
}

export function noiseCost(state) {
  const trip = state.expedition;
  return state.inDungeon && trip && !trip.pursuerDefeated && trip.noise < 3 ? 1 : 0;
}

export function makeNoise(state) {
  if (noiseCost(state)) state.expedition.noise++;
}

export function pursuer(state) {
  const trip = state.expedition;
  const floorId = state.currentFloor;
  const mob = floorChaser(floorId);
  const ready = !!(state.inDungeon && !trip?.pursuerDefeated &&
    (trip?.noise === 3 || (mob && trip?.noise === 2 && trip.pursuerEscaped)));
  if (mob) return { ...mob, mobId:mob.id, ready };
  const floor = FLOOR_IDS.indexOf(floorId) + 1;
  return {
    floorId, mobId:'ex_rift_stalker', name:'영원의 밀렵꾼',
    gold:30 + 6 * floor, shards:15 + 3 * floor, ready:floorId === 'EX' && ready,
  };
}

export function noiseRewardsClosed(state) {
  return !!(state.inDungeon && state.currentFloor !== 'EX' && state.expedition?.pursuerDefeated);
}

function bossDefeated(state, floorId) {
  if (state.materialPity?.[floorId]?.first) return true;
  return floorId === 'EX'
    ? (state.exMaxDepth > 1 || !!state.floorStates?.EX?.flags?.bossDead)
    : !!state[floorId.toLowerCase() + 'Cleared'];
}

export function materialHint(state, floorId, boss) {
  const count = state.materialPity?.[floorId]?.[boss ? 'boss' : 'elite'] || 0;
  if (boss && !bossDefeated(state, floorId)) return '수문장 첫 격파 확정';
  const until = (boss ? 5 : 12) - count;
  return (boss ? '수문장 ' : '정예 ') + (until === 1 ? '이번 확정' : (boss ? '20%' : '8%') + ' · 최대 ' + until + '승');
}

/** Independent counters survive defeat, safe return, and EX depth changes.
 * The boss clear flag is written by the dungeon callback after drops settle. */
export function rollFloorMaterial(state, floorId, tier, rng = Math.random) {
  if (!FLOOR_IDS.includes(floorId)) return null;
  const key = FLOOR_MATERIAL_KEYS[floorId];
  const boss = tier === '수문장' || tier === '최종 보스';
  if (!key || (!boss && tier !== '정예')) return null;
  const first = boss && !bossDefeated(state, floorId);
  const row = (state.materialPity ??= {})[floorId] ??= { elite: 0, boss: 0, first: false };
  if (boss) row.first = true;
  const counter = boss ? 'boss' : 'elite';
  const attempts = row[counter] + 1;
  if (first || attempts >= (boss ? 5 : 12) || rng() < (boss ? 0.2 : 0.08)) {
    row[counter] = 0;
    state.materials ??= {};
    state.materials[key] = (state.materials[key] || 0) + 1;
    return key;
  }
  row[counter] = attempts;
  return null;
}

export function restoreExpedition(state) {
  const counters = state.materialPity;
  state.materialPity = {};
  for (const id of FLOOR_IDS) {
    const row = counters?.[id];
    if (!row || typeof row !== 'object') continue;
    state.materialPity[id] = {
      elite: Math.min(11, natural(row.elite)), boss: Math.min(4, natural(row.boss)), first: row.first === true,
    };
  }
  const prior = state.expedition;
  if (!state.inDungeon || !prior || typeof prior !== 'object' || Array.isArray(prior)) {
    // Old saves have no provenance for carried loot. Keep it safe.
    endExpedition(state);
    if (state.inDungeon) beginExpedition(state);
    return;
  }
  const protectedUid = typeof prior.protectedUid === 'string' && state.unidentifiedRelics.some(
    r => r?.risky === true && r.uid === prior.protectedUid
  ) ? prior.protectedUid : null;
  state.expedition = {
    safeGold: Math.min(state.gold, natural(prior.safeGold, state.gold)),
    safeShards: Math.min(state.shards, natural(prior.safeShards, state.shards)),
    noise: Math.min(3, natural(prior.noise)),
    ...(prior.pursuitActive === true && prior.noise === 3 && !prior.pursuerDefeated ? { pursuitActive:true } : {}),
    ...(prior.pursuerEscaped === true && prior.noise === 2 && !prior.pursuerDefeated ? { pursuerEscaped:true } : {}),
    pursuerDefeated: prior.pursuerDefeated === true, protectedUid,
    ...(protectedUid && protectionLimit(state)>1 && protectedUid!==prior.protectedUid2 &&
      state.unidentifiedRelics.some(r=>r?.risky===true && r.uid===prior.protectedUid2)
      ? {protectedUid2:prior.protectedUid2} : {}),
  };
}
