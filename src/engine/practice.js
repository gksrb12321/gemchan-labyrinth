/** The library charges the campaign once. Only a copy enters the battle. */
import { createCombatSession } from './combat.js';
import { FLOOR_IDS, isFloorUnlocked } from './state.js';
import { townEffects } from './town.js';

export function practiceQuote(state) {
  const rules = townEffects(state, 'library').unlockPaidPracticeArena;
  if (!rules) return { ok:false, reason:'locked' };
  const cost = rules.costShards;
  const reason = state.inDungeon ? 'in_dungeon'
    : !Number.isSafeInteger(state.shards) || state.shards < cost ? 'insufficient_shards'
    : null;
  return { ok: !reason, reason, cost };
}

export function practiceFloors(state, data) {
  return FLOOR_IDS.filter(id => isFloorUnlocked(state, id) && data.floors[id]?.monsters?.length);
}

export function startPractice(state, data, mobId, { rng = Math.random, onGem } = {}) {
  const quote = practiceQuote(state);
  if (!quote.ok) return quote;
  const floorId = practiceFloors(state, data).find(id =>
    data.floors[id].monsters.some(mob => mob.id === mobId));
  if (!floorId) return { ok:false, reason:'unavailable_mob' };
  // Do not charge until the session exists. Consumables, gear progress and
  // current vitals below are all isolated from the persisted campaign.
  const copy = structuredClone(state);
  copy.shards -= quote.cost;
  copy.currentFloor = floorId;
  const ctx = createCombatSession({ state:copy, data, floorId, mobId, practice:true, rng, onGem });
  state.shards -= quote.cost;
  return { ok:true, ctx, cost:quote.cost };
}
