import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import { loadGameData, pickDialogue } from '../src/engine/dataLoader.js';
import { createLegacyState, grantSkillBook } from '../src/engine/state.js';
import { migrateSaveState } from '../src/engine/legacySave.js';
import { buyShopItem, useFieldManaPotion } from '../src/engine/workshop.js';
import { createCombatSession, endPlayerTurn, useCombatSkill } from '../src/engine/combat.js';
import { claimAllCodexRewards, claimCodexReward } from '../src/engine/codex.js';
import { resolveFloorTileEvent } from '../src/engine/dungeon.js';
import { getExpProgress } from '../src/ui/renderHeader.js';
import { showLevelUpBanner, showRewardPopup } from '../src/ui/rewardPopup.js';
import { renderInventoryView } from '../src/ui/renderInventory.js';
import { renderCombatView } from '../src/ui/renderCombat.js';
import { renderStatsView } from '../src/ui/renderStats.js';
import { createTownParty } from './partyFixture.js';

const data = await loadGameData();
const rootDir = new URL('../', import.meta.url);

test('Step 4 UI patch: EXP progress formula, toast-stack offset, EXP row of both members, and rewardPopup exports', async () => {
  assert.deepEqual(getExpProgress({ lv: 1, exp: 25 }), { exp: 25, next: 50, pct: 50 });
  assert.deepEqual(getExpProgress({ lv: 3, exp: 75 }), { exp: 75, next: 150, pct: 50 });
  assert.deepEqual(getExpProgress({ lv: 2, exp: 999 }), { exp: 999, next: 100, pct: 100 });
  assert.deepEqual(getExpProgress({ lv: 0, exp: -5 }), { exp: -5 > 0 ? -5 : 0, next: 50, pct: 0 });
  assert.deepEqual(getExpProgress({ lv: 10, exp: 250 }), { exp: 250, next: 500, pct: 50 });

  assert.equal(typeof showRewardPopup, 'function');
  assert.equal(typeof showLevelUpBanner, 'function');

  const css = await readFile(new URL('styles/main.css', rootDir), 'utf8');
  const toastBlock = css.match(/\.toast-stack\s*\{[^}]*\}/);
  assert.ok(toastBlock, '.toast-stack rule must exist in styles/main.css');
  // Right below the top bar and the 34px dialogue strip, so a toast covers neither
  assert.match(toastBlock[0], /top:\s*86px\s*;/, '.toast-stack must have top: 86px;');
  assert.match(css, /\.topbar\s*\{[^}]*height:\s*44px;/);
  assert.match(css, /\.dialogue-strip\s*\{[^}]*height:\s*34px;/);

  const party = createTownParty(data);
  Object.assign(party.party[0], { lv: 3, exp: 75 });
  Object.assign(party.party[1], { lv: 2, exp: 25 });
  for (const [hero, lv, text] of [['gemchan', 3, '75/150 (50%)'], ['gptchan', 2, '25/100 (25%)']]) {
    party.selectedHero = hero;
    const box = {};
    renderStatsView(box, party, data);
    assert.ok(box.innerHTML.includes(`>Lv.${lv}<`) && box.innerHTML.includes(text), hero);
    assert.match(box.innerHTML, /fill-exp/);
  }
});

test('Step 4 dialogues: dialogues.json loads all 59 keys and pickDialogue supports deterministic rng and fallback', () => {
  const keys = Object.keys(data.dialogues || {});
  assert.equal(keys.length, 59, `Expected 59 dialogue keys, got ${keys.length}`);
  for (const key of keys) {
    assert.ok(Array.isArray(data.dialogues[key]) && data.dialogues[key].length > 0, `Empty key: ${key}`);
  }

  assert.equal(pickDialogue(data, 'level_up', { rng: () => 0 }), data.dialogues.level_up[0]);
  assert.equal(
    pickDialogue(data, 'level_up', { rng: () => 0.9999 }),
    data.dialogues.level_up[data.dialogues.level_up.length - 1]
  );
  assert.equal(pickDialogue(data, 'nonexistent_key', { fallback: 'FALLBACK' }), 'FALLBACK');
});

