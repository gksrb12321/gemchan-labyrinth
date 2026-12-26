import { recordSurvey } from './exploration.js';
import { makeNoise, noiseCost, noiseRewardsClosed, settleSpending } from './expeditionRisk.js';
import { rollChestId, chestRarity, resolveGradedChest } from './gradedChest.js';
import { grantUnidentifiedRelic } from './appraiser.js';
import { createSeededRng, isGuaranteedFloorEvent } from './mapGenerator.js';
import { healingMultiplier } from './state.js';
import { getEffectiveStats } from './stats.js';

const COSTS = ['hp', 'mp', 'gold', 'shards', 'potions', 'manaPotions'];
const REWARDS = [...COSTS, 'antidotes', 'shield', 'calc', 'gear', 'engraving'];
const STATS = { calc: '연산력', agi: '민첩', atk: '출력', def: '내구' };
const NAMES = {
  hp: 'HP', mp: 'MP', gold: '골드', shards: '파편', potions: '회복 포션',
  manaPotions: '마나 포션', antidotes: '해독제', shield: '시작 보호막',
  calc: '시작 연산', gear: '미감정 장비', engraving: '미감정 각인',
};
const isText = (x) => typeof x === 'string' && x.trim().length > 0;
const isObject = (x) => x && typeof x === 'object' && !Array.isArray(x);
const only = (obj, keys) => isObject(obj) && Object.keys(obj).every((k) => keys.includes(k));
const amounts = (obj, allowed, limit = 1) => only(obj, allowed) &&
  Object.keys(obj).length > 0 && Object.keys(obj).length <= limit &&
  Object.values(obj).every((amount) => Number.isSafeInteger(amount) && amount > 0);

function validChoice(c) {
  if (!isText(c?.label)) return false;
  if (c.skip === true) return only(c, ['label', 'skip']);
  if (!only(c, ['label', 'reward', 'line', 'cost', 'check', 'aftermath']) ||
      !isText(c.line) || !amounts(c.reward, REWARDS, 2) || !(c.cost || c.check || c.aftermath)) return false;
  const { cost, check, aftermath, reward } = c;
  if ('cost' in c && !amounts(cost, COSTS)) return false;
  if ('aftermath' in c && !amounts(aftermath, ['enemyShield'])) return false;
  if ('check' in c && (!only(check, ['stat', 'base', 'loss', 'failLine']) ||
      !Object.hasOwn(STATS, check.stat) || !Number.isInteger(check.base) ||
      check.base < 1 || check.base > 89 || !amounts(check.loss, ['hp', 'mp']) || !isText(check.failLine))) return false;
  if (reward.shield > 60 || reward.calc > 100 || reward.gear > 1 || reward.engraving > 1) return false;
  return Object.keys(reward).every((key) => !cost?.[key] && !check?.loss[key]);
}

/** Preserve the 40 original scripted events and index new declarative choices separately. */
export function installEventPacks(data, roomPack, tilePack) {
  const byId = Object.create(null);
  const pools = Object.fromEntries(data.floorOrder.map((id) => [id, { room: [], tile: [] }]));
  for (const [kind, pack] of [['room', roomPack], ['tile', tilePack]]) {
    if (pack?.kind !== kind || !only(pack, ['$schema', 'kind', 'events']) || !Array.isArray(pack.events) ||
        pack.events.length !== (kind === 'room' ? 45 : 55)) throw new Error('사건 팩 오류: ' + kind);
    for (const event of pack.events) {
      if (!only(event, ['id', 'title', 'body', 'floors', 'choices']) ||
          !event.id?.startsWith(kind + '_') || !/^(room|tile)_[a-z][a-z0-9_]*$/.test(event.id) ||
          !isText(event.title) || !isText(event.body) || !Array.isArray(event.floors) ||
          !event.floors.length || new Set(event.floors).size !== event.floors.length ||
          !event.floors.every((id) => data.floorOrder.includes(id)) || !Array.isArray(event.choices) ||
          event.choices.length < (kind === 'room' ? 3 : 2) || event.choices.length > 3 ||
          !event.choices.every(validChoice) || event.choices.filter((c) => c.skip).length !== 1 ||
          new Set(event.choices.map((c) => c.label)).size !== event.choices.length) {
        throw new Error('사건 형식 오류: ' + event?.id);
      }
      if (byId[event.id] || data.eventsById[event.id]) throw new Error('사건 ID 중복: ' + event.id);
      byId[event.id] = event;
      for (const id of event.floors) pools[id][kind].push(event.id);
    }
  }
  for (const [floor, {room, tile}] of Object.entries(pools)) {
    if (room.length < 2 || tile.length < 3) throw new Error('사건 후보 부족: ' + floor);
  }
  data.packedEventsById = byId;
  data.packedEventPools = pools;
}

