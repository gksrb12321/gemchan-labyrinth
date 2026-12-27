import { createTownParty } from './partyFixture.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import { loadGameData } from '../src/engine/dataLoader.js';
import { describeSkillStatScaling, getDetailedStatsBreakdown } from '../src/engine/stats.js';
import { resolveSkill } from '../src/engine/skillMastery.js';
import { createCombatSession, previewPlayerSkillEffect } from '../src/engine/combat.js';
import { applyCombatPanelState, renderCombatView } from '../src/ui/renderCombat.js';

const data = await loadGameData();
const rootDir = new URL('../', import.meta.url);

function stripInlineBreakEntities(html) {
  return html
    .replaceAll('&NoBreak;', '')
    .replaceAll('&nbsp;', ' ')
    .replaceAll('<wbr>', '');
}

function createMockCockpit(panelIds, toggleIds) {
  const panels = panelIds.map((id) => ({
    dataset: { ckPanel: id },
    hidden: true,
  }));
  const buttons = toggleIds.map((id) => ({
    dataset: { ckToggle: id },
    attrs: {},
    setAttribute(name, val) {
      this.attrs[name] = val;
    },
  }));
  const backdrop = { hidden: true };
  const cockpit = {
    querySelector(sel) {
      if (sel === '.ck-backdrop') return backdrop;
      const m = sel.match(/^\[data-ck-panel="([^"]+)"\]$/);
      if (m) return panels.find((p) => p.dataset.ckPanel === m[1]) || null;
      return null;
    },
    querySelectorAll(sel) {
      if (sel === '[data-ck-panel]') return panels;
      if (sel === 'button[data-ck-toggle]') return buttons;
      return [];
    },
  };
  return { cockpit, panels, buttons, backdrop };
}

test('Cockpit shows current responses and posture on buttons, complete scaling on all 60 Gemchan skill sheets', () => {
  const allSkillIds = data.skills.filter(sk=>sk.owner==="gemchan").map((s) => s.id);
  assert.equal(allSkillIds.length, 60);

  for (let i = 0; i < allSkillIds.length; i += 4) {
    const batch = allSkillIds.slice(i, i + 4);
    const state = createTownParty(data);
    state.equippedSkills = batch;
    const stats = getDetailedStatsBreakdown(state, data).final;
    const ctx = createCombatSession({
      state,
      data,
      mobId: 'goblin_raider',
      floorId: 'B1F',
      rng: () => 0.99,
    });

    const box = { innerHTML: '', querySelectorAll: () => [] };
    renderCombatView(box, ctx);
    const html = box.innerHTML;

    assert.ok(html.includes('class="cockpit"'), 'Cockpit root wrapper must render');
    assert.ok(html.includes('id="ui-incoming-preview"'), 'Incoming preview banner must render');
    assert.ok(html.includes('class="ck-ap"'), 'AP indicator must render');
    assert.ok(html.includes('class="ck-ticker"'), 'Log ticker must render');

    const scaleMatches = [...html.matchAll(/<span class="skill-scale">([\s\S]*?)<\/span>/g)];
    assert.equal(scaleMatches.length, batch.length, 'Each equipped skill button must show .skill-scale');

    for (let j = 0; j < batch.length; j += 1) {
      const sk = resolveSkill(state, data.skillsById[batch[j]], ctx.combat, data);
      const preview = previewPlayerSkillEffect(state, ctx.combat, sk, data);
      const scaling = describeSkillStatScaling(sk, stats, data);
      assert.ok(scaling, `Expected scaling for ${sk.id}`);

      const plainScale = stripInlineBreakEntities(scaleMatches[j][1]).replace(/<[^>]+>/g, '');
      const expectedBtnFrag = scaling.shortLabel
        .replace('연산 게이지 비례', '연산비례')
        .replace('게이지 +', '연산+')
        .replace(' · 다음 ', ' · ')
        .replace('%p', '%')
        .replaceAll(' ×', '×')
        .replaceAll(' + ', '+')
        .replace('치명 +', '치명+')
        .replace('마법 +', '마법+');
      if (preview.tactic?.responds) assert.match(plainScale, /대응/);
      if (preview.tactic?.points) assert.ok(plainScale.includes('자세+' + preview.tactic.points));
      else assert.ok(
        plainScale.includes(expectedBtnFrag),
        `${sk.id} button scale "${plainScale}" should include "${expectedBtnFrag}"`
      );

      const sheetRe = new RegExp(
        `<section class="ck-sheet" data-ck-panel="skill-${sk.id}"[^>]*>([\\s\\S]*?)<\\/section>`
      );
      const sheetMatch = html.match(sheetRe);
      assert.ok(sheetMatch, `Detail sheet for skill-${sk.id} must render`);
      assert.match(sheetMatch[1], /숙련 Lv.1/);
      assert.ok(
        sheetMatch[1].includes(`스탯 반영 · ${scaling.shortLabel}`),
        `${sk.id} detail sheet must show full shortLabel`
      );
      for (const line of scaling.detailLines) {
        assert.ok(
          sheetMatch[1].includes(`<li>${line}</li>`),
          `${sk.id} detail sheet missing detailLine: ${line}`
        );
      }
    }
  }
});

