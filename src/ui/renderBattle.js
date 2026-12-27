/**
 * The battle screen: enemies on top, both allies side by side in the middle, the acting member's four skills
 * under the thumb. Every number comes from the engine's read-only quotes (`preview`, `incoming`), and every
 * button carries the command it was drawn for, so a stale tap is refused instead of hitting another turn.
 *
 * `ui` is what the player has open, never part of the save:
 * { chant: blood chant armed, skill: id of an ally skill that waits for its target }
 */

import { B9F_AXIOMS } from '../engine/combat.js';
import { chaserHold } from '../engine/chasers.js';
import { HEROES, member } from '../engine/party.js';
import { ITEMS, commandFor, incoming, nextOrder, preview, quoteAction, targetsOf } from '../engine/partyCombat.js';
import { getEffectiveStats } from '../engine/stats.js';
import { RESPONSE_NAMES } from '../engine/tactics.js';
import { waveHold, waveStatus } from '../engine/waves.js';
import { ITEM_RARITY, renderItemRowHtml } from './gearSlots.js';
import { escapeHtml, heroName, signed } from './heroes.js';
import { icon } from './icons.js';
import { orderName, orderStatusText } from './renderHeader.js';

const pct = (value, max) => Math.min(100, Math.max(0, Math.round((value / Math.max(1, max)) * 100)));
const isAttack = (skill) => ['magic', 'physical'].includes(skill.kind);
const KIND = { magic: '마법', physical: '물리', defense: '방어', utility: '보조' };
const TIER = {
  normal: ['일반', ''], elite: ['정예', 'elite'], pursuer: ['추격자', 'boss'], boss: ['수문장', 'boss'], final: ['최종 보스', 'boss'],
};
const MARKS = { arcane: '비전 표식', breach: '균열 표식' };

const REASONS = {
  silenced: '침묵', frozen: '빙결', cannot_taunt: '도발할 단일 공격 없음', free_limit: '무료 시전 한도', chant_hp: 'HP 부족',
  chant_spent: '영창 사용함', invalid_target: '대상 없음', unavailable_item: '이번 턴 사용함', cannot_rescue: '구조 불가',
  flee_blocked: '도주할 수 없는 전투야', wrong_actor: '지금 차례가 아니야', stale_action: '상황이 바뀌었어. 다시 눌러 줘',
};
export const reasonText = (reason) => REASONS[reason] || '지금은 쓸 수 없어';

/* ---------- Enemy side ---------- */

const pill = (text, tone = '') => `<span class="s-pill ${tone}">${text}</span>`;

function getIntent(session, data) {
  const { battle } = session.run;
  const { intent } = battle;
  const { snapshot } = intent;
  const targets = targetsOf(session, battle);
  const hits = Object.fromEntries(targets.map((id) => [id, incoming(session, data, battle, id)]));
  const damage = targets.map((id) => hits[id].hits.reduce((sum, hit) => sum + hit.incoming, 0));
  const total = Math.max(0, ...damage);
  const type = total > 0 || intent.target !== 'self' ? 'attack' : snapshot.shield ? 'guard' : 'debuff';
  const value = intent.cancelled
    ? '취소'
    : type === 'attack'
      ? damage.map((n) => `−${n}`).join('/')
      : snapshot.shield ? `+${snapshot.shield}` : '강화';
  const who = intent.target === 'all' ? '전체' : targets.length ? heroName(targets[0]) : '자신';
  return { battle, intent, snapshot, targets, hits, type: intent.cancelled ? 'guard' : type, value, who };
}

