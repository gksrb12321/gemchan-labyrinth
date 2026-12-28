import { chaserHold } from '../../engine/chasers.js';
import { B9F_AXIOMS } from '../../engine/combat.js';
import { HEROES } from '../../engine/party.js';
import {
  ITEMS,
  commandFor,
  getEffectiveStats,
  incoming,
  member,
  nextOrder,
  quoteAction,
  targetsOf,
} from '../../engine/stage10.js';
import { RESPONSE_NAMES } from '../../engine/tactics.js';
import { waveHold, waveStatus } from '../../engine/waves.js';
import { icon } from '../../ui/icons.js';
import { previewAction } from '../api/combat.js';
import { heroName } from '../api/heroes.js';
import { combatFeedback } from '../components/combatFeedback.js';
import { actorName, turnStatus } from '../components/initiative.js';
import { escapeHtml, itemRow, pill, signed } from '../components/markup.js';
import { ITEM_RARITIES } from '../components/rarity.js';
import { percent } from '../components/vitals.js';
const isAttack = skill => ['magic', 'physical'].includes(skill.kind);

const SKILL_KINDS = {
  magic: '마법',
  physical: '물리',
  defense: '방어',
  utility: '보조',
};

const ENCOUNTERS = {
  normal: ['일반', ''],
  elite: ['정예', 'elite'],
  pursuer: ['추격자', 'boss'],
  boss: ['수문장', 'boss'],
  final: ['최종 보스', 'boss'],
};

const MARKS = {
  arcane: '비전 표식',
  breach: '균열 표식',
};

const CAST_ERRORS = {
  silenced: '침묵',
  frozen: '빙결',
  cannot_taunt: '도발할 단일 공격 없음',
  free_limit: '무료 시전 한도',
  chant_hp: 'HP 부족',
  chant_spent: '영창 사용함',
  invalid_target: '대상 없음',
  unavailable_item: '이번 턴 사용함',
  cannot_rescue: '구조 불가',
  flee_blocked: '도주할 수 없는 전투야',
  wrong_actor: '지금 차례가 아니야',
  stale_action: '상황이 바뀌었어. 다시 눌러 줘',
};
export const blockedReason = reason => CAST_ERRORS[reason] || '지금은 쓸 수 없어';
const combatUI = combatFeedback({
  name: heroName,
  stats: getEffectiveStats,
  icon,
  pill,
});

export function readIntent(state, data) {
  const { battle } = state.run;
  const { intent } = battle;
  const { snapshot } = intent;
  const targets = targetsOf(state, battle);
  const hits = Object.fromEntries(
    targets.map(targetId => [targetId, incoming(state, data, battle, targetId)])
  );
  const damageByTarget = targets.map(targetId =>
    hits[targetId].hits.reduce((total, packet) => total + packet.incoming, 0)
  );
  const type =
    Math.max(0, ...damageByTarget) > 0 || intent.target !== 'self'
      ? 'attack'
      : snapshot.shield
        ? 'guard'
        : 'debuff';
  const value =
    intent.cancelled && !targets.some(id => combatUI.hasImpact(hits[id]))
      ? '취소'
      : type === 'attack'
        ? 'HP ' + targets.map(id => combatUI.loss(hits[id])).join('/')
        : snapshot.shield
          ? `+${Math.round((snapshot.shield * battle.enemy.shieldBP) / 10000)}`
          : '강화';
  const who = intent.target === 'all' ? '전체' : targets.length ? heroName(targets[0]) : '자신';
  return {
    battle,
    intent,
    snapshot,
    targets,
    hits,
    type: intent.cancelled ? 'guard' : type,
    value,
    who,
  };
}

