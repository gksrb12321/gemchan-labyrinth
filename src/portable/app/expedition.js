import { pickDialogue } from '../../engine/dataLoader.js';
import { protectRelic, protectionLimit } from '../../engine/expeditionRisk.js';
import {
  applyAction,
  backpack,
  cancelConfirmation,
  chooseOption,
  commandFor,
  getEffectiveStats,
  getLibrarySnapshot,
  jobStatus,
  move,
  quoteChoice,
  startRun,
} from '../../engine/stage10.js';
import { previewAction } from '../api/combat.js';
import { heroName } from '../api/heroes.js';
import { gainedItems, rewardSnapshot } from '../api/rewards.js';
import { runChanges, runSnapshot } from '../api/run.js';
import { playHitFx, vitalsSnapshot } from '../components/hitFx.js';
import { showLevelUp, showRewards } from '../components/rewards.js';
import {
  actionLog,
  allyTargets,
  battleItems,
  battleLog,
  blockedReason,
  castOptions,
  details,
  initiativeDetails,
  snapshot,
} from '../screens/combat.js';
import { chestOptions, choiceError } from '../screens/map.js';
import { orderMenu, orderWarning } from '../screens/orders.js';

const LOG_LIMIT = 80;

const LOW_HP_RATIO = 0.3;

