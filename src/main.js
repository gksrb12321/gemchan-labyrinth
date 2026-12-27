import { renderPartyRun } from './ui/partyRun.js';
import { townState, persistPanels } from './ui/partyBridge.js';
import { inPreset, ownerOf } from './engine/party.js';
import { startRun, returnFromRun } from './engine/nodeRun.js';
import { openEngravingAlchemy } from './ui/engravingAlchemy.js';
/**
 * Main entry point wiring Stage 6.0 layered views (B1F~B10F + EX),
 * floor unlocks, exit confirmation, random-seed loop, Inn blessings, Workshop enhancement,
 * 6-tier pre-rolled relics, reward popups, Ending modal, and v9 save manager.
 */

import { useBookmark } from './engine/books.js';
import { openTownInvestment } from './ui/townUpgrades.js';
import { backpack, protectRelic, protectionLimit, pursuer } from './engine/expeditionRisk.js';
import { openBookIndex, openPracticeArena } from './ui/bookTracking.js';
import { startPractice } from './engine/practice.js';
import { loadGameData, pickDialogue } from './engine/dataLoader.js';
import { createInitialState, getFloorState, isCommonEngraving } from './engine/state.js';
import { createSaveManager } from './engine/save.js';
import { clampVitals, getEffectiveStats } from './engine/stats.js';
import {
  createCombatSession,
  endPlayerTurn,
  fleeCombat,
  useCombatSkill,
  toggleBloodChant,
} from './engine/combat.js';
import {
  FLOOR_BASE_CHARS,
  advanceExDepth,
  ensureNodeFloor,
  findPathAStar,
  getLinkState,
  regenerateFloor,
  pursuitEncounter, pursuitTile,
  resolveFloorTileEvent,
  resolveTileStepIncident,
  resumePackedEvent,
  returnToTown,
  stepOneTile,
  switchFloor,
} from './engine/dungeon.js';
import {
  applyPreset,
  buyInnBlessing,
  buyShopItem,
  clearFracture,
  craftTargetedRelic,
  enhanceGear,
  equipGear,
  expandGearSlot,
  purifyEngraving,
  restInTown,
  savePreset,
  socketEngraving,
  unsocketEngraving,
  useFieldManaPotion,
  useFieldPotion,
} from './engine/workshop.js';
import { equipSkillToSlot, learnSkill, useSkillBook } from './engine/library.js';
import { getSkillTrainingQuote, selectSkillBranch, trainSkill } from './engine/skillMastery.js';
import { identifyRelic, getAppraisalCost, RARITY_ORDER, appraiseBatch, appraiseRelic, dismantleBatch, dismantleGear, toggleGearLock } from './engine/appraiser.js';
import { claimAllCodexRewards, claimCodexReward } from './engine/codex.js';
import { claimSurvey } from './engine/exploration.js';
import { openGuide } from './ui/guide.js';
import { balanceSimulationSteps } from './engine/simulator.js';
import { createModalController } from './ui/modal.js';
import { configureAssetManifest } from './ui/assets.js';
import { updateGemSpeech, updateHeaderView } from './ui/renderHeader.js';
import { showLevelUpBanner, showRewardPopup } from './ui/rewardPopup.js';
import { getEquippedSlotKey, getShortName } from './ui/gearSlots.js';
import { setListControl } from './ui/listControls.js';
import { playHitFx, readVitals } from './ui/hitFx.js';
import { openFusion } from './ui/fusion.js';
import { renderDungeonView } from './ui/renderDungeon.js';
import { renderInventoryView } from './ui/renderInventory.js';
import { renderStatsView } from './ui/renderStats.js';
import { applyCombatPanelState, renderCombatView } from './ui/renderCombat.js';
import { renderTownView } from './ui/renderTown.js';
import { setSkillFilter } from './ui/skillFilters.js';
import { renderSystemView } from './ui/renderSystem.js';

const STEP_WALK_INTERVAL_MS = 160;

const FLOOR_MAT_NAMES = {
  outer_rivet: 'B1F 외곽 회랑의 황동 리벳',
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
    items.push({ type: 'relic', name: r.label, rarity: r.rolledRarity, amount: 1 });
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
    items.push({ type: 'skillbook', name: sk?.name || skId, desc: '도시에서 가방을 열어 바로 습득', amount: 1 });
  }
  return items;
}

