/** Short hit feedback after a combat action. The looks are .fx-hit-shake and .fx-hurt-flash in styles/components.css. */

const HIT_FX_MS = 500; // A little longer than both animations
const clearTimers = new WeakMap();

export function readVitals(state) {
  const { enemy } = state.run.battle;
  return {
    enemyHp: enemy.hp + (enemy.wave?.aux || 0),
    enemyShield: enemy.shield || 0,
    party: Object.fromEntries(state.party.map((m) => [m.id, m.hp])),
  };
}

/** Which sides were hit between two readVitals() results. A blow the enemy shield absorbs still counts as a hit. */
export function getHitSides(before, after) {
  return {
    enemy: after.enemyHp < before.enemyHp || after.enemyShield < before.enemyShield,
    party: Object.keys(after.party).filter((id) => after.party[id] < before.party[id]),
  };
}

function flashClass(el, className) {
  if (!el) return;
  clearTimeout(clearTimers.get(el));
  el.classList.remove(className);
  void el.offsetWidth; // Restart the animation when hits come back to back
  el.classList.add(className);
  clearTimers.set(el, setTimeout(() => el.classList.remove(className), HIT_FX_MS));
}

/** Call after render(), because the battle screen is redrawn on every action. Does nothing without a DOM. */
export function playHitFx(before, after) {
  if (typeof document === 'undefined') return;
  const hit = getHitSides(before, after);
  if (hit.enemy) flashClass(document.querySelector('.enemy-card.targeted'), 'fx-hit-shake');
  for (const id of hit.party) flashClass(document.querySelector(`.ally-card[data-hero="${id}"]`), 'fx-hurt-flash');
}
