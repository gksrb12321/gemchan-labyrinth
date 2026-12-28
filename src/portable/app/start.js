import { pickDialogue } from '../../engine/dataLoader.js';
import { balanceSimulationSteps } from '../../engine/simulator.js';
import { createInitialState, createSaveManager, loadGameData, returnFromRun } from '../../engine/stage10.js';
import { renderHeader } from '../components/header.js';
import { createModal } from '../components/modal.js';
import { mountCombat } from '../screens/combat.js';
import { openGuide } from '../screens/guide.js';
import { renderInventory } from '../screens/inventory.js';
import { orderWarning } from '../screens/orders.js';
import { renderDungeon } from '../screens/sortie.js';
import { renderStats } from '../screens/stats.js';
import { renderSystem } from '../screens/system.js';
import { renderTown } from '../screens/town.js';
import { dialogueLog, say } from './dialogue.js';
import { expeditionActions } from './expedition.js';
import { facilityActions } from './facilities.js';
import { persistPanels, restorePanels } from './preferences.js';

const DEFAULT_TABS = {
  workshop: 'enhance',
  appraiser: 'appraise',
  library: 'loadout',
  shop: 'potions',
};

const TAB_FIELDS = {
  workshop: 'workshopSubView',
  appraiser: 'appraiserSubView',
  library: 'librarySubView',
  shop: 'shopSubView',
};

function showError(root, title, message, backup = null) {
  root.innerHTML =
    '<div class="page"><section class="card"><b class="card-title"></b><p class="card-text"></p></section></div>';
  root.querySelector('b').textContent = title;
  root.querySelector('p').textContent = message;
  if (backup === null) {
    return;
  }
  const textarea = document.createElement('textarea');
  textarea.className = 'save-area mono';
  textarea.value = backup;
  textarea.setAttribute('aria-label', '손상된 세이브 원본');
  root.querySelector('section').appendChild(textarea);
}

function focusKey(element) {
  return element?.dataset?.action
    ? JSON.stringify({
        ...element.dataset,
        rev: undefined,
        expectedLevel: undefined,
      })
    : null;
}

