/**
 * Main entry point wiring Stage 5 layered views (B1F~B10F + EX),
 * animated 1-tile step-by-step dungeon walking with guaranteed per-tile incidents,
 * live combat damage preview, supplies-only shop, codex kill milestone rewards, Ending modal, and v6 save manager.
 */

import { loadGameData, pickDialogue } from './engine/dataLoader.js';
import { createInitialState, getFloorState, isCommonEngraving } from './engine/state.js';
import { createSaveManager } from './engine/save.js';
import { getEffectiveStats } from './engine/stats.js';
import {
  createCombatSession,
  endPlayerTurn,
  fleeCombat,
  useCombatSkill,
} from './engine/combat.js';
import {
  FLOOR_BASE_CHARS,
  ensureNodeFloor,
  findPathAStar,
  getLinkState,
  regenerateFloor,
  resolveFloorTileEvent,
  resolveTileStepIncident,
  stepOneTile,
  switchFloor,
} from './engine/dungeon.js';
import {
  buyShopItem,
  equipGear,
  expandGearSlot,
  purifyEngraving,
  restInTown,
  socketEngraving,
  synthesizeMutation,
  unsocketEngraving,
  useFieldManaPotion,
  useFieldPotion,
} from './engine/workshop.js';
import { equipSkillToSlot, learnSkill } from './engine/library.js';
import { appraiseRelic, dismantleGear } from './engine/appraiser.js';
import { claimAllCodexRewards, claimCodexReward } from './engine/codex.js';
import { runBalanceSimulation } from './engine/simulator.js';
import { createModalController } from './ui/modal.js';
import { configureAssetManifest } from './ui/assets.js';
import { updateGemSpeech, updateHeaderView } from './ui/renderHeader.js';
import { showLevelUpBanner, showRewardPopup } from './ui/rewardPopup.js';
import { renderDungeonView } from './ui/renderDungeon.js';
import { renderInventoryView } from './ui/renderInventory.js';
import { renderStatsView } from './ui/renderStats.js';
import { renderCombatView } from './ui/renderCombat.js';
import { renderTownView } from './ui/renderTown.js';
import { renderSystemView } from './ui/renderSystem.js';

const STEP_WALK_INTERVAL_MS = 160;

const FLOOR_MAT_NAMES = {
  spore_core: 'B2F 부식 포자핵',
  power_coil: 'B3F 폭주 동력 코일',
  frost_prism: 'B4F 영구동토 프리즘',
  gravity_lens: 'B5F 뒤틀린 중력 렌즈',
  memory_drop: 'B6F 침수 기억의 물방울',
  ash_ember: 'B7F 소각로 잔불핵',
  silent_chime: 'B8F 무음의 결계 종편',
  golden_scale: 'B9F 황금 심판 천칭',
  debug_fragment: 'B10F 디버그 코어 조각',
  eternal_shard: 'EX 영원 균열 파편',
};

function snapshotRewards(state) {
  return {
    gold: state.gold || 0,
    shards: state.shards || 0,
    catalysts: state.catalysts || 0,
    potions: state.potions || 0,
    antidotes: state.antidotes || 0,
    relicLen: (state.unidentifiedRelics || []).length,
    gearLen: (state.inventoryGear || []).length,
    engLen: (state.engravingsBag || []).length,
    bookLen: (state.skillBooks || []).length,
  };
}

function diffRewardItems(before, state, data) {
  const items = [];
  const dGold = (state.gold || 0) - before.gold;
  const dShards = (state.shards || 0) - before.shards;
  const dCat = (state.catalysts || 0) - before.catalysts;
  const dPot = (state.potions || 0) - before.potions;
  const dAnt = (state.antidotes || 0) - before.antidotes;

  if (dGold > 0) items.push({ type: 'gold', amount: dGold });
  if (dShards > 0) items.push({ type: 'shards', amount: dShards });
  if (dCat > 0) items.push({ type: 'catalysts', amount: dCat });
  if (dPot > 0) items.push({ type: 'item', name: '회복 포션', amount: dPot });
  if (dAnt > 0) items.push({ type: 'item', name: '연금 해독제', amount: dAnt });

  for (const r of (state.unidentifiedRelics || []).slice(before.relicLen)) {
    items.push({ type: 'relic', name: r.label, amount: 1 });
  }
  for (const g of (state.inventoryGear || []).slice(before.gearLen)) {
    const gdb = data.gearsById?.[g.id];
    items.push({
      type: 'gear',
      name: gdb?.name || g.id,
      rarity: gdb?.rarity,
      desc: gdb?.passive,
    });
  }
  for (const e of (state.engravingsBag || []).slice(before.engLen)) {
    const edb = data.engravingsById?.[e.id];
    items.push({
      type: 'engraving',
      name: edb?.name || e.id,
      rarity: edb?.mutated ? '전설' : isCommonEngraving(edb) ? '고급' : '희귀',
      desc: edb?.optDesc,
    });
  }
  for (const skId of (state.skillBooks || []).slice(before.bookLen)) {
    const sk = data.skillsById?.[skId];
    items.push({ type: 'skillbook', name: sk?.name || skId, desc: '도서관에서 해독 가능', amount: 1 });
  }
  return items;
}

