import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { createInitialState, getEffectiveStats, loadGameData } from '../src/engine/stage10.js';
import { patchStats } from '../ui-stage10/patch-stats.mjs';

// Run the actual inventory renderers, without DOM startup or a dist dependency.
const source = new URL('../ui-stage10/Gemchan-Stage10-UI.html', import.meta.url);
const html = patchStats(await readFile(source, 'utf8'));
const js = html.match(/<script type="module">([\s\S]+?)<\/script>/)[1];
const ui = runInNewContext(js.replaceAll('import.meta.url', JSON.stringify(source.href))
  .replace(/yb\(\);\s*$/, '({row:Uu,inspect:Ku,statPage:ky,breakdown:ni,hero:ye})'),
  {URL, structuredClone, TextEncoder, TextDecoder}, {timeout:5000});
const data = await loadGameData();
const text = markup => markup.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ');

test('Bag and gear summary show only primary deltas. Details use the selected hero’s actual values.', () => {
  for (const id of ['gemchan','gptchan']) {
    const state = createInitialState(data, {});
    state.selectedHero = id;
    const spear = {...state.inventoryGear[0], uid:'g91', id:'ux_storm_pike'};
    state.inventoryGear.push(spear);
    for (const render of [ui.row, ui.inspect]) {
      const summary = text(render(state, data, spear));
      assert.match(summary, /연산 ▲2/);
      assert.match(summary, /민첩 ▲8/);
      assert.doesNotMatch(summary, /치명타율|속도|회피율|민첩 \+/);
    }
    const before = getEffectiveStats(state, data, id);
    const swapped = structuredClone(state);
    swapped.party.find(hero => hero.id === id).equipped.weapon = spear.uid;
    const after = getEffectiveStats(swapped, data, id);
    state.inspectTab = 'stats';
    const snapshot = structuredClone(state);
    const panel = text(ui.inspect(state, data, spear));
    assert.deepEqual(state, snapshot);
    assert.ok(panel.includes('현재 → 장착 후'));
    assert.ok(panel.includes(`속도${before.spd} → ${after.spd}`));
    assert.ok(panel.includes(`치명타율${before.critBP/100}% → ${after.critBP/100}%`));
    assert.ok(panel.includes(`회피율${before.dodgeBP/100}% → ${after.dodgeBP/100}%`));
    const stats = ui.statPage(ui.breakdown(ui.hero(state), data));
    assert.ok(stats.includes(`${before.dodgeBP/100}%`));
  }
});

test('Equipped gear respects engraving effects and capped dodge without inventing extra gains', () => {
  const state = createInitialState(data, {});
  const hero = state.party[1];
  state.selectedHero = hero.id;
  hero.lv = 82;
  const gear = {...state.inventoryGear[0], uid:'g91', id:'watch_broken',
    engravings:[{uid:'e92', id:'c_crit_1', rank:1, state:'normal'}]};
  state.inventoryGear.push(gear);
  const before = getEffectiveStats(state, data, hero.id);
  hero.equipped.acc1 = gear.uid;
  const after = getEffectiveStats(state, data, hero.id);
  state.inspectTab = 'stats';
  const panel = text(ui.inspect(state, data, gear));
  assert.match(panel, /해제 시 → 착용 중/);
  assert.match(panel, /회피율45% 유지/);
  assert.ok(after.critBP - before.critBP > 100);
  assert.ok(panel.includes(`치명타율${before.critBP/100}% → ${after.critBP/100}%`));
});
