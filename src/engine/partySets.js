import { getAllEquippedGear } from './state.js';
import { memberView } from './party.js';

// Two copies of one accessory are still the same piece. Only count distinct
// catalogue IDs on the same wearer. A third piece does not repeat the bonus.
export function setsForGear(equipped, data) {
  const active = [];
  const first = new Map();
  for (const item of equipped) {
    const setId = data.gearsById[item.id]?.setId;
    if (!setId) continue;
    const set = data.expeditionSetsById?.[setId];
    if (!set || active.includes(set)) continue;
    if (!first.has(setId)) first.set(setId, item.id);
    else if (first.get(setId) !== item.id) active.push(set);
  }
  return active;
}

export function activeSets(state, data, hero) {
  const view = state.party ? memberView(state, hero) : state;
  return setsForGear(getAllEquippedGear(view), data);
}