function intentCard({ battle, intent, snapshot, hits }) {
  const pierceBP = Math.max(0, ...Object.values(hits).map(hit => hit.pierceBP));
  const statusBP = Math.max(0, ...Object.values(hits).map(hit => hit.statusBP));
  const { enemy } = battle;
  const waveInfo = enemy.wave
    ? waveStatus({
        wave: enemy.wave,
        enemy,
        turn: battle.round,
      })
    : {};
  return [
    intent.cancelled
      ? pill('자세 붕괴 · 행동 취소', 'good')
      : intent.answeredBy
        ? pill(`${heroName(intent.answeredBy)} 대응 · 피해 −40%`, 'good')
        : intent.target === 'self'
          ? ''
          : pill(`대응 ${RESPONSE_NAMES[intent.answer]}`, 'info'),
    intent.source === 'punish'
      ? pill('붕괴 처형', 'bad')
      : battle.pressure === 1 && !intent.answeredBy && !intent.cancelled
        ? pill('대응 놓치면 처형', 'bad')
        : '',
    pierceBP && Object.values(hits).some(combatUI.hasImpact) ? pill(`관통 ${pierceBP / 100}%`, 'warn') : '',
    statusBP ? pill(`상태이상 ${Math.round(statusBP / 100)}%`, 'curse') : '',
    snapshot.reflect || enemy.reflect ? pill('마법 반사', 'curse') : '',
    enemy.shield ? pill(`보호막 ${enemy.shield}`, 'info') : '',
    !intent.cancelled && intent.target !== 'self' && snapshot.shield
      ? pill(`적 방어막 +${Math.round((snapshot.shield * enemy.shieldBP) / 10000)}`, 'info')
      : '',
    battle.exposedSeq === intent.seq ? pill('빈틈 · 피해 증가', 'good') : '',
    battle.mark ? pill(MARKS[battle.mark.kind], 'info') : '',
    enemy.iceShell ? pill(`빙갑 ${enemy.iceShell}`, 'info') : '',
    enemy.poison ? pill(`독 ${enemy.poison}`, 'good') : '',
    enemy.burn ? pill(`화상 ${enemy.burn}`, 'warn') : '',
    enemy.chill ? pill(`냉기 ${enemy.chill}`, 'info') : '',
    enemy.infernoStacks ? pill(`과열 ${enemy.infernoStacks}`, 'bad') : '',
    enemy.gauge ? pill(`적 연산 ${enemy.gauge}`, 'curse') : '',
    waveInfo.badge ? pill(waveInfo.badge, 'curse') : '',
    waveInfo.banner ? pill(waveInfo.banner, 'bad') : '',
    waveInfo.chip && !waveInfo.bar ? pill(waveInfo.chip, 'curse') : '',
  ]
    .filter(Boolean)
    .join('');
}

function enemyMeters(battle, forecast) {
  const { enemy } = battle;
  const hpPct = percent(enemy.hp, enemy.maxHp);
  const projectedHpPct = percent(forecast.hp, enemy.maxHp);
  const posturePct = percent(battle.posture, battle.threshold);
  const projectedPosturePct = percent(forecast.posture, battle.threshold);
  return `
    <span class="bar-group">
      <span class="bar-meta">
        <span class="bar-label">HP</span>
        <span class="bar-num mono">${enemy.hp} / ${enemy.maxHp}${forecast.hp < enemy.hp ? ` <small class="num-crimson">최대 −${enemy.hp - forecast.hp}</small>` : ''}</span>
      </span>
      <span class="bar-track lg">
        <span class="bar-fill fill-hp-now" style="width:${hpPct}%"></span>
        <span class="bar-ghost fill-hp" style="left:0;width:${projectedHpPct}%"></span>
      </span>
      <span class="bar-meta">
        <span class="bar-label">자세</span>
        <span class="bar-num mono num-amber">${battle.posture}/${battle.threshold}${forecast.posture > battle.posture ? ` <small>최대 +${forecast.posture - battle.posture}</small>` : ''}</span>
      </span>
      <span class="bar-track">
        <span class="bar-fill fill-poise" style="width:${posturePct}%"></span>
        <span class="bar-ghost fill-poise-proj" style="left:${posturePct}%;width:${Math.max(0, projectedPosturePct - posturePct)}%"></span>
      </span>
    </span>`;
}

function waveMeter(battle, forecast) {
  const { enemy } = battle;
  if (!enemy.wave) {
    return '';
  }
  const waveInfo = waveStatus({
    wave: enemy.wave,
    enemy,
    turn: battle.round,
  });
  if (!waveInfo.bar) {
    return '';
  }
  const targeted = enemy.wave.aux > 0;
  const { label, value: currentHp, max: maxHp } = waveInfo.bar;
  const projectedHp = targeted ? Math.max(0, forecast.aux) : currentHp;
  return `
    <button type="button" class="enemy-card minion ${targeted ? 'targeted' : ''}" data-action="battle-enemy" aria-label="${label} 정보">
      <span class="enemy-head">
        <span class="enemy-name-row"><span class="role-badge minion">${targeted ? '전위' : '후열'}</span><span class="enemy-name">${label}</span></span>
        ${targeted ? '<span class="target-dot">타깃</span>' : ''}
      </span>
      <span class="intent-row debuff"><span class="intent-left"><span class="intent-name">${waveInfo.chip}</span></span></span>
      <span class="bar-group">
        <span class="bar-meta"><span class="bar-label">HP</span><span class="bar-num mono">${currentHp} / ${maxHp}</span></span>
        <span class="bar-track lg">
          <span class="bar-fill fill-minion-now" style="width:${percent(currentHp, maxHp)}%"></span>
          <span class="bar-ghost fill-minion" style="left:0;width:${percent(projectedHp, maxHp)}%"></span>
        </span>
      </span>
      <span class="status-pills">${targeted ? pill('먼저 공격해야 함', 'curse') : ''}</span>
    </button>`;
}