test('Stage 7-2 renderCombatView respects openPanel uiState and guards missing item drawer', () => {
  const state = createTownParty(data);
  state.potions = 2;
  state.antidotes = 0;
  state.manaPotions = 0;
  state.etherAmpoules = 0;
  state.unstableManaDrinks = 0;
  state.chantElixirs = 0;
  const ctx = createCombatSession({
    state,
    data,
    mobId: 'goblin_raider',
    floorId: 'B1F',
    rng: () => 0.99,
  });

  const box = { innerHTML: '', querySelectorAll: () => [] };
  for (const panelId of ['battle', 'log', 'items', 'skill-bolt']) {
    renderCombatView(box, ctx, { openPanel: panelId });
    const html = box.innerHTML;
    const panelTag = html.match(new RegExp(`<[^>]*data-ck-panel="${panelId}"[^>]*>`));
    assert.ok(panelTag, `Panel ${panelId} must exist`);
    assert.ok(!/\shidden(?=[>\s])/.test(panelTag[0]), `Panel ${panelId} must be visible when open`);
    assert.ok(
      new RegExp(`data-ck-toggle="${panelId}"[^>]*aria-expanded="true"`).test(html),
      `Toggle for ${panelId} must set aria-expanded="true"`
    );
    const backdropTag = html.match(/<div class="ck-backdrop"[^>]*>/);
    assert.ok(backdropTag && !/\shidden(?=[>\s])/.test(backdropTag[0]), 'Backdrop must be visible');
  }

  // With zero owned items, requesting 'items' must safely keep backdrop hidden
  state.potions = 0;
  renderCombatView(box, ctx, { openPanel: 'items' });
  const emptyItemsHtml = box.innerHTML;
  assert.ok(!emptyItemsHtml.includes('data-ck-panel="items"'), 'Item drawer must be omitted at 0 stock');
  const backdropTag = emptyItemsHtml.match(/<div class="ck-backdrop"[^>]*>/);
  assert.ok(backdropTag && backdropTag[0].includes('hidden'), 'Backdrop must remain hidden when items drawer is unavailable');
});

test('Stage 7-2 applyCombatPanelState toggles panels, aria-expanded, and backdrop cleanly', () => {
  const { cockpit, panels, buttons, backdrop } = createMockCockpit(
    ['battle', 'log', 'items', 'skill-bolt'],
    ['battle', 'log', 'items', 'skill-bolt']
  );

  assert.equal(applyCombatPanelState(cockpit, 'log'), 'log');
  assert.equal(panels.find((p) => p.dataset.ckPanel === 'log').hidden, false);
  assert.equal(panels.find((p) => p.dataset.ckPanel === 'battle').hidden, true);
  assert.equal(buttons.find((b) => b.dataset.ckToggle === 'log').attrs['aria-expanded'], 'true');
  assert.equal(buttons.find((b) => b.dataset.ckToggle === 'battle').attrs['aria-expanded'], 'false');
  assert.equal(backdrop.hidden, false);

  // Unknown panel closes everything
  assert.equal(applyCombatPanelState(cockpit, 'nonexistent'), null);
  assert.ok(panels.every((p) => p.hidden));
  assert.ok(buttons.every((b) => b.attrs['aria-expanded'] === 'false'));
  assert.equal(backdrop.hidden, true);

  // Null-safe on minimal mock container
  assert.equal(applyCombatPanelState({}, 'log'), null);
});

test('Stage 7-2 styles and entry wiring use #app.in-combat consistently', async () => {
  const mainCss = await readFile(new URL('styles/main.css', rootDir), 'utf8');
  const expansionCss = await readFile(new URL('styles/expansion.css', rootDir), 'utf8');
  assert.match(mainCss, /#app\.in-combat \.gem-strip\s*\{[^}]*height:\s*34px;/);
  assert.doesNotMatch(expansionCss, /\.gem-strip\s*\{[^}]*display:\s*none/);
  const compCss = await readFile(new URL('styles/components.css', rootDir), 'utf8');
  const mainJs = await readFile(new URL('src/main.js', rootDir), 'utf8');
  const headerJs = await readFile(new URL('src/ui/renderHeader.js', rootDir), 'utf8');

  assert.ok(mainCss.includes('html:has(#app.in-combat)'), 'main.css must lock html via #app.in-combat');
  assert.ok(mainCss.includes('body:has(#app.in-combat)'), 'main.css must lock body via #app.in-combat');
  assert.ok(mainCss.includes('#app.in-combat {'), 'main.css must define #app.in-combat layout');
  assert.ok(!mainCss.includes('body.in-combat'), 'main.css must not use body.in-combat');
  assert.ok(!compCss.includes('body.in-combat'), 'components.css must not reference body.in-combat');
  assert.ok(compCss.includes('.cockpit {'), 'components.css must define .cockpit');
  assert.ok(mainJs.includes("appEl.classList.toggle('in-combat', inCombat)"), 'main.js must toggle #app.in-combat');
  assert.ok(!headerJs.includes('document.body.classList'), 'renderHeader.js must not mutate body.classList');
});
