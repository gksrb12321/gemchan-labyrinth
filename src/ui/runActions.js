/**
 * What the taps on the explore and battle screens do. Every command goes to the engine with the revision it was
 * drawn for; this file only opens drawers, passes commands on and tells what happened.
 *
 * `app` is the shell from main.js: the open state or practice copy, the sheet, and the ways to save, redraw and leave.
 */

import { backpack, protectRelic, protectionLimit } from '../engine/expeditionRisk.js';
import { getLibrarySnapshot } from '../engine/library.js';
import { quoteChoice } from '../engine/nodeEvents.js';
import { chooseOption, move, startRun } from '../engine/nodeRun.js';
import { applyAction, cancelConfirmation, commandFor, preview } from '../engine/partyCombat.js';
import { getEffectiveStats } from '../engine/stats.js';
import { pickDialogue } from '../engine/dataLoader.js';
import { heroName } from './heroes.js';
import { playHitFx, readVitals } from './hitFx.js';
import {
  describeStep,
  getAllyTargets,
  quoteSkill,
  readBoard,
  reasonText,
  renderBattleItemsHtml,
  renderBattleLogHtml,
  renderEnemyInfoHtml,
  renderOrderInfoHtml,
} from './renderBattle.js';
import { describeGains, readSupplies, renderTicketsHtml, runReasonText } from './renderRun.js';
import { showLevelUpBanner, showRewardPopup } from './rewardPopup.js';
import { diffFinds, snapshotRewards } from './rewards.js';

const MAX_LOG = 80;
const LOW_HP = 0.3;