export function swarmRow(enemy, forecastHp) {
  const { wave, maxHp, hp } = enemy;
  const { unitDropHpThresholdsPct: cuts, initialUnits } = wave.config.mechanics;
  const units = cuts.map((pct, index) => {
    const low = Math.floor((maxHp * pct) / 100);
    const high = index ? Math.floor((maxHp * cuts[index - 1]) / 100) : maxHp;
    const cap = high - low;
    const amount = value => Math.min(cap, Math.max(0, value - low));
    const current = amount(hp);
    const future = amount(forecastHp);
    const active = index >= initialUnits - wave.units;
    const status = active ? (index === initialUnits - wave.units ? '피격' : '생존') : '격파';
    const percent = value => Math.round((100 * value) / cap);
    return `<span class="swarm-unit" data-active="${active}" data-hp="${current}" data-max="${cap}">
      <span class="swarm-label"><b>개체 ${index + 1}</b><span>${status}</span></span>
      <span class="swarm-track"><span style="width:${percent(current)}%"></span><b style="width:${percent(future)}%"></b></span>
      <span class="swarm-hp mono">${current} / ${cap}</span></span>`;
  });
  return `<span class="swarm-row" role="group" aria-label="군집 ${wave.units}체 생존, HP 공유">${units.join('')}</span>`;
}

function enemyCard(state, data, forecast) {
  const reading = readIntent(state, data);
  const { battle, intent, snapshot, type, value, who } = reading;
  const { enemy } = battle;
  const [tierLabel, tierClass] = ENCOUNTERS[enemy.tier] || ENCOUNTERS.normal;
  const minionCard = enemy.wave?.units ? '' : waveMeter(battle, forecast);
  const minionTargeted = enemy.wave?.aux > 0;
  const intentIcon = icon(type === 'attack' ? 'sword' : type === 'guard' ? 'shield' : 'spark');
  return `
    <section class="enemy-zone" aria-label="적 진영">
      <div class="enemy-grid ${minionCard ? 'two' : ''}">
        <button type="button" class="enemy-card ${minionTargeted ? '' : 'targeted'}" data-action="battle-enemy" aria-label="${escapeHtml(enemy.name)} 정보">
          <span class="enemy-head">
            <span class="enemy-name-row"><span class="role-badge ${tierClass}">${tierLabel}</span><span class="enemy-name">${escapeHtml(enemy.name)}</span></span>
            ${minionTargeted ? '<span class="s-pill">정보</span>' : '<span class="target-dot">타깃</span>'}
          </span>
          <span class="intent-row ${type}">
            <span class="intent-left">${intentIcon}<span class="intent-name">${escapeHtml(snapshot.displayName)}</span><span class="intent-who">${intent.cancelled ? '' : who}</span></span>
            <span class="intent-val mono">${value}</span>
          </span>
          ${combatUI.reading(reading)}${enemyMeters(battle, forecast)}${enemy.wave?.units ? swarmRow(enemy, forecast.hp) : ''}
          <span class="status-pills">${intentCard(reading)}</span>
        </button>
        ${minionCard}
      </div>
    </section>`;
}

function allyEffects(state, data, heroId) {
  const { battle } = state.run;
  const unit = battle.unit[heroId];
  const { fx: effects, legacy } = unit;
  const hit = targetsOf(state, battle).includes(heroId) ? incoming(state, data, battle, heroId) : null;
  return [
    hit?.dodgeBP ? pill(`회피 ${Math.round(hit.dodgeBP / 100)}%`) : '',
    hit?.stunBP ? pill(`기절 ${Math.round(hit.stunBP / 100)}%`, 'bad') : '',
    battle.intent.tauntBy === heroId ? pill('도발 중', 'warn') : '',
    unit.focusGuard ? pill('집중 보호', 'info') : '',
    effects.stun ? pill('기절', 'bad') : '',
    effects.silence ? pill('침묵', 'bad') : '',
    effects.poison ? pill(`독 ${effects.poison}`, 'bad') : '',
    effects.burn ? pill(`화상 ${effects.burn}`, 'bad') : '',
    effects.chill ? pill(`냉기 ${effects.chill}`, 'info') : '',
    effects.disrupted ? pill('집중 끊김', 'bad') : '',
    effects.nextSlow ? pill('감속', 'warn') : '',
    effects.nextHaste ? pill('가속', 'good') : '',
    legacy.frozen ? pill('스킬 빙결', 'info') : '',
    legacy.cursed ? pill('일시 저주', 'bad') : '',
  ]
    .filter(Boolean)
    .join('');
}