function renderIntentPills({ battle, intent, snapshot, hits }) {
  const pierce = Math.max(0, ...Object.values(hits).map((hit) => hit.pierceBP));
  const status = Math.max(0, ...Object.values(hits).map((hit) => hit.statusBP));
  const { enemy } = battle;
  const wave = enemy.wave ? waveStatus({ wave: enemy.wave, enemy, turn: battle.round }) : {};
  return [
    intent.cancelled
      ? pill('자세 붕괴 · 행동 취소', 'good')
      : intent.answeredBy
        ? pill(`${heroName(intent.answeredBy)} 대응 · 피해 −40%`, 'good')
        : intent.target === 'self' ? '' : pill(`대응 ${RESPONSE_NAMES[intent.answer]}`, 'info'),
    intent.source === 'punish' ? pill('붕괴 처형', 'bad') : battle.pressure === 1 && !intent.answeredBy && !intent.cancelled ? pill('대응 놓치면 처형', 'bad') : '',
    pierce ? pill(`관통 ${pierce / 100}%`, 'warn') : '',
    status ? pill(`상태이상 ${Math.round(status / 100)}%`, 'curse') : '',
    snapshot.reflect || enemy.reflect ? pill('마법 반사', 'curse') : '',
    enemy.shield ? pill(`보호막 ${enemy.shield}`, 'info') : '',
    battle.exposedSeq === intent.seq ? pill('빈틈 · 피해 증가', 'good') : '',
    battle.mark ? pill(MARKS[battle.mark.kind], 'info') : '',
    enemy.iceShell ? pill(`빙갑 ${enemy.iceShell}`, 'info') : '',
    enemy.poison ? pill(`독 ${enemy.poison}`, 'good') : '',
    enemy.burn ? pill(`화상 ${enemy.burn}`, 'warn') : '',
    enemy.chill ? pill(`냉기 ${enemy.chill}`, 'info') : '',
    enemy.infernoStacks ? pill(`과열 ${enemy.infernoStacks}`, 'bad') : '',
    enemy.gauge ? pill(`적 연산 ${enemy.gauge}`, 'curse') : '',
    wave.badge ? pill(wave.badge, 'curse') : '',
    wave.banner ? pill(wave.banner, 'bad') : '',
    wave.chip && !wave.bar ? pill(wave.chip, 'curse') : '',
  ].filter(Boolean).join('');
}

/** Current value in full colour, and the part that this turn's strongest single action could change as a ghost. */
function renderEnemyBars(battle, reach) {
  const { enemy } = battle;
  const hp = pct(enemy.hp, enemy.maxHp);
  const hpAfter = pct(reach.hp, enemy.maxHp);
  const pose = pct(battle.posture, battle.threshold);
  const poseAfter = pct(reach.posture, battle.threshold);
  return `
    <span class="bar-group">
      <span class="bar-meta">
        <span class="bar-label">HP</span>
        <span class="bar-num mono">${enemy.hp} / ${enemy.maxHp}${reach.hp < enemy.hp ? ` <small class="num-crimson">최대 −${enemy.hp - reach.hp}</small>` : ''}</span>
      </span>
      <span class="bar-track lg">
        <span class="bar-fill fill-hp-now" style="width:${hp}%"></span>
        <span class="bar-ghost fill-hp" style="left:0;width:${hpAfter}%"></span>
      </span>
      <span class="bar-meta">
        <span class="bar-label">자세</span>
        <span class="bar-num mono num-amber">${battle.posture}/${battle.threshold}${reach.posture > battle.posture ? ` <small>최대 +${reach.posture - battle.posture}</small>` : ''}</span>
      </span>
      <span class="bar-track">
        <span class="bar-fill fill-poise" style="width:${pose}%"></span>
        <span class="bar-ghost fill-poise-proj" style="left:${pose}%;width:${Math.max(0, poseAfter - pose)}%"></span>
      </span>
    </span>`;
}

/** The second enemy: a vanguard or core that takes the hits first, or a reserve that waits behind. */
function renderSecondEnemy(battle, reach) {
  const { enemy } = battle;
  if (!enemy.wave) return '';
  const status = waveStatus({ wave: enemy.wave, enemy, turn: battle.round });
  if (!status.bar) return '';
  const blocking = enemy.wave.aux > 0;
  const { label, value, max } = status.bar;
  const after = blocking ? Math.max(0, reach.aux) : value;
  return `
    <button type="button" class="enemy-card minion ${blocking ? 'targeted' : ''}" data-action="battle-enemy" aria-label="${label} 정보">
      <span class="enemy-head">
        <span class="enemy-name-row"><span class="role-badge minion">${blocking ? '전위' : '후열'}</span><span class="enemy-name">${label}</span></span>
        ${blocking ? '<span class="target-dot">타깃</span>' : ''}
      </span>
      <span class="intent-row debuff"><span class="intent-left"><span class="intent-name">${status.chip}</span></span></span>
      <span class="bar-group">
        <span class="bar-meta"><span class="bar-label">HP</span><span class="bar-num mono">${value} / ${max}</span></span>
        <span class="bar-track lg">
          <span class="bar-fill fill-minion-now" style="width:${pct(value, max)}%"></span>
          <span class="bar-ghost fill-minion" style="left:0;width:${pct(after, max)}%"></span>
        </span>
      </span>
      <span class="status-pills">${blocking ? pill('먼저 공격해야 함', 'curse') : ''}</span>
    </button>`;
}

