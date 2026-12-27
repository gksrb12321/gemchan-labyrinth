import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';

import { loadGameData } from '../src/engine/dataLoader.js';
import { quoteChoice } from '../src/engine/nodeEvents.js';
import { move, nextNodes, startRun } from '../src/engine/nodeRun.js';
import { applyAction, commandFor, incoming, preview, quoteAction } from '../src/engine/partyCombat.js';
import { getEffectiveStats } from '../src/engine/stats.js';
import { renderBattleItemsHtml, renderBattleView } from '../src/ui/renderBattle.js';
import { renderDungeonView } from '../src/ui/renderDungeon.js';
import { updateHeaderView } from '../src/ui/renderHeader.js';
import { renderInventoryView } from '../src/ui/renderInventory.js';
import { renderTownView } from '../src/ui/renderTown.js';
import { bootApp, buttonOf, buttonsOf, countOf, rowOf } from './fakeDom.js';
import { clearFloor, createTownParty, takeStep } from './partyFixture.js';

const data = await loadGameData();
const read = (path) => readFile(new URL(`../${path}`, import.meta.url), 'utf8');
const draw = (view, s, ui) => {
  const box = {};
  view(box, s, data, ui);
  return box.innerHTML;
};
const plain = (html) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

/** A battle on B1F at the turn of one member. */
function battle(actor = 'gemchan', seed = 3) {
  const s = createTownParty(data);
  s.b1fCleared = true;
  assert.ok(startRun(s, data, 'B1F', { seed }).ok);
  takeStep(s, data, { fight: true });
  for (let i = 0; i < 6 && s.run.battle.actor !== actor; i += 1) {
    assert.ok(applyAction(s, data, commandFor(s, 'hold')).ok);
  }
  assert.equal(s.run.battle.actor, actor);
  return s;
}

/** The top bar during a battle. */
function topbar(t, s) {
  const bar = { innerHTML: '' };
  globalThis.document = { getElementById: (id) => (id === 'topbar' ? bar : null), querySelectorAll: () => [] };
  t.after(() => delete globalThis.document);
  updateHeaderView(s, s, true);
  return bar.innerHTML;
}

/* ---------- Battle ---------- */

