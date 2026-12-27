/**
 * A map belongs to a single expedition. The codex keeps the best visited/total
 * pair per floor, since two seeds can have different rooms and different totals.
 */
import { floorTasks } from './codex.js';
import { FLOOR_IDS, isFloorUnlocked } from './state.js';

function stats(visited, total) {
  return { visited, total, pct: total ? Math.round(100 * visited / total) : 0 };
}

function countRooms(floor, entered) {
  const map = floor?.layout?.map;
  if (!Array.isArray(map)) return stats(0, 0);
  let visited = 0;
  let total = 0;
  map.forEach((row, y) => {
    if (typeof row !== 'string' && !Array.isArray(row)) return;
    for (let x = 0; x < row.length; x += 1) {
      if (row[x] === '#') continue;
      total += 1;
      if (entered?.[`${x},${y}`] === true) visited += 1;
    }
  });
  return stats(visited, total);
}

function isActive(state, floorId) {
  return state.inDungeon && state.currentFloor === floorId && !state.floorStates?.[floorId]?.needsReroll;
}

/** The HUD shows the current expedition only. Reading stats never reveals rooms. */
export function getFloorExplorationStats(state, floorId = state.currentFloor || 'B1F') {
  if (state.run?.graph.floorId===floorId) return stats(state.run.resolved.length-1,state.run.graph.rows-1);
  const floor = state.floorStates?.[floorId];
  return countRooms(floor, isActive(state, floorId) ? floor?.flags?.roomsEntered : null);
}

function validRecord(record) {
  const { visited, total } = record || {};
  if (!Number.isSafeInteger(visited) || !Number.isSafeInteger(total) || visited <= 0 || visited > total) {
    return null;
  }
  return stats(visited, total); // Never trust a percentage from an imported save.
}

function keepBest(records, floorId, current) {
  const best = records[floorId];
  if (current.visited > 0 && (!best || current.visited / current.total > best.visited / best.total)) {
    records[floorId] = current;
  }
}

export function recordFloorExploration(state, floorId) {
  if (!FLOOR_IDS.includes(floorId) || !isActive(state, floorId)) return;
  state.codex ??= { seenMobs: {}, discoveredMutations: [], claimedRewards: {} };
  state.codex.floorExploration ??= {};
  const current = getFloorExplorationStats(state, floorId);
  keepBest(state.codex.floorExploration, floorId, current);
  recordSurvey(state,floorId);
  // Remember how much of this exact layout was counted, including the entrance.
  // Repeated visits, returns and save round trips must not add rooms twice.
  const flags = state.floorStates[floorId].flags;
  const counted = Number.isSafeInteger(flags.countedRooms) && flags.countedRooms > 0 ? flags.countedRooms : 0;
  if (current.visited <= counted) return;
  state.codex.floorTotals ??= {};
  const total = state.codex.floorTotals[floorId] ??= { rooms: 0, runs: 0 };
  total.rooms += current.visited - counted;
  if (!counted) total.runs++;
  flags.countedRooms = current.visited;
}

export function restoreFloorExploration(state, saved, sourceVersion) {
  const records = {};
  for (const id of FLOOR_IDS) {
    const best = validRecord(saved?.[id]);
    if (best) records[id] = best;
    const floor = state.floorStates[id];
    // Before v9 an inactive map could still contain progress. All generated
    // floors start with one spawn, so that alone is no evidence of a visit.
    const active = isActive(state, id);
    if (!active && sourceVersion >= 9) continue;
    const entered = floor.flags?.roomsEntered ??
      (Array.isArray(floor.layout?.links) ? null : floor.visitedTiles);
    const current = countRooms(floor, entered);
    if (active || current.visited > 1) keepBest(records, id, current);
  }
  return records;
}

export function getCodexExplorationSummary(state) {
  const floors = FLOOR_IDS.map((fId) => {
    const old = validRecord(state.codex?.floorExploration?.[fId]);
    const node = validRecord(state.codex?.nodeBest?.[fId]);
    const best = node && (!old || node.visited*old.total >= old.visited*node.total) ? node : old;
    return { fId, ...getFloorSurvey(state,fId), ...(best || countRooms(state.floorStates?.[fId], null)) };
  });
  const main = floors.filter(f=>f.fId !== 'EX');
  const mainTasks = main.reduce((sum,f)=>sum+f.completed,0);
  const exTasks = floors.find(f=>f.fId === 'EX').completed;
  const avgPct = Math.round(main.reduce((sum,f)=>sum+f.bestPct,0)/main.length);
  return {floors,avgPct,mainTasks,exTasks};
}