test('Step 4 shop, state & save migration: 10 supplies including 4 mana potions + stabilizer/suppressant, zero gear/engravings', () => {
  assert.equal(data.shopItems.length, 10);
  const kinds = new Set(data.shopItems.map((it) => it.kind));
  for (const k of ['mana_potion', 'ether_ampoule', 'unstable_mana_drink', 'chant_elixir', 'stabilizer', 'suppressant']) {
    assert.ok(kinds.has(k), `shop.json must include ${k}`);
  }
  for (const item of data.shopItems) {
    assert.notEqual(item.kind, 'gear');
    assert.notEqual(item.kind, 'engraving');
  }

  const state = createLegacyState(data);
  assert.equal(state.manaPotions, 0);
  assert.equal(state.etherAmpoules, 0);
  assert.equal(state.unstableManaDrinks, 0);
  assert.equal(state.chantElixirs, 0);

  const migrated = migrateSaveState({ saveVersion: 5, gold: 100 }, data);
  assert.equal(migrated.manaPotions, 0);
  assert.equal(migrated.etherAmpoules, 0);
  assert.equal(migrated.unstableManaDrinks, 0);
  assert.equal(migrated.chantElixirs, 0);

  // Buying all 4 mana potions
  state.gold = 500;
  assert.equal(buyShopItem(state, data, 'shop_mana_potion').ok, true);
  assert.equal(buyShopItem(state, data, 'shop_ether_ampoule').ok, true);
  assert.equal(buyShopItem(state, data, 'shop_unstable_mana_drink').ok, true);
  assert.equal(buyShopItem(state, data, 'shop_chant_elixir').ok, true);
  assert.equal(state.manaPotions, 1);
  assert.equal(state.etherAmpoules, 1);
  assert.equal(state.unstableManaDrinks, 1);
  assert.equal(state.chantElixirs, 1);
  assert.equal(state.gold, 500 - (25 + 60 + 35 + 55));

  // Insufficient funds uses broke lines (shop_action[1..2])
  state.gold = 0;
  const broke = buyShopItem(state, data, 'shop_mana_potion');
  assert.equal(broke.ok, false);
  assert.equal(broke.reason, 'insufficient_funds');
  assert.ok(
    data.dialogues.shop_action.slice(1).includes(broke.gem.text),
    `Expected insufficient-funds line, got: ${broke.gem.text}`
  );

  // Field mana potions restore MP cleanly
  state.mp = 10;
  const r1 = useFieldManaPotion(state, data, 'mana_potion');
  assert.equal(r1.ok, true);
  assert.equal(r1.restore, 20);
  assert.equal(state.mp, 30);
  assert.equal(state.manaPotions, 0);

  const r2 = useFieldManaPotion(state, data, 'ether_ampoule');
  assert.equal(r2.ok, true);
  assert.equal(r2.restore, 38);
  assert.equal(state.etherAmpoules, 0);
});