function renderEnemyZone(session, data, reach) {
  const info = getIntent(session, data);
  const { battle, intent, snapshot, type, value, who } = info;
  const { enemy } = battle;
  const [tier, tierCls] = TIER[enemy.tier] || TIER.normal;
  const second = renderSecondEnemy(battle, reach);
  const blocked = enemy.wave?.aux > 0;
  const intentIcon = icon(type === 'attack' ? 'sword' : type === 'guard' ? 'shield' : 'spark');
  return `
    <section class="enemy-zone" aria-label="적 진영">
      <div class="enemy-grid ${second ? 'two' : ''}">
        <button type="button" class="enemy-card ${blocked ? '' : 'targeted'}" data-action="battle-enemy" aria-label="${escapeHtml(enemy.name)} 정보">
          <span class="enemy-head">
            <span class="enemy-name-row"><span class="role-badge ${tierCls}">${tier}</span><span class="enemy-name">${escapeHtml(enemy.name)}</span></span>
            ${blocked ? '<span class="s-pill">정보</span>' : '<span class="target-dot">타깃</span>'}
          </span>
          <span class="intent-row ${type}">
            <span class="intent-left">${intentIcon}<span class="intent-name">${escapeHtml(snapshot.displayName)}</span><span class="intent-who">${intent.cancelled ? '' : who}</span></span>
            <span class="intent-val mono">${value}</span>
          </span>
          ${renderEnemyBars(battle, reach)}
          <span class="status-pills">${renderIntentPills(info)}</span>
        </button>
        ${second}
      </div>
    </section>`;
}

/* ---------- Allies ---------- */

function allyStatusPills(session, data, id) {
  const { battle } = session.run;
  const u = battle.unit[id];
  const { fx, legacy } = u;
  const hit = targetsOf(session, battle).includes(id) ? incoming(session, data, battle, id) : null;
  return [
    hit?.dodgeBP ? pill(`회피 ${Math.round(hit.dodgeBP / 100)}%`) : '',
    hit?.stunBP ? pill(`기절 ${Math.round(hit.stunBP / 100)}%`, 'bad') : '',
    battle.intent.tauntBy === id ? pill('도발 중', 'warn') : '',
    u.focusGuard ? pill('집중 보호', 'info') : '',
    fx.stun ? pill('기절', 'bad') : '',
    fx.silence ? pill('침묵', 'bad') : '',
    fx.poison ? pill(`독 ${fx.poison}`, 'bad') : '',
    fx.burn ? pill(`화상 ${fx.burn}`, 'bad') : '',
    fx.chill ? pill(`냉기 ${fx.chill}`, 'info') : '',
    fx.disrupted ? pill('집중 끊김', 'bad') : '',
    fx.nextSlow ? pill('감속', 'warn') : '',
    fx.nextHaste ? pill('가속', 'good') : '',
    legacy.frozen ? pill('스킬 빙결', 'info') : '',
    legacy.cursed ? pill('일시 저주', 'bad') : '',
  ].filter(Boolean).join('');
}

/** gemchan charges calculation, gptchan draws attention. Both sit in the same place, so the cards stay level. */
function renderThirdBar(battle, id, isTarget) {
  const u = battle.unit[id];
  if (id === 'gemchan') {
    const tone = u.gauge >= 100 ? 'num-amber' : u.gauge >= 50 ? 'num-cyan' : '';
    return `
      <span class="bar-group">
        <span class="bar-meta"><span class="bar-label">연산</span><span class="bar-num mono ${tone}">${u.gauge}%</span></span>
        <span class="bar-track"><span class="calc-mid-tick"></span><span class="bar-fill fill-calc" style="width:${u.gauge}%"></span></span>
      </span>`;
  }
  const sum = HEROES.reduce((n, hero) => n + battle.unit[hero].threat, 0);
  return `
    <span class="bar-group">
      <span class="bar-meta"><span class="bar-label">위협</span><span class="bar-num mono ${isTarget ? 'num-amber' : ''}">${u.threat}</span></span>
      <span class="bar-track"><span class="bar-fill fill-poise" style="width:${pct(u.threat, sum)}%"></span></span>
    </span>`;
}