export const VENT_ID = 'ev_gc_b2f_02';

function draw(rng, values, n) {
  const pool = [...values];
  return Array.from({length: Math.min(n, pool.length)}, () => pool.splice(Math.floor(rng() * pool.length), 1)[0]);
}

function ventSides(layout) {
  const mid = Math.floor(layout.width / 2);
  const sides = { east: [], west: [] };
  let hasFight = false;
  for (const [key, active] of Object.entries(layout.mistTiles || {})) {
    const [x, y] = key.split(',').map(Number);
    const ch = layout.map[y]?.[x];
    if (!active || x === mid || !ch || ['B', '#', 'W'].includes(ch)) continue;
    sides[x < mid ? 'west' : 'east'].push(key);
    if (['v', 'h', 'E', '~', '.'].includes(ch)) hasFight = true;
  }
  return hasFight && sides.east.length && sides.west.length ? sides : null;
}

/** Overlay only. Neither the generated terrain nor the legacy event pool is mutated.
 * The separate stream reproduces the content pack's B1F seed 14 example. */
export function placeEventPacks(floorState, data, plainChars) {
  const { floorId, layout } = floorState;
  const pools = data?.packedEventPools?.[floorId];
  if (!pools) return;
  const packed = {};
  const rng = createSeededRng(Number(layout.seed) + 203);
  const rooms = Object.keys(layout.eventMap || {}).filter((key) => {
    const [x, y] = key.split(',').map(Number);
    return ['?', 'N', 'C', 'D', 'A', 'T'].includes(layout.map[y]?.[x]) &&
      !isGuaranteedFloorEvent(floorId, layout.eventMap[key]);
  });
  const tiles = [];
  layout.map.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) if (plainChars.has(row[x])) tiles.push(`${x},${y}`);
  });
  for (const [keys, ids, count] of [[rooms, pools.room, 2], [tiles, pools.tile, 3]]) {
    const chosen = draw(rng, keys, count);
    const events = draw(rng, ids, count);
    chosen.forEach((key, i) => { packed[key] = events[i]; });
  }
  if (floorId === 'B2F' && ventSides(layout)) {
    const freeRoom = rooms.find((key) => !packed[key]);
    if (freeRoom) packed[freeRoom] = VENT_ID;
  }
  const [chestKey] = draw(rng, tiles.filter((key) => !packed[key]), 1);
  if (chestKey) packed[chestKey] = rollChestId(floorId, rng);
  layout.packedMap = packed;
}

const format = (amounts, sign) => Object.entries(amounts || {})
  .map(([key, amount]) => `${NAMES[key]} ${sign}${amount}`).join(' · ');
const value = (state, key) => state[key] || 0;