export async function startApp() {
  const container = document.getElementById('app');
  const main = document.getElementById('main-view');
  const modal = createModal();
  let data;
  try {
    data = await loadGameData();
  } catch (error) {
    showError(main, '데이터 로드 오류', error.message);
    return;
  }
  const saveManager = createSaveManager({
    data,
  });
  const loaded = saveManager.load();
  if (loaded.source === 'error') {
    showError(
      main,
      '저장 복구 필요',
      `${loaded.error} · 아래 원본을 복사해 보관한 뒤 새로 고쳐 줘.`,
      loaded.backup || ''
    );
    return;
  }
  let state = restorePanels(loaded.state || createInitialState(data), data, loaded.ok);
  let practice = null;
  let report = null;
  let simulation = null;
  let lastView = '';
  const app = {
    data,
    modal,
    say,
    ui: {
      battle: {
        chant: false,
        skill: null,
      },
      run: {
        wholeMap: false,
        result: null,
      },
      log: [],
    },
    stabilizerChoices: {},
    get state() {
      return state;
    },
    get practice() {
      return practice;
    },
    get session() {
      return practice ?? state;
    },
    render,
    commit,
    scrollTop,
    openView,
    setSubView,
    enterTown,
    enterRun() {
      app.ui.run = {
        wholeMap: false,
        result: null,
      };
      state.sortieContracts = [];
      state.view = state.tab = 'dungeon';
    },
    leaveRun,
    beginPractice(session) {
      practice = session;
      combat.openBattle('모의전 · 소지품은 복사본이야. 언제든 종료해도 돼.');
    },
    endPractice() {
      practice = null;
    },
    checkEnding() {
      if (state.pendingEndingModal) {
        showEnding();
      }
    },
  };
  const { battleActions, runActions, ...combat } = expeditionActions(app);
  const systemActions = {
    guide: () => openGuide(modal),
    glossary: () =>
      modal.open(
        '전투 용어',
        Object.entries(data.glossary)
          .map(([term, definition]) => `【${term}】 ${definition}`)
          .join('\n\n'),
        [
          {
            label: '닫기',
          },
        ]
      ),
    'open-ending': showEnding,
    'copy-save': copySave,
    'import-save': importSave,
    'run-sim': () => {
      simulation = simulation
        ? null
        : {
            iterator: balanceSimulationSteps(data),
            progress: 0,
          };
      if (simulation) {
        setTimeout(stepSimulation, 0, simulation);
      }
      render();
    },
    'reset-save': () =>
      modal.open('세이브 초기화', '정말 현재 진행도를 전부 지우고 Lv.1 처음부터 시작할 거야?', [
        {
          label: '초기화한다',
          cls: 'btn-danger',
          onSelect: resetSave,
        },
        {
          label: '취소',
        },
      ]),
  };
  const actions = {
    ...facilityActions(app),
    ...runActions,
    ...systemActions,
  };

  function commit() {
    const result = saveManager.save(state);
    persistPanels(state);
    if (!result.ok) {
      say('system', `저장 안 됨 · ${result.error}`);
    }
    render();
  }

  function scrollTop() {
    main.scrollTop = 0;
  }

  function render() {
    if (state.view !== 'system') {
      simulation = null;
    }
    const { session, ui } = app;
    const inBattle = !!session.run?.battle;
    const focusedControlKey = main.contains(document.activeElement)
      ? focusKey(document.activeElement)
      : null;
    container.classList.toggle('in-combat', inBattle);
    renderHeader(state, session, inBattle);
    if (inBattle) {
      mountCombat(main, session, data, ui.battle);
    } else if (state.view === 'dungeon') {
      renderDungeon(main, state, data, ui.run);
    } else if (state.view === 'inventory') {
      renderInventory(main, state, data);
    } else if (state.view === 'stats') {
      renderStats(main, state, data);
    } else if (state.view === 'town') {
      renderTown(main, state, data, {
        stabilizerChoices: app.stabilizerChoices,
      });
    } else {
      renderSystem(main, state, saveManager, report, simulation?.progress ?? null);
    }
    const view = inBattle ? 'battle' : state.view;
    if (view !== lastView) {
      scrollTop();
    }
    lastView = view;
    if (focusedControlKey) {
      [...main.querySelectorAll('[data-action]')]
        .find(element => focusKey(element) === focusedControlKey)
        ?.focus({
          preventScroll: true,
        });
    }
  }

  function setSubView(facility, sub) {
    if (TAB_FIELDS[facility]) {
      state[TAB_FIELDS[facility]] = sub || DEFAULT_TABS[facility];
    }
  }

  function enterTown({ facility = 'hub', sub, slot, gearUid } = {}) {
    state.view = state.tab = 'town';
    state.townFacility = facility;
    setSubView(facility, sub);
    Object.assign(state, {
      selectedLibrarySkillId: null,
      librarySkillDetail: false,
      selectedWorkshopEngUid: null,
    });
    if (facility === 'workshop') {
      state.workshopSlotFilter = slot || 'all';
      if (gearUid) {
        state.selectedWorkshopGearUid = gearUid;
      }
    }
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
    if (view === 'town') {
      enterTown(options);
    } else {
      state.view = state.tab = view;
    }
    commit();
    scrollTop();
  }

  function leaveRun(options = {}) {
    if (state.run.pending) {
      say('system', '지금 벌어진 일부터 정해야 해.');
      return;
    }
    modal.open(
      '도시로 귀환',
      '귀환하면 지도가 사라져. 받은 보상과 최고 탐사율은 남아.' + orderWarning(state, true),
      [
        {
          label: '귀환한다',
          cls: 'btn-primary',
          onSelect: () => {
            if (returnFromRun(state, data).ok) {
              enterTown(options);
              say('gemchan', '무사 귀환! 주운 건 전부 챙겼으니까 정비부터 하자~');
              commit();
              scrollTop();
            }
          },
        },
        {
          label: '계속 탐험한다',
        },
      ]
    );
  }

  function showEnding() {
    state.pendingEndingModal = false;
    commit();
    const defeated = Object.values(state.codex?.seenMobs || {}).filter(record => record.kills > 0).length;
    modal.open(
      '디버그 완료 · 미궁도시 엔딩',
      [
        '축하해! 젬쨩과 지피쨩이 지하 10층 [근원 술식 코어 디버그 제로]를 완벽하게 고쳤어♡',
        `도달 레벨 ${state.party.map(hero => `Lv.${hero.lv}`).join(' · ')}
연승 ${state.winStreak}연전
몬스터 토벌 ${defeated}/${data.allMonsters.length}종
EX 영원회랑 최고 심도 ${state.exMaxDepth || 1}`,
        '이제 EX 영원회랑에서 더 깊은 심도와 전설·신화 장비에 도전해 봐!',
      ].join('\n\n'),
      [
        {
          label: 'EX 영원회랑 출정 준비',
          cls: 'btn-gold',
          onSelect: () => {
            state.sortieFloorId = 'EX';
            openView(state.run ? 'town' : 'dungeon');
          },
        },
        {
          label: '계속하기',
        },
      ]
    );
  }

  function stepSimulation(job) {
    if (job !== simulation || state.view !== 'system') {
      return;
    }
    const startedAt = performance.now();
    do {
      const step = job.iterator.next();
      if (step.done) {
        report = step.value;
        simulation = null;
        say('gemchan', `1,000판 검증 완료! 수치 이상 ${report.anomalies}건이야.`);
        render();
        return;
      }
      job.progress = step.value;
    } while (performance.now() - startedAt < 24);
    document.getElementById('btn-run-sim').textContent = `${job.progress}/1000 · 중지`;
    setTimeout(stepSimulation, 8, job);
  }

  function copySave() {
    const input = document.getElementById('save-code');
    const fallback = () => {
      input.focus();
      input.select();
      say('system', '자동 복사가 막혔어. 선택된 코드를 직접 복사해 줘.');
    };
    if (navigator.clipboard?.writeText) {
      navigator.clipboard
        .writeText(input.value)
        .then(() => say('gemchan', '세이브 백업 코드 복사 완료♡ 안전한 데 잘 챙겨 둬~'), fallback);
    } else {
      fallback();
    }
  }

  function replaceState(nextState) {
    state = nextState;
    practice = null;
    for (const uid of Object.keys(app.stabilizerChoices)) {
      delete app.stabilizerChoices[uid];
    }
    app.ui.run = {
      wholeMap: false,
      result: null,
    };
    app.ui.log = [];
    combat.resetBattleUi();
  }

  function importSave() {
    let decoded;
    try {
      decoded = saveManager.decode(document.getElementById('save-code').value);
    } catch {
      say('gemchan', '어라? 그 코드 깨진 것 같은데? 제대로 복사한 거 맞아?');
      return;
    }
    modal.open(
      '세이브 불러오기',
      `Lv.${decoded.party[0].lv} · ${decoded.currentFloor} 저장으로 바꿀까? 지금 진행도는 이 기기에 한 번 백업해 둘게.`,
      [
        {
          label: '불러온다',
          cls: 'btn-primary',
          onSelect: () => {
            try {
              globalThis.localStorage?.setItem('gemchan_before_import', saveManager.encode(state));
            } catch {}
            replaceState(restorePanels(decoded, data));
            say('gemchan', '세이브 복구 완료! 자, 이어서 미궁 털어 보자~');
            commit();
            app.checkEnding();
          },
        },
        {
          label: '취소',
        },
      ]
    );
  }

  function resetSave() {
    saveManager.clear();
    replaceState(restorePanels(createInitialState(data), data));
    say('gemchan', pickDialogue(data, 'explore_enter'));
    commit();
  }

  function dispatch(event) {
    const target = event.target.closest('[data-action]');
    if (!target || target.disabled) {
      return;
    }
    (app.session.run?.battle ? battleActions : actions)[target.dataset.action]?.(target.dataset, target);
  }
  main.addEventListener('click', event => {
    if (!event.target.closest('.list-picker')) {
      main.querySelectorAll('.list-picker[open]').forEach(picker => {
        picker.open = false;
      });
    }
    dispatch(event);
  });
  main.addEventListener('change', event => {
    const checkbox = event.target.closest('[data-action="toggle-stabilizer"]');
    if (checkbox) {
      app.stabilizerChoices[checkbox.dataset.gearUid] = checkbox.checked;
      render();
    }
  });
  document.getElementById('topbar').addEventListener('click', dispatch);
  document.getElementById('modal-body').addEventListener('click', dispatch);
  document.getElementById('dialogue-strip').addEventListener('click', () =>
    modal.open('대사 기록', {
      html: dialogueLog(),
    })
  );
  document.getElementById('bottom-nav').addEventListener('click', event => {
    const { view } = event.target.closest('[data-view]')?.dataset ?? {};
    if (view === 'workshop') {
      openView('town', {
        facility: 'workshop',
      });
    } else if (view) {
      openView(view);
    }
  });
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape') {
      return;
    }
    if (modal.isOpen()) {
      modal.dismiss();
      return;
    }
    const picker = main.querySelector('.list-picker[open]');
    if (picker) {
      picker.open = false;
      picker.querySelector('summary').focus();
    } else if (app.ui.battle.skill) {
      battleActions['battle-cancel']();
    }
  });
  say('gemchan', pickDialogue(data, 'explore_enter'));
  if (state.run?.battle) {
    combat.openBattle('이어서 싸운다');
  }
  render();
  app.checkEnding();
}
