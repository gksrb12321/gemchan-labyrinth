// Compare two attack-first B1F routes. Each uses a fresh account, map knowledge and no free boosts.
import assert from 'node:assert/strict';
import { loadLegacyData as loadGameData } from '../src/engine/dataLoader.js';
import { createLegacyState as createInitialState, isFloorUnlocked } from '../src/engine/state.js';
import { createSeededRng } from '../src/engine/mapGenerator.js';
import { getEffectiveStats } from '../src/engine/stats.js';
import {
  switchFloor, findPathAStar, stepOneTile, resolveFloorTileEvent, resolveTileStepIncident,
} from '../src/engine/dungeon.js';
import { createCombatSession, useCombatSkill, endPlayerTurn, previewPlayerSkillEffect } from '../src/engine/combat.js';
import { useFieldPotion, buyInnBlessing } from '../src/engine/workshop.js';

const data = await loadGameData();


function fight(state, event, rng, prepared) {
  const ctx = createCombatSession({ state, data, ...event, rng });
  const { combat } = ctx;
  for (let action = 0; action < 100 && !combat.resolved; action++) {
    if (prepared && combat.ap > 0 && state.potions && state.hp <= getEffectiveStats(state, data).maxHp - 35) {
      assert.ok(useCombatSkill(ctx, 'potion').ok);
      continue;
    }
    const options = state.equippedSkills.map(id => ({ id, p: previewPlayerSkillEffect(state, combat, id, data) }))
      .filter(({ p }) => p.ok && !p.reflected && (p.totalDamage || p.shieldAbsorbed))
      .sort((a, b) => b.p.totalDamage + b.p.shieldAbsorbed - a.p.totalDamage - a.p.shieldAbsorbed);
    if (!options.length) endPlayerTurn(ctx);
    else assert.ok(useCombatSkill(ctx, options[0].id).ok);
  }
  if (combat.outcome !== 'victory') throw new Error('loss ' + event.mobId);
  if (state.hp + 33 <= getEffectiveStats(state, data).maxHp && state.potions) useFieldPotion(state, data);
}

function walkTo(state, target, rng, prepared, variant) {
  const f = state.floorStates[state.currentFloor];
  const {x, y} = f.playerPos;
  // The test knows the map, but every movement must obey links, gates and hostile rooms.
  const path = findPathAStar(state, f.layout, x, y, ...target, { ignoreFog: true });
  assert.ok(path, 'target must be connected');
  for (const step of path) {
    const result = stepOneTile(state, f.layout, step);
    assert.ok(result.moved);
    const args = { ...result, state, data, rng };
    let event = result.isMajorEvent ? resolveFloorTileEvent(args) : resolveTileStepIncident(args).combat;
    for (let n = 0; n < 5 && event?.type === 'modal'; n++) {
      const choices = event.choices.filter(choice => !choice.disabled);
      const isBoss = result.tile === 'B';
      const choice = isBoss || result.tile === 'E'
        ? choices[Number(isBoss && variant && state.currentFloor !== 'EX')]
        : choices.find(c => c.cls === 'pack-skip') || choices.at(-1);
      assert.ok(choice, 'must have a legal choice · ' + event.title);
      event = choice.action();
    }
    assert.notEqual(event?.type, 'modal');
    if (event?.type === 'combat') fight(state, event, rng, prepared);
  }
}


for (const prepared of [false, true]) for (const variant of [false, true]) {
  const tally = {};
  for (let seed=1; seed<=50; seed++) {
    const state = createInitialState(data, {seedB1F:seed});
    assert.equal('tacticalMode' in state,false);
    if (prepared) assert.ok(buyInnBlessing(state, 'meal').ok);
    const rng = createSeededRng(seed + 4600);
    assert.ok(switchFloor(state,'B1F',{data}).ok);
    const f = state.floorStates.B1F;
    const pos = (tile) => {
      const y = f.layout.map.findIndex(row => row.includes(tile));
      return [f.layout.map[y].indexOf(tile), y];
    };
    let result='victory';
    try {
      walkTo(state, pos('L'), rng, prepared, variant);
      assert.ok(f.flags.gateOpen);
      walkTo(state, pos('B'), rng, prepared, variant);
      assert.ok(f.flags.bossDead && isFloorUnlocked(state,'B2F'));
      assert.ok(state.skillBooks.includes('purge_veil'));
    } catch (err) {
      if (!err.message.startsWith('loss ')) throw err;
      result=err.message;
    }
    tally[result]=(tally[result]||0)+1;
  }
  assert.equal(Object.values(tally).reduce((a,b)=>a+b,0),50);
  if (prepared) assert.equal(tally.victory,50);
  console.log(variant ? 'Variant boss' : 'Original boss', prepared ? 'meal + in-battle potions' : 'field potions only', tally);
}