function quote(c, state, stats) {
  if (c.skip) return { label: c.label, disabled: false };
  const { cost, check, aftermath, reward } = c;
  const insufficient = COSTS.some((k) =>
    value(state, k) < (cost?.[k] || 0) + (check?.loss[k] || 0) + (k === 'hp' ? 1 : 0));
  const gains = {};
  const caps = {
    hp: stats.maxHp - state.hp,
    mp: stats.maxMp - state.mp,
    shield: 60 - value(state, 'carryShield'),
    calc: 100 - value(state, 'carryCalcGauge'),
  };
  for (const [key, amount] of Object.entries(reward)) {
    const actual = key === 'hp' ? Math.round(amount * healingMultiplier(state)) : amount;
    const gain = Math.min(actual, caps[key] ?? Infinity);
    if (gain > 0) gains[key] = gain;
  }
  const chance = check ? Math.max(20, Math.min(90, check.base + Math.floor(stats[check.stat] / 2))) : 100;
  // Mark risky searches for valuables. A quiet trade, healing, or a skip makes no sound.
  const greedy = !!(reward.gear || reward.engraving || (check && (reward.gold || reward.shards)));
  const noisy = !!(noiseCost(state) && greedy);
  const conditions = [
    noisy && '욕심! 소음 +1',
    format(cost, '−'),
    check && `${STATS[check.stat]} ${chance}% (실패 시 ${format(check.loss, '−')})`,
    aftermath && `다음 적 보호막 +${aftermath.enemyShield}`,
  ].filter(Boolean).join(' · ');
  const payout = format(gains, '+');
  const reason = greedy && noiseRewardsClosed(state) ? '추격자 격파로 봉쇄' : !payout ? '이미 최대치' : insufficient ? '비용 부족' : '';
  return {
    label: `${c.label}\n${conditions}\n→ ${payout}${reason ? ' (' + reason + ')' : ''}`,
    disabled: !!reason, gains, chance, noisy,
  };
}

function pay(state, amounts) {
  for (const [key, amount] of Object.entries(amounts || {})) state[key] -= amount;
}

function give(state, gains, floorId, rng) {
  for (const [key, amount] of Object.entries(gains)) {
    if (key === 'gear' || key === 'engraving') {
      grantUnidentifiedRelic(state, {
        kind: key, source: 'event', floorId, label: `${floorId} ${NAMES[key]}`,
      }, rng);
    } else {
      const field = { shield: 'carryShield', calc: 'carryCalcGauge' }[key] || key;
      state[field] = value(state, field) + amount;
    }
  }
}

function markResolved(floorState, key) {
  floorState.flags.clearedTiles[key] = true;
  if (/^(tile|chest)_/.test(floorState.layout.packedMap[key])) floorState.flags.stepIncidents[key] = true;
}

function record(state, floorState, key, kind, text) {
  const [x, y] = key.split(',').map(Number);
  const item = { floorId: floorState.floorId, x, y, kind, icon: '✦', text };
  state.stepFeed = [item, ...(state.stepFeed || []).slice(0, 5)];
}

function resolveVent(state, floorState, key, pending) {
  const { layout, flags } = floorState;
  const sides = ventSides(layout);
  if (!sides) return {type: 'none'};
  const title = '온실의 두 허파';
  const choose = (clear) => {
    if (!pending()) return { type: 'none' };
    markResolved(floorState, key);
    if (clear) recordSurvey(state,floorState.floorId,'events',VENT_ID);
    let text = '환풍구를 원래대로 돌렸어. 안개는 그대로야.';
    if (clear) {
      const east = clear === 'east';
      flags.ventilation = { clear: sides[clear], dense: east ? sides.west : sides.east };
      text = `${east ? '동' : '서'}쪽 공기가 맑아졌어! ${east ? '서' : '동'}쪽은 매 턴 독 3중첩이야.`;
    }
    record(state, floorState, key, 'lore', title + ' · ' + text);
    return { type: 'message', gem: { mood: 'smug', text } };
  };
  return {
    type: 'modal', title,
    body: {
      text: '한쪽 환풍구를 열면 반대편으로 독안개가 몰린다. 점선 안의 방만 바뀐다. 중앙과 보스방은 그대로다.',
      ventMap: { rows: layout.map, sides, key },
    },
    choices: [
      { label: '동쪽을 맑게 · 서쪽은 매 턴 독 3중첩', cls: 'btn-primary', action: () => choose('east') },
      { label: '서쪽을 맑게 · 동쪽은 매 턴 독 3중첩', cls: 'btn-primary', action: () => choose('west') },
      { label: '원래대로 돌린다', action: () => choose(null) },
    ],
  };
}

