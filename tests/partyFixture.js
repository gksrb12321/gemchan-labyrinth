// Existing panels still expect the town accessors. All durable fields come from a real P1 party.
import { createInitialState } from '../src/engine/state.js';
import { townState } from '../src/ui/partyBridge.js';

export function createTownParty(data, seeds) {
  return townState(createInitialState(data, seeds), data);
}