function allyGauge(battle, heroId, targeted) {
  const unit = battle.unit[heroId];
  if (heroId === 'gemchan') {
    return `
      <span class="bar-group">
        <span class="bar-meta"><span class="bar-label">연산</span><span class="bar-num mono ${unit.gauge >= 100 ? 'num-amber' : unit.gauge >= 50 ? 'num-cyan' : ''}">${unit.gauge}%</span></span>
        <span class="bar-track"><span class="calc-mid-tick"></span><span class="bar-fill fill-calc" style="width:${unit.gauge}%"></span></span>
      </span>`;
  }
  const totalThreat = HEROES.reduce((sum, id) => sum + battle.unit[id].threat, 0);
  return `
    <span class="bar-group">
      <span class="bar-meta"><span class="bar-label">위협</span><span class="bar-num mono ${targeted ? 'num-amber' : ''}">${unit.threat}</span></span>
      <span class="bar-track"><span class="bar-fill fill-poise" style="width:${percent(unit.threat, totalThreat)}%"></span></span>
    </span>`;
}

function allyCard(state, data, heroId) {
  const { battle } = state.run;
  const hero = member(state, heroId);
  const unit = battle.unit[heroId];
  const stats = getEffectiveStats(state, data, heroId);
  const turn = battle.order.find(entry => entry.id === heroId);
  const acting = battle.actor === heroId;
  const targeted = targetsOf(state, battle).includes(heroId);
  const hit = targeted
    ? incoming(state, data, battle, heroId)
    : {
        hpAfterHit: hero.hp,
      };
  const hpAfterHit = hit.hpAfterHit;
  const down = hero.hp <= 0;
  const status = down ? pill('전투불능', 'bad') : acting ? pill('행동 중', 'info') : pill(turnStatus(turn));
  const { shield } = unit;
  const content = `
    <span class="ally-head"><b>${heroName(heroId)}</b>${status}</span>
    <span class="bar-group">
      <span class="bar-meta">
        <span class="bar-label">HP</span>
        <span class="bar-num mono">${hero.hp}${targeted && !down && (!battle.intent.cancelled || combatUI.hasImpact(hit)) ? ` → <b class="${hpAfterHit < hero.hp ? 'num-crimson' : 'num-emerald'}">${hpAfterHit}</b>` : `<small>/${stats.maxHp}</small>`}${shield ? ` <b class="num-cyan">${icon('shield')}${shield}</b>` : ''}</span>
      </span>
      <span class="bar-track lg">
        <span class="bar-fill fill-hp-now" style="width:${percent(hero.hp, stats.maxHp)}%"></span>
        <span class="bar-ghost fill-hp" style="left:0;width:${percent(hpAfterHit, stats.maxHp)}%"></span>
      </span>
    </span>
    <span class="ally-sub">
      <span class="bar-group">
        <span class="bar-meta"><span class="bar-label">MP</span><span class="bar-num mono num-cyan">${hero.mp}<small>/${stats.maxMp}</small></span></span>
        <span class="bar-track"><span class="bar-fill fill-mp" style="width:${percent(hero.mp, stats.maxMp)}%"></span></span>
      </span>
      ${allyGauge(battle, heroId, targeted)}
    </span>
    <span class="status-pills">${down ? pill('아이템에서 응급 구조') : allyEffects(state, data, heroId) || pill('이상 없음')}</span>`;
  const className = `ally-card ${acting ? 'is-acting' : ''} ${down ? 'is-down' : ''} `;
  return `<article class="${className}" data-hero="${heroId}" aria-label="${heroName(heroId)}">${content}</article>`;
}

function defaultTarget(state, skill) {
  if (skill.target !== 'ally') {
    return;
  }
  const livingIds = state.party.filter(hero => hero.hp).map(hero => hero.id);
  return targetsOf(state, state.run.battle).find(id => livingIds.includes(id)) ?? livingIds[0];
}

export function allyTargets(state, skill) {
  return skill.target === 'ally' ? state.party.filter(hero => hero.hp > 0).map(hero => hero.id) : [];
}

export function castOptions(state, data, skill, targetId, useChant) {
  const quoteCast = chant => {
    const command = commandFor(state, 'cast', skill.id, targetId, chant);
    return {
      command,
      chant,
      quote: quoteAction(state, data, command),
    };
  };
  const chanted = useChant ? quoteCast(true) : null;
  return chanted && chanted.quote.reason !== 'chant_skill' ? chanted : quoteCast(false);
}

function forecastDamage(battle, forecast) {
  const { enemy } = battle;
  const auxHp = enemy.wave?.aux || 0;
  return (
    (forecast.enemyHpAfter > enemy.hp ? enemy.hp : enemy.hp - forecast.enemyHpAfter) +
    Math.max(0, auxHp - (forecast.auxHpAfter ?? 0)) * (auxHp > 0 ? 1 : 0) +
    Math.max(0, enemy.shield - forecast.enemyShieldAfter)
  );
}

