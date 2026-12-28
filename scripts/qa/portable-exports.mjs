// Browser verification entry only. Production starts the app without exposing a test API.
export {
  applyAction, chooseOption, commandFor, createInitialState, equipSkill, incoming,
  loadGameData, move, nextNodes, scaleEnemy, startRun, useSkillBook,
} from '../../src/engine/stage10.js';
export { createPartyBattle } from '../../src/engine/partyCombat.js';
export { previewAction } from '../../src/portable/api/combat.js';
export {
  renderCombat, readIntent, details, snapshot, actionLog,
} from '../../src/portable/screens/combat.js';