export function restoreFloorTotals(saved) {
  const totals = {};
  for (const id of FLOOR_IDS) {
    const { rooms, runs } = saved?.[id] || {};
    if (Number.isSafeInteger(rooms) && Number.isSafeInteger(runs) && runs > 0 && rooms >= runs) {
      totals[id] = { rooms, runs };
    }
  }
  return totals;
}

export function canClaimSurvey(state, id) {
  const best = validRecord(state.codex?.floorExploration?.[id]);
  return !state.inDungeon && isFloorUnlocked(state,id) && !!(best || state.codex.nodeBest?.[id]) && getFloorSurvey(state,id).completed === 10 &&
    !state.codex.claimedRewards?.['survey:' + id];
}

export function claimSurvey(state, id) {
  if (!canClaimSurvey(state, id)) return false;
  state.codex.claimedRewards ??= {};
  state.codex.claimedRewards['survey:' + id] = true;
  state.catalysts++;
  if (state.party) state.revision++;
  return true;
}

const FIND_KINDS = ['loot','buff','hazard','relic','ambush','lore'];
function surveyEvidence(state,id,previous) {
  const best = validRecord(state.codex?.floorExploration?.[id]);
  const {flags = {},layout} = state.floorStates?.[id] || {};
  const visitedSpring = Array.isArray(layout?.map) && layout.map.some((row,y) => Array.from(row || []).some((c,x)=>
    c === 'H' && flags.roomsEntered?.[x+','+y] === true));
  const unique = (list,valid,max) => [...new Set(Array.isArray(list) ? list.filter(valid) : [])].slice(0,max);
  const events = unique(previous?.events,v=>typeof v === 'string' && /^[a-zA-Z0-9_-]{1,90}$/.test(v),2);
  const finds = unique(previous?.finds,v=>FIND_KINDS.includes(v),3);
  const done = key => previous?.tasks?.[key] === true;
  const pct = best?.pct || 0;
  return { bestPct:pct, events, finds, tasks:{
    entered:(best?.visited || 0)>1, half:pct>=50, deep:pct>=80,
    lever:done('lever') || flags.gateOpen === true,
    spring:done('spring') || flags.springUsed === true || !!visitedSpring,
    events:events.length >= 2, finds:finds.length >= 3,
    elite:done('elite') || flags.eliteDead === true,
    chest:done('chest') || flags.chestOpen === true,
    boss:done('boss') || flags.bossDead === true ||
      (id === 'EX' ? state.exMaxDepth > 1 : state[id.toLowerCase()+'Cleared'] === true),
  }};
}

export function restoreSurveys(state, saved = {}) {
  state.codex.surveys = Object.fromEntries(FLOOR_IDS.map(id=>[id,surveyEvidence(state,id,saved?.[id])]));
}
export function recordSurvey(state,id,category,value) {
  if (!FLOOR_IDS.includes(id) || !isActive(state,id)) return;
  state.codex.surveys ??= {};
  const prior = state.codex.surveys[id] || {};
  if (category === 'events' || category === 'finds') prior[category] = [...(prior[category] || []),value];
  state.codex.surveys[id] = surveyEvidence(state,id,prior);
}

export function getFloorSurvey(state,id) {
  const evidence = surveyEvidence(state,id,state.codex?.surveys?.[id]);
  const node=state.codex.nodeTasks?.[id];
  if (node) {
    for (const [k,v] of Object.entries(node.flags)) if (v) evidence.tasks[k]=true;
    for (const k of ['events','finds']) evidence[k]=[...new Set([...evidence[k],...node[k]])];
    evidence.bestPct=Math.max(evidence.bestPct,validRecord(state.codex.nodeBest[id])?.pct || 0);
  }
  const tasks = floorTasks(evidence);
  const completed = tasks.filter(t=>t.complete).length;
  return {bestPct:evidence.bestPct, tasks, completed, surveyPct:10*completed,
    eventCount:evidence.events.length, findCount:evidence.finds.length};
}