function skillPreview(state, data, skillId, useChant) {
  const { battle } = state.run;
  const actor = member(state, battle.actor);
  const base = data.skillsById[skillId];
  const target = defaultTarget(state, base);
  const { command, chant, quote } = castOptions(state, data, base, target, useChant);
  const skill = quote.skill ?? base;
  const forecast = quote.ok ? previewAction(state, data, command) : null;
  let blocked = '';
  if (!quote.ok) {
    const readyAt = battle.unit[battle.actor].readyAt[skillId];
    if (quote.reason === 'cooldown') {
      blocked = `재사용 대기 · R${readyAt}에 가능`;
    } else if (quote.reason === 'cost') {
      blocked = battle.unit[battle.actor].ap < base.ap ? 'AP 부족' : 'MP 부족';
    } else {
      blocked = blockedReason(quote.reason);
    }
  }
  const attack = isAttack(base);
  let value = '—';
  if (forecast?.valid) {
    if (attack) {
      value = forecastDamage(battle, forecast);
    } else {
      const recipient = forecast.target && HEROES.includes(forecast.target) ? forecast.target : battle.actor;
      const shieldGain = forecast.allies[recipient].shield - battle.unit[recipient].shield;
      const mpGain = forecast.allies[battle.actor].mp - actor.mp + quote.cost.mp;
      value = shieldGain > 0 ? `+${shieldGain}` : mpGain > 0 ? `MP +${mpGain}` : '보조';
    }
  }
  return {
    id: skillId,
    base,
    skill,
    target,
    chant,
    quote,
    forecast,
    blocked,
    attack,
    value,
  };
}

function skillCard(view, state, selected) {
  const { battle } = state.run;
  const { id, base, skill, chant, quote, forecast, blocked, attack } = view;
  const cost = quote.cost ?? {
    ap: base.ap,
    mp: base.mp,
    hp: 0,
  };
  const costText = [`AP${cost.ap}`, cost.hp ? `HP${cost.hp}` : cost.mp ? `MP${cost.mp}` : '']
    .filter(Boolean)
    .join(' ');
  const postureGain = forecast ? Math.max(0, forecast.postureAfter - battle.posture) : 0;
  let badge = '';
  if (blocked) {
    badge = `<span class="tag-pill warn">${blocked}</span>`;
  } else if (quote.confirmationRequired) {
    badge = '<span class="tag-pill warn">HP≤15%</span>';
  } else if (forecast.cancels && !battle.intent.cancelled) {
    badge = '<span class="tag-pill break">붕괴</span>';
  } else if (forecast.responds) {
    badge = '<span class="tag-pill counter">대응</span>';
  }
  const style = attack ? (base.extraPoise >= 8 ? 'brk' : 'atk') : 'def';
  const targets = allyTargets(state, base);
  const label = targets.length
    ? targets.length > 1
      ? '아군 지정'
      : `${heroName(targets[0])}에게`
    : postureGain
      ? `${SKILL_KINDS[skill.kind]} · 자세 +${postureGain}`
      : SKILL_KINDS[skill.kind];
  return `
    <button type="button" class="skill-card ${[forecast?.responds ? 'counter-glow' : '', chant ? 'blood-mode' : '', selected ? 'is-selected' : ''].join(' ')}" data-action="battle-skill" data-skill-id="${id}" ${quote.ok ? '' : 'disabled'} ${selected ? 'aria-pressed="true"' : ''}>
      <span class="skill-top"><span class="skill-name">${skill.name}</span><span class="skill-cost mono ${cost.hp ? 'blood' : ''}">${costText}</span></span>
      ${combatUI.skillValue(view, battle, style)}
      ${quote.reason === 'cooldown' ? '' : `<span class="skill-foot"><span class="skill-tag">${label}</span>${badge}</span>`}
    </button>`;
}

function turnControls(state, data, ui) {
  const { battle } = state.run;
  const unit = battle.unit[battle.actor];
  const pips = Array.from(
    {
      length: Math.max(2, unit.ap),
    },
    (unused, index) => `<i class="ap-pip ${index < unit.ap ? 'on' : ''}"></i>`
  ).join('');
  let controls = '';
  if (battle.actor === 'gemchan') {
    const blocked = chantBlock(state, data);
    controls = `<button type="button" class="blood-toggle ${ui.chant ? 'on' : ''}" data-action="battle-chant" aria-pressed="${!!ui.chant}" ${blocked ? 'disabled' : ''}><i class="blood-dot"></i>혈액 영창${blocked ? ` · ${blocked}` : ''}</button>`;
  } else {
    controls = `<span class="s-pill">적의 표적 · ${battle.intent.cancelled ? '없음' : battle.intent.target === 'all' ? '전체' : targetsOf(state, battle).map(heroName).join('') || '없음'}</span>`;
  }
  return `
    <div class="turn-row">
      <b>${heroName(battle.actor)}의 턴</b>
      <span class="ap-box"><span class="bar-label mono">AP</span><span class="ap-pips" aria-label="행동력 ${unit.ap}">${pips}</span></span>
      ${controls}
    </div>`;
}