function renderAllyCard(session, data, id, pick) {
  const { battle } = session.run;
  const m = member(session, id);
  const u = battle.unit[id];
  const st = getEffectiveStats(session, data, id);
  const entry = battle.order.find((e) => e.id === id);
  const acting = battle.actor === id;
  const isTarget = targetsOf(session, battle).includes(id);
  const forecast = isTarget ? incoming(session, data, battle, id) : { hpAfterHit: m.hp };
  const after = pick ? pick.allies[id] : null;
  const post = pick ? pick.incoming[id].hpAfterHit : forecast.hpAfterHit;
  const down = m.hp <= 0;
  const state = down ? pill('전투불능', 'bad') : acting ? pill('행동 중', 'info') : pill(orderStatusText(entry));
  const shield = after ? after.shield : u.shield;
  const inner = `
    <span class="ally-head"><b>${heroName(id)}</b>${pick ? pill(`여기에 · 방어막 ${signed(after.shield - u.shield)}`, 'info') : state}</span>
    <span class="bar-group">
      <span class="bar-meta">
        <span class="bar-label">HP</span>
        <span class="bar-num mono">${m.hp}${isTarget && !down ? ` → <b class="${post < m.hp ? 'num-crimson' : 'num-emerald'}">${post}</b>` : `<small>/${st.maxHp}</small>`}${shield ? ` <b class="num-cyan">${icon('shield')}${shield}</b>` : ''}</span>
      </span>
      <span class="bar-track lg">
        <span class="bar-fill fill-hp-now" style="width:${pct(m.hp, st.maxHp)}%"></span>
        <span class="bar-ghost fill-hp" style="left:0;width:${pct(post, st.maxHp)}%"></span>
      </span>
    </span>
    <span class="ally-sub">
      <span class="bar-group">
        <span class="bar-meta"><span class="bar-label">MP</span><span class="bar-num mono num-cyan">${m.mp}<small>/${st.maxMp}</small></span></span>
        <span class="bar-track"><span class="bar-fill fill-mp" style="width:${pct(m.mp, st.maxMp)}%"></span></span>
      </span>
      ${renderThirdBar(battle, id, isTarget)}
    </span>
    <span class="status-pills">${down ? pill('아이템에서 응급 구조') : allyStatusPills(session, data, id) || pill('이상 없음')}</span>`;
  const cls = `ally-card ${acting ? 'is-acting' : ''} ${down ? 'is-down' : ''} ${pick ? 'is-pick' : ''}`;
  return pick
    ? `<button type="button" class="${cls}" data-hero="${id}" data-action="battle-target" data-target="${id}">${inner}</button>`
    : `<article class="${cls}" data-hero="${id}" aria-label="${heroName(id)}">${inner}</article>`;
}

/* ---------- Skills ---------- */

/** The target a skill card counts with before one is picked: whoever the enemy is about to hit. */
function defaultTarget(session, skill) {
  if (skill.target !== 'ally') return undefined;
  const living = session.party.filter((m) => m.hp).map((m) => m.id);
  return targetsOf(session, session.run.battle).find((id) => living.includes(id)) ?? living[0];
}

/** Living allies a skill can be given to, or [] for a skill that needs no choice. */
export function getAllyTargets(session, skill) {
  return skill.target === 'ally' ? session.party.filter((m) => m.hp > 0).map((m) => m.id) : [];
}

/**
 * The command behind a skill card and what the engine says about it. Only MP spells can be chanted: the other
 * cards keep working normally while the chant is armed.
 */
export function quoteSkill(session, data, skill, target, chantArmed) {
  const build = (chant) => {
    const command = commandFor(session, 'cast', skill.id, target, chant);
    return { command, chant, quote: quoteAction(session, data, command) };
  };
  const armed = chantArmed ? build(true) : null;
  return armed && armed.quote.reason !== 'chant_skill' ? armed : build(false);
}

function dealtDamage(battle, forecast) {
  const { enemy } = battle;
  const aux = enemy.wave?.aux || 0;
  // A new wave or a broken guard can leave more HP than before. The blow itself then removed the rest.
  const hp = forecast.enemyHpAfter > enemy.hp ? enemy.hp : enemy.hp - forecast.enemyHpAfter;
  return hp + Math.max(0, aux - (forecast.auxHpAfter ?? 0)) * (aux > 0 ? 1 : 0) + Math.max(0, enemy.shield - forecast.enemyShieldAfter);
}

