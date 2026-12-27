/**
 * App shell: loads the data and the save, keeps the one game state, draws the open screen and hands every tap to the
 * action table. Rules live in src/engine, screens in src/ui/render*.js, taps in src/ui/*Actions.js.
 */

import { loadGameData, pickDialogue } from './engine/dataLoader.js';
import { returnFromRun } from './engine/nodeRun.js';
import { createSaveManager } from './engine/save.js';
import { balanceSimulationSteps } from './engine/simulator.js';
import { createInitialState } from './engine/state.js';
import { openGuide } from './ui/guide.js';
import { createModalController } from './ui/modal.js';
import { createPanelActions } from './ui/panelActions.js';
import { persistPanels, townState } from './ui/partyBridge.js';
import { renderBattleView } from './ui/renderBattle.js';
import { renderDungeonView } from './ui/renderDungeon.js';
import { renderDialogueLogHtml, say, updateHeaderView } from './ui/renderHeader.js';
import { renderInventoryView } from './ui/renderInventory.js';
import { renderStatsView } from './ui/renderStats.js';
import { renderSystemView } from './ui/renderSystem.js';
import { renderTownView } from './ui/renderTown.js';
import { createRunActions } from './ui/runActions.js';

const DEFAULT_SUBS = { workshop: 'enhance', appraiser: 'appraise', library: 'loadout', shop: 'potions' };
const SUB_FIELDS = { workshop: 'workshopSubView', appraiser: 'appraiserSubView', library: 'librarySubView', shop: 'shopSubView' };

/** Stops the boot with a readable message instead of an empty screen. */
function showFatal(mainEl, title, text, backup = null) {
  mainEl.innerHTML = '<div class="page"><section class="card"><b class="card-title"></b><p class="card-text"></p></section></div>';
  mainEl.querySelector('b').textContent = title;
  mainEl.querySelector('p').textContent = text;
  if (backup === null) return;
  const field = document.createElement('textarea');
  field.className = 'save-area mono';
  field.value = backup;
  field.setAttribute('aria-label', '손상된 세이브 원본');
  mainEl.querySelector('section').appendChild(field);
}

/** Identifies a button across a redraw, so keyboard focus can go back to it. */
function focusKey(el) {
  if (!el?.dataset?.action) return null;
  return JSON.stringify({ ...el.dataset, rev: undefined, expectedLevel: undefined });
}