test('Step 4 combat mana potions: AP cost, flask_alchemist, unstable_mana_drink self_curse tag, chant_elixir 3-turn regen', () => {
  // 1) mana_potion & ether_ampoule with AP 1 vs flask_alchemist AP 0
  const s1 = createLegacyState(data);
  s1.manaPotions = 1;
  s1.etherAmpoules = 1;
  s1.mp = 10;
  const c1 = createCombatSession({ state: s1, data, mobId: 'goblin_raider', floorId: 'B1F', rng: () => 0.99 });
  assert.equal(c1.combat.ap, 2);
  assert.equal(useCombatSkill(c1, 'mana_potion').ok, true);
  assert.equal(c1.combat.ap, 1);
  assert.equal(s1.mp, 30);
  assert.equal(useCombatSkill(c1, 'ether_ampoule').ok, true);
  assert.equal(c1.combat.ap, 0);
  assert.equal(s1.mp, data.statsConfig.baseStatsLv1.maxMp + (data.gearsById.robe_academy.stats.maxMp || 0));

  // flask_alchemist makes first mana potion AP 0
  const sf = createLegacyState(data);
  sf.inventoryGear.push({ uid: 'flk', id: 'flask_alchemist', extraSlots: 0, engravings: [] });
  sf.equipped.acc1 = 'flk';
  sf.manaPotions = 1;
  sf.unstableManaDrinks = 1;
  sf.mp = 10;
  const cf = createCombatSession({ state: sf, data, mobId: 'goblin_raider', floorId: 'B1F', rng: () => 0.99 });
  assert.equal(useCombatSkill(cf, 'unstable_mana_drink').ok, true);
  assert.equal(cf.combat.freePotionUsedThisTurn, false, 'unstable_mana_drink must not consume freePotionUsedThisTurn');
  assert.equal(useCombatSkill(cf, 'mana_potion').ok, true);
  assert.equal(cf.combat.ap, 2, 'flask_alchemist must still grant AP 0 to mana_potion');

  // 2) unstable_mana_drink at AP 0 with pain_circuit + vestment_blood: self_curse tag, no focus break, shield/DEF bypassed
  const su = createLegacyState(data);
  su.inventoryGear.push({ uid: 'vb1', id: 'vestment_blood', extraSlots: 0, engravings: [] });
  su.equipped.armor = 'vb1';
  su.inventoryGear[0].engravings.push({ uid: 'pc1', id: 'pain_circuit', state: 'active', progress: 0 });
  su.unstableManaDrinks = 1;
  su.mp = 10;
  const cu = createCombatSession({ state: su, data, mobId: 'goblin_raider', floorId: 'B1F', rng: () => 0.99 });
  cu.combat.ap = 0;
  cu.combat.calcGauge = 50;
  cu.combat.shield = 25;
  const hpBefore = su.hp;
  const seenSources = [];
  cu.bus.on('onTakeDamage', (p) => seenSources.push(`take:${p.sourceType}:${p.amount}`));
  cu.bus.on('onSelfDamage', (p) => seenSources.push(`self:${p.sourceType}:${p.amount}`));

  const drinkRes = useCombatSkill(cu, 'unstable_mana_drink');
  assert.equal(drinkRes.ok, true, 'unstable_mana_drink must work at AP 0');
  assert.equal(cu.combat.ap, 0);
  assert.equal(su.unstableManaDrinks, 0);
  assert.equal(su.hp, hpBefore - 6, 'HP -6 must bypass shield and DEF');
  assert.ok(seenSources.includes('take:self_curse:6'), 'onTakeDamage must carry self_curse tag');
  assert.ok(seenSources.includes('self:self_curse:6'), 'onSelfDamage must fire with self_curse tag');
  assert.equal(cu.combat.disruptedTurns, 0, 'self_curse must never disrupt concentration');
  assert.ok(cu.combat.calcGauge >= 70, 'calcGauge must increase by at least 20 (+pain_circuit bonus)');
  assert.ok(cu.combat.shield > 25, 'vestment_blood must convert self_curse into shield');
  assert.ok(su.mp >= 40, 'MP must gain +30 (+pain_circuit bonus)');

  // 3) chant_elixir: +6 MP natural regen on exactly 3 subsequent turn starts
  const sc = createLegacyState(data);
  sc.chantElixirs = 1;
  sc.mp = 0;
  const cc = createCombatSession({ state: sc, data, mobId: 'mirror_warden', floorId: 'B1F', rng: () => 0.99 });
  cc.combat.enemy.hp = 9999;
  cc.combat.enemy.maxHp = 9999;
  sc.hp = 999;
  assert.equal(useCombatSkill(cc, 'chant_elixir').ok, true);
  assert.equal(cc.combat.chantElixirTurns, 3);
  const baseRegen = data.statsConfig.combatConstants.mpRegenPerTurn; // 5

  // Turn 1 -> 2 (tick 1: +5 +6 = +11)
  endPlayerTurn(cc);
  assert.equal(sc.mp, baseRegen + 6);
  assert.equal(cc.combat.chantElixirTurns, 2);

  // Turn 2 -> 3 (tick 2: +11)
  endPlayerTurn(cc);
  assert.equal(sc.mp, (baseRegen + 6) * 2);
  assert.equal(cc.combat.chantElixirTurns, 1);

  // Turn 3 -> 4 (tick 3: +11)
  endPlayerTurn(cc);
  assert.equal(sc.mp, (baseRegen + 6) * 3);
  assert.equal(cc.combat.chantElixirTurns, 0);

  // Turn 4 -> 5 (expired: only +5)
  endPlayerTurn(cc);
  assert.equal(sc.mp, (baseRegen + 6) * 3 + baseRegen);
});