function chantBlock(state, data) {
  const { battle } = state.run;
  if (battle.unit.gemchan.chantUsed) {
    return '사용함';
  }
  if (battle.unit.gemchan.fx.silence) {
    return '침묵';
  }
  const quotes = member(state, 'gemchan')
    .equippedSkills.map(skillId =>
      quoteAction(state, data, commandFor(state, 'cast', skillId, undefined, true))
    )
    .filter(quote => quote.reason !== 'chant_skill' && quote.reason !== 'invalid_target');
  return quotes.length === 0
    ? '대상 술식 없음'
    : quotes.every(quote => quote.reason === 'chant_hp')
      ? 'HP 부족'
      : '';
}

function itemCount(state) {
  return Object.values(ITEMS).reduce((total, key) => total + (state[key] || 0), 0);
}

export function renderCombat(state, data, ui) {
  const { battle } = state.run;
  const skills = member(state, battle.actor).equippedSkills.map(skillId =>
    skillPreview(state, data, skillId, !!ui.chant)
  );
  const validSkills = skills.filter(view => view.forecast?.valid);
  const forecast = {
    hp: Math.min(battle.enemy.hp, ...validSkills.map(view => view.forecast.enemyHpAfter)),
    aux: Math.min(battle.enemy.wave?.aux ?? 0, ...validSkills.map(view => view.forecast.auxHpAfter ?? 0)),
    posture: Math.max(battle.posture, ...validSkills.map(view => view.forecast.postureAfter)),
  };
  const selected = skills.find(view => view.id === ui.skill && view.quote.ok) || null;
  const previewTarget = heroId => {
    if (!selected || !member(state, heroId).hp) {
      return null;
    }
    const result = previewAction(
      state,
      data,
      commandFor(state, 'cast', selected.id, heroId, selected.chant)
    );
    return result.valid ? result : null;
  };
  return `
    <div class="combat-wrap" data-actor="${battle.actor}">
      ${enemyCard(state, data, forecast)}
      <section class="ally-grid" aria-label="아군 진영">${HEROES.map(heroId => {
        const cast = previewTarget(heroId);
        return cast ? combatUI.guardOption(state, data, heroId, cast) : allyCard(state, data, heroId);
      }).join('')}</section>
      <section class="thumb-zone" aria-label="${heroName(battle.actor)} 행동">
        ${selected ? `<div class="turn-row is-pick"><b>${selected.skill.name}</b><span class="card-text">받을 아군 선택 · 피격 예고</span><button type="button" class="pill-btn" data-action="battle-cancel">취소</button></div>` : turnControls(state, data, ui)}
        <div class="skill-grid">${skills.map(view => skillCard(view, state, view === selected)).join('')}</div>
        <div class="combat-actions">
          <button type="button" class="act-btn" data-action="battle-items">아이템 <span class="mono num-cyan">×${itemCount(state)}</span></button>
          <button type="button" class="act-btn primary" data-action="battle-hold">턴 종료 · 보류</button>
          <button type="button" class="act-btn" data-action="battle-log">기록</button>
        </div>
      </section>
    </div>`;
}

export function mountCombat(root, state, data, ui) {
  root.innerHTML = renderCombat(state, data, ui);
}

const ITEM_LABELS = {
  potion: ['회복 포션', 'HP 회복 · AP 1'],
  mana_potion: ['초급 마력 회복 포션', 'MP +20 · AP 1'],
  ether_ampoule: ['고농축 에테르 앰플', 'MP +38 · AP 1'],
  antidote: ['연금 해독제', '독·화상·냉기·기절·침묵 해제 · AP 1'],
  chant_elixir: ['영창 가속 엘릭서', '3턴 동안 MP 회복 증가 · AP 1'],
  unstable_mana_drink: ['불안정 마력 드링크', 'MP +30 · HP −6 · AP 0'],
};