async function boot() {
  const appEl = document.getElementById('app');
  const mainEl = document.getElementById('main-view');
  const modal = createModalController();

  let data;
  try {
    data = await loadGameData();
  } catch (err) {
    showFatal(mainEl, '데이터 로드 오류', err.message);
    return;
  }

  const saveManager = createSaveManager({ data });
  const loaded = saveManager.load();
  if (loaded.source === 'error') {
    showFatal(mainEl, '저장 복구 필요', `${loaded.error} · 아래 원본을 복사해 보관한 뒤 새로 고쳐 줘.`, loaded.backup || '');
    return;
  }

  let state = townState(loaded.state || createInitialState(data), data, loaded.ok);
  let practice = null;
  let simReport = null;
  let simJob = null;
  let drawnScreen = '';

  const app = {
    data,
    modal,
    say,
    /** Screen-only choices. They are lost on reload, and nothing in them changes a rule. */
    ui: { battle: { chant: false, skill: null }, run: { wholeMap: false, result: null }, log: [] },
    stabilizerChoices: {},
    get state() { return state; },
    get practice() { return practice; },
    /** What is being played: the save, or the copy that a practice battle uses up. */
    get session() { return practice ?? state; },
    render,
    commit,
    scrollTop,
    openView,
    setSubView,
    enterTown,
    enterRun() {
      app.ui.run = { wholeMap: false, result: null };
      state.sortieContracts = [];
      state.view = state.tab = 'dungeon';
    },
    leaveRun,
    beginPractice(session) {
      practice = session;
      runActions.openBattle('모의전 · 소지품은 복사본이야. 언제든 종료해도 돼.');
    },
    endPractice() { practice = null; },
    checkEnding() { if (state.pendingEndingModal) openEnding(); },
  };

  const { battleActions, runActions: mapActions, ...runActions } = createRunActions(app);
  const systemActions = {
    guide: () => openGuide(modal),
    glossary: () => modal.open('전투 용어', Object.entries(data.glossary).map(([name, desc]) => `【${name}】 ${desc}`).join('\n\n'), [{ label: '닫기' }]),
    'open-ending': openEnding,
    'copy-save': copySave,
    'import-save': importSave,
    'run-sim': () => {
      simJob = simJob ? null : { iterator: balanceSimulationSteps(data), progress: 0 };
      if (simJob) setTimeout(simulateChunk, 0, simJob);
      render();
    },
    'reset-save': () => modal.open('세이브 초기화', '정말 현재 진행도를 전부 지우고 Lv.1 처음부터 시작할 거야?', [
      { label: '초기화한다', cls: 'btn-danger', onSelect: resetSave },
      { label: '취소' },
    ]),
  };
  const panelActions = { ...createPanelActions(app), ...mapActions, ...systemActions };

  /* ---------- Save and draw ---------- */

  function commit() {
    const saved = saveManager.save(state);
    persistPanels(state);
    if (!saved.ok) say('system', `저장 안 됨 · ${saved.error}`);
    render();
  }

  function scrollTop() {
    mainEl.scrollTop = 0;
  }

  function render() {
    if (state.view !== 'system') simJob = null;
    const { session, ui } = app;
    const inCombat = Boolean(session.run?.battle);
    const focused = mainEl.contains(document.activeElement) ? focusKey(document.activeElement) : null;

    appEl.classList.toggle('in-combat', inCombat);
    updateHeaderView(state, session, inCombat);
    if (inCombat) renderBattleView(mainEl, session, data, ui.battle);
    else if (state.view === 'dungeon') renderDungeonView(mainEl, state, data, ui.run);
    else if (state.view === 'inventory') renderInventoryView(mainEl, state, data);
    else if (state.view === 'stats') renderStatsView(mainEl, state, data);
    else if (state.view === 'town') renderTownView(mainEl, state, data, { stabilizerChoices: app.stabilizerChoices });
    else renderSystemView(mainEl, state, saveManager, simReport, simJob?.progress ?? null);

    // Entering or leaving a battle is a new screen, not a redraw of the old one
    const screen = inCombat ? 'battle' : state.view;
    if (screen !== drawnScreen) scrollTop();
    drawnScreen = screen;
    if (focused) [...mainEl.querySelectorAll('[data-action]')].find((el) => focusKey(el) === focused)?.focus({ preventScroll: true });
  }

  /* ---------- Moving between screens ---------- */

  function setSubView(facility, sub) {
    if (SUB_FIELDS[facility]) state[SUB_FIELDS[facility]] = sub || DEFAULT_SUBS[facility];
  }

  function enterTown({ facility = 'hub', sub, slot, gearUid } = {}) {
    state.view = state.tab = 'town';
    state.townFacility = facility;
    setSubView(facility, sub);
    Object.assign(state, { selectedLibrarySkillId: null, librarySkillDetail: false, selectedWorkshopEngUid: null });
    if (facility !== 'workshop') return;
    state.workshopSlotFilter = slot || 'all';
    if (gearUid) state.selectedWorkshopGearUid = gearUid;
  }

  function openView(view, options = {}) {
    if (app.session.run?.battle) {
      say('gemchan', '잠깐! 지금 전투 중이거든? 빠지려면 도주 버튼을 눌러!');
      return;
    }
    if (view === 'town' && state.run) {
      leaveRun(options);
      return;
    }
    state.inspectTab = 'summary';
    if (view === 'town') enterTown(options);
    else state.view = state.tab = view;
    commit();
    scrollTop();
  }

  /** Going home keeps everything that was found, but the map of this run is gone. So it is asked once. */
  function leaveRun(options = {}) {
    if (state.run.pending) {
      say('system', '지금 벌어진 일부터 정해야 해.');
      return;
    }
    modal.open('도시로 귀환', '귀환하면 이번 출정의 지도가 사라져. 얻은 보상과 도감의 최고 탐사율은 그대로 남아.', [
      {
        label: '귀환한다',
        cls: 'btn-primary',
        onSelect: () => {
          if (!returnFromRun(state, data).ok) return;
          enterTown(options);
          say('gemchan', '무사 귀환! 주운 건 전부 챙겼으니까 정비부터 하자~');
          commit();
          scrollTop();
        },
      },
      { label: '계속 탐험한다' },
    ]);
  }

  function openEnding() {
    state.pendingEndingModal = false;
    commit();
    const kills = Object.values(state.codex?.seenMobs || {}).filter((m) => m.kills > 0).length;
    modal.open('디버그 완료 · 미궁도시 엔딩', [
      '축하해! 젬쨩과 지피쨩이 지하 10층 [근원 술식 코어 디버그 제로]를 완벽하게 고쳤어♡',
      `도달 레벨 ${state.party.map((m) => `Lv.${m.lv}`).join(' · ')}\n연승 ${state.winStreak}연전\n몬스터 토벌 ${kills}/${data.allMonsters.length}종\nEX 영원회랑 최고 심도 ${state.exMaxDepth || 1}`,
      '이제 EX 영원회랑에서 더 깊은 심도와 전설·신화 장비에 도전해 봐!',
    ].join('\n\n'), [
      { label: 'EX 영원회랑 출정 준비', cls: 'btn-gold', onSelect: () => { state.sortieFloorId = 'EX'; openView(state.run ? 'town' : 'dungeon'); } },
      { label: '계속하기' },
    ]);
  }

  /* ---------- System screen ---------- */

  function simulateChunk(job) {
    if (job !== simJob || state.view !== 'system') return;
    const start = performance.now();
    do {
      const step = job.iterator.next();
      if (step.done) {
        simReport = step.value;
        simJob = null;
        say('gemchan', `1,000판 검증 완료! 수치 이상 ${simReport.anomalies}건이야.`);
        render();
        return;
      }
      job.progress = step.value;
    } while (performance.now() - start < 24);
    document.getElementById('btn-run-sim').textContent = `${job.progress}/1000 · 중지`;
    setTimeout(simulateChunk, 8, job);
  }

  function copySave() {
    const area = document.getElementById('save-code');
    const manual = () => {
      area.focus();
      area.select();
      say('system', '자동 복사가 막혔어. 선택된 코드를 직접 복사해 줘.');
    };
    if (!navigator.clipboard?.writeText) manual();
    else navigator.clipboard.writeText(area.value).then(() => say('gemchan', '세이브 백업 코드 복사 완료♡ 안전한 데 잘 챙겨 둬~'), manual);
  }

  /** A new state replaces the old one: nothing that was picked on the old screens may survive it. */
  function replaceState(next) {
    state = next;
    practice = null;
    for (const key of Object.keys(app.stabilizerChoices)) delete app.stabilizerChoices[key];
    app.ui.run = { wholeMap: false, result: null };
    app.ui.log = [];
    runActions.resetBattleUi();
  }

  function importSave() {
    let imported;
    try {
      imported = saveManager.decode(document.getElementById('save-code').value);
    } catch {
      say('gemchan', '어라? 그 코드 깨진 것 같은데? 제대로 복사한 거 맞아?');
      return;
    }
    modal.open('세이브 불러오기', `Lv.${imported.party[0].lv} · ${imported.currentFloor} 저장으로 바꿀까? 지금 진행도는 이 기기에 한 번 백업해 둘게.`, [
      {
        label: '불러온다',
        cls: 'btn-primary',
        onSelect: () => {
          try {
            globalThis.localStorage?.setItem('gemchan_before_import', saveManager.encode(state));
          } catch { /* storage may be blocked; the import itself still works */ }
          replaceState(townState(imported, data));
          say('gemchan', '세이브 복구 완료! 자, 이어서 미궁 털어 보자~');
          commit();
          app.checkEnding();
        },
      },
      { label: '취소' },
    ]);
  }

  function resetSave() {
    saveManager.clear();
    replaceState(townState(createInitialState(data), data));
    say('gemchan', pickDialogue(data, 'explore_enter'));
    commit();
  }

  /* ---------- Taps ---------- */

  function handleTap(ev) {
    const el = ev.target.closest('[data-action]');
    if (!el || el.disabled) return;
    const actions = app.session.run?.battle ? battleActions : panelActions;
    actions[el.dataset.action]?.(el.dataset, el);
  }

  mainEl.addEventListener('click', (ev) => {
    if (!ev.target.closest('.list-picker')) mainEl.querySelectorAll('.list-picker[open]').forEach((el) => { el.open = false; });
    handleTap(ev);
  });
  mainEl.addEventListener('change', (ev) => {
    const box = ev.target.closest('[data-action="toggle-stabilizer"]');
    if (!box) return;
    app.stabilizerChoices[box.dataset.gearUid] = box.checked;
    render();
  });
  document.getElementById('topbar').addEventListener('click', handleTap);
  document.getElementById('modal-body').addEventListener('click', handleTap);
  document.getElementById('dialogue-strip').addEventListener('click', () => modal.open('대사 기록', { html: renderDialogueLogHtml() }));
  document.getElementById('bottom-nav').addEventListener('click', (ev) => {
    const { view } = ev.target.closest('[data-view]')?.dataset ?? {};
    if (view === 'workshop') openView('town', { facility: 'workshop' });
    else if (view) openView(view);
  });
  document.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Escape') return;
    if (modal.isOpen()) {
      modal.dismiss();
      return;
    }
    const picker = mainEl.querySelector('.list-picker[open]');
    if (picker) {
      picker.open = false;
      picker.querySelector('summary').focus();
    } else if (app.ui.battle.skill) battleActions['battle-cancel']();
  });

  say('gemchan', pickDialogue(data, 'explore_enter'));
  if (state.run?.battle) runActions.openBattle('이어서 싸운다');
  render();
  app.checkEnding();
}

boot();