/** Everything one card needs: quote, forecast, the big number and what stops the cast. */
function getSkillCard(session, data, id, chantArmed) {
  const { battle } = session.run;
  const actor = member(session, battle.actor);
  const base = data.skillsById[id];
  const target = defaultTarget(session, base);
  const { command, chant, quote } = quoteSkill(session, data, base, target, chantArmed);
  const skill = quote.skill ?? base;
  const forecast = quote.ok ? preview(session, data, command) : null;
  let blocked = '';
  if (!quote.ok) {
    const ready = battle.unit[battle.actor].readyAt[id];
    if (quote.reason === 'cooldown') blocked = `R${ready}부터`;
    else if (quote.reason === 'cost') blocked = battle.unit[battle.actor].ap < base.ap ? 'AP 부족' : 'MP 부족';
    else blocked = reasonText(quote.reason);
  }
  const attack = isAttack(base);
  let value = '—';
  if (forecast?.valid) {
    if (attack) value = dealtDamage(battle, forecast);
    else {
      const who = forecast.target && HEROES.includes(forecast.target) ? forecast.target : battle.actor;
      const gain = forecast.allies[who].shield - battle.unit[who].shield;
      const mp = forecast.allies[battle.actor].mp - actor.mp + quote.cost.mp;
      value = gain > 0 ? `+${gain}` : mp > 0 ? `MP +${mp}` : '보조';
    }
  }
  return { id, base, skill, target, chant, quote, forecast, blocked, attack, value };
}

function renderSkillCard(card, session, selected) {
  const { battle } = session.run;
  const { id, base, skill, chant, quote, forecast, blocked, attack, value } = card;
  const cost = quote.cost ?? { ap: base.ap, mp: base.mp, hp: 0 };
  const costText = [`AP${cost.ap}`, cost.hp ? `HP${cost.hp}` : cost.mp ? `MP${cost.mp}` : ''].filter(Boolean).join(' ');
  const posture = forecast ? Math.max(0, forecast.postureAfter - battle.posture) : 0;
  let tag = '';
  if (blocked) tag = `<span class="tag-pill warn">${blocked}</span>`;
  else if (quote.confirmationRequired) tag = '<span class="tag-pill warn">HP≤15%</span>';
  else if (forecast.cancels && !battle.intent.cancelled) tag = '<span class="tag-pill break">붕괴</span>';
  else if (forecast.responds) tag = '<span class="tag-pill counter">대응</span>';
  const tone = attack ? (base.extraPoise >= 8 ? 'brk' : 'atk') : 'def';
  const allies = getAllyTargets(session, base);
  const foot = allies.length ? (allies.length > 1 ? '아군 지정' : `${heroName(allies[0])}에게`) : posture ? `${KIND[skill.kind]} · 자세 +${posture}` : KIND[skill.kind];
  const cls = [
    forecast?.responds ? 'counter-glow' : '',
    chant ? 'blood-mode' : '',
    selected ? 'is-selected' : '',
  ].join(' ');
  return `
    <button type="button" class="skill-card ${cls}" data-action="battle-skill" data-skill-id="${id}" ${quote.ok ? '' : 'disabled'} ${selected ? 'aria-pressed="true"' : ''}>
      <span class="skill-top"><span class="skill-name">${skill.name}</span><span class="skill-cost mono ${cost.hp ? 'blood' : ''}">${costText}</span></span>
      <span class="skill-big mono ${tone}">${attack ? '' : icon('shield')}${value}</span>
      <span class="skill-foot"><span class="skill-tag">${foot}</span>${tag}</span>
    </button>`;
}

function renderTurnRow(session, data, ui) {
  const { battle } = session.run;
  const u = battle.unit[battle.actor];
  const pips = Array.from({ length: Math.max(2, u.ap) }, (_, i) => `<i class="ap-pip ${i < u.ap ? 'on' : ''}"></i>`).join('');
  let right = '';
  if (battle.actor === 'gemchan') {
    const reason = getChantBlock(session, data);
    right = `<button type="button" class="blood-toggle ${ui.chant ? 'on' : ''}" data-action="battle-chant" aria-pressed="${Boolean(ui.chant)}" ${reason ? 'disabled' : ''}><i class="blood-dot"></i>혈액 영창${reason ? ` · ${reason}` : ''}</button>`;
  } else {
    const target = battle.intent.cancelled ? '없음' : battle.intent.target === 'all' ? '전체' : targetsOf(session, battle).map(heroName).join('') || '없음';
    right = `<span class="s-pill">적의 표적 · ${target}</span>`;
  }
  return `
    <div class="turn-row">
      <b>${heroName(battle.actor)}의 턴</b>
      <span class="ap-box"><span class="bar-label mono">AP</span><span class="ap-pips" aria-label="행동력 ${u.ap}">${pips}</span></span>
      ${right}
    </div>`;
}

/** Why the blood chant cannot be armed at all, or ''. Each card still checks its own HP cost. */
function getChantBlock(session, data) {
  const { battle } = session.run;
  if (battle.unit.gemchan.chantUsed) return '사용함';
  if (battle.unit.gemchan.fx.silence) return '침묵';
  const quotes = member(session, 'gemchan').equippedSkills.map((id) => quoteAction(session, data, commandFor(session, 'cast', id, undefined, true)));
  const usable = quotes.filter((q) => q.reason !== 'chant_skill' && q.reason !== 'invalid_target');
  if (usable.length === 0) return '대상 술식 없음';
  return usable.every((q) => q.reason === 'chant_hp') ? 'HP 부족' : '';
}

