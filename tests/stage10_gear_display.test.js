import test from 'node:test';
import assert from 'node:assert/strict';
import { createInitialState, getDetailedStatsBreakdown, getEffectiveStats, loadGameData } from '../src/engine/stage10.js';
import { heroView } from '../src/portable/api/heroes.js';
import { gearRowDelta, inspectGear } from '../src/portable/screens/gear.js';
import { enhancePanel } from '../src/portable/screens/workshop.js';
import { statPage } from '../src/portable/screens/stats.js';

const data = await loadGameData();
const text = markup => markup.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ');

test('Workshop compares item totals with the next step, including milestones and the actual wearer',()=>{
  const s=createInitialState(data,{});
  const staff=s.inventoryGear[0],armor=s.inventoryGear.find(i=>i.uid===s.party[1].equipped.armor);
  staff.enhance=4;
  const before=structuredClone(s);
  const offer=text(enhancePanel(staff,s,data,false));
  assert.match(offer,/출력 9 → 12 \+3/);
  assert.match(offer,/마력탄 27 → 30 \+3/);
  assert.match(offer,/출력\+2 이번 강화에 포함/);
  const other=text(enhancePanel(armor,s,data,false));
  assert.match(other,/지피쨩 · 기본 위력/);
  assert.match(other,/위력 100 피격 74 → 72 −2/);
  assert.deepEqual(s,before);
});

test('Bag and gear summary show only primary deltas. Details use the selected hero’s actual values.', () => {
  for (const id of ['gemchan','gptchan']) {
    const state = createInitialState(data, {});
    state.selectedHero = id;
    const spear = {...state.inventoryGear[0], uid:'g91', id:'ux_storm_pike'};
    state.inventoryGear.push(spear);
    for (const render of [gearRowDelta, inspectGear]) {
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
    const panel = text(inspectGear(state, data, spear));
    assert.deepEqual(state, snapshot);
    assert.ok(panel.includes('현재 → 장착 후'));
    assert.ok(panel.includes(`속도${before.spd} → ${after.spd}`));
    assert.ok(panel.includes(`치명타율${before.critBP/100}% → ${after.critBP/100}%`));
    assert.ok(panel.includes(`회피율${before.dodgeBP/100}% → ${after.dodgeBP/100}%`));
    const stats = statPage(getDetailedStatsBreakdown(heroView(state), data));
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
  const panel = text(inspectGear(state, data, gear));
  assert.match(panel, /해제 시 → 착용 중/);
  assert.match(panel, /회피율45% 유지/);
  assert.ok(after.critBP - before.critBP > 100);
  assert.ok(panel.includes(`치명타율${before.critBP/100}% → ${after.critBP/100}%`));
});