/** Sanitize derived effects on reload. Old maps without the pack marker stay untouched. */
export function restorePackedMap(floorState, data, plainChars) {
  const { layout, flags } = floorState;
  const prior = flags.ventilation;
  delete flags.ventilation;
  if (!layout.packedMap) return;
  placeEventPacks(floorState, data, plainChars);
  for (const [key, id] of Object.entries(layout.packedMap)) {
    if (/^(tile|chest)_/.test(id) && (flags.clearedTiles[key] || flags.stepIncidents[key])) {
      markResolved(floorState, key);
    }
    if (id !== VENT_ID || !flags.clearedTiles[key] || !Array.isArray(prior?.clear)) continue;
    const {east, west} = ventSides(layout);
    if (prior.clear.includes(east[0])) flags.ventilation = { clear: east, dense: west };
    else if (prior.clear.includes(west[0])) flags.ventilation = { clear: west, dense: east };
  }
}

export function resolvePackedEvent({ state, data, floorState, tileKey, rng = Math.random, inToxicMist = false }) {
  const { flags, floorId, layout } = floorState;
  const id = layout.packedMap?.[tileKey];
  const pending = () => state.inDungeon && state.currentFloor === floorId &&
    state.floorStates[floorId] === floorState && layout.packedMap?.[tileKey] === id &&
    !flags.clearedTiles[tileKey] && `${floorState.playerPos.x},${floorState.playerPos.y}` === tileKey;
  if (!id || !pending()) return { type: 'none' };
  if (id === VENT_ID) return resolveVent(state, floorState, tileKey, pending);
  if (chestRarity(id)) return resolveGradedChest({
    state, data, floorState, tileKey, id, pending, inToxicMist,
    finish: () => markResolved(floorState, tileKey),
    report: (text) => record(state, floorState, tileKey, 'loot', text),
  });
  const event = data.packedEventsById[id];
  if (!event?.floors.includes(floorId)) return { type: 'none' };
  const stats = getEffectiveStats(state, data);
  return {
    type: 'modal', title: event.title, body: event.body,
    choices: event.choices.map((c) => {
      const { label, disabled } = quote(c, state, stats);
      return {
        label, disabled, cls: c.skip ? 'pack-skip' : 'pack-choice',
        action: () => {
          if (disabled || !pending()) return { type: 'none' };
          const now = quote(c, state, getEffectiveStats(state, data));
          if (now.disabled || now.label !== label) return resolvePackedEvent({state, data, floorState, tileKey, rng});
          markResolved(floorState, tileKey);
          if (c.skip) {
            record(state, floorState, tileKey, 'lore', event.title + ' · ' + c.label);
            return { type: 'message', gem: { mood: 'smug', text: c.label } };
          }
          recordSurvey(state,floorId,'events',id);
          pay(state, c.cost);
          settleSpending(state);
          if (now.noisy) makeNoise(state);
          const spent = [format(c.cost, '−'), now.noisy && '소음 +1'].filter(Boolean).join(' · ');
          if (c.check && rng() * 100 >= now.chance) {
            pay(state, c.check.loss);
            record(state, floorState, tileKey, 'hazard',
              [event.title, '실패', spent, format(c.check.loss, '−')].filter(Boolean).join(' · '));
            return { type: 'message', gem: { mood: 'panic', text: c.check.failLine } };
          }
          give(state, now.gains, floorId, rng);
          const debt = c.aftermath?.enemyShield || 0;
          if (debt) state.carryEnemyShield = value(state, 'carryEnemyShield') + debt;
          record(state, floorState, tileKey, 'loot', [
            event.title, spent, format(now.gains, '+'), debt && '다음 적 보호막 +' + debt,
          ].filter(Boolean).join(' · '));
          return { type: 'message', gem: { mood: 'happy', text: c.line } };
        },
      };
    }),
  };
}