/** Total stock and whether anything in the item drawer can be used now. */
function countItems(session) {
  return Object.values(ITEMS).reduce((sum, key) => sum + (session[key] || 0), 0);
}

/* ---------- Screen ---------- */

export function renderBattleHtml(session, data, ui) {
  const { battle } = session.run;
  const actor = member(session, battle.actor);
  const cards = actor.equippedSkills.map((id) => getSkillCard(session, data, id, Boolean(ui.chant)));
  const living = cards.filter((card) => card.forecast?.valid);
  const reach = {
    hp: Math.min(battle.enemy.hp, ...living.map((card) => card.forecast.enemyHpAfter)),
    aux: Math.min(battle.enemy.wave?.aux ?? 0, ...living.map((card) => card.forecast.auxHpAfter ?? 0)),
    posture: Math.max(battle.posture, ...living.map((card) => card.forecast.postureAfter)),
  };
  const picked = cards.find((card) => card.id === ui.skill && card.quote.ok) || null;
  const pickFor = (id) => {
    if (!picked || !member(session, id).hp) return null;
    const forecast = preview(session, data, commandFor(session, 'cast', picked.id, id, picked.chant));
    return forecast.valid ? forecast : null;
  };
  return `
    <div class="combat-wrap" data-actor="${battle.actor}">
      ${renderEnemyZone(session, data, reach)}
      <section class="ally-grid" aria-label="아군 진영">${HEROES.map((id) => renderAllyCard(session, data, id, pickFor(id))).join('')}</section>
      <section class="thumb-zone" aria-label="${heroName(battle.actor)} 행동">
        ${picked ? `<div class="turn-row is-pick"><b>${picked.skill.name}</b><span class="card-text">누구에게 쓸까? 위 카드를 눌러 줘.</span><button type="button" class="pill-btn" data-action="battle-cancel">취소</button></div>` : renderTurnRow(session, data, ui)}
        <div class="skill-grid">${cards.map((card) => renderSkillCard(card, session, card === picked)).join('')}</div>
        <div class="combat-actions">
          <button type="button" class="act-btn" data-action="battle-items">아이템 <span class="mono num-cyan">×${countItems(session)}</span></button>
          <button type="button" class="act-btn primary" data-action="battle-hold">턴 종료 · 보류</button>
          <button type="button" class="act-btn" data-action="battle-log">기록</button>
        </div>
      </section>
    </div>`;
}

export function renderBattleView(container, session, data, ui) {
  container.innerHTML = renderBattleHtml(session, data, ui);
}

/* ---------- Drawers ---------- */

const ITEM_INFO = {
  potion: ['회복 포션', 'HP 회복 · AP 1'], mana_potion: ['초급 마력 회복 포션', 'MP +20 · AP 1'],
  ether_ampoule: ['고농축 에테르 앰플', 'MP +38 · AP 1'], antidote: ['연금 해독제', '독·화상·냉기·기절·침묵 해제 · AP 1'],
  chant_elixir: ['영창 가속 엘릭서', '3턴 동안 MP 회복 증가 · AP 1'], unstable_mana_drink: ['불안정 마력 드링크', 'MP +30 · HP −6 · AP 0'],
};

/** Rescue comes first when someone is down. Every item row has one button per living member. */
export function renderBattleItemsHtml(session, data) {
  const rows = [];
  for (const m of session.party.filter((x) => x.hp <= 0)) {
    const quote = quoteAction(session, data, commandFor(session, 'rescue', null, m.id));
    rows.push(renderItemRowHtml({
      rarity: '희귀', name: `응급 구조 · ${heroName(m.id)}`,
      sub: 'AP 2와 회복 포션 1개 · HP 25%로 일어나 다음 라운드부터 행동 · 전투당 1회',
      side: `<button type="button" class="pill-btn accent" data-action="battle-rescue" data-target="${m.id}" ${quote.ok ? '' : 'disabled'}>${quote.ok ? '구조' : quote.reason === 'cost' ? 'AP 부족' : '불가'}</button>`,
    }));
  }
  for (const [id, key] of Object.entries(ITEMS)) {
    if (!(session[key] > 0)) continue;
    const [name, desc] = ITEM_INFO[id];
    const buttons = session.party.filter((m) => m.hp > 0).map((m) => {
      const quote = quoteAction(session, data, commandFor(session, 'item', id, m.id));
      return `<button type="button" class="pill-btn accent" data-action="battle-item" data-item-id="${id}" data-target="${m.id}" data-name="${name}" ${quote.ok ? '' : `disabled title="${reasonText(quote.reason)}"`}>${heroName(m.id)}</button>`;
    }).join('');
    rows.push(renderItemRowHtml({ rarity: ITEM_RARITY[id], name, pills: `<b class="mono num-cyan">×${session[key]}</b>`, sub: desc, side: buttons }));
  }
  const used = session.run.battle.unit[session.run.battle.actor].itemUsed;
  return `
    ${used ? '<div class="notice warn">아이템은 한 턴에 하나만 쓸 수 있어. 다음 턴에 다시 열어 봐.</div>' : ''}
    <div class="list-col">${rows.join('') || '<div class="empty-row">쓸 수 있는 아이템이 없어.</div>'}</div>`;
}

