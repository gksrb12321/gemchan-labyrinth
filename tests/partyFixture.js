// Existing panels still expect the town accessors. All durable fields come from a real P1 party.
import { chooseOption, move, nextNodes, startRun } from '../src/engine/nodeRun.js';
import { applyAction, commandFor } from '../src/engine/partyCombat.js';
import { createInitialState } from '../src/engine/state.js';
import { townState } from '../src/ui/partyBridge.js';

export function createTownParty(data, seeds) {
  return townState(createInitialState(data, seeds), data);
}

/** Leaves the enemy at 1 HP and lands the last hit, so screen tests do not depend on combat balance. */
export function winBattle(s, data) {
  const { battle } = s.run;
  Object.assign(battle.enemy, { hp: 1, shield: 0, reflect: false, wave: null });
  const result = applyAction(s, data, commandFor(s, 'cast', battle.actor === 'gemchan' ? 'bolt' : 'gp_bash'));
  if (result.outcome !== 'win') throw new Error(`the fixture battle was not won: ${result.reason ?? result.outcome}`);
}

/** Goes to the first open node and takes the free choice there. With `fight` it stops inside the battle. */
export function takeStep(s, data, { node = nextNodes(s)[0], fight = false } = {}) {
  move(s, data, node.id, s.revision);
  const { receiptId, event } = s.run.pending;
  const choice = event.choices.find((c) => c.actor === 'auto' && !c.check && c.costs.length === 0);
  const result = chooseOption(s, data, receiptId, choice.id, undefined, s.revision);
  if (!result.ok) throw new Error(`the fixture step failed: ${result.reason}`);
  if (s.run.battle && !fight) winBattle(s, data);
}

/** A run that stands in front of the floor's cleared exit. */
export function clearFloor(s, data, floorId = 'B1F', seed = 1) {
  if (!startRun(s, data, floorId, { seed }).ok) throw new Error('the fixture run did not start');
  while (s.run.phase !== 'floorClear') takeStep(s, data);
}
