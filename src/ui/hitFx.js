/** Short hit feedback after a combat action. The looks are .fx-hit-shake and .fx-hurt-flash in styles/polish.css. */

const HIT_FX_MS = 500; // A little longer than both animations
const clearTimers = new WeakMap();

export function readVitals({ state, combat }) {
  return { hp: state.hp, enemyHp: combat.enemy.hp, enemyShield: combat.enemy.shield || 0 };
}

/** Which sides were hit between two readVitals() results. A blow the enemy shield absorbs still counts as a hit. */
export function getHitSides(before, after) {
  return {
    enemy: after.enemyHp < before.enemyHp || after.enemyShield < before.enemyShield,
    player: after.hp < before.hp,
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

/** Call after render(), because the cockpit is redrawn on every action. Does nothing without a DOM. */
export function playHitFx(before, after) {
  if (typeof document === 'undefined') return;
  const hit = getHitSides(before, after);
  if (hit.enemy) flashClass(document.querySelector('.ck-enemy'), 'fx-hit-shake');
  if (hit.player) flashClass(document.getElementById('app'), 'fx-hurt-flash');
}
