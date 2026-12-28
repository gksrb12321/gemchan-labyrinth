const timers = new WeakMap();

export function vitalsSnapshot(state) {
  const { enemy } = state.run.battle;
  return {
    enemyHp: enemy.hp + (enemy.wave?.aux || 0),
    enemyShield: enemy.shield || 0,
    party: Object.fromEntries(state.party.map(hero => [hero.id, hero.hp])),
  };
}

function hitSides(before, after) {
  return {
    enemy: after.enemyHp < before.enemyHp || after.enemyShield < before.enemyShield,
    party: Object.keys(after.party).filter(heroId => after.party[heroId] < before.party[heroId]),
  };
}

function flash(element, className) {
  if (element) {
    clearTimeout(timers.get(element));
    element.classList.remove(className);
    element.offsetWidth;
    element.classList.add(className);
    timers.set(
      element,
      setTimeout(() => element.classList.remove(className), 500)
    );
  }
}

export function playHitFx(before, after) {
  if (typeof document === 'undefined') {
    return;
  }
  const hits = hitSides(before, after);
  if (hits.enemy) {
    flash(document.querySelector('.enemy-card.targeted'), 'fx-hit-shake');
  }
  for (const heroId of hits.party) {
    flash(document.querySelector(`.ally-card[data-hero="${heroId}"]`), 'fx-hurt-flash');
  }
}