export function expeditionActions(app) {
  const { data, modal, ui, say } = app;

  function resetBattleUi() {
    ui.battle = {
      chant: false,
      skill: null,
    };
  }

  function appendLog(entries) {
    ui.log.push(...entries);
    if (ui.log.length > LOG_LIMIT) {
      ui.log.splice(0, ui.log.length - LOG_LIMIT);
    }
  }

  function openBattle(intro = '') {
    const { battle } = app.session.run;
    resetBattleUi();
    ui.log = [];
    appendLog([
      ...(intro
        ? [
            {
              tone: 'sys',
              text: intro,
            },
          ]
        : []),
      {
        tone: 'sys',
        text: `${battle.enemy.name} 등장`,
      },
      ...battle.log.map(message => ({
        tone: 'sys',
        text: String(message),
      })),
    ]);
    const dialogueKey =
      {
        elite: 'combat_start_elite',
        boss: 'combat_start_boss',
        final: 'combat_start_boss',
      }[battle.enemy.tier] || 'combat_start_normal';
    say(
      'gemchan',
      pickDialogue(data, `${dialogueKey}_${app.session.currentFloor}`) ||
        pickDialogue(data, dialogueKey) ||
        intro
    );
  }

  function captureRun() {
    const { state } = app;
    return {
      unpaid: !!orderWarning(state),
      supplies: runSnapshot(state),
      finds: rewardSnapshot(state),
      decode: getLibrarySnapshot(state, data).visibleDecode.map(skill => skill.id),
      floor: state.currentFloor,
    };
  }

  function showLevelUps(before) {
    const { state } = app;
    for (const hero of state.party) {
      const previousLevel = before.supplies.party[hero.id].lv;
      if (hero.lv <= previousLevel) {
        continue;
      }
      const growth = data.heroes[hero.id].levelGrowth;
      const gains = Object.fromEntries(
        Object.entries(growth).map(([stat, amount]) => [stat, amount * (hero.lv - previousLevel)])
      );
      const newSkills =
        hero.id === 'gemchan'
          ? getLibrarySnapshot(state, data)
              .visibleDecode.filter(skill => !before.decode.includes(skill.id))
              .map(skill => skill.name)
          : [];
      showLevelUp({
        name: heroName(hero.id),
        fromLv: previousLevel,
        toLv: hero.lv,
        stats: gains,
        newSkills,
        gemLine:
          hero.id === 'gemchan'
            ? pickDialogue(data, 'level_up')
            : '방패가 가벼워졌어. 다음엔 더 오래 버틸 수 있어.',
      });
    }
  }

  function finishBattle(result, before) {
    const { state } = app;
    const changes = runChanges(before.supplies, state, data);
    resetBattleUi();
    if (result.outcome === 'win') {
      const cleared = state.run?.phase === 'floorClear';
      const chestText = result.chest?.length ? `상자 · ${result.chest.join(' · ')}` : '';
      const experience = result.loot ? [`경험치 각자 +${result.loot.expEach}`] : [];
      ui.run.result = {
        title: cleared ? `${before.floor} 수문장 격파` : '전투 승리',
        text: [result.text, chestText].filter(Boolean).join(' '),
        gains: [...experience, ...changes],
      };
      const lowestHpRatio = Math.min(
        ...state.party.map(hero => hero.hp / getEffectiveStats(state, data, hero.id).maxHp)
      );
      say('gemchan', pickDialogue(data, lowestHpRatio <= 0.4 ? 'win_close' : 'win_easy'));
      app.commit();
      const rewards = gainedItems(before.finds, state, data);
      if (rewards.length > 0) {
        showRewards({
          source: 'combat',
          items: rewards,
        });
      }
      showLevelUps(before);
      app.checkEnding();
      return;
    }
    app.enterTown();
    const losses = changes.filter(change => !/ (HP|MP) |Lv\./.test(change));
    if (before.unpaid) {
      losses.push('미수령 의뢰 보상');
    }
    if (result.outcome === 'flee') {
      say('gemchan', pickDialogue(data, 'flee'));
      app.commit();
      modal.open(
        '도주 · 도시 귀환',
        losses.length ? `잃은 것 · ${losses.join(', ')}` : '잃어버린 건 없어.',
        [
          {
            label: '확인',
          },
        ]
      );
      return;
    }
    say('gemchan', pickDialogue(data, 'defeat'));
    app.commit();
    modal.open(
      '패배 · 도시로 후송',
      `두 사람 모두 쓰러졌어. HP와 MP는 25%로 돌아왔어.
${losses.length ? `잃은 것 · ${losses.join(', ')}` : '이번에는 잃은 게 없어.'}`,
      [
        {
          label: '정비하러 간다',
          cls: 'btn-primary',
        },
      ]
    );
  }

  function executeCommand(command, label) {
    const session = app.session;
    const before = snapshot(session);
    const hpBefore = vitalsSnapshot(session);
    const runBefore = app.practice ? null : captureRun();
    const forecast = previewAction(session, data, command);
    const result = applyAction(session, data, command);
    if (!result.ok) {
      if (result.reason === 'confirm_chant') {
        confirmChant(command, label, result.confirmKey);
      } else {
        say('system', blockedReason(result.reason));
        app.render();
      }
      return;
    }
    resetBattleUi();
    if (result.outcome) {
      if (app.practice) {
        app.endPractice();
        say(
          'system',
          {
            win: '모의전 승리! 소지품과 기록은 그대로야.',
            loss: '모의전 패배. 진짜였으면 큰일 날 뻔했네.',
          }[result.outcome] || '모의전을 끝냈어.'
        );
        app.commit();
      } else {
        finishBattle(result, runBefore);
      }
      return;
    }
    const { battle } = session.run;
    const after = snapshot(session);
    const entries = actionLog(
      before,
      after,
      label,
      forecast,
      battle.log.slice(before.logLength).map(String)
    );
    appendLog(entries);
    say('system', (entries.findLast(entry => entry.text.startsWith(before.enemy)) || entries[0]).text);
    app.commit();
    playHitFx(hpBefore, vitalsSnapshot(session));
    const hurt = session.party.find(
      hero =>
        hero.hp > 0 &&
        hero.hp < before.party[hero.id].hp &&
        hero.hp / getEffectiveStats(session, data, hero.id).maxHp <= LOW_HP_RATIO
    );
    if (hurt?.id === 'gemchan') {
      say('gemchan', pickDialogue(data, 'low_hp'));
    } else if (hurt) {
      say('gptchan', '아직 서 있어. 하지만 다음 한 방은 자신 없어.');
    }
  }

  function confirmChant(command, label, confirmKey) {
    modal.open(
      '혈액 영창 확인',
      `${label}에 HP를 쓰면 남은 HP가 15% 이하로 떨어져. 이어서 맞으면 쓰러질 수 있어.`,
      [
        {
          label: '그래도 영창한다',
          cls: 'btn-danger',
          onSelect: () =>
            executeCommand(
              {
                ...command,
                confirmKey,
              },
              label
            ),
        },
        {
          label: '취소',
          onSelect: () => cancelConfirmation(app.session),
        },
      ]
    );
  }

  function castSkill(skillId, target) {
    const session = app.session;
    const skill = data.skillsById[skillId];
    const targets = allyTargets(session, skill);
    if (targets.length > 1 && !target) {
      ui.battle.skill = ui.battle.skill === skillId ? null : skillId;
      app.render();
      return;
    }
    const { command, chant, quote } = castOptions(
      session,
      data,
      skill,
      target ?? targets[0],
      ui.battle.chant
    );
    const label = `${chant ? '영창 ' : ''}${quote.skill?.name ?? skill.name}${targets.length ? ` → ${heroName(target ?? targets[0])}` : ''}`;
    executeCommand(command, label);
  }
  const issueCommand = (kind, label, itemId = null, target = undefined) => {
    modal.close();
    executeCommand(commandFor(app.session, kind, itemId, target), label);
  };
  const battleActions = {
    'battle-skill': ({ skillId }) => castSkill(skillId),
    'battle-target': ({ target }) => castSkill(ui.battle.skill, target),
    'battle-cancel': () => {
      ui.battle.skill = null;
      app.render();
    },
    'battle-chant': () => {
      ui.battle.chant = !ui.battle.chant;
      app.render();
    },
    'battle-hold': () => issueCommand('hold', '보류'),
    'battle-end': () => issueCommand('end', '턴 종료'),
    'battle-items': () =>
      modal.open('아이템 · 응급 구조', {
        html: battleItems(app.session, data),
      }),
    'battle-item': ({ itemId, target }, button) =>
      issueCommand('item', `${button.dataset.name || '아이템'} → ${heroName(target)}`, itemId, target),
    'battle-rescue': ({ target }) => issueCommand('rescue', `응급 구조 → ${heroName(target)}`, null, target),
    'battle-log': () =>
      modal.open('전투 기록', {
        html: battleLog(ui.log),
      }),
    'battle-order': () =>
      modal.open('턴 순서', {
        html: initiativeDetails(app.session, data),
      }),
    'battle-enemy': () =>
      modal.open('적 정보', {
        html: details(app.session, data),
      }),
    'battle-flee': () => {
      if (app.practice) {
        return issueCommand('flee', '모의전 종료');
      }
      const pack = backpack(app.state);
      const warning = pack.exempt
        ? '첫 수문장 격파 전에는 배낭을 지켜.'
        : `이번 출정에서 얻은 골드와 파편의 15%(${Math.floor(pack.gold * 0.15)}G · ◆${Math.floor(pack.shards * 0.15)})를 잃어.`;
      return modal.open('도주', `전투를 포기하고 도시로 돌아가. ${warning}${orderWarning(app.state)}`, [
        {
          label: '도주한다',
          cls: 'btn-danger',
          onSelect: () => issueCommand('flee', '도주'),
        },
        {
          label: '계속 싸운다',
        },
      ]);
    },
  };

  function scrollToEvent() {
    document.getElementById('event-panel')?.scrollIntoView?.({
      block: 'nearest',
      behavior: 'smooth',
    });
  }

  function resolveChoice({ choice, hero = null, receipt, rev, variant, ticket, slot, uid }) {
    const { state } = app;
    const { title } = state.run.pending.event;
    const quote = quoteChoice(state, data, choice, hero);
    const before = captureRun();
    const options = {
      ...(variant && {
        variant,
      }),
      ...(ticket && {
        ticket,
      }),
      ...(slot && {
        slot,
      }),
      ...(uid && {
        uid,
      }),
    };
    const result = chooseOption(state, data, receipt, choice, hero, Number(rev), options);
    modal.close();
    if (!result.ok) {
      say('system', choiceError(result.reason));
      app.render();
      return;
    }
    if (result.outcome) {
      finishBattle(result, before);
      return;
    }
    if (!state.run) {
      app.enterTown();
      say('gemchan', '한 발 물러나는 것도 천재의 전략이거든? 정비하고 다시 오자~');
      app.commit();
      return;
    }
    const check =
      result.roll === null || result.roll === undefined
        ? null
        : {
            passed: result.passed,
            roll: result.roll,
            total: result.total,
            dc: quote.check.dc,
          };
    if (state.run.battle) {
      const outcome = check
        ? `${check.passed ? '판정 성공' : '판정 실패'} (${check.total}/${check.dc}) · `
        : '';
      openBattle(`${outcome}${result.text}`);
      app.commit();
      return;
    }
    const chestText = result.chest?.length ? `상자 · ${result.chest.join(' · ')}` : '';
    ui.run.result = {
      title,
      text: [result.text, chestText].filter(Boolean).join(' '),
      check,
      gains: runChanges(before.supplies, state, data),
    };
    say('system', result.text);
    app.commit();
    scrollToEvent();
    const rewards = gainedItems(before.finds, state, data);
    if (rewards.length > 0) {
      showRewards({
        source: result.chest ? 'chest' : 'event',
        title,
        items: rewards,
      });
    }
  }
  return {
    battleActions,
    runActions: {
      'choose-node': ({ nodeId, rev }) => {
        if (!move(app.state, data, nodeId, Number(rev)).ok) {
          app.render();
          return;
        }
        ui.run = {
          wholeMap: false,
          result: null,
        };
        say('system', app.state.run.pending.event.title);
        app.commit();
        scrollToEvent();
      },
      'run-choice': dataset => {
        if (dataset.choice !== 'return' || jobStatus(app.state)?.phase !== 'staked') {
          return resolveChoice(dataset);
        }
        modal.open('수문장 앞에서 귀환할까요?', orderWarning(app.state, true), [
          {
            label: '의뢰 포기 후 귀환',
            cls: 'btn-danger',
            onSelect: () => resolveChoice(dataset),
          },
          {
            label: '계속 탐험한다',
          },
        ]);
      },
      'run-tickets': () =>
        modal.open('교환권으로 개봉', {
          html: chestOptions(app.state, data),
        }),
      'run-protect': ({ choice, receipt, rev }) => {
        const { risky, protectedRelics } = backpack(app.state);
        const warning =
          protectedRelics.length >= protectionLimit(app.state) ? ' (기존 보호 1개와 교체)' : '';
        modal.open('보호할 유물', `추격자와 싸우기 전에 유물 하나를 숨겨 둬.${warning}`, [
          ...risky.toReversed().map(relic => ({
            label: `${relic.rolledRarity} · ${relic.label}`,
            onSelect: () =>
              resolveChoice({
                choice,
                receipt,
                rev,
                uid: relic.uid,
              }),
          })),
          {
            label: '취소',
          },
        ]);
      },
      order: dataset => orderMenu(app, say, dataset),
      'run-map-toggle': () => {
        ui.run.wholeMap = !ui.run.wholeMap;
        app.render();
      },
      'run-return': () => app.leaveRun(),
      'run-descend': ({ floor }) => {
        if (!startRun(app.state, data, floor, {}).ok) {
          say('system', '아직 내려갈 수 없어.');
          return;
        }
        ui.run = {
          wholeMap: false,
          result: null,
        };
        say('gemchan', pickDialogue(data, `explore_enter_${floor}`) || pickDialogue(data, 'explore_enter'));
        app.commit();
      },
      'expedition-pack': () => {
        app.state.inventoryTab = 'relics';
        if (app.state.inventoryLists?.relics) {
          delete app.state.inventoryLists.relics.filter;
        }
        const { risky } = backpack(app.state);
        app.state.selectedInvItem = risky.length ? `relic:${risky.at(-1).uid}` : null;
        app.openView('inventory');
      },
      'protect-relic': ({ relicUid }) => {
        if (!protectRelic(app.state, relicUid)) {
          return;
        }
        const isProtected = backpack(app.state).protectedRelics.some(relic => relic.uid === relicUid);
        say(
          'gemchan',
          isProtected
            ? `이 유물은 패배해도 안전해! 보호 가능 ${protectionLimit(app.state)}개.`
            : '보호 해제! 패배하면 위험 표시가 있는 가장 최근 유물을 잃어.'
        );
        app.commit();
      },
    },
    openBattle,
    resetBattleUi,
  };
}