export function battleItems(state, data) {
  const rows = [];
  for (const downed of state.party.filter(hero => hero.hp <= 0)) {
    const quote = quoteAction(state, data, commandFor(state, 'rescue', null, downed.id));
    rows.push(
      itemRow({
        rarity: '희귀',
        name: `응급 구조 · ${heroName(downed.id)}`,
        sub: 'AP 2와 회복 포션 1개 · HP 25%로 일어나 다음 라운드부터 행동 · 전투당 1회',
        side: `<button type="button" class="pill-btn accent" data-action="battle-rescue" data-target="${downed.id}" ${quote.ok ? '' : 'disabled'}>${quote.ok ? '구조' : quote.reason === 'cost' ? 'AP 부족' : '불가'}</button>`,
      })
    );
  }
  for (const [itemId, countKey] of Object.entries(ITEMS)) {
    if (!(state[countKey] > 0)) {
      continue;
    }
    const [itemName, description] = ITEM_LABELS[itemId];
    const buttons = state.party
      .filter(hero => hero.hp > 0)
      .map(hero => {
        const quote = quoteAction(state, data, commandFor(state, 'item', itemId, hero.id));
        return `<button type="button" class="pill-btn accent" data-action="battle-item" data-item-id="${itemId}" data-target="${hero.id}" data-name="${itemName}" ${quote.ok ? '' : `disabled title="${blockedReason(quote.reason)}"`}>${heroName(hero.id)}</button>`;
      })
      .join('');
    rows.push(
      itemRow({
        rarity: ITEM_RARITIES[itemId],
        name: itemName,
        pills: `<b class="mono num-cyan">×${state[countKey]}</b>`,
        sub: description,
        side: buttons,
      })
    );
  }
  return `
    ${state.run.battle.unit[state.run.battle.actor].itemUsed ? '<div class="notice warn">아이템은 한 턴에 하나만 쓸 수 있어. 다음 턴에 다시 열어 봐.</div>' : ''}
    <div class="list-col">${rows.join('') || '<div class="empty-row">쓸 수 있는 아이템이 없어.</div>'}</div>`;
}

function holdEffect(state) {
  const { battle } = state.run;
  const floorId = state.currentFloor;
  const { enemy, legacy } = battle;
  const gauge = battle.unit.gemchan.gauge;
  if (legacy.chaser) {
    return chaserHold({
      chaser: legacy.chaser,
      calcGauge: gauge,
      floorId,
      turn: battle.round,
    });
  }
  const waveEffect =
    enemy.wave &&
    waveHold({
      wave: enemy.wave,
    });
  return (
    waveEffect ||
    {
      B2F: {
        name: '환기',
        effect: '이번 독안개 중첩 차단',
      },
      B3F: {
        name: '접지',
        effect: '이번 과전류 피해 차단',
      },
      B4F: {
        name: '해동',
        effect: '이번 공격의 스킬 동결 방지',
      },
      B5F: {
        name: '교란',
        effect: '이번 공격의 방어막 관통 절반',
      },
      B7F: {
        name: '배기',
        effect: '이번 필드 화상 차단 · 과열 −1',
      },
      B10F: {
        name: '환기 · 접지',
        effect: '이번 필드 피해 차단',
      },
    }[floorId] || {
      name: '집중 보호',
      effect: '다음 피격에 연산이 끊기지 않음',
    }
  );
}
const infoLine = (label, value) => `<div class="info-line"><span>${label}</span><b>${value}</b></div>`;

export function details(state, data) {
  const { battle, intent, snapshot, hits, targets } = readIntent(state, data);
  const { enemy } = battle;
  const monster = data.monstersById[enemy.id] ?? data.chasersById[enemy.id];
  const waveInfo = enemy.wave
    ? waveStatus({
        wave: enemy.wave,
        enemy,
        turn: battle.round,
      })
    : null;
  const floor = data.floors[state.currentFloor];
  const axiom = B9F_AXIOMS.find(rule => rule.id === battle.legacy.axiom);
  const hold = holdEffect(state);
  return `
    <div class="card">
      <div class="card-title">다음 행동 · ${escapeHtml(snapshot.displayName)}</div>
      ${infoLine('대상', intent.cancelled ? '행동 취소' : intent.target === 'all' ? '아군 전체' : targets.map(heroName).join('') || '자신')}
      ${intent.target === 'self' ? '' : infoLine('대응', `${RESPONSE_NAMES[intent.answer]} · 성공하면 자세 +27, 피해 −40%`)}
      ${infoLine('자세', `${battle.posture}/${battle.threshold} · 가득 차면 행동 취소`)}
      ${battle.pressure ? infoLine('압박', `${battle.pressure}/2 · 2가 되면 방어막 관통 처형 공격`) : ''}
    </div>
    ${combatUI.details(
      state,
      data,
      targets,
      hits,
      `<div class="card">
      ${infoLine('보류', `${hold.name} · ${hold.effect}`)}
      <button type="button" class="cta-btn secondary" data-action="battle-end">보류하지 않고 턴 종료</button>
    </div>`
    )}${waveInfo ? `<div class="card"><div class="card-title">${waveInfo.badge || waveInfo.chip}</div><p class="card-text">${waveInfo.detail}</p></div>` : ''}
    <div class="card">
      <div class="card-title">${escapeHtml(enemy.name)}</div>
      ${infoLine('방어력', enemy.def)}
      <p class="card-text">${monster?.passiveDesc || '특수 기믹 없음'}</p>
      ${monster?.tactic ? `<p class="card-text">공략 · ${monster.tactic}</p>` : ''}
    </div>
    <div class="card">
      <div class="card-title">${state.currentFloor} 필드</div>
      <p class="card-text">${floor.fieldGimmick?.desc || '특수 기믹 없음'}</p>
      ${axiom ? `<p class="card-text">${axiom.name} · ${axiom.desc}</p>` : ''}
    </div>
    `;
}