function buildCodexRewardItems(rewards) {
  const items = [];
  if (!rewards) return items;
  if (rewards.gold > 0) items.push({ type: 'gold', amount: rewards.gold });
  if (rewards.shards > 0) items.push({ type: 'shards', amount: rewards.shards });
  if (rewards.catalysts > 0) items.push({ type: 'catalysts', amount: rewards.catalysts });
  for (const label of rewards.relics || []) {
    items.push({ type: 'relic', name: label, amount: 1 });
  }
  return items;
}

async function boot() {
  const mainEl = document.getElementById('main-view');
  const modal = createModalController();

  let data;
  try {
    data = await loadGameData();
  } catch (err) {
    mainEl.innerHTML = `
      <section class="card">
        <div class="card-head"><span>⚠️ 데이터 로드 오류</span></div>
        <p class="muted">${err.message}</p>
      </section>
    `;
    return;
  }

  try {
    const manifestRes = await fetch('./assets/manifest.json');
    if (manifestRes.ok) configureAssetManifest(await manifestRes.json());
  } catch {
    // SVG fallback stays active
  }

  const saveManager = createSaveManager({ data });
  const loaded = saveManager.load();
  let state = loaded.ok && loaded.state ? loaded.state : createInitialState(data);
  let combatCtx = null;
  let lastSimReport = null;

  // Step-by-step animated walker state (no instant teleport!)
  let walkTimer = null;
  let walkQueue = [];

  function cancelWalk() {
    if (walkTimer !== null) {
      clearTimeout(walkTimer);
      walkTimer = null;
    }
    walkQueue = [];
  }

  function setGem(mood, text) {
    updateGemSpeech(mood, text);
  }

  function persist() {
    saveManager.save(state);
  }

  function render() {
    updateHeaderView(state, data, Boolean(combatCtx));
    if (combatCtx) {
      renderCombatView(mainEl, combatCtx);
      return;
    }
    if (state.view === 'dungeon') {
      renderDungeonView(mainEl, state, data, { isWalking: walkTimer !== null });
    } else if (state.view === 'inventory') {
      renderInventoryView(mainEl, state, data);
    } else if (state.view === 'stats') {
      renderStatsView(mainEl, state, data);
    } else if (state.view === 'town') {
      renderTownView(mainEl, state, data);
    } else {
      renderSystemView(mainEl, state, saveManager, lastSimReport);
    }
  }

  function openEndingModal() {
    state.pendingEndingModal = false;
    persist();
    const seenMobs = Object.values(state.codex?.seenMobs || {}).filter((m) => m.kills > 0).length;
    const totalMobs = (data.allMonsters || []).length;
    const body = [
      `축하해!! 천재 마법사 젬쨩이 지하 10층 [근원 술식 코어 '디버그 제로']의 최종 보스 [오메가 버그]를 완벽하게 디버깅 완료했어♡`,
      `• 도달 레벨: Lv.${state.lv} · 연승 기록: ${state.winStreak}연전`,
      `• 몬스터 도감 토벌: ${seenMobs}/${totalMobs}종 · EX 영원회랑 최고 심도: ${state.exMaxDepth || 1}`,
      `이제 엔드게임 파밍 구역 [EX 심층 균열: 폐기된 영원회랑]에서 무한 심도와 전설 장비·촉매 파밍에 도전해 봐!`,
    ].join('\n\n');
    modal.open('🏆 디버그 완료 — 젬쨩의 미궁도시 엔딩!', body, [
      {
        label: '🌌 EX 영원회랑으로 즉시 출정!',
        cls: 'btn-gold',
        onSelect: () => {
          const res = switchFloor(state, 'EX');
          if (res.gem) setGem(res.gem.mood, res.gem.text);
          state.view = 'dungeon';
          state.tab = 'dungeon';
          persist();
          render();
        },
      },
      {
        label: '🏛️ 미궁도시에서 정비하기',
        cls: 'btn-primary',
        onSelect: () => {
          state.view = 'town';
          state.tab = 'town';
          state.townFacility = 'hub';
          persist();
          render();
        },
      },
    ]);
  }

  function checkPendingEnding() {
    if (!combatCtx && state.pendingEndingModal) {
      openEndingModal();
    }
  }

  function startCombat({ mobId, floorId = state.currentFloor, inToxicMist = false, onWin, winGem = null }) {
    cancelWalk();
    combatCtx = createCombatSession({
      state,
      data,
      mobId,
      floorId,
      inToxicMist,
      onWin: (info) => {
        const beforeBonus = snapshotRewards(state);
        if (typeof onWin === 'function') onWin(info);
        if (winGem) setGem(winGem.mood, winGem.text);

        const extraGold = Math.max(0, (state.gold || 0) - beforeBonus.gold);
        const extraShards = Math.max(0, (state.shards || 0) - beforeBonus.shards);
        const extraCatalysts = Math.max(0, (state.catalysts || 0) - beforeBonus.catalysts);
        const extraRelics = (state.unidentifiedRelics || []).slice(beforeBonus.relicLen);

        const items = [];
        const totalGold = (info.goldGained || 0) + extraGold;
        const totalShards = (info.shardsGained || 0) + extraShards;
        if (totalGold > 0) items.push({ type: 'gold', amount: totalGold });
        if (totalShards > 0) items.push({ type: 'shards', amount: totalShards });
        if (info.expGained > 0) items.push({ type: 'exp', amount: info.expGained });
        if (extraCatalysts > 0) items.push({ type: 'catalysts', amount: extraCatalysts });
        if (info.materialGained) {
          items.push({
            type: 'item',
            name: FLOOR_MAT_NAMES[info.materialGained] || info.materialGained,
            desc: '층별 핵심 소재',
            amount: 1,
          });
        }
        if (info.droppedRelicLabel) {
          items.push({ type: 'relic', name: info.droppedRelicLabel, amount: 1 });
        }
        for (const r of extraRelics) {
          items.push({ type: 'relic', name: r.label, amount: 1 });
        }
        if (info.droppedSkillBook) {
          items.push({
            type: 'skillbook',
            name: info.droppedSkillBook.name,
            desc: '도서관에서 해독 가능',
            amount: 1,
          });
        }

        const stNow = getEffectiveStats(state, data);
        const hpRatio = state.hp / Math.max(1, stNow.maxHp);
        const gemLine = winGem?.text || pickDialogue(data, hpRatio <= 0.4 ? 'win_close' : 'win_easy');
        showRewardPopup({ source: 'combat', items, gemLine });

        if (info.leveledUp) {
          showLevelUpBanner({
            fromLv: info.fromLv,
            toLv: info.toLv,
            stats: info.levelUpStats || {},
            newSkills: info.newSkills || [],
            gemLine: pickDialogue(data, 'level_up'),
          });
        }
      },
      onGem: (mood, text) => setGem(mood, text),
    });
    render();
  }

  function handleEventOutcome(outcome) {
    if (!outcome || outcome.type === 'none') {
      persist();
      render();
      return;
    }
    if (outcome.gem) {
      setGem(outcome.gem.mood, outcome.gem.text);
    }
    if (outcome.reward) {
      showRewardPopup(outcome.reward);
    }
    if (outcome.type === 'combat') {
      startCombat({
        mobId: outcome.mobId,
        floorId: outcome.floorId || state.currentFloor,
        inToxicMist: Boolean(outcome.inToxicMist),
        onWin: outcome.onWin,
        winGem: outcome.winGem || null,
      });
      return;
    }
    if (outcome.type === 'modal') {
      modal.open(
        outcome.title,
        outcome.body,
        outcome.choices.map((c) => ({
          label: c.label,
          cls: c.cls,
          disabled: c.disabled,
          onSelect: () => {
            const before = snapshotRewards(state);
            const next = c.action();
            if (next && next.type === 'message' && !next.reward) {
              const items = diffRewardItems(before, state, data);
              if (items.length > 0) {
                const source = /상자|금고|케이스/.test(outcome.title || '') ? 'chest' : 'event';
                showRewardPopup({
                  source,
                  title: outcome.title,
                  items,
                  gemLine: next.gem?.text,
                });
              }
            }
            handleEventOutcome(next);
          },
        }))
      );
      return;
    }
    persist();
    render();
  }

  function resolveArrivedRoom(floorId, res) {
    // Major event tile (mob, chest, spring, lever, event, boss, etc.) -> halt walk & trigger immediately!
    if (res.tile && !FLOOR_BASE_CHARS.has(res.tile)) {
      cancelWalk();
      persist();
      render();
      const outcome = resolveFloorTileEvent({
        state,
        data,
        floorId,
        tile: res.tile,
        x: res.x,
        y: res.y,
      });
      handleEventOutcome(outcome);
      return true;
    }

    // Plain room micro-incident (once per room; revisits return flavour-only)
    const inc = resolveTileStepIncident({
      state,
      data,
      floorId,
      x: res.x,
      y: res.y,
    });
    if (inc?.gem) {
      setGem(inc.gem.mood, inc.gem.text);
    }
    if (inc?.kind === 'relic') {
      showRewardPopup({
        source: 'chest',
        mode: 'toast',
        title: '바닥 유물 발굴!',
        items: [{ type: 'relic', name: inc.relicLabel || '미감정 유물', amount: 1 }],
      });
    }

    if (inc?.haltWalk && inc.combat) {
      cancelWalk();
      persist();
      handleEventOutcome(inc.combat);
      return true;
    }

    return false;
  }

  function executeNextWalkStep(floorId) {
    if (combatCtx || state.view !== 'dungeon' || state.currentFloor !== floorId || walkQueue.length === 0) {
      cancelWalk();
      render();
      return;
    }

    const fState = ensureNodeFloor(state, floorId);
    const nextStep = walkQueue.shift();
    const res = stepOneTile(state, fState.layout, nextStep);
    if (!res.moved) {
      cancelWalk();
      render();
      return;
    }

    if (resolveArrivedRoom(floorId, res)) return;

    persist();
    if (walkQueue.length > 0) {
      walkTimer = setTimeout(() => executeNextWalkStep(floorId), STEP_WALK_INTERVAL_MS);
    } else {
      walkTimer = null;
    }
    render();
  }

  function startStepWalk(floorId, path) {
    cancelWalk();
    if (!path || path.length === 0) return;
    walkQueue = [...path];
    executeNextWalkStep(floorId);
  }

  function handleTapTile(tx, ty) {
    if (combatCtx) return;
    const floorId = state.currentFloor || 'B1F';
    const fState = ensureNodeFloor(state, floorId);
    const { x: px, y: py } = fState.playerPos;
    if (px === tx && py === ty) return;

    const path = findPathAStar(
      state,
      fState.layout,
      px,
      py,
      tx,
      ty
    );
    if (!path || path.length === 0) {
      if (getLinkState(state, fState.layout, px, py, tx, ty) === 'locked') {
        setGem('smug', '굳게 닫힌 숏컷 통로야. 반대편 레버(🕹️)를 내려야 열리겠네~');
        return;
      }
      setGem('annoyed', '거긴 아직 못 가거든? 빛나는 연결 방이나 지나온 방을 눌러 봐~');
      return;
    }

    startStepWalk(floorId, path);
  }

  function handleStepDir(dx, dy) {
    if (combatCtx) return;
    const floorId = state.currentFloor || 'B1F';
    const fState = ensureNodeFloor(state, floorId);
    const { x: px, y: py } = fState.playerPos;
    const nx = px + dx;
    const ny = py + dy;
    const linkState = getLinkState(state, fState.layout, px, py, nx, ny);
    if (linkState === 'locked') {
      setGem('smug', '잠긴 숏컷 통로야! 레버(🕹️)부터 찾자~');
      return;
    }
    if (linkState !== 'open') {
      setGem('annoyed', '그쪽엔 연결된 통로가 없어! 이어진 방으로 이동하자~');
      return;
    }
    cancelWalk();
    const res = stepOneTile(state, fState.layout, { x: nx, y: ny });
    if (!res.moved) {
      setGem('annoyed', '이 방의 적을 먼저 정리해야 새 방으로 나아갈 수 있어!');
      render();
      return;
    }
    if (resolveArrivedRoom(floorId, res)) return;
    persist();
    render();
  }

  function openView(nextView, { facility = null } = {}) {
    if (combatCtx) {
      setGem('annoyed', '잠깐! 지금 전투 중이거든? 빠지려면 도주 버튼을 눌러!');
      return;
    }
    cancelWalk();
    state.view = nextView;
    state.tab = nextView;
    if (nextView === 'town') {
      state.townFacility = facility || 'hub';
    }
    persist();
    render();
  }

  // Bottom Navigation listener
  document.getElementById('bottom-nav').addEventListener('click', (ev) => {
    const btn = ev.target.closest('[data-view]');
    if (!btn) return;
    openView(btn.dataset.view);
  });

  // Main view click delegation
  mainEl.addEventListener('click', (ev) => {
    const target = ev.target.closest('[data-action]');
    if (!target) return;
    const action = target.dataset.action;

    // Navigation & floor switching
    if (action === 'open-view') {
      openView(target.dataset.view);
      return;
    }
    if (action === 'open-facility') {
      openView('town', { facility: target.dataset.facility });
      return;
    }
    if (action === 'town-facility') {
      state.townFacility = target.dataset.facility;
      persist();
      render();
      return;
    }
    if (action === 'inv-tab') {
      state.inventoryTab = target.dataset.invTab;
      persist();
      render();
      return;
    }
    if (action === 'gear-slot-filter') {
      state.gearSlotFilter = target.dataset.slot || 'all';
      persist();
      render();
      return;
    }
    if (action === 'workshop-slot-filter') {
      state.workshopSlotFilter = target.dataset.slot || 'all';
      persist();
      render();
      return;
    }
    if (action === 'codex-tab') {
      state.codexTab = target.dataset.codexTab || 'floors';
      persist();
      render();
      return;
    }
    if (action === 'codex-jump-floor') {
      cancelWalk();
      const res = switchFloor(state, target.dataset.floor);
      if (res.gem) setGem(res.gem.mood, res.gem.text);
      openView('dungeon');
      return;
    }
    if (action === 'claim-codex-reward') {
      const res = claimCodexReward(
        state,
        data,
        target.dataset.mobId,
        Number(target.dataset.tierIdx)
      );
      if (res.gem) setGem(res.gem.mood, res.gem.text);
      if (res.ok) {
        const items = buildCodexRewardItems(res.rewards);
        if (items.length > 0) {
          showRewardPopup({
            source: 'codex',
            title: `도감 보상 · ${res.mobName}`,
            items,
            gemLine: res.gem?.text,
          });
        }
      }
      persist();
      render();
      return;
    }
    if (action === 'claim-all-codex') {
      const res = claimAllCodexRewards(state, data);
      if (res.gem) setGem(res.gem.mood, res.gem.text);
      if (res.ok) {
        const items = buildCodexRewardItems(res.rewards);
        if (items.length > 0) {
          showRewardPopup({
            source: 'codex',
            title: `도감 보상 일괄 수령 (${res.count}건)`,
            items,
            gemLine: res.gem?.text,
          });
        }
      }
      persist();
      render();
      return;
    }
    if (action === 'switch-floor') {
      cancelWalk();
      const res = switchFloor(state, target.dataset.floor);
      if (res.gem) setGem(res.gem.mood, res.gem.text);
      persist();
      render();
      return;
    }
    if (action === 'regen-floor') {
      cancelWalk();
      const res = regenerateFloor(state, state.currentFloor);
      setGem(
        res.gem?.mood || 'smug',
        pickDialogue(data, 'explore_enter', { fallback: res.gem?.text || '' })
      );
      persist();
      render();
      return;
    }
    if (action === 'next-ex-depth') {
      cancelWalk();
      const res = regenerateFloor(state, 'EX');
      setGem(
        'overclock',
        `EX 심층 균열 [심도 ${state.exDepth || 1}] 새 구역 전개!! (${res.layoutLabel}) 파수 기둥을 꺾으면 심도가 더 깊어져♡`
      );
      persist();
      render();
      return;
    }
    if (action === 'open-ending') {
      openEndingModal();
      return;
    }
    if (action === 'toggle-legend') {
      state.showLegend = !state.showLegend;
      render();
      return;
    }
    if (action === 'tap-tile') {
      handleTapTile(Number(target.dataset.x), Number(target.dataset.y));
      return;
    }
    if (action === 'step-dir') {
      handleStepDir(Number(target.dataset.dx), Number(target.dataset.dy));
      return;
    }

    // Combat actions
    if (action === 'use-skill' && combatCtx) {
      useCombatSkill(combatCtx, target.dataset.skillId);
      if (combatCtx.combat.resolved) combatCtx = null;
      persist();
      render();
      checkPendingEnding();
      return;
    }
    if (action === 'end-turn' && combatCtx) {
      endPlayerTurn(combatCtx);
      if (combatCtx.combat.resolved) combatCtx = null;
      persist();
      render();
      checkPendingEnding();
      return;
    }
    if (action === 'flee-combat' && combatCtx) {
      const res = fleeCombat(combatCtx);
      if (res.fled) combatCtx = null;
      persist();
      render();
      return;
    }

    // Inventory field consumables
    if (action === 'use-field-potion') {
      const res = useFieldPotion(state, data);
      if (res.gem) setGem(res.gem.mood, res.gem.text);
      persist();
      render();
      return;
    }
    if (action === 'use-field-mana') {
      const res = useFieldManaPotion(state, data, target.dataset.manaKind);
      if (res.gem) setGem(res.gem.mood, res.gem.text);
      persist();
      render();
      return;
    }

    // Town / Shop / Library / Workshop / Appraiser actions
    if (action === 'rest-town') {
      const res = restInTown(state, data);
      if (res.gem) setGem(res.gem.mood, res.gem.text);
      persist();
      render();
      return;
    }
    if (action === 'buy-shop') {
      const res = buyShopItem(state, data, target.dataset.shopId);
      if (res.gem) setGem(res.gem.mood, res.gem.text);
      persist();
      render();
      return;
    }
    if (action === 'learn-skill') {
      const res = learnSkill(state, data, target.dataset.skillId);
      if (res.gem) setGem(res.gem.mood, res.gem.text);
      persist();
      render();
      return;
    }
    if (action === 'quick-equip-skill') {
      const res = equipSkillToSlot(
        state,
        data,
        Number(target.dataset.slotIndex),
        target.dataset.skillId
      );
      if (res.gem) setGem(res.gem.mood, res.gem.text);
      persist();
      render();
      return;
    }
    if (action === 'equip-gear') {
      equipGear(state, data, target.dataset.gearUid);
      persist();
      render();
      return;
    }
    if (action === 'expand-slot') {
      const res = expandGearSlot(state, data, target.dataset.gearUid);
      if (res.gem) setGem(res.gem.mood, res.gem.text);
      persist();
      render();
      return;
    }
    if (action === 'socket-eng') {
      const gearUid = target.dataset.gearUid;
      const sel = document.getElementById(`sel-${gearUid}`);
      if (!sel) return;
      const res = socketEngraving(state, data, gearUid, sel.value);
      if (res.gem) setGem(res.gem.mood, res.gem.text);
      persist();
      render();
      return;
    }
    if (action === 'unsocket-eng') {
      unsocketEngraving(state, data, target.dataset.gearUid, target.dataset.engUid);
      persist();
      render();
      return;
    }
    if (action === 'purify-eng') {
      const res = purifyEngraving(state, data, target.dataset.engUid);
      if (res.gem) setGem(res.gem.mood, res.gem.text);
      persist();
      render();
      return;
    }
    if (action === 'synthesize-mut') {
      const res = synthesizeMutation(state, data, Number(target.dataset.recipeIdx));
      if (res.gem) setGem(res.gem.mood, res.gem.text);
      persist();
      render();
      return;
    }
    if (action === 'appraise-relic') {
      const res = appraiseRelic(state, data, target.dataset.relicUid);
      if (res.gem) setGem(res.gem.mood, res.gem.text);
      if (res.ok) {
        const items = [];
        let isRare = res.rewardType === 'relic_box';
        if (res.itemKind === 'gear') {
          const gdb = data.gearsById?.[res.itemId];
          if (gdb) {
            items.push({ type: 'gear', name: gdb.name, rarity: gdb.rarity, desc: gdb.passive });
            if (['희귀', '영웅', '전설'].includes(gdb.rarity)) isRare = true;
          }
        } else {
          const edb = data.engravingsById?.[res.itemId];
          if (edb) {
            const rarity = edb.mutated ? '전설' : isCommonEngraving(edb) ? '고급' : '희귀';
            items.push({ type: 'engraving', name: edb.name, rarity, desc: edb.optDesc });
          }
        }
        if (res.shardsBonus > 0) items.push({ type: 'shards', amount: res.shardsBonus });
        if (res.gotCatalyst) items.push({ type: 'catalysts', amount: 1 });
        const gemLine = isRare
          ? pickDialogue(data, 'loot_rare', { fallback: res.gem?.text })
          : res.gem?.text;
        showRewardPopup({ source: 'appraisal', items, gemLine });
      }
      persist();
      render();
      return;
    }
    if (action === 'dismantle-gear') {
      const res = dismantleGear(state, data, target.dataset.gearUid);
      if (res.gem) setGem(res.gem.mood, res.gem.text);
      if (res.ok) {
        showRewardPopup({
          source: 'event',
          mode: 'toast',
          title: '장비 분해 완료',
          items: [
            { type: 'gold', amount: res.gold },
            { type: 'shards', amount: res.shards },
          ],
        });
      }
      persist();
      render();
      return;
    }

    // System / Save actions
    if (action === 'copy-save') {
      const area = document.getElementById('save-code');
      if (area && navigator.clipboard?.writeText) {
        navigator.clipboard.writeText(area.value).catch(() => {});
      }
      setGem('happy', '세이브 백업 코드 복사 완료♡ 안전한 데 잘 챙겨 둬~');
      return;
    }
    if (action === 'import-save') {
      const area = document.getElementById('save-code');
      try {
        cancelWalk();
        state = saveManager.decode(area?.value || '');
        combatCtx = null;
        persist();
        setGem('happy', '세이브 복구 완료! 자, 이어서 미궁 털어 보자~');
        render();
      } catch {
        setGem('annoyed', '어라? 그 코드 깨진 것 같은데? 제대로 복사한 거 맞아?');
      }
      return;
    }
    if (action === 'run-sim') {
      lastSimReport = runBalanceSimulation(data, { totalFights: 1000 });
      setGem(
        'overclock',
        `1,000판 스트레스 시뮬 완료!! 이벤트 ${lastSimReport.totalEvents.toLocaleString()}회 돌렸는데 수치 이상 ${lastSimReport.anomalies}건♡ 이 천재 엔진 튼튼하지?`
      );
      render();
      return;
    }
    if (action === 'reset-save') {
      modal.open('🗑️ 세이브 초기화', '정말 현재 진행도를 전부 지우고 Lv.1 처음부터 시작할 거야?', [
        {
          label: '초기화한다',
          cls: 'btn-danger',
          onSelect: () => {
            cancelWalk();
            saveManager.clear();
            state = createInitialState(data, {
              seedB1F: 1000 + Math.floor(Math.random() * 8000),
              seedB2F: 2000 + Math.floor(Math.random() * 8000),
              seedB3F: 3000 + Math.floor(Math.random() * 8000),
              seedB4F: 4000 + Math.floor(Math.random() * 8000),
              seedB5F: 5000 + Math.floor(Math.random() * 8000),
              seedB6F: 6000 + Math.floor(Math.random() * 8000),
              seedB7F: 7000 + Math.floor(Math.random() * 8000),
              seedB8F: 8000 + Math.floor(Math.random() * 8000),
              seedB9F: 9000 + Math.floor(Math.random() * 8000),
              seedB10F: 10000 + Math.floor(Math.random() * 8000),
              seedEX: 11000 + Math.floor(Math.random() * 8000),
            });
            combatCtx = null;
            persist();
            setGem(
              'smug',
              pickDialogue(data, 'explore_enter', {
                fallback: '새 구조의 B1F~B10F + EX 미궁으로 새 출발! 한 칸씩 밟아 가며 파밍해 보자♡',
              })
            );
            render();
          },
        },
        { label: '취소', onSelect: () => {} },
      ]);
    }
  });

  mainEl.addEventListener('change', (ev) => {
    const sel = ev.target.closest('[data-action="equip-skill-select"]');
    if (!sel) return;
    const res = equipSkillToSlot(state, data, Number(sel.dataset.slotIndex), sel.value);
    if (res.gem) setGem(res.gem.mood, res.gem.text);
    persist();
    render();
  });

  setGem(
    'smug',
    pickDialogue(data, 'explore_enter', {
      fallback: 'Stage 5.5 완성!! 미니 EXP 바, 보상 팝업·레벨업 배너, 상황별 대사, 마력 회복 포션 4종까지 싹 다 챙겨 뒀어♡',
    })
  );
  render();
}

boot();