/** What holding does this turn. The first hold of an enemy action also answers the field, wave or hunter. */
function describeHold(session) {
  const { battle } = session.run;
  const floor = session.currentFloor;
  const { enemy, legacy } = battle;
  const gauge = battle.unit.gemchan.gauge;
  if (legacy.chaser) return chaserHold({ chaser: legacy.chaser, calcGauge: gauge, floorId: floor, turn: battle.round });
  const wave = enemy.wave && waveHold({ wave: enemy.wave });
  if (wave) return wave;
  return {
    B2F: { name: '환기', effect: '이번 독안개 중첩 차단' },
    B3F: { name: '접지', effect: '이번 과전류 피해 차단' },
    B4F: { name: '해동', effect: '이번 공격의 스킬 동결 방지' },
    B5F: { name: '교란', effect: '이번 공격의 방어막 관통 절반' },
    B7F: { name: '배기', effect: '이번 필드 화상 차단 · 과열 −1' },
    B10F: { name: '환기 · 접지', effect: '이번 필드 피해 차단' },
  }[floor] || { name: '집중 보호', effect: '다음 피격에 연산이 끊기지 않음' };
}

const line = (label, text) => `<div class="info-line"><span>${label}</span><b>${text}</b></div>`;

export function renderEnemyInfoHtml(session, data) {
  const { battle, intent, snapshot, hits, targets } = getIntent(session, data);
  const { enemy } = battle;
  const mob = data.monstersById[enemy.id] ?? data.chasersById[enemy.id];
  const wave = enemy.wave ? waveStatus({ wave: enemy.wave, enemy, turn: battle.round }) : null;
  const floor = data.floors[session.currentFloor];
  const axiom = B9F_AXIOMS.find((a) => a.id === battle.legacy.axiom);
  const damage = targets.map((id) => {
    const hit = hits[id];
    const sum = hit.hits.reduce((n, h) => n + h.incoming, 0);
    return `${heroName(id)} ${sum} (HP −${hit.maxLoss}${hit.dodgeBP ? ` · 회피 ${Math.round(hit.dodgeBP / 100)}%` : ''})`;
  }).join('<br>');
  const hold = describeHold(session);
  return `
    <div class="card">
      <div class="card-title">다음 행동 · ${escapeHtml(snapshot.displayName)}</div>
      ${line('대상', intent.cancelled ? '행동 취소' : intent.target === 'all' ? '아군 전체' : targets.map(heroName).join('') || '자신')}
      ${damage ? line('예상 피해', damage) : ''}
      ${intent.target === 'self' ? '' : line('대응', `${RESPONSE_NAMES[intent.answer]} · 성공하면 자세 +27, 피해 −40%`)}
      ${line('자세', `${battle.posture}/${battle.threshold} · 가득 차면 행동 취소`)}
      ${battle.pressure ? line('압박', `${battle.pressure}/2 · 2가 되면 방어막 관통 처형 공격`) : ''}
    </div>
    ${wave ? `<div class="card"><div class="card-title">${wave.badge || wave.chip}</div><p class="card-text">${wave.detail}</p></div>` : ''}
    <div class="card">
      <div class="card-title">${escapeHtml(enemy.name)}</div>
      ${line('방어력', enemy.def)}
      <p class="card-text">${mob?.passiveDesc || '특수 기믹 없음'}</p>
      ${mob?.tactic ? `<p class="card-text">공략 · ${mob.tactic}</p>` : ''}
    </div>
    <div class="card">
      <div class="card-title">${session.currentFloor} 필드</div>
      <p class="card-text">${floor.fieldGimmick?.desc || '특수 기믹 없음'}</p>
      ${axiom ? `<p class="card-text">${axiom.name} · ${axiom.desc}</p>` : ''}
    </div>
    <div class="card">
      ${line('보류', `${hold.name} · ${hold.effect}`)}
      <button type="button" class="cta-btn secondary" data-action="battle-end">보류하지 않고 턴 종료</button>
    </div>`;
}