test('Step 4 victory payload, dialogues, codex structured rewards & purple chest reward card', () => {
  const state = createLegacyState(data);
  state.exp = 45; // Lv.1 needs 50 EXP; goblin grants enough to reach Lv.2
  grantSkillBook(state, 'triple_dart');
  const gemLines = [];
  let winPayload = null;
  const ctx = createCombatSession({
    state,
    data,
    mobId: 'goblin_raider',
    floorId: 'B1F',
    rng: () => 0.99,
    onWin: (info) => {
      winPayload = info;
    },
    onGem: (_mood, text) => gemLines.push(text),
  });
  assert.ok(data.dialogues.combat_start_normal.includes(gemLines[0]), 'combat start should use dialogues.json');

  ctx.combat.enemy.hp = 1;
  useCombatSkill(ctx, 'bolt');
  assert.ok(winPayload);
  assert.equal(winPayload.leveledUp, true);
  assert.equal(winPayload.fromLv, 1);
  assert.equal(winPayload.toLv, 2);
  assert.equal(winPayload.levelUpStats.maxHp.to - winPayload.levelUpStats.maxHp.from, 7);
  assert.equal(winPayload.levelUpStats.atk.to - winPayload.levelUpStats.atk.from, 2);
  assert.deepEqual(winPayload.newSkills.slice().sort(), ['도화선','싸락눈','이끼 포자','종이 결계'].sort());
  assert.ok(winPayload.shardsGained > 0);
  assert.ok(winPayload.expGained > 0);
  assert.ok(data.dialogues.level_up.includes(gemLines[gemLines.length - 1]));

  // Codex structured rewards
  state.codex.seenMobs.goblin_raider = { seen: true, kills: 1 };
  const cr = claimCodexReward(state, data, 'goblin_raider', 0);
  assert.equal(cr.ok, true);
  assert.ok(cr.rewards.gold > 0);
  assert.ok(cr.rewards.shards > 0);

  state.codex.seenMobs.mirror_warden = { seen: true, kills: 3 };
  const all = claimAllCodexRewards(state, data);
  assert.equal(all.ok, true);
  assert.ok(all.rewards.catalysts >= 1);
  assert.ok(all.rewards.relics.length >= 1);

  // Purple chest structured reward card
  const chestRes = resolveFloorTileEvent({
    state,
    data,
    floorId: 'B1F',
    tile: 'P',
    x: 1,
    y: 1,
    rng: () => 0.5,
  });
  assert.equal(chestRes.reward?.source, 'chest');
  assert.ok(Array.isArray(chestRes.reward?.items) && chestRes.reward.items.length >= 1);
});

test('Step 4 UI rendering: inventory consumables and combat mana potion row (drink enabled at AP 0)', () => {
  const state = createLegacyState(data);
  state.inventoryTab = 'consumables';
  state.manaPotions = 2;
  state.etherAmpoules = 1;
  state.unstableManaDrinks = 3;
  state.chantElixirs = 1;

  const invBox = { innerHTML: '' };
  renderInventoryView(invBox, state, data);
  assert.ok(invBox.innerHTML.includes('초급 마력 회복 포션'));
  assert.ok(invBox.innerHTML.includes('고농축 에테르 앰플'));
  assert.ok(invBox.innerHTML.includes('불안정 마력 드링크'));
  assert.ok(invBox.innerHTML.includes('영창 가속 엘릭서'));
  for (const kind of ['mana_potion', 'ether_ampoule']) {
    state.selectedInvItem = `item:${kind}`;
    renderInventoryView(invBox, state, data);
    assert.ok(invBox.innerHTML.includes(`data-mana-kind="${kind}"`));
  }

  const ctx = createCombatSession({ state, data, mobId: 'goblin_raider', floorId: 'B1F', rng: () => 0.99 });
  ctx.combat.ap = 0;
  ctx.combat.chantElixirTurns = 2;
  const cmbBox = { innerHTML: '', querySelectorAll: () => [] };
  renderCombatView(cmbBox, ctx);
  assert.ok(cmbBox.innerHTML.includes('영창가속 2턴(+6MP)'));
  assert.match(cmbBox.innerHTML, /data-skill-id="mana_potion"\s+disabled/);
  const drinkBtn = cmbBox.innerHTML.match(/<button[^>]*data-skill-id="unstable_mana_drink"[^>]*>/);
  assert.ok(drinkBtn, 'unstable_mana_drink button must render');
  assert.ok(!drinkBtn[0].includes('disabled'), 'unstable_mana_drink must remain enabled at AP 0');
});
