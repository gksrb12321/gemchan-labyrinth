import test from 'node:test';
import assert from 'node:assert/strict';
import { loadGameData } from '../src/engine/dataLoader.js';
import { createInitialState } from '../src/engine/state.js';
import { beginExpedition } from '../src/engine/expeditionRisk.js';
import { resolveDungeonEvent } from '../src/engine/events.js';
import { resolvePackedEvent } from '../src/engine/eventPack.js';
import { grantUnidentifiedRelic } from '../src/engine/appraiser.js';
import { createGear } from '../src/engine/gear.js';

const data = await loadGameData();
const base = createInitialState(data, { seedB1F: 14 });
const resourceKeys = ['hp','mp','gold','shards','potions','manaPotions','antidotes','catalysts','stones',
  'stabilizers','suppressants','carryCalcGauge','carryShield'];
const key = '2,2';

function fixture(event, equipped = false) {
  const state = structuredClone(base);
  const floorId = event.floors[0];
  Object.assign(state, {
    currentFloor: floorId, inDungeon: true, b1fCleared: true, gold: 500, shards: 500,
    potions: 6, manaPotions: 4, antidotes: 2, catalysts: 2, hp: 60, mp: 36,
  });
  beginExpedition(state);
  if (equipped) {
    const ribbon = createGear('g_ribbon', 'ribbon_gemchan');
    state.inventoryGear.push(ribbon);
    state.equipped.acc1 = ribbon.uid;
    state.inventoryGear[0].fractured = true;
    state.inventoryGear[0].engravings.push({uid: 'e_g', id: 'overload', state: 'active', progress: 0});
  }
  state.engravingsBag.push({uid:'e_b', id:'glass_cannon', state:'active', progress:0});
  grantUnidentifiedRelic(state, {kind:'gear', source:'normal', floorId, label:'시험 유물'}, () => 0, data);
  const floorState = state.floorStates[floorId];
  floorState.playerPos = {x:2, y:2};
  return { state, data, floorState, tileKey:key, eventId:event.id };
}

// Compare actual economics independently of button copy or implementation metadata.
function measure(state) {
  return {
    ...Object.fromEntries(resourceKeys.map(k => [k, state[k] || 0])),
    ...state.materials,
    gear: state.inventoryGear.length,
    books: state.skillBooks.length,
    relics: state.unidentifiedRelics.length,
    engravings: state.engravingsBag.length,
    recipes: state.codex.discoveredMutations.length,
    blessing: state.runBlessing?.remaining || 0,
    upgrades: state.inventoryGear.reduce((n, g) => n + g.enhance + g.extraSlots, 0),
    sound: state.inventoryGear.filter(g => !g.fractured).length,
    // Charges and harmful socket additions are a cost, never a benefit.
    enemy: -state.carryEnemyShield,
    clean: -state.inventoryGear.flatMap(g => g.engravings).filter(e => e.state === 'active').length,
  };
}

function deltas(a, b) {
  const keys = Object.keys(b);
  return {
    paid: keys.filter(k => b[k] < a[k]),
    gained: keys.filter(k => b[k] > a[k]),
  };
}

test('All 40 scripted events charge for every gain, including guaranteed wins and nested trades', () => {
  const seen = new Set();
  const possible = new Set();
  const executed = new Set();
  let wins = 0;
  for (const event of data.events) {
    for (const equipped of [false,true]) for (const roll of [0, 0.99999]) {
      const start = fixture(event, equipped);
      const open = (args) => resolveDungeonEvent({...args, rng: () => roll});
      const root = open(start);
      assert.equal(root.type, 'modal', event.id);
      seen.add(event.id);
      // Always replay the entire path against a fresh state, never a stale modal.
      const queue = root.choices.map((_, i) => [i]);
      for (const path of queue) {
        const { state } = start;
        const current = structuredClone(state);
        const before = measure(current);
        let modal = open({...start, state: current, floorState: current.floorStates[current.currentFloor]});
        let choice;
        for (const i of path) {
          choice = modal.choices[i];
          modal = choice.action();
        }
        const name = event.id + '/' + path.join('.');
        possible.add(name);
        const after = measure(current);
        if (choice.disabled) {
          assert.deepEqual(after, before, name + ' disabled');
          assert.equal(current.expedition.noise, 0);
          continue;
        }
        executed.add(name);
        const {paid, gained} = deltas(before, after);
        if (gained.length) assert.ok(paid.length, name + ' gained ' + gained.join(',') + ' without payment');
        if (modal?.type === 'modal') {
          assert.ok(path.length < 3, name);
          modal.choices.forEach((_, i) => queue.push([...path, i]));
        }
        if (modal?.type === 'combat') {
          assert.ok(data.monstersById[modal.mobId], name);
          assert.equal(gained.length, 0, name + ' paid before victory');
          if (modal.onWin) {
            modal.onWin();
            const paidOnce = measure(current);
            modal.onWin();
            assert.deepEqual(measure(current), paidOnce, name + ' repeated victory');
            wins++;
          }
        }
      }
    }
  }
  assert.equal(seen.size, 40);
  assert.deepEqual([...possible].filter(k => !executed.has(k)), [], 'every menu path should run in at least one setup');
  assert.ok(wins > 0);
});

test('All 100 packed events have real costs, visible penalties or a fallible check. Skipping is neutral', () => {
  const events = Object.values(data.packedEventsById);
  assert.equal(events.filter(e => e.id.startsWith('room_')).length, 45);
  assert.equal(events.filter(e => e.id.startsWith('tile_')).length, 55);
  let charged = 0, skipped = 0, failed = 0;
  for (const event of events) {
    for (const [i, c] of event.choices.entries()) {
      for (const failure of c.check ? [false, true] : [false]) {
        const args = fixture(event);
        const {state, floorState} = args;
        floorState.layout.packedMap = { [key]:event.id };
        const choice = resolvePackedEvent({...args, rng: () => failure ? 0.99999 : 0}).choices[i];
        assert.ok(!choice.disabled, event.id);
        const before = measure(state);
        choice.action();
        const after = measure(state);
        if (c.skip) {
          assert.deepEqual(after, before, event.id + ' free skip');
          assert.equal(state.expedition.noise, 0);
          skipped++;
        } else {
          const {paid, gained} = deltas(before, after);
          if (failure) {
            assert.ok(paid.length && !gained.length, event.id + ' check must have a real downside');
            failed++;
          } else {
            assert.ok(gained.length, event.id);
            assert.ok(paid.length || c.check, event.id + ' gain without cost or risk');
            if (c.check) assert.match(choice.label, /[2-9]\d% \(실패 시/);
            if (c.aftermath) assert.equal(state.carryEnemyShield, c.aftermath.enemyShield);
            charged++;
          }
        }
        choice.action();
        assert.deepEqual(measure(state), after, event.id + ' duplicate settlement');
      }
    }
  }
  assert.deepEqual([charged,skipped,failed], [163,100,75]);
});