export function renderOrderInfoHtml(session, data) {
  const { battle } = session.run;
  const row = (entry, status) => renderOrderRow(battle, entry, status);
  return `
    <div class="section-title">이번 라운드 · R${battle.round}</div>
    <div class="list-col">${battle.order.map((e) => row(e, orderStatusText(e))).join('')}</div>
    <div class="section-title">다음 라운드 예상</div>
    <div class="list-col">${nextOrder(session, data).map((e) => {
      const now = battle.order.find((x) => x.id === e.id);
      const diff = e.spd - now.spd;
      return row(e, diff ? `속도 ${signed(diff)}` : '속도 그대로');
    }).join('')}</div>
    <p class="muted">속도가 높은 순서로 행동해. 가속은 +10, 감속은 −12로 다음 라운드에 한 번 적용돼.</p>`;
}

function renderOrderRow(battle, entry, status) {
  return `
    <div class="item-row">
      <div class="item-info"><span class="item-title"><b class="mono">${entry.index + 1}</b><span>${escapeHtml(orderName(battle, entry.id))}</span></span></div>
      <div class="item-side"><b class="mono">SPD ${entry.spd}</b><span class="s-pill">${status}</span></div>
    </div>`;
}

export function renderBattleLogHtml(entries) {
  if (entries.length === 0) return '<div class="empty-row">아직 기록이 없어.</div>';
  return `<ol class="log-list">${entries.toReversed().map((e) => `<li class="log-line ${e.tone}">${escapeHtml(e.text)}</li>`).join('')}</ol>`;
}

/* ---------- What just happened ---------- */

const delta = (label, n) => (n ? `${label} ${signed(n)}` : '');
const joined = (...parts) => parts.filter(Boolean).join(' · ');

/** A copy of the numbers a step can change. The engine replaces its objects, so nothing here may be a reference. */
export function readBoard(session) {
  const { battle } = session.run;
  return {
    round: battle.round,
    actor: battle.actor,
    seq: battle.intent.seq,
    move: battle.intent.snapshot.displayName,
    cancelled: battle.intent.cancelled,
    enemy: battle.enemy.name,
    enemyHp: battle.enemy.hp + (battle.enemy.wave?.aux || 0),
    enemyShield: battle.enemy.shield,
    posture: battle.posture,
    logLength: battle.log.length,
    party: Object.fromEntries(session.party.map((m) => [m.id, { hp: m.hp, shield: battle.unit[m.id].shield }])),
  };
}

/**
 * Lines for one command. The engine resolves the enemy's answer in the same call, so the difference between the
 * two boards is split into the action, the enemy's move (when its sequence number went up) and the new round.
 */
export function describeStep(before, after, actionName, forecast, extra = []) {
  const hero = heroName(before.actor);
  const dealt = forecast?.valid ? Math.max(0, before.enemyHp - forecast.enemyHpAfter - (forecast.auxHpAfter ?? 0)) : 0;
  const lines = [{
    tone: dealt ? 'dmg' : 'def',
    text: joined(`${hero} · ${actionName}`, dealt ? `적 HP −${dealt}` : '', forecast?.valid ? delta('자세', forecast.postureAfter - before.posture) : '',
      forecast?.responds ? '대응 성공' : '', forecast?.cancels && !before.cancelled ? '자세 붕괴' : ''),
  }];
  for (const text of extra) lines.push({ tone: 'sys', text });
  if (after && after.seq > before.seq) {
    const broken = before.cancelled || forecast?.cancels;
    const hurt = Object.entries(before.party)
      .map(([id, m]) => joined(delta(`${heroName(id)} HP`, after.party[id].hp - m.hp), after.party[id].hp <= 0 && m.hp > 0 ? '전투불능' : ''))
      .filter(Boolean).join(', ');
    lines.push({
      tone: hurt ? 'dmg' : 'sys',
      text: broken ? `${before.enemy} · 자세가 무너져 행동하지 못했다` : `${before.enemy} · ${before.move}${hurt ? ` · ${hurt}` : ' · 피해 없음'}`,
    });
  }
  if (after && after.round > before.round) lines.push({ tone: 'sys', text: `${after.round}라운드 시작` });
  return lines;
}