test('The top bar lists every actor in SPD order, marks whose turn it is and holds the flee button', (t) => {
  const s = battle();
  const html = topbar(t, s);
  const slots = html.match(/<li class="turn-slot[\s\S]*?<\/li>/g);
  assert.equal(slots.length, s.run.battle.order.length);
  assert.equal(slots.length, 3);
  s.run.battle.order.forEach((entry, i) => assert.match(slots[i], new RegExp(`>${entry.spd} `), entry.id));
  const speeds = s.run.battle.order.map((entry) => entry.spd);
  assert.deepEqual(speeds, speeds.toSorted((a, b) => b - a));
  const acting = slots.filter((slot) => slot.includes('is-acting') && slot.includes('aria-current="step"'));
  assert.equal(acting.length, 1);
  assert.match(acting[0], /젬쨩/);
  assert.ok(buttonOf(html, 'data-action="battle-flee"', '도주'));
  assert.match(html, /B1F/);
  assert.match(html, /R01/);
});

test('Enemy and both allies share one screen, with the pattern, its damage and the HP it would leave', () => {
  const s = battle();
  const html = draw(renderBattleView, s, {});
  const { enemy, intent } = s.run.battle;
  assert.ok(html.indexOf('enemy-zone') < html.indexOf('ally-grid') && html.indexOf('ally-grid') < html.indexOf('thumb-zone'));
  assert.equal(countOf(html, /<article class="ally-card /g), 2);
  const card = buttonOf(html, 'class="enemy-card targeted"');
  assert.ok(card.includes(intent.snapshot.displayName));
  assert.ok(card.includes(`>${enemy.hp} / ${enemy.maxHp}`));
  assert.match(card, /class="bar-label">자세</);
  assert.match(card, /class="intent-val mono">[^<]*\d/);

  for (const m of s.party) {
    const ally = html.match(new RegExp(`<article class="ally-card [^>]*data-hero="${m.id}"[\\s\\S]*?</article>`))[0];
    assert.equal(ally.includes('is-acting'), m.id === 'gemchan', m.id);
    const { maxMp } = getEffectiveStats(s, data, m.id);
    assert.ok(ally.includes(`${m.mp}<small>/${maxMp}`), m.id);
    assert.match(ally, m.id === 'gemchan' ? /연산/ : /위협/);
    if (intent.target === m.id) {
      assert.match(plain(ally), new RegExp(`${m.hp} → ${incoming(s, data, s.run.battle, m.id).hpAfterHit}`));
    }
  }
});

test('The thumb zone shows exactly the four skills of whoever acts, with numbers that match the engine', () => {
  for (const actor of ['gemchan', 'gptchan']) {
    const s = battle(actor);
    const { battle: b } = s.run;
    const html = draw(renderBattleView, s, {});
    const cards = buttonsOf(html, 'data-action="battle-skill"');
    const { equippedSkills } = s.party.find((m) => m.id === actor);
    assert.equal(cards.length, 4);
    equippedSkills.forEach((id, i) => {
      assert.ok(cards[i].includes(`data-skill-id="${id}"`) && cards[i].includes(data.skillsById[id].name), id);
      if (data.skillsById[id].target === 'ally') return;
      const command = commandFor(s, 'cast', id);
      const quote = quoteAction(s, data, command);
      assert.equal(/ disabled/.test(cards[i]), !quote.ok, id);
      if (!quote.ok) return;
      const forecast = preview(s, data, command);
      if (forecast.enemyHpAfter < b.enemy.hp && !b.enemy.shield && !b.enemy.wave) {
        assert.match(cards[i], new RegExp(`class="skill-big mono \\w+">${b.enemy.hp - forecast.enemyHpAfter}<`), id);
      }
      assert.equal(cards[i].includes('>대응<') || cards[i].includes('>붕괴<'), Boolean(forecast.responds || forecast.cancels), id);
    });
    assert.equal(html.includes('data-action="battle-chant"'), actor === 'gemchan'); // The blood chant is hers alone
    for (const action of ['battle-items', 'battle-hold', 'battle-log']) assert.ok(buttonOf(html, `data-action="${action}"`), action);
  }
});

test('An armed chant swaps the MP price for HP on the spells it covers', () => {
  const s = battle();
  const priced = (html) => buttonsOf(html, 'data-action="battle-skill"').map((b) => b.match(/skill-cost mono[^>]*>([^<]*)</)[1]);
  const normal = priced(draw(renderBattleView, s, {}));
  const armed = priced(draw(renderBattleView, s, { chant: true }));
  assert.ok(normal.some((text) => /MP\d/.test(text)));
  assert.ok(normal.every((text) => !/HP/.test(text)));
  assert.ok(armed.some((text, i) => /HP\d/.test(text) && text !== normal[i]), armed.join());
});

test('A skill for an ally turns both ally cards into buttons that show what each would gain', () => {
  const s = battle('gptchan');
  const id = s.party[1].equippedSkills.find((key) => data.skillsById[key].target === 'ally');
  assert.equal(countOf(draw(renderBattleView, s, {}), /data-action="battle-target"/g), 0);
  const html = draw(renderBattleView, s, { skill: id });
  assert.equal(countOf(html, /data-action="battle-target"/g), 2);
  assert.ok(buttonOf(html, 'data-action="battle-cancel"'));
  for (const target of ['gemchan', 'gptchan']) {
    const forecast = preview(s, data, commandFor(s, 'cast', id, target));
    assert.match(buttonOf(html, `data-target="${target}"`), new RegExp(`방어막 \\+${forecast.allies[target].shield - s.run.battle.unit[target].shield}`));
  }
});

test('The item drawer lists stock with its grade and offers the rescue first when someone is down', () => {
  const s = battle();
  Object.assign(s, { potions: 2, antidotes: 0 });
  const html = renderBattleItemsHtml(s, data);
  assert.match(rowOf(html, '회복 포션'), /^<div class="item-row r-common [\s\S]*r-tag common[\s\S]*×2</);
  assert.equal(countOf(rowOf(html, '회복 포션'), /data-action="battle-item"/g), 2);
  assert.doesNotMatch(html, /해독제|battle-rescue/);
  Object.assign(s.party[1], { hp: 0 });
  const rescue = renderBattleItemsHtml(s, data);
  assert.ok(rescue.indexOf('battle-rescue') < rescue.indexOf('battle-item"'));
});

/* ---------- Node map and text event ---------- */

test('Only connected nodes can be tapped, and the map says what each room is', () => {
  const s = createTownParty(data);
  assert.ok(startRun(s, data, 'B1F', { seed: 3 }).ok);
  const open = nextNodes(s).map((n) => n.id).sort();
  for (const ui of [{}, { wholeMap: true }]) {
    const html = draw(renderDungeonView, s, ui);
    const tappable = buttonsOf(html, 'data-action="choose-node"').filter((b) => !/ disabled/.test(b)).map((b) => b.match(/data-node-id="([^"]+)"/)[1]);
    assert.deepEqual(tappable.sort(), open);
    assert.equal(countOf(html, /class="map-node current/g), 1);
  }
  const whole = draw(renderDungeonView, s, { wholeMap: true });
  assert.equal(countOf(whole, /data-action="choose-node"/g), Object.keys(s.run.graph.nodes).length);
  for (const label of ['전투', '정예', '사건', '회복샘', '보물상자', '수문장']) assert.ok(whole.includes(label), label);
});

test('Every choice shows the odds and the price the engine will use, and why it is closed', () => {
  let checks = 0;
  let closed = 0;
  for (let seed = 1; seed <= 40; seed += 1) {
    const s = createTownParty(data);
    assert.ok(startRun(s, data, 'B1F', { seed }).ok);
    // The first event room of the map, wherever it is: the test only reads what is drawn there
    for (let i = 0; i < 6; i += 1) {
      const node = nextNodes(s).find((n) => n.kind === 'event') ?? nextNodes(s)[0];
      if (node.kind === 'event') {
        assert.ok(move(s, data, node.id, s.revision).ok);
        break;
      }
      takeStep(s, data, { node });
    }
    if (!s.run.pending) continue;
    if (seed % 2) { // Half of the maps with empty pockets
      Object.assign(s, { gold: 0, potions: 0, antidotes: 0 });
      for (const m of s.party) m.mp = 0;
    }
    const html = draw(renderDungeonView, s, {});
    const { event, receiptId } = s.run.pending;
    assert.ok(html.includes(event.title) && html.includes('event-scene'));
    for (const choice of event.choices.filter((c) => !['ticket', 'variant', 'protect'].includes(c.id))) {
      for (const hero of choice.actor === 'pick' ? ['gemchan', 'gptchan'] : [null]) {
        const quote = quoteChoice(s, data, choice.id, hero);
        const button = buttonOf(html, `data-choice="${choice.id}"`, `data-receipt="${receiptId}"`, ...(hero ? [`data-hero="${hero}"`] : []));
        assert.equal(/ disabled/.test(button), !quote.ok, `${event.id} ${choice.id}`);
        if (quote.ok && quote.check) {
          assert.ok(button.includes(`${quote.check.successPct}%`), `${event.id} ${choice.id}`);
          checks += 1;
        }
        if (!quote.ok) {
          assert.match(plain(button), /부족|불가|없음|없어/);
          closed += 1;
        }
      }
    }
  }
  assert.ok(checks >= 10 && closed >= 3, `${checks} checks, ${closed} closed`);
});

test('From the map to a battle and back: node, scene, choice, fight, result', async (t) => {
  const s = createTownParty(data);
  assert.ok(startRun(s, data, 'B1F', { seed: 3 }).ok);
  const app = await bootApp(t, data, s);
  const node = nextNodes(s)[0];
  app.click('data-action="choose-node"', `data-node-id="${node.id}"`);
  assert.match(app.html, /class="event-scene"/);
  assert.equal(app.load().run.pending.nodeId, node.id);
  app.click('data-action="run-choice"', 'data-choice="fight"');
  assert.ok(app.app.classList.contains('in-combat'));
  assert.match(app.html, /class="combat-wrap"/);
  const opened = app.load().run.battle;
  app.click('data-action="battle-hold"');
  assert.notDeepEqual(app.load().run.battle, opened); // Every action is saved at once
  app.nav('town'); // The tabs do nothing during a fight, even if something reaches them
  assert.match(app.html, /class="combat-wrap"/);
});

test('A won battle returns to the map with its rewards, and a flight asks first', async (t) => {
  const s = battle();
  Object.assign(s.run.battle.enemy, { hp: 1, shield: 0, reflect: false });
  const app = await bootApp(t, data, s);
  app.click('data-action="battle-skill"', 'data-skill-id="bolt"');
  assert.ok(!app.app.classList.contains('in-combat'));
  assert.match(app.html, /전투 승리/);
  assert.match(app.html, /골드 \+\d+/);
  assert.equal(app.load().run.battle, null);
});

test('Flee opens a sheet with the exact loss; only the confirm button leaves', async (t) => {
  const s = battle();
  s.gold += 100;
  const { gold } = s;
  const app = await bootApp(t, data, s);
  document.getElementById('topbar').listeners.click({
    target: { closest: () => ({ dataset: { action: 'battle-flee' } }) },
  });
  assert.match(app.sheet().text, /15%\(15G/);
  app.sheet().press('계속 싸운다');
  assert.ok(app.load().run.battle);
  document.getElementById('topbar').listeners.click({
    target: { closest: () => ({ dataset: { action: 'battle-flee' } }) },
  });
  app.sheet().press('도주한다');
  assert.equal(app.load().run, null);
  assert.equal(app.load().gold, gold - 15);
  assert.match(app.html, /class="page town-screen"/);
});

/* ---------- Two members in the workshop, bag and library ---------- */

test('Workshop, bag, library and stats start with the member switch, and each member has five slots', async (t) => {
  const s = createTownParty(data);
  for (const [view, patch] of [
    [renderInventoryView, {}], [renderTownView, { townFacility: 'workshop' }], [renderTownView, { townFacility: 'library' }],
  ]) {
    Object.assign(s, { townFacility: 'hub' }, patch);
    const html = draw(view, s);
    assert.equal(countOf(html, /data-action="select-hero"/g), 2);
    assert.ok(html.indexOf('hero-switch') < html.search(/slot-strip|loadout-grid/));
  }
  const app = await bootApp(t, data, Object.assign(createTownParty(data), { view: 'inventory', tab: 'inventory' }));
  app.nav('inventory');
  const strip = () => buttonsOf(app.html, 'class="slot-tile').map((b) => b.match(/data-gear-uid="(\w+)"/)?.[1] ?? null);
  const worn = (m) => ['weapon', 'armor', 'acc1', 'acc2', 'core'].map((slot) => m.equipped[slot] ?? null);
  const { party } = app.load();
  assert.deepEqual(strip(), worn(party[0]));
  app.click('data-action="select-hero"', 'data-hero="gptchan"');
  assert.deepEqual(strip(), worn(party[1]));
  assert.notDeepEqual(worn(party[0]), worn(party[1]));

  // The choice carries over to the workshop, and work there touches only that member's piece
  app.nav('workshop');
  assert.match(buttonOf(app.html, 'data-action="select-hero"', 'data-hero="gptchan"'), /aria-selected="true"/);
  assert.deepEqual(strip(), worn(party[1]));
});

test('Enhancing, equipping and undressing change one member and leave the other as it was', async (t) => {
  const s = createTownParty(data);
  Object.assign(s, { gold: 5000, shards: 5000, stones: 50 });
  s.inventoryGear.push({ ...structuredClone(s.inventoryGear[0]), uid: 'spare', id: 'staff_oak' });
  const app = await bootApp(t, data, s);
  const [gem, gpt] = structuredClone(s.party);
  app.nav('workshop');
  app.click('data-action="select-hero"', 'data-hero="gptchan"');
  app.click('data-action="enhance-gear"', `data-gear-uid="${gpt.equipped.weapon}"`);
  const enhanceOf = (uid) => app.load().inventoryGear.find((g) => g.uid === uid).enhance;
  assert.deepEqual([enhanceOf(gpt.equipped.weapon), enhanceOf(gem.equipped.weapon)], [1, 0]);

  app.nav('inventory');
  app.click('data-action="inspect-equipped"', 'data-eq-slot="armor"');
  app.click('data-action="unequip-gear"');
  assert.equal(app.load().party[1].equipped.armor, null);
  assert.deepEqual(app.load().party[0].equipped, gem.equipped);
  app.click('data-action="select-hero"', 'data-hero="gemchan"');
  app.click('data-action="equip-gear"', 'data-gear-uid="spare"');
  assert.equal(app.load().party[0].equipped.weapon, 'spare');
  assert.equal(app.load().party[1].equipped.weapon, gpt.equipped.weapon);
});

test('A piece the other member wears shows both changes and trades places in one tap', async (t) => {
  const s = createTownParty(data);
  Object.assign(s.party[1].equipped, { weapon: null });
  s.inventoryGear.push({ ...structuredClone(s.inventoryGear[0]), uid: 'oak', id: 'staff_oak' });
  s.party[1].equipped.weapon = 'oak';
  const app = await bootApp(t, data, s);
  app.nav('inventory');
  const mine = app.load().party[0].equipped.weapon;
  app.click('data-inspect-key="gear:oak"');
  const card = app.html.match(/<section class="card inspect-card[\s\S]*?<\/section>/)[0];
  assert.match(card, /지피쨩의 변화/);
  assert.match(card, /delta-(up|down)">[^<]*[▲▼]/);
  app.click('data-action="transfer-gear"', 'data-gear-uid="oak"');
  const after = app.load();
  assert.deepEqual([after.party[0].equipped.weapon, after.party[1].equipped.weapon], ['oak', mine]);
});

/* ---------- Whole app ---------- */

test('Every button the screens draw has a handler', async () => {
  const files = (await readdir(new URL('../src/ui/', import.meta.url))).filter((f) => !['renderCombat.js', 'tacticalArt.js'].includes(f));
  const sources = await Promise.all([...files.map((f) => read(`src/ui/${f}`)), read('src/main.js')]);
  const all = sources.join('\n');
  const drawn = new Set([
    ...[...all.matchAll(/data-action="([a-z-]+)"/g)].map((m) => m[1]),
    ...[...all.matchAll(/\baction(?::| =) '([a-z]+-[a-z-]+)'/g)].map((m) => m[1]),
  ]);
  assert.ok(drawn.size > 60, `${drawn.size} actions`);
  // In a table as 'name': or name:, looped over as a list, or read by the change listener
  const known = (name) => new RegExp(`(?:'${name}'|\\b${name}): |\\[[^\\]]*'${name}'[^\\]]*\\]|data-action="${name}"\\]`).test(all);
  assert.deepEqual([...drawn].filter((name) => !known(name)), []);
});

test('A cleared floor offers the way down and the way home, and the bottom tabs ask before leaving', async (t) => {
  const s = createTownParty(data);
  clearFloor(s, data);
  const app = await bootApp(t, data, s);
  assert.ok(buttonOf(app.html, 'data-action="run-descend"') && buttonOf(app.html, 'data-action="run-return"'));
  app.nav('workshop');
  assert.equal(app.sheet().title, '도시로 귀환');
  assert.ok(app.load().run); // Nothing has happened yet
  app.sheet().press('귀환한다');
  assert.equal(app.load().run, null);
  assert.match(app.html, /class="page workshop-screen"/);
});