export function createRunActions(app) {
  const { data, modal, ui, say } = app;

  /* ---------- Battle ---------- */

  function resetBattleUi() {
    ui.battle = { chant: false, skill: null };
  }

  function log(lines) {
    ui.log.push(...lines);
    if (ui.log.length > MAX_LOG) ui.log.splice(0, ui.log.length - MAX_LOG);
  }

  /** A battle has just begun: a fresh log, and the opening line in the strip. */
  function openBattle(intro = '') {
    const { battle } = app.session.run;
    resetBattleUi();
    ui.log = [];
    log([
      ...(intro ? [{ tone: 'sys', text: intro }] : []),
      { tone: 'sys', text: `${battle.enemy.name} 등장` },
      ...battle.log.map((text) => ({ tone: 'sys', text: String(text) })),
    ]);
    const key = { elite: 'combat_start_elite', boss: 'combat_start_boss', final: 'combat_start_boss' }[battle.enemy.tier] || 'combat_start_normal';
    say('gemchan', pickDialogue(data, `${key}_${app.session.currentFloor}`) || pickDialogue(data, key) || intro);
  }

  function snapshotParty() {
    const { state } = app;
    return {
      supplies: readSupplies(state),
      finds: snapshotRewards(state),
      decode: getLibrarySnapshot(state, data).visibleDecode.map((sk) => sk.id),
      floor: state.currentFloor,
    };
  }

  function showLevelUps(before) {
    const { state } = app;
    for (const m of state.party) {
      const fromLv = before.supplies.party[m.id].lv;
      if (m.lv <= fromLv) continue;
      const growth = data.heroes[m.id].levelGrowth;
      const stats = Object.fromEntries(Object.entries(growth).map(([key, n]) => [key, n * (m.lv - fromLv)]));
      const newSkills = m.id === 'gemchan'
        ? getLibrarySnapshot(state, data).visibleDecode.filter((sk) => !before.decode.includes(sk.id)).map((sk) => sk.name)
        : [];
      showLevelUpBanner({
        name: heroName(m.id), fromLv, toLv: m.lv, stats, newSkills,
        gemLine: m.id === 'gemchan' ? pickDialogue(data, 'level_up') : '방패가 가벼워졌어. 다음엔 더 오래 버틸 수 있어.',
      });
    }
  }

  /** The battle is over. Winning goes back to the map with a result panel, anything else to the city. */
  function finishBattle(result, before) {
    const { state } = app;
    const gains = describeGains(before.supplies, state, data);
    resetBattleUi();
    if (result.outcome === 'win') {
      const cleared = state.run?.phase === 'floorClear';
      const chest = result.chest?.length ? `상자 · ${result.chest.join(' · ')}` : '';
      const exp = result.loot ? [`경험치 각자 +${result.loot.expEach}`] : [];
      ui.run.result = {
        title: cleared ? `${before.floor} 수문장 격파` : '전투 승리',
        text: [result.text, chest].filter(Boolean).join(' '),
        gains: [...exp, ...gains],
      };
      const ratio = Math.min(...state.party.map((m) => m.hp / getEffectiveStats(state, data, m.id).maxHp));
      say('gemchan', pickDialogue(data, ratio <= 0.4 ? 'win_close' : 'win_easy'));
      app.commit();
      const finds = diffFinds(before.finds, state, data);
      if (finds.length > 0) showRewardPopup({ source: 'combat', items: finds });
      showLevelUps(before);
      app.checkEnding();
      return;
    }
    app.enterTown();
    const lost = gains.filter((g) => !/ (HP|MP) |Lv\./.test(g));
    if (result.outcome === 'flee') {
      say('gemchan', pickDialogue(data, 'flee'));
      app.commit();
      modal.open('도주 · 도시 귀환', lost.length ? `배낭에서 흘린 것 · ${lost.join(', ')}` : '잃어버린 건 없어.', [{ label: '확인' }]);
      return;
    }
    say('gemchan', pickDialogue(data, 'defeat'));
    app.commit();
    modal.open('패배 · 도시로 후송', `두 사람 모두 쓰러졌어. HP와 MP는 25%로 돌아왔어.\n${lost.length ? `잃은 것 · ${lost.join(', ')}` : '이번에는 잃은 게 없어.'}`, [
      { label: '정비하러 간다', cls: 'btn-primary' },
    ]);
  }

  function run(command, name) {
    const play = app.session;
    const before = readBoard(play);
    const vitals = readVitals(play);
    const party = app.practice ? null : snapshotParty();
    const forecast = preview(play, data, command);
    const result = applyAction(play, data, command);
    if (!result.ok) {
      if (result.reason === 'confirm_chant') confirmChant(command, name, result.confirmKey);
      else {
        say('system', reasonText(result.reason));
        app.render();
      }
      return;
    }
    resetBattleUi();
    if (result.outcome) {
      if (app.practice) {
        app.endPractice();
        say('system', { win: '모의전 승리! 소지품과 기록은 그대로야.', loss: '모의전 패배. 진짜였으면 큰일 날 뻔했네.' }[result.outcome] || '모의전을 끝냈어.');
        app.commit();
      } else finishBattle(result, party);
      return;
    }
    const { battle } = play.run;
    const after = readBoard(play);
    const lines = describeStep(before, after, name, forecast, battle.log.slice(before.logLength).map(String));
    log(lines);
    // The enemy's answer matters most, then the player's own action
    say('system', (lines.findLast((l) => l.text.startsWith(before.enemy)) || lines[0]).text);
    app.commit();
    playHitFx(vitals, readVitals(play));
    const hurt = play.party.find((m) => m.hp > 0 && m.hp < before.party[m.id].hp && m.hp / getEffectiveStats(play, data, m.id).maxHp <= LOW_HP);
    if (hurt?.id === 'gemchan') say('gemchan', pickDialogue(data, 'low_hp'));
    else if (hurt) say('gptchan', '아직 서 있어. 하지만 다음 한 방은 자신 없어.');
  }

  function confirmChant(command, name, confirmKey) {
    modal.open('혈액 영창 확인', `${name}에 HP를 쓰면 남은 HP가 15% 이하로 떨어져. 이어서 맞으면 쓰러질 수 있어.`, [
      { label: '그래도 영창한다', cls: 'btn-danger', onSelect: () => run({ ...command, confirmKey }, name) },
      { label: '취소', onSelect: () => cancelConfirmation(app.session) },
    ]);
  }

  function cast(skillId, target) {
    const play = app.session;
    const skill = data.skillsById[skillId];
    const allies = getAllyTargets(play, skill);
    if (allies.length > 1 && !target) {
      ui.battle.skill = ui.battle.skill === skillId ? null : skillId;
      app.render();
      return;
    }
    const { command, chant, quote } = quoteSkill(play, data, skill, target ?? allies[0], ui.battle.chant);
    const name = `${chant ? '영창 ' : ''}${quote.skill?.name ?? skill.name}${allies.length ? ` → ${heroName(target ?? allies[0])}` : ''}`;
    run(command, name);
  }

  const command = (kind, name, id = null, target = undefined) => {
    modal.close();
    run(commandFor(app.session, kind, id, target), name);
  };

  const battleActions = {
    'battle-skill': ({ skillId }) => cast(skillId),
    'battle-target': ({ target }) => cast(ui.battle.skill, target),
    'battle-cancel': () => { ui.battle.skill = null; app.render(); },
    'battle-chant': () => { ui.battle.chant = !ui.battle.chant; app.render(); },
    'battle-hold': () => command('hold', '보류'),
    'battle-end': () => command('end', '턴 종료'),
    'battle-items': () => modal.open('아이템 · 응급 구조', { html: renderBattleItemsHtml(app.session, data) }),
    'battle-item': ({ itemId, target }, el) => command('item', `${el.dataset.name || '아이템'} → ${heroName(target)}`, itemId, target),
    'battle-rescue': ({ target }) => command('rescue', `응급 구조 → ${heroName(target)}`, null, target),
    'battle-log': () => modal.open('전투 기록', { html: renderBattleLogHtml(ui.log) }),
    'battle-order': () => modal.open('턴 순서', { html: renderOrderInfoHtml(app.session, data) }),
    'battle-enemy': () => modal.open('적 정보', { html: renderEnemyInfoHtml(app.session, data) }),
    'battle-flee': () => {
      if (app.practice) return command('flee', '모의전 종료');
      const bag = backpack(app.state);
      const loss = bag.exempt ? '첫 수문장을 격파하기 전이라 잃는 건 없어.' : `이번 출정에서 얻은 골드와 파편의 15%(${Math.floor(bag.gold * 0.15)}G · ◆${Math.floor(bag.shards * 0.15)})를 잃어.`;
      return modal.open('도주', `전투를 포기하고 도시로 돌아가. ${loss}`, [
        { label: '도주한다', cls: 'btn-danger', onSelect: () => command('flee', '도주') },
        { label: '계속 싸운다' },
      ]);
    },
  };

  /* ---------- Node map ---------- */

  function showEventPanel() {
    document.getElementById('event-panel')?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
  }

  function choose({ choice, hero = null, receipt, rev, variant, ticket, slot, uid }) {
    const { state } = app;
    const { title } = state.run.pending.event;
    const quote = quoteChoice(state, data, choice, hero);
    const before = snapshotParty();
    const options = { ...(variant && { variant }), ...(ticket && { ticket }), ...(slot && { slot }), ...(uid && { uid }) };
    const result = chooseOption(state, data, receipt, choice, hero, Number(rev), options);
    modal.close();
    if (!result.ok) {
      say('system', runReasonText(result.reason));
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
    const check = result.roll === null || result.roll === undefined ? null : { passed: result.passed, roll: result.roll, total: result.total, dc: quote.check.dc };
    if (state.run.battle) {
      const roll = check ? `${check.passed ? '판정 성공' : '판정 실패'} (${check.total}/${check.dc}) · ` : '';
      openBattle(`${roll}${result.text}`);
      app.commit();
      return;
    }
    const chest = result.chest?.length ? `상자 · ${result.chest.join(' · ')}` : '';
    ui.run.result = { title, text: [result.text, chest].filter(Boolean).join(' '), check, gains: describeGains(before.supplies, state, data) };
    say('system', result.text);
    app.commit();
    showEventPanel();
    const finds = diffFinds(before.finds, state, data);
    if (finds.length > 0) showRewardPopup({ source: result.chest ? 'chest' : 'event', title, items: finds });
  }

  const runActions = {
    'choose-node': ({ nodeId, rev }) => {
      const result = move(app.state, data, nodeId, Number(rev));
      if (!result.ok) {
        app.render();
        return;
      }
      ui.run = { wholeMap: false, result: null };
      say('system', app.state.run.pending.event.title);
      app.commit();
      showEventPanel();
    },
    'run-choice': choose,
    'run-tickets': () => modal.open('교환권으로 개봉', { html: renderTicketsHtml(app.state, data) }),
    'run-protect': ({ choice, receipt, rev }) => {
      const { risky, protectedRelics } = backpack(app.state);
      const replace = protectedRelics.length >= protectionLimit(app.state) ? ' (기존 보호 1개와 교체)' : '';
      modal.open('보호할 유물', `추격자와 싸우기 전에 유물 하나를 숨겨 둬.${replace}`, [
        ...risky.toReversed().map((r) => ({ label: `${r.rolledRarity} · ${r.label}`, onSelect: () => choose({ choice, receipt, rev, uid: r.uid }) })),
        { label: '취소' },
      ]);
    },
    'run-map-toggle': () => { ui.run.wholeMap = !ui.run.wholeMap; app.render(); },
    'run-return': () => app.leaveRun(),
    'run-descend': ({ floor }) => {
      const result = startRun(app.state, data, floor, {});
      if (!result.ok) {
        say('system', '아직 내려갈 수 없어.');
        return;
      }
      ui.run = { wholeMap: false, result: null };
      say('gemchan', pickDialogue(data, `explore_enter_${floor}`) || pickDialogue(data, 'explore_enter'));
      app.commit();
    },
    'expedition-pack': () => {
      app.state.inventoryTab = 'relics';
      if (app.state.inventoryLists?.relics) delete app.state.inventoryLists.relics.filter;
      const { risky } = backpack(app.state);
      app.state.selectedInvItem = risky.length ? `relic:${risky.at(-1).uid}` : null;
      app.openView('inventory');
    },
    'protect-relic': ({ relicUid }) => {
      if (!protectRelic(app.state, relicUid)) return;
      const safe = backpack(app.state).protectedRelics.some((r) => r.uid === relicUid);
      say('gemchan', safe ? `이 유물은 패배해도 안전해! 보호 가능 ${protectionLimit(app.state)}개.` : '보호 해제! 패배하면 위험 표시가 있는 가장 최근 유물을 잃어.');
      app.commit();
    },
  };

  return { battleActions, runActions, openBattle, resetBattleUi };
}