function buildCodexRewardItems(rewards) {
  const items = [];
  if (!rewards) return items;
  if (rewards.gold > 0) items.push({ type: 'gold', amount: rewards.gold });
  if (rewards.shards > 0) items.push({ type: 'shards', amount: rewards.shards });
  if (rewards.catalysts > 0) items.push({ type: 'catalysts', amount: rewards.catalysts });
  const relics = rewards.relics || [];
  for (let i = 0; i < relics.length; i += 1) {
    items.push({
      type: 'relic',
      name: relics[i],
      rarity: rewards.relicRarities?.[i],
      amount: 1,
    });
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
    const manifestRes = globalThis.GEMCHAN_DATA ? { ok: false } : await fetch('./assets/manifest.json');
    if (manifestRes.ok) configureAssetManifest(await manifestRes.json());
  } catch {
    // SVG fallback stays active
  }

  const appEl = document.getElementById('app');
  const saveManager = createSaveManager({ data });
  const loaded = saveManager.load();
  if (loaded.source==='error') {
    mainEl.textContent='저장 복구 필요 · '+loaded.error+' · 원본을 복사해 보관하세요.';
    const field=document.createElement('textarea');
    field.value=loaded.backup || '';
    mainEl.appendChild(field);
    return;
  }
  let state = townState(loaded.state || createInitialState(data),data,loaded.ok);
  let runAction=null;
  let practiceSession=null;
  let combatCtx = null;
  let lastSimReport = null;
  let simJob = null;
  function simulateChunk(job) {
    if (job !== simJob || state.view !== 'system') return;
    const start = performance.now();
    do {
      const step = job.iterator.next();
      if (step.done) {
        lastSimReport = step.value;
        simJob = null;
        setGem('overclock', '1,000판 검증 완료! 수치 이상 ' + lastSimReport.anomalies + '건이야.');
        render();
        return;
      }
      job.progress = step.value;
    } while (performance.now() - start < 24);
    document.getElementById('btn-run-sim').textContent = job.progress + '/1000 · 중지';
    setTimeout(() => simulateChunk(job), 8);
  }
  const stabilizerChoices = {};
  let scrollBeforeCombat = 0;
  const combatUi = { openPanel: null };
  let lastCombatOpener = null;

  // Step-by-step animated walker state (no instant teleport!)
  let walkTimer = null;
  let walkQueue = [];

  function resetCombatUi() {
    combatUi.openPanel = null;
    lastCombatOpener = null;
  }

  function syncCombatMode(inCombat) {
    if (!appEl) return;
    const wasCombat = appEl.classList.contains('in-combat');
    if (wasCombat === inCombat) return;
    if (inCombat) {
      scrollBeforeCombat = window.scrollY;
      resetCombatUi();
    }
    appEl.classList.toggle('in-combat', inCombat);
    if (!inCombat) {
      resetCombatUi();
      document.querySelector('.gem-strip')?.classList.remove('is-open');
      const top = state.view === 'dungeon' ? scrollBeforeCombat : 0;
      requestAnimationFrame(() => window.scrollTo(0, top));
    }
  }

  function closeCombatPanel({ restoreFocus = false } = {}) {
    const opener = lastCombatOpener;
    resetCombatUi();
    applyCombatPanelState(mainEl, null);
    if (restoreFocus && opener?.isConnected) {
      opener.focus({ preventScroll: true });
    }
  }

  function toggleCombatPanel(panelId, triggerEl = null) {
    if (!combatCtx) return;
    document.querySelector('.gem-strip')?.classList.remove('is-open');
    if (combatUi.openPanel === panelId) {
      closeCombatPanel({ restoreFocus: true });
      return;
    }
    const activeId = applyCombatPanelState(mainEl, panelId);
    combatUi.openPanel = activeId;
    if (!activeId) {
      lastCombatOpener = null;
      return;
    }
    lastCombatOpener =
      triggerEl?.closest?.('button') ||
      mainEl.querySelector(`button[data-ck-toggle="${activeId}"]`);
    const panel = mainEl.querySelector(`[data-ck-panel="${activeId}"]`);
    (
      panel?.querySelector('button:not(:disabled)') ||
      (panel?.hasAttribute('tabindex') ? panel : null)
    )?.focus({ preventScroll: true });
  }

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
    const saved=saveManager.save(state);
    if (!saved.ok) setGem('panic','저장 안 됨 · '+saved.error);
    persistPanels(state);
  }

  function render() {
    if (state.view !== 'system') simJob = null;
    const session = practiceSession ?? state;
    const inCombat = Boolean(combatCtx || session.run?.battle);
    syncCombatMode(inCombat);
    updateHeaderView(combatCtx?.state || state, data, inCombat);
    if (practiceSession) {
      document.getElementById('ui-loc-badge').textContent = session.currentFloor + ' 모의전';
    }
    if (combatCtx) {
      renderCombatView(mainEl, combatCtx, combatUi);
      return;
    }
    if (session.run && (state.view==='dungeon' || session.run.battle)) {
      runAction=renderPartyRun(mainEl,session,data,result=>{
        if (result.ok) {
          if (practiceSession) {
            if (result.outcome) practiceSession=null;
            render();
            return;
          }
          if (!state.run) state.view=state.tab='town';
          if (result.text || result.outcome) setGem('smug',result.text || result.outcome);
          persist();
          render();
          if (result.outcome==='win') checkPendingEnding();
        } else if (result.reason) setGem('annoyed',result.reason);
      });
      return;
    }
    if (state.view === 'dungeon') {
      renderDungeonView(mainEl, state, data, { isWalking: walkTimer !== null });
    } else if (state.view === 'inventory') {
      renderInventoryView(mainEl, state, data);
    } else if (state.view === 'stats') {
      renderStatsView(mainEl, state, data);
    } else if (state.view === 'town') {
      renderTownView(mainEl, state, data, { stabilizerChoices });
    } else {
      renderSystemView(mainEl, state, saveManager, lastSimReport, simJob?.progress ?? null);
    }
  }

  function setFacilitySubView(facility, sub) {
    if (facility === 'workshop') state.workshopSubView = sub || 'menu';
    if (facility === 'appraiser') state.appraiserSubView = sub || 'appraise';
    if (facility === 'library') state.librarySubView = sub || 'loadout';
    if (facility === 'shop') state.shopSubView = sub || 'potions';
  }

  function enterFacility(facility, sub, slot, gearUid) {
    state.townFacility = facility;
    setFacilitySubView(facility, sub);
    state.selectedLibrarySkillId = null;
    state.librarySkillDetail = false;
    state.selectedWorkshopEngUid = null;
    if (facility === 'workshop') {
      state.workshopSlotFilter = slot || 'all';
      if (gearUid) state.selectedWorkshopGearUid = gearUid;
    }
  }

  function requestExit(facility = 'hub', {
    sub, slot, gearUid, onAfterReturn = null, title = '🚪 도시로 귀환', confirmLabel = '귀환한다',
  } = {}) {
    if (combatCtx) {
      setGem('annoyed', '잠깐! 지금 전투 중이거든? 빠지려면 도주 버튼을 눌러!');
      return;
    }
    cancelWalk();
    modal.open(
      title,
      '귀환하면 이번 출정의 지도가 초기화됩니다. 도감의 최고 탐사율과 획득한 보상은 유지됩니다.',
      [
        {
          label: confirmLabel,
          cls: 'btn-primary',
          onSelect: () => {
            const ret = returnFromRun(state,data);
            if (!ret.ok) return;
            state.view=state.tab='town';
            enterFacility(facility, sub, slot, gearUid);
            if (typeof onAfterReturn === 'function') {
              onAfterReturn(ret);
            } else if (ret.gem) {
              setGem(ret.gem.mood, ret.gem.text);
            }
            persist();
            render();
            window.scrollTo(0, 0);
          },
        },
        { label: '취소', onSelect: () => {} },
      ]
    );
  }

  function announceFloor(res) {
    if (res.ok) setGem(res.gem?.mood || 'smug', pickDialogue(data, 'explore_enter_' + state.currentFloor, {fallback: res.gem?.text}));
    else if (res.gem) setGem(res.gem.mood, res.gem.text);
    else setGem('annoyed', '출정 조건을 다시 확인해 줘!');
  }

  function restoreExploration() {
    const pending = state.party ? null : resumePackedEvent(state, data);
    render();
    if (pending) handleEventOutcome(pending);
    else checkPendingEnding();
  }

  function openEndingModal() {
    state.pendingEndingModal = false;
    persist();
    const seenMobs = Object.values(state.codex?.seenMobs || {}).filter((m) => m.kills > 0).length;
    const totalMobs = (data.allMonsters || []).length;
    const body = [
      `축하해!! 천재 마법사 젬쨩이 지하 10층 [근원 술식 코어 '디버그 제로']의 최종 보스를 완벽하게 디버깅 완료했어♡`,
      `• 도달 레벨: Lv.${state.lv} · 연승 기록: ${state.winStreak}연전`,
      `• 몬스터 도감 토벌: ${seenMobs}/${totalMobs}종 · EX 영원회랑 최고 심도: ${state.exMaxDepth || 1}`,
      `이제 엔드게임 파밍 구역 [EX 심층 균열: 폐기된 영원회랑]에서 무한 심도와 전설·신화 장비·촉매 파밍에 도전해 봐!`,
    ].join('\n\n');
    modal.open('🏆 디버그 완료 — 젬쨩의 미궁도시 엔딩!', body, [
      {
        label: '🌌 EX 영원회랑으로 즉시 출정!',
        cls: 'btn-gold',
        onSelect: () => {
          const enterEx = () => {
            const res = startRun(state,data,'EX');
            if (res.ok) state.view=state.tab='dungeon';
            announceFloor(res);
          };
          if (state.inDungeon) {
            requestExit('hub', {
              title: '🌌 EX 영원회랑 출정',
              confirmLabel: '귀환 후 EX 출정',
              onAfterReturn: enterEx,
            });
            return;
          }
          enterEx();
          persist();
          render();
        },
      },
      {
        label: '🏛️ 미궁도시에서 정비하기',
        cls: 'btn-primary',
        onSelect: () => {
          if (state.inDungeon) {
            requestExit('hub');
            return;
          }
          state.view = 'town';
          state.tab = 'town';
          state.townFacility = 'hub';
          persist();
          render();
        },
      },
    ]);
  }

  let lastReward = null;
  // A noisy choice can itself start a battle. Finish that encounter before
  // challenging the player. Escaping the hunter leaves the entrance open for a safe return.
  function offerPursuit(step) {
    if (state.party || combatCtx || state.view !== 'dungeon') return false;
    const encounter = pursuitEncounter(state);
    if (!encounter) return false;
    const active = state.expedition.pursuitActive;
    const arrival = !active && state.currentFloor !== 'EX';
    if (arrival && (!step || state.expedition.noise !== 3 || !pursuitTile(state, step.x, step.y))) return false;
    if (lastReward) {
      // The reward controller resolves after the player closes the last card.
      const card = lastReward;
      lastReward = null;
      card.then(() => offerPursuit(step));
      return true;
    }
    cancelWalk();
    const hunter = pursuer(state);
    const { lost, protectedRelics } = backpack(state);
    const choices = [{
      label: '추격전에 맞선다', cls: 'btn-danger',
      onSelect: () => {
        if (!arrival) return handleEventOutcome(encounter);
        const result = stepOneTile(state, state.currentFloor, step);
        if (!result.moved || !resolveArrivedRoom(state.currentFloor, result)) render();
      },
    }];
    if (lost.relic) choices.push({
      label: (protectedRelics.length>=protectionLimit(state) ? '보호 교체' : '유물 보호') + ' · ' + lost.relic.label,
      onSelect: () => {
        protectRelic(state, lost.relic.uid);
        persist();
        render();
        offerPursuit(step);
      },
    });
    if (arrival) choices.push({ label:'이동 취소', onSelect: () => render() });
    modal.open(hunter.floorId + ' 추격자 · ' + hunter.name, [
      hunter.holdCounter ? (arrival ? '이 칸에 들어가면 추격전이 시작된다.' : '진행 중인 추격전에 다시 합류한다.') :
        '소음이 3에 도달했다. ' + data.monstersById[hunter.mobId].name + '의 체력 강화형(+25%)이 길을 막는다.',
      hunter.holdCounter && ('약점 ' + hunter.weaknesses.join('·') + ' · ' + hunter.pattern[0].label),
      hunter.passiveDesc,
      hunter.holdCounter ? ('승리 시 ' + hunter.highRiskLoot.guaranteedRelic.minRarity + ' 이상 장비 유물 · ' +
        hunter.gold + 'G · 파편 ' + hunter.shards + '개 · 특별 전리품') :
        '승리 시 미감정 장비 1개와 추가 ' + hunter.gold + 'G · 파편 ' + hunter.shards + '개를 얻는다.',
      hunter.holdCounter ? '도주하면 소음 2로 돌아간다. 입구와 샘에서는 귀환할 수 있다.' :
        '도주하면 입구에서 귀환할 수 있다. 계속 탐사하려면 추격자를 쓰러뜨려야 한다.',
      ...protectedRelics.map(r=>'보호 중 · '+r.label),
    ].filter(Boolean).join('\n'), choices);
    return true;
  }

  function checkPendingEnding() {
    if (offerPursuit()) return;
    if (!combatCtx && !state.run?.pending && state.pendingEndingModal) {
      openEndingModal();
    }
  }

  function startCombat({ mobId, floorId = state.currentFloor, inToxicMist = false, pursuit, eliteRoom, onWin, winGem = null }) {
    cancelWalk();
    const initialBookCount = state.skillBooks?.length || 0;
    combatCtx = createCombatSession({
      state,
      data,
      mobId,
      floorId,
      inToxicMist, pursuit, eliteRoom,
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
        if (info.stonesGained) items.push({type:'item',name:'강화석',desc:'장비 +6~+9 조율',amount:info.stonesGained});
        for (const name of info.chaserExtras || []) items.push({ type:'item', name, desc:'추격 전리품' });
        if (info.materialGained) {
          items.push({
            type: 'item',
            name: FLOOR_MAT_NAMES[info.materialGained] || info.materialGained,
            desc: '층별 핵심 소재',
            amount: 1,
          });
        }
        if (info.droppedRelicLabel) {
          items.push({
            type: 'relic',
            name: info.droppedRelicLabel,
            rarity: info.droppedRelicRarity,
            amount: 1,
          });
        }
        for (const r of extraRelics) {
          items.push({ type: 'relic', name: r.label, rarity: r.rolledRarity, amount: 1 });
        }
        items.push(...diffRewardItems(beforeBonus, state, data).filter(item =>
          ['item', 'gear', 'engraving', 'skillbook'].includes(item.type)));
        for (const id of (state.skillBooks || []).slice(initialBookCount, beforeBonus.bookLen)) {
          items.push({
            type: 'skillbook',
            name: data.skillsById[id].name,
            desc: '도시에서 가방을 열어 바로 습득',
            amount: 1,
          });
        }

        const stNow = getEffectiveStats(state, data);
        const hpRatio = state.hp / Math.max(1, stNow.maxHp);
        const gemLine = winGem?.text || pickDialogue(data, hpRatio <= 0.4 ? 'win_close' : 'win_easy');
        lastReward = showRewardPopup({ source: 'combat', items, gemLine });

        if (info.leveledUp) {
          lastReward = showLevelUpBanner({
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
    if (combatCtx.combat.resolved) {
      combatCtx = null;
      persist();
      render();
      return;
    }
    if (['수문장', '최종 보스'].includes(combatCtx.combat.enemy.tier)) {
      setGem('overclock', pickDialogue(data, 'combat_start_boss_' + floorId));
    }
    resetCombatUi();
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
      lastReward = showRewardPopup(outcome.reward);
    }
    if (outcome.type === 'combat') {
      persist();
      startCombat({
        mobId: outcome.mobId,
        floorId: outcome.floorId || state.currentFloor,
        inToxicMist: Boolean(outcome.inToxicMist),
        pursuit: outcome.pursuit, eliteRoom: outcome.eliteRoom,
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
                lastReward = showRewardPopup({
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
    offerPursuit();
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
        items: [
          {
            type: 'relic',
            name: inc.relicLabel || '미감정 유물',
            rarity: inc.relicRarity,
            amount: 1,
          },
        ],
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
    if (!state.inDungeon || combatCtx || state.view !== 'dungeon' || state.currentFloor !== floorId || walkQueue.length === 0) {
      cancelWalk();
      render();
      return;
    }

    const fState = ensureNodeFloor(state, floorId);
    const nextStep = walkQueue.shift();
    if (offerPursuit(nextStep)) return;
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
    if (offerPursuit()) return;
    if (!state.inDungeon || combatCtx) return;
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
    if (offerPursuit()) return;
    if (!state.inDungeon || combatCtx) return;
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
    if (offerPursuit({ x:nx, y:ny })) return;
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

  function openView(nextView, { facility = 'hub', sub, slot, gearUid } = {}) {
    if (combatCtx) {
      setGem('annoyed', '잠깐! 지금 전투 중이거든? 빠지려면 도주 버튼을 눌러!');
      return;
    }
    if (practiceSession || state.run?.battle || state.run?.pending && nextView!=='dungeon') return;
    if (nextView === 'town' && state.inDungeon) {
      requestExit(facility, { sub, slot, gearUid });
      return;
    }
    cancelWalk();
    state.inspectTab = 'summary';
    state.view = nextView;
    state.tab = nextView;
    if (nextView === 'town') {
      enterFacility(facility, sub, slot, gearUid);
    }
    persist();
    render();
    window.scrollTo(0, 0);
  }

  // Bottom Navigation listener
  document.getElementById('bottom-nav').addEventListener('click', (ev) => {
    const btn = ev.target.closest('[data-view]');
    if (!btn) return;
    openView(btn.dataset.view);
  });

  // Main view click delegation
  mainEl.addEventListener('click', (ev) => {
    if (!ev.target.closest('.list-picker')) {
      mainEl.querySelectorAll('.list-picker[open]').forEach((el) => { el.open = false; });
    }
    if (combatCtx) {
      if (ev.target.closest('[data-ck-close]')) {
        closeCombatPanel({ restoreFocus: true });
        return;
      }
      const ckToggle = ev.target.closest('[data-ck-toggle]');
      if (ckToggle) {
        toggleCombatPanel(ckToggle.dataset.ckToggle, ckToggle);
        return;
      }
    }
    const target = ev.target.closest('[data-action]');
    if (!target) return;
    const action = target.dataset.action;
    if (action==='party') return runAction?.(target.dataset);
    if (practiceSession || state.run?.battle) return;

    if (action === 'guide') return openGuide(modal);
    if (action === 'glossary') {
      const terms = Object.entries(data.glossary).map(([name, desc]) => `【${name}】 ${desc}`);
      return modal.open('전투 용어', terms.join('\n\n'), [{ label: '닫기' }]);
    }
    // Navigation & floor switching
    if (action === 'open-view') {
      openView(target.dataset.view);
      return;
    }
    if (action === 'open-facility' || action === 'town-facility') {
      openView('town', target.dataset);
      return;
    }
    if (action === 'facility-sub') {
      setFacilitySubView(state.townFacility, target.dataset.sub);
      persist();
      render();
      window.scrollTo(0, 0);
      return;
    }
    if (action === 'select-library-slot') {
      state.selectedSkillSlot = Number(target.dataset.slotIndex);
      persist();
      render();
      return;
    }
    if (action === 'select-library-skill') {
      const { skillId } = target.dataset;
      state.selectedLibrarySkillId = !skillId || skillId === state.selectedLibrarySkillId ? null : skillId;
      state.librarySkillDetail = false;
      persist();
      render();
      return;
    }
    if (action === 'skill-filter') {
      const { field, value } = target.dataset;
      if (setSkillFilter(state, field, value)) {
        persist();
        render();
        const picker = mainEl.querySelector(`[data-skill-filter="${field}"]`) || mainEl.querySelector('[data-skill-filter="more"]');
        picker?.focus({ preventScroll: true });
      }
      return;
    }
    if (action === 'train-skill') {
      const skill = data.skillsById[target.dataset.skill];
      const quote = getSkillTrainingQuote(state, skill);
      if (!quote?.canPay) return;
      modal.open(`[${skill.name}] 숙련 Lv.${quote.nextLevel}`,
        `남은 ${quote.nextXp - quote.xp} XP를 마력 파편 ${quote.cost}개로 채울까? 전투에서 시전해도 숙련도가 올라가.`, [
          { label: `◆${quote.cost} 사용`, cls: 'btn-gold', onSelect: () => {
            const res = trainSkill(state, data, skill.id, quote.xp);
            if (res.gem) setGem(res.gem.mood, res.gem.text);
            persist();
            render();
          } },
          { label: '취소' },
        ]);
      return;
    }
    if (action === 'skill-branch') {
      const res = selectSkillBranch(state, data, target.dataset.skill, target.dataset.branch);
      if (res.gem) setGem(res.gem.mood, res.gem.text);
      persist();
      render();
      return;
    }
    if (action === 'toggle-skill-detail') {
      state.librarySkillDetail = !state.librarySkillDetail;
      persist();
      render();
      return;
    }
    if (action === 'select-recipe') {
      state.workshopRecipeIdx = Number(target.dataset.recipeIdx);
      persist();
      render();
      return;
    }
    if (action === 'inspect-tab') {
      state.inspectTab = target.dataset.inspectTab;
      persist();
      render();
      return;
    }
    if (action === 'select-workshop-gear') {
      state.selectedWorkshopGearUid = target.dataset.gearUid;
      persist();
      render();
      return;
    }
    if (action === 'select-workshop-eng') {
      const { engUid } = target.dataset;
      state.selectedWorkshopEngUid = !engUid || engUid === state.selectedWorkshopEngUid ? null : engUid;
      persist();
      render();
      return;
    }
    if (action === 'inspect-equipped') {
      const { eqSlot, slot } = target.dataset;
      const closing = target.getAttribute('aria-expanded') === 'true';
      state.selectedInvItem = null;
      state.inspectTab = 'summary';
      state.selectedEquippedSlot = closing ? null : eqSlot;
      state.gearSlotFilter = closing ? 'all' : slot;
      persist();
      render();
      return;
    }
    if (action === 'inspect-item') {
      const closing = target.getAttribute('aria-expanded') === 'true';
      state.selectedInvItem = closing ? null : target.dataset.itemKey;
      state.inspectTab = 'summary';
      if (closing) state.selectedEquippedSlot = null;
      persist();
      render();
      return;
    }
    if (action === 'close-inspect') {
      state.inspectTab = 'summary';
      state.selectedInvItem = null;
      state.selectedEquippedSlot = null;
      persist();
      render();
      return;
    }
    if (action === 'inspect-stat') {
      const { stat } = target.dataset;
      state.selectedStatKey = state.selectedStatKey === stat ? null : stat;
      state.selectedDerivedKey = null;
      persist();
      render();
      return;
    }
    if (action === 'inspect-derived') {
      const { derived } = target.dataset;
      state.selectedDerivedKey = state.selectedDerivedKey === derived ? null : derived;
      state.selectedStatKey = null;
      persist();
      render();
      return;
    }
    if (action === 'stats-tab') {
      state.statsTab = target.dataset.statsTab;
      persist();
      render();
      return;
    }
    if (action === 'unequip-gear') {
      const { eqSlot } = target.dataset;
      if (!state.equipped[eqSlot]) return;
      state.equipped[eqSlot] = null;
      state.inspectTab = 'summary';
      state.selectedInvItem = null;
      state.selectedEquippedSlot = eqSlot; // Keep the replacement target, especially for the second accessory.
      clampVitals(state, data);
      persist();
      render();
      return;
    }
    if (action === 'list-control' && state.view === 'inventory') {
      const { field, value } = target.dataset;
      if (setListControl(state, field, value)) {
        persist();
        render();
        mainEl.querySelector(`[data-list-control="${field}"]`)?.focus({ preventScroll: true });
      }
      return;
    }
    if (action === 'inv-tab') {
      state.inventoryTab = target.dataset.invTab;
      state.selectedEquippedSlot = null;
      state.selectedInvItem = null;
      state.inspectTab = 'summary';
      persist();
      render();
      return;
    }
    if (action === 'gear-slot-filter') {
      state.selectedEquippedSlot = null;
      state.selectedInvItem = null;
      state.inspectTab = 'summary';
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
      // Opens the sortie briefing with this floor picked; confirm-sortie does the entering
      if (state.inDungeon) {
        setGem('annoyed', '이미 던전 탐사 중이거든? 다른 층으로 가려면 도시로 귀환하거나 보스를 꺾어!');
        return;
      }
      state.sortieFloorId = target.dataset.floor;
      state.sortieContracts = [];
      openView('dungeon');
      return;
    }
    if (action === 'claim-survey') {
      const floor = target.dataset.floor;
      if (claimSurvey(state, floor)) {
        persist();
        render();
        showRewardPopup({source: 'codex', title: floor + ' 완전 탐사', items: [{type: 'catalysts', amount: 1}]});
        setGem('happy', floor + '를 한 번에 전부 탐사했어! 심연의 촉매 하나를 받았어♡');
      }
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
    if (action === 'read-books' && !combatCtx && !state.inDungeon) {
      const id = state.skillBooks.find(key => !state.unlockedSkills.includes(key));
      if (!id) return;
      state.inventoryTab = 'consumables';
      const filter = state.inventoryLists?.consumables?.filter;
      if (filter && filter !== 'book') setListControl(state, 'filter', 'all');
      state.selectedInvItem = 'book:' + id;
      openView('inventory');
      return;
    }
    if (action==='town-invest' && !combatCtx && !state.inDungeon) {
      openTownInvestment(modal,state,data,gem=>{setGem(gem.mood,gem.text); persist(); render();});
      return;
    }
    if (action === 'practice-arena' && !combatCtx && !state.inDungeon) {
      openPracticeArena(modal, state, data, id => {
        if (combatCtx) return;
        const result = startPractice(state, data, id, { onGem:setGem });
        if (!result.ok) {
          setGem('annoyed', '현재 입장할 수 없어. 파편과 도서관 단계를 확인해 봐.');
          return;
        }
        practiceSession = result.session;
        if (practiceSession) setGem('happy', `모의전 · ◆${result.cost} 지불! 소지품은 연습용이야. 언제든 종료해도 돼.`);
        persist();
        render();
      });
      return;
    }
    if (action === 'book-index' && !state.inDungeon) {
      openBookIndex(modal, state, data, (id,op) => {
        if(op) {
          const msg=useBookmark(state,data,id);
          if(msg) {setGem('happy',msg); persist(); render();}
          return;
        }
        state.trackedBook = id;
        setGem('smug', id ? '[' + data.skillsById[id].name + '] 추적 시작! 찾은 책은 가방에서 읽으면 돼~' : '추적 해제! 지금까지 모은 기록은 남겨 뒀어.');
        persist();
        render();
      });
      return;
    }
    if (action === 'confirm-sortie') {
      cancelWalk();
      const res = startRun(state,data,target.dataset.floor,{contracts:state.sortieContracts || []});
      if (res.ok) { state.sortieContracts=[]; state.view=state.tab='dungeon'; }
      announceFloor(res);
      persist();
      render();
      return;
    }
    if (action === 'select-sortie-floor') {
      const { floor } = target.dataset;
      state.sortieFloorId = !floor || floor === state.sortieFloorId ? null : floor;
      state.sortieContracts = [];
      persist();
      render();
      return;
    }
    if (action === 'toggle-risk-contract') {
      const { contract } = target.dataset;
      const picked = state.sortieContracts || [];
      state.sortieContracts = picked.includes(contract)
        ? picked.filter((id) => id !== contract)
        : [...picked, contract].slice(0, 2);
      persist();
      render();
      return;
    }
    if (action === 'descend-next-floor') {
      const nextFloor = target.dataset.floor;
      const curState = state.floorStates?.[state.currentFloor];
      if (!state.inDungeon || !curState?.flags?.bossDead || !nextFloor) return;
      requestExit('hub', {
        title: `⬇️ ${nextFloor}로 내려가기`,
        confirmLabel: `${nextFloor} 출정`,
        onAfterReturn: () => {
          const res = switchFloor(state, nextFloor, { data });
          announceFloor(res);
        },
      });
      return;
    }
    if (action === 'regen-floor') {
      cancelWalk();
      if (state.inDungeon) {
        setGem('annoyed', '탐사 중에는 층 구조를 바꿀 수 없어! 도시로 귀환한 뒤 다시 출정해 줘~');
        render();
        return;
      }
      const res = regenerateFloor(state, state.currentFloor);
      if (res.ok) {
        setGem(
          res.gem?.mood || 'smug',
          pickDialogue(data, 'explore_enter', { fallback: res.gem?.text || '' })
        );
      } else if (res.gem) {
        setGem(res.gem.mood, res.gem.text);
      }
      persist();
      render();
      return;
    }
    if (action === 'next-ex-depth') {
      if (offerPursuit()) return;
      cancelWalk();
      const res = advanceExDepth(state, data);
      announceFloor(res);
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
    if (action === 'toggle-blood-chant' && combatCtx) {
      toggleBloodChant(combatCtx);
      resetCombatUi();
      render();
      return;
    }
    if (action === 'use-skill' && combatCtx) {
      const before = readVitals(combatCtx);
      const cast = useCombatSkill(combatCtx, target.dataset.skillId);
      if (cast.ok && !cast.bloodChant && data.skillsById[cast.skillId] && !combatCtx.combat.resolved &&
          combatCtx.combat.skillsCastThisTurn === 2 && combatCtx.state.mp >= 4) {
        setGem('happy', pickDialogue(data, 'combo_success'));
      }
      if (combatCtx.combat.resolved) combatCtx = null;
      resetCombatUi();
      persist();
      render();
      if (combatCtx) playHitFx(before, readVitals(combatCtx));
      checkPendingEnding();
      return;
    }
    if (action === 'end-turn' && combatCtx) {
      const before = readVitals(combatCtx);
      endPlayerTurn(combatCtx, {hold:target.dataset.hold === 'yes'});
      if (combatCtx.combat.resolved) combatCtx = null;
      resetCombatUi();
      persist();
      render();
      if (combatCtx) playHitFx(before, readVitals(combatCtx));
      checkPendingEnding();
      return;
    }
    if (action === 'flee-combat' && combatCtx) {
      const hunterFled = combatCtx.combat.pursuit;
      const res = fleeCombat(combatCtx);
      if (res.fled) combatCtx = null;
      else if (res.reason === 'taboo_greed') setGem('panic', pickDialogue(data, 'flee_fail'));
      resetCombatUi();
      persist();
      render();
      if (res.fled && !hunterFled) offerPursuit();
      return;
    }

    if (action === 'expedition-pack' && !combatCtx && state.inDungeon) {
      state.inventoryTab = 'relics';
      if (state.inventoryLists?.relics) delete state.inventoryLists.relics.filter;
      const { risky, protectedRelic } = backpack(state);
      const latest = risky.at(-1) || protectedRelic;
      state.selectedInvItem = latest ? 'relic:' + latest.uid : null;
      openView('inventory');
      return;
    }
    if (action === 'protect-relic' && !combatCtx && state.inDungeon) {
      const uid = state.selectedInvItem?.startsWith('relic:') && state.selectedInvItem.slice(6);
      if (protectRelic(state, uid)) {
        setGem('smug', backpack(state).protectedRelics.some(r=>r.uid===uid)
          ? '이 유물은 패배해도 안전해! 보호 가능 '+protectionLimit(state)+'개.'
          : '보호 해제! 패배하면 위험 표시가 있는 가장 최근 유물을 잃어.');
        persist();
        render();
      }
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
    if (action === 'buy-blessing') {
      const res = buyInnBlessing(state, target.dataset.blessingId);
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
    if (action === 'learn-skill' || action === 'use-skill-book') {
      const learn = action === 'use-skill-book' ? useSkillBook : learnSkill;
      const res = learn(state, data, target.dataset.skillId);
      if (res.consumedBook) state.selectedInvItem = null;
      state.librarySkillDetail = false;
      if (res.gem) setGem(res.gem.mood, res.gem.text);
      persist();
      render();
      if (res.consumedBook) {
        const skill = data.skillsById[res.skillId];
        showRewardPopup({
          title: '새 술식 습득!',
          items: [{ type: 'skillbook', name: skill.name, desc: skill.desc }],
          gemLine: res.gem?.text,
        });
      }
      return;
    }
    if (action === 'quick-equip-skill') {
      const res = equipSkillToSlot(
        state,
        data,
        Number(target.dataset.slotIndex),
        target.dataset.skillId
      );
      state.librarySkillDetail = false;
      if (res.gem) setGem(res.gem.mood, res.gem.text);
      persist();
      render();
      return;
    }
    if (action === 'equip-gear') {
      const preferredSlot = state.view === 'inventory' ? state.selectedEquippedSlot : null;
      const { gearUid } = target.dataset;
      const res = equipGear(state, data, gearUid, preferredSlot);
      if (res.ok && state.view === 'inventory') {
        state.selectedInvItem = null;
        state.selectedEquippedSlot = getEquippedSlotKey(state, gearUid);
      }
      state.inspectTab = 'summary';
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
    if (action === 'open-fusion' && !state.inDungeon) {
      openFusion(modal, state, data, (result, q) => {
        if (result.ok) {
          delete stabilizerChoices[q.used];
          setGem('happy', '가공 완료! ' + q.description + (result.returned?' · 각인 ' + result.returned + '개 반환':''));
          persist();
        } else setGem('annoyed', '재료나 비용이 달라졌어. 다시 확인해 줘!');
        render();
      },()=>{setFacilitySubView('workshop','craft');persist();render();});
      return;
    }
    if (action === 'enhance-gear') {
      const { gearUid: uid, expectedLevel } = target.dataset;
      const res = enhanceGear(state, data, uid, {
        expectedLevel: Number(expectedLevel),
        useStabilizer: Boolean(stabilizerChoices[uid]),
      });
      if (res.gem) setGem(res.gem.mood, res.gem.text);
      if (res.ok && res.outcome !== 'success') setGem('annoyed', res.gem.text + ' ' + pickDialogue(data, 'enhance_fail'));
      if (res.ok && res.usedStabilizer && (state.stabilizers || 0) < 1) {
        delete stabilizerChoices[uid];
      }
      clampVitals(state, data);
      persist();
      render();
      return;
    }
    if (action === 'clear-fracture') {
      const res = clearFracture(state, data, target.dataset.gearUid);
      if (res.gem) setGem(res.gem.mood, res.gem.text);
      clampVitals(state, data);
      persist();
      render();
      return;
    }
    if (action === 'socket-eng') {
      const { gearUid, engUid } = target.dataset;
      const res = socketEngraving(state, data, gearUid, engUid);
      if (res.ok) state.selectedWorkshopEngUid = null;
      if (res.gem) setGem(res.gem.mood, res.gem.text);
      persist();
      render();
      return;
    }
    if (action === 'unsocket-eng') {
      unsocketEngraving(state, data, target.dataset.gearUid, target.dataset.engUid);
      state.selectedWorkshopEngUid = null;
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
    if (['promote-eng','fuse-forbidden','lock-eng','synthesize-mut'].includes(action)) {
      openEngravingAlchemy(modal,state,data,action,target.dataset,res=>{
        if (res.gem) setGem(res.gem.mood,res.gem.text);
        persist();
        render();
      });
      return;
    }
    if (action === 'toggle-gear-lock') {
      const res = toggleGearLock(state, target.dataset.gearUid);
      if (res.ok) {
        if (state.selectedInvItem === `gear:${target.dataset.gearUid}` &&
            ['locked', 'unlocked'].includes(state.inventoryLists?.gear?.filter)) {
          state.selectedInvItem = null;
          state.inspectTab = 'summary';
        }
        setGem('smug', res.locked ? '잠가 뒀어! 이제 실수로 갈아 버릴 일은 없겠지~' : '잠금 해제! 분해소에 들고 가도 난 모른다?');
      }
      persist();
      render();
      return;
    }
    if (action === 'save-preset') {
      const index = Number(target.dataset.presetIndex);
      const weapon = state.inventoryGear.find((g) => g?.uid === state.equipped.weapon);
      const name = getShortName(data.gearsById[weapon?.id]?.name || '무기 없음', 8);
      const runSave = () => {
        const res = savePreset(state, index, name);
        setGem(
          res.ok ? 'happy' : 'annoyed',
          res.ok ? `프리셋 ${index + 1}번에 지금 장비랑 스킬 저장 완료♡` : '스킬 4칸을 다 채워야 저장할 수 있어!'
        );
        persist();
        render();
      };
      const old = state.presets[index];
      if (!old) {
        runSave();
        return;
      }
      modal.open(`💾 프리셋 ${index + 1} 덮어쓰기`, `[${old.name}] 대신 지금 장비와 스킬을 저장할까?`, [
        { label: '덮어쓴다', cls: 'btn-primary', onSelect: runSave },
        { label: '취소', onSelect: () => {} },
      ]);
      return;
    }
    if (action === 'apply-preset') {
      const index = Number(target.dataset.presetIndex);
      const res = applyPreset(state, data, index);
      if (res.ok) {
        const missing = [
          res.skippedGear?.length > 0 && `장비 ${res.skippedGear.length}개`,
          res.skippedSkills?.length > 0 && `스킬 ${res.skippedSkills.length}개`,
        ].filter(Boolean);
        setGem(
          missing.length > 0 ? 'annoyed' : 'smug',
          missing.length > 0
            ? `프리셋 ${index + 1}번으로 갈아입었는데, ${missing.join(', ')}는 이제 없어서 못 꼈어!`
            : `프리셋 ${index + 1}번 장착 완료! 이 천재는 옷 갈아입는 것도 빠르다구~`
        );
      } else {
        setGem('annoyed', res.gem?.text || '그 프리셋은 지금 쓸 수 없어!');
      }
      persist();
      render();
      return;
    }
    if (action === 'select-craft-slot') {
      state.craftSlot = target.dataset.slot;
      persist();
      render();
      return;
    }
    if (action === 'select-craft-floor') {
      state.craftFloorId = target.dataset.floor;
      persist();
      render();
      return;
    }
    if (action === 'craft-targeted-relic') {
      const { slot, floor } = target.dataset;
      const res = craftTargetedRelic(state, data, slot, floor);
      if (res.ok) {
        state.craftFloorId = floor;
        const gemLine = '짜잔~ 부위는 확실하게 맞춰 줬어! 뭐가 나올지는 감정소에서 확인해♡';
        setGem('happy', gemLine);
        showRewardPopup({
          title: '유물 연성 성공!',
          items: [{ type: 'relic', name: res.relic.label, rarity: res.relic.rolledRarity, amount: 1 }],
          gemLine,
        });
      } else {
        setGem(res.gem?.mood || 'annoyed', res.gem?.text || '재료가 모자라잖아! 분해금속과 파편, 골드부터 챙겨 와~');
      }
      persist();
      render();
      return;
    }
    if (action === 'appraise-batch') {
      const before = snapshotRewards(state);
      const res = appraiseBatch(state, data);
      if (res.ok && res.count > 0) {
        // Only identical rolls share a row.
        const rows = new Map();
        for (const { itemKind, itemId, gearInfo } of res.results) {
          const key = `${itemKind}:${itemId}:${gearInfo || ''}`;
          const isGear = itemKind === 'gear';
          const db = isGear ? data.gearsById[itemId] : data.engravingsById[itemId];
          const row = rows.get(key) || {
            type: isGear ? 'gear' : 'engraving',
            name: db.name,
            desc: gearInfo,
            rarity: isGear ? db.rarity : isCommonEngraving(db) ? '고급' : '희귀',
            amount: 0,
          };
          row.amount += 1;
          rows.set(key, row);
        }
        const items = [...rows.values()]
          .sort((a, b) => RARITY_ORDER.indexOf(b.rarity) - RARITY_ORDER.indexOf(a.rarity))
          .map((row) => ({ ...row, amount: row.amount > 1 ? row.amount : undefined }));
        items.push({ type: 'shards', amount: (state.shards || 0) - before.shards });
        items.push({ type: 'catalysts', amount: (state.catalysts || 0) - before.catalysts });
        const gemLine = `${res.count}개 한 번에 감정 완료! 총 ${res.totalGoldSpent}G 썼어~`;
        setGem('happy', gemLine);
        showRewardPopup({ source: 'appraisal', title: `일괄 감정 완료 (${res.count}개)`, items, gemLine });
      }
      persist();
      render();
      return;
    }
    if (action === 'dismantle-batch') {
      const { maxRarity } = target.dataset;
      const runBatch = () => {
        const res = dismantleBatch(state, data, { maxRarity });
        if (res.ok && res.count > 0) {
          for (const uid of res.dismantledUids) delete stabilizerChoices[uid];
          const kept = res.returnedEngravings > 0 ? ` 각인 ${res.returnedEngravings}개는 보관함에 돌려놨어.` : '';
          setGem('happy', `잡템 ${res.count}개 싹 갈아 버렸어~${kept}`);
          showRewardPopup({
            source: 'event',
            mode: 'toast',
            title: `일괄 분해 완료 (${res.count}개)`,
            items: [
              { type: 'gold', amount: res.totalGold },
              { type: 'shards', amount: res.totalShards },
              { type:'item', name:'강화석 · 분해금속 각', amount:res.count },
              ...(res.totalDust?[{type:'item',name:'수식어 가루',amount:res.totalDust}]:[]),
            ],
          });
        }
        persist();
        render();
      };
      runBatch();
      return;
    }
    if (action === 'appraise-relic') {
      const uid=target.dataset.relicUid;
      const relic=state.unidentifiedRelics.find(r=>r.uid===uid);
      const lens=identifyRelic(state,data,relic);
      if (lens?.dual) {
        modal.open('선택 감정 · '+relic.rolledRarity, '같은 부위의 후보 중 하나를 선택해. 취소해도 후보는 그대로야. 감정료 '+getAppraisalCost(relic,state)+'G',[
          ...lens.rows.map((o,i)=>({label:data.gearsById[o.itemId].name+' · '+o.info,onSelect:()=>finishAppraisal(i)})),
          {label:'나중에 선택'},
        ]);
      } else finishAppraisal();
      return;
      function finishAppraisal(choice) {
      const res = appraiseRelic(state, data, uid, Math.random,choice);
      if (res.gem) setGem(res.gem.mood, res.gem.text);
      if (res.ok) {
        const items = [];
        let isRare = res.rewardType === 'relic_box';
        if (res.itemKind === 'gear') {
          const gdb = data.gearsById?.[res.itemId];
          if (gdb) {
            items.push({ type: 'gear', name: gdb.name, rarity: gdb.rarity, desc: [res.gearInfo, gdb.passive].filter(Boolean).join(' · ') });
            if (['희귀', '영웅', '전설', '신화'].includes(gdb.rarity)) isRare = true;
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
      }
    }
    if (action === 'dismantle-gear') {
      const uid = target.dataset.gearUid;
      const runDismantle = () => {
        const res = dismantleGear(state, data, uid);
        if (res.gem) setGem(res.gem.mood, res.gem.text);
        if (res.ok) {
          delete stabilizerChoices[uid];
          showRewardPopup({
            source: 'event',
            mode: 'toast',
            title: '장비 분해 완료',
            items: [
              { type: 'gold', amount: res.gold },
              { type: 'shards', amount: res.shards },
              { type: 'item', name: '강화석 · 분해금속 각', amount: 1 },
              ...(res.affixDust ? [{type:'item',name:'수식어 가루',amount:res.affixDust}] : []),
            ],
          });
        }
        clampVitals(state, data);
        persist();
        render();
      };
      const gear = state.inventoryGear.find((g) => g.uid === uid);
      const db = gear ? data.gearsById?.[gear.id] : null;
      const isEquipped = !!ownerOf(state,uid);
      const presetReference = inPreset(state,uid);
      if (!state.inDungeon && gear && !isEquipped && (gear.enhance > 0 || db?.rarity === '신화' || presetReference || gear.inscription || gear.affixes || gear.quality === 120)) {
        const tags = [];
        if (presetReference) tags.push('프리셋에 사용 중');
        if (gear.inscription || gear.affixes) tags.push('수식어 가공');
        if (gear.quality === 120) tags.push('품질 120');
        if ((gear.enhance || 0) > 0) tags.push(`+${gear.enhance} 조율`);
        if (db?.rarity === '신화') tags.push('신화 등급');
        modal.open(
          '⚠️ 귀중한 장비 분해 확인',
          `[${db?.name || gear.id}] (${tags.join(' · ')})을(를) 정말 분해할까?\n조율 비용은 환급되지 않고 장착 각인만 보관함으로 반환돼.`,
          [
            { label: '분해한다', cls: 'btn-danger', onSelect: runDismantle },
            { label: '취소', onSelect: () => {} },
          ]
        );
        return;
      }
      runDismantle();
      return;
    }

    // System / Save actions
    if (action === 'copy-save') {
      const area = document.getElementById('save-code');
      if (!area) return;
      const manual = () => {
        area.focus();
        area.select();
        setGem('annoyed', '자동 복사가 막혔어. 선택된 코드를 직접 복사해서 보관해 줘!');
      };
      if (navigator.clipboard?.writeText) {
        navigator.clipboard.writeText(area.value).then(
          () => setGem('happy', '세이브 백업 코드 복사 완료♡ 안전한 데 잘 챙겨 둬~'), manual
        );
      } else manual();
      return;
    }
    if (action === 'import-save') {
      const area = document.getElementById('save-code');
      try {
        cancelWalk();
        const imported=saveManager.decode(area?.value || '');
        if (!globalThis.confirm('Lv.'+imported.party[0].lv+' · '+imported.currentFloor+' 저장을 불러올까요?')) return;
        globalThis.localStorage?.setItem('gemchan_before_import',saveManager.encode(state));
        state=townState(imported,data);
        combatCtx = null;
        resetCombatUi();
        persist();
        setGem('happy', '세이브 복구 완료! 자, 이어서 미궁 털어 보자~');
        restoreExploration();
      } catch {
        setGem('annoyed', '어라? 그 코드 깨진 것 같은데? 제대로 복사한 거 맞아?');
      }
      return;
    }
    if (action === 'run-sim') {
      if (simJob) simJob = null;
      else {
        simJob = { iterator: balanceSimulationSteps(data), progress: 0 };
        setTimeout(simulateChunk, 0, simJob);
      }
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
            state = townState(createInitialState(data),data);
            for (const key of Object.keys(stabilizerChoices)) delete stabilizerChoices[key];
            combatCtx = null;
            resetCombatUi();
            persist();
            setGem(
              'smug',
              pickDialogue(data, 'explore_enter', {
                fallback: '새 구조의 B1F~B10F + EX 미궁으로 새 출발! 도시에서 정비하고 원하는 층으로 출정해 보자♡',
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
    const stab = ev.target.closest('[data-action="toggle-stabilizer"]');
    if (!stab) return;
    stabilizerChoices[stab.dataset.gearUid] = Boolean(stab.checked);
    render();
  });

  document.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Escape') return;
    if (!combatCtx) {
      const picker = mainEl.querySelector('.list-picker[open]');
      if (picker) {
        picker.open = false;
        picker.querySelector('summary').focus();
      }
      return;
    }
    if (combatUi.openPanel) {
      closeCombatPanel({ restoreFocus: true });
    } else {
      document.querySelector('.gem-strip')?.classList.remove('is-open');
    }
  });

  setGem(
    'smug',
    pickDialogue(data, 'explore_enter', {
      fallback: '장착한 장비를 눌러 봐! 능력치를 확인하고 바로 공방에서 강화할 수 있어♡',
    })
  );
  restoreExploration();
}

boot();