export function initiativeDetails(state, data) {
  const { battle } = state.run;
  const renderRow = (turn, label) => initiativeRow(battle, turn, label);
  return `
    <div class="section-title">이번 라운드 · R${battle.round}</div>
    <div class="list-col">${battle.order.map(turn => renderRow(turn, turnStatus(turn))).join('')}</div>
    <div class="section-title">다음 라운드 예상</div>
    <div class="list-col">${nextOrder(state, data)
      .map(nextTurn => {
        const currentTurn = battle.order.find(turn => turn.id === nextTurn.id);
        const speedDelta = nextTurn.spd - currentTurn.spd;
        return renderRow(nextTurn, speedDelta ? `속도 ${signed(speedDelta)}` : '속도 그대로');
      })
      .join('')}</div>
    <p class="muted">속도가 높은 순서로 행동해. 가속은 +10, 감속은 −12로 다음 라운드에 한 번 적용돼.</p>`;
}

function initiativeRow(battle, turn, label) {
  return `
    <div class="item-row">
      <div class="item-info"><span class="item-title"><b class="mono">${turn.index + 1}</b><span>${escapeHtml(actorName(battle, turn.id))}</span></span></div>
      <div class="item-side"><b class="mono">SPD ${turn.spd}</b><span class="s-pill">${label}</span></div>
    </div>`;
}

export function battleLog(entries) {
  return entries.length === 0
    ? '<div class="empty-row">아직 기록이 없어.</div>'
    : `<ol class="log-list">${entries
        .toReversed()
        .map(entry => `<li class="log-line ${entry.tone}">${escapeHtml(entry.text)}</li>`)
        .join('')}</ol>`;
}
const logChange = (label, delta) => (delta ? `${label} ${signed(delta)}` : '');
const joinLog = (...parts) => parts.filter(Boolean).join(' · ');

export function snapshot(state) {
  const { battle } = state.run;
  return {
    round: battle.round,
    actor: battle.actor,
    seq: battle.intent.seq,
    aim: battle.intent.target === 'threat' ? targetsOf(state, battle)[0] : null,
    taunt: battle.intent.tauntBy,
    move: battle.intent.snapshot.displayName,
    cancelled: battle.intent.cancelled,
    enemy: battle.enemy.name,
    enemyHp: battle.enemy.hp + (battle.enemy.wave?.aux || 0),
    enemyShield: battle.enemy.shield,
    posture: battle.posture,
    logLength: battle.log.length,
    party: Object.fromEntries(
      state.party.map(hero => [
        hero.id,
        {
          hp: hero.hp,
          shield: battle.unit[hero.id].shield,
        },
      ])
    ),
  };
}

export function actionLog(before, after, actionName, forecast, messages = []) {
  const actorLabel = heroName(before.actor);
  const damage = forecast?.valid
    ? Math.max(0, before.enemyHp - forecast.enemyHpAfter - (forecast.auxHpAfter ?? 0))
    : 0;
  const entries = [
    {
      tone: damage ? 'dmg' : 'def',
      text: joinLog(
        `${actorLabel} · ${actionName}`,
        damage ? `적 HP −${damage}` : '',
        forecast?.valid ? logChange('자세', forecast.postureAfter - before.posture) : '',
        forecast?.responds ? '대응 성공' : '',
        forecast?.cancels && !before.cancelled ? '자세 붕괴' : ''
      ),
    },
  ];
  combatUI.changeLog(before, after, entries);
  for (const message of messages) {
    entries.push({
      tone: 'sys',
      text: message,
    });
  }
  if (after && after.seq > before.seq) {
    const cancelled = before.cancelled || forecast?.cancels;
    const hpChanges = Object.entries(before.party)
      .map(([heroId, previous]) =>
        joinLog(
          logChange(`${heroName(heroId)} HP`, after.party[heroId].hp - previous.hp),
          after.party[heroId].hp <= 0 && previous.hp > 0 ? '전투불능' : ''
        )
      )
      .filter(Boolean)
      .join(', ');
    entries.push({
      tone: hpChanges ? 'dmg' : 'sys',
      text: cancelled
        ? `${before.enemy} · 자세가 무너져 행동하지 못했다`
        : `${before.enemy} · ${before.move}${hpChanges ? ` · ${hpChanges}` : ' · 피해 없음'}`,
    });
  }
  if (after && after.round > before.round) {
    entries.push({
      tone: 'sys',
      text: `${after.round}라운드 시작`,
    });
  }
  return entries;
}
