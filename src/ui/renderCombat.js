/**
 * Combat screen renderer (Stage 1~5, B1F~B10F + EX):
 * - Live exact incoming enemy damage preview (`previewEnemyIncomingDamage`) with shield/HP split & lethal highlight
 * - Last-hit feedback pill (`combat.lastPlayerHit`)
 * - Codex mastery bonus badge, B9F Golden Axioms/Automaton/Axiom 3P, B10F Core Cycle/Omega 3P, EX Depth scaling
 */

import {
  getAxiomPhase,
  getCoreCycleStage,
  getEffectiveSkillCost,
  getEnemyIntent,
  getOmegaPhase,
  previewEndTurnDots,
  previewEnemyIncomingDamage,
  previewPlayerSkillEffect,
} from '../engine/combat.js';
import { getCodexMasteryBonus } from '../engine/codex.js';
import { findEquippedEngraving, getActiveCurseCount, hasGear } from '../engine/state.js';
import { hydrateMobArt, renderMobArtHtml } from './assets.js';

const KIND_LABELS = { magic: '마법', physical: '물리', defense: '방어', utility: '보조' };

function formatSkillPreview(p) {
  if (!p) return '';
  if (!p.ok) {
    const reasonText =
      p.reason === 'frozen'
        ? '❄️ 동결 봉인'
        : p.reason === 'silenced'
          ? '🔕 침묵 봉인'
          : p.reason === 'cost'
            ? p.lackAp && p.lackMp
              ? 'AP·MP 부족'
              : p.lackAp
                ? 'AP 부족'
                : 'MP 부족'
            : p.reason === 'not_equipped'
              ? '미장착'
              : '사용 불가';
    return `<div class="skill-preview is-blocked"><span class="sp-chip sp-muted">${reasonText}</span></div>`;
  }

  const chips = [];
  const mainHits = p.hits.filter((h) => h.source === 'main');
  const extraHits = p.hits.filter((h) => h.source !== 'main');

  if (p.reflected > 0) {
    chips.push(`<span class="sp-chip sp-danger">⚠️반사 · 내 HP −${p.reflected}</span>`);
  } else if (p.kind === 'defense') {
    chips.push(`<span class="sp-chip sp-shield">🛡️ +${p.shieldGain}</span>`);
  } else if (p.kind === 'utility') {
    if (p.calcGain > 0) {
      chips.push(`<span class="sp-chip sp-util">⚡ 연산 +${p.calcGain}</span>`);
    } else if (p.calcAfter !== p.calcBefore) {
      chips.push(`<span class="sp-chip sp-util">⚡ 연산 ${p.calcBefore}→${p.calcAfter}</span>`);
    }
  } else if (mainHits.length > 0) {
    const allEvaded = mainHits.every((h) => h.reason === 'evaded');
    const allForcedCrit = mainHits.every((h) => h.forced);
    const dmgCls = p.isOverclock ? 'sp-chip sp-overclock' : 'sp-chip sp-dmg';
    const ico = p.isOverclock ? '⚡' : '⚔️';
    if (allEvaded) {
      chips.push(`<span class="sp-chip sp-muted">💨 회피됨 0</span>`);
    } else if (mainHits.length === 1) {
      const label = allForcedCrit ? `확정 치명 ${p.mainDamage}` : `${p.mainDamage}`;
      chips.push(`<span class="${dmgCls}">${ico} ${label}</span>`);
    } else {
      const vals = mainHits.map((h) => h.hpDamage);
      const allSame = vals.every((v) => v === vals[0]);
      const expr = allSame
        ? `${vals[0]}×${vals.length} (총 ${p.mainDamage})`
        : `${vals.join('+')} (총 ${p.mainDamage})`;
      chips.push(`<span class="${dmgCls}">${ico} ${expr}</span>`);
    }
  }

  if (p.shieldAbsorbed > 0) {
    chips.push(`<span class="sp-chip sp-shield">보호막 ${p.shieldAbsorbed} 흡수</span>`);
  }
  if (extraHits.length > 0) {
    chips.push(`<span class="sp-chip sp-crit">+추가타 ${p.extraDamage} (총 ${p.totalDamage})</span>`);
  }
  if (p.critCase) {
    const pct = Math.round(p.critCase.critRate * 100);
    chips.push(
      `<span class="sp-chip sp-crit">${p.critCase.label} ${p.critCase.totalDamage} (${pct}%)</span>`
    );
  }
  if (p.mpRestore > 0) {
    chips.push(`<span class="sp-chip sp-util">MP +${p.mpRestore}</span>`);
  }
  if (p.poisonAdded > 0) {
    chips.push(`<span class="sp-chip sp-util">적 독 +${p.poisonAdded}</span>`);
  }
  if (p.burnAdded > 0) {
    chips.push(`<span class="sp-chip sp-overclock">적 화상 +${p.burnAdded}</span>`);
  }
  if (p.enemyCalcDrained > 0) {
    chips.push(`<span class="sp-chip sp-util">적 연산 −${p.enemyCalcDrained}</span>`);
  }
  if (p.hpRestored > 0) {
    chips.push(`<span class="sp-chip sp-util">HP +${p.hpRestored}</span>`);
  }
  if (p.kind !== 'utility') {
    if (p.isOverclock) {
      chips.push(`<span class="sp-chip sp-overclock">연산 ${p.calcBefore}→${p.calcAfter}</span>`);
    } else if (p.calcGain > 0) {
      chips.push(`<span class="sp-chip sp-util">연산 +${p.calcGain}</span>`);
    }
  }
  if (p.enemyHpAfter <= 0) {
    chips.push(`<span class="sp-chip sp-kill">🏆 처치 예정</span>`);
  }
  for (const n of p.notes || []) {
    const cls = n.includes('반격') || n.includes('탈진') ? 'sp-chip sp-danger' : 'sp-chip sp-sub';
    chips.push(`<span class="${cls}">${n}</span>`);
  }
  for (const c of p.conditional || []) {
    chips.push(`<span class="sp-chip sp-muted">${c}</span>`);
  }

  return `<div class="skill-preview${p.isOverclock ? ' is-overclock' : ''}">${chips.join('')}</div>`;
}

function formatEndTurnDotPills(dotPrev) {
  if (!dotPrev) return { playerPillHtml: '', enemyPillHtml: '' };

  let playerPillHtml = '';
  if (dotPrev.player.total > 0 || dotPrev.isLethal || dotPrev.mayBeLethal) {
    const isBurnOnly =
      dotPrev.player.parts.length > 0 &&
      dotPrev.player.parts.every((part) => part.id === 'player_burn');
    const icon = isBurnOnly ? '🔥' : '☠️';
    const partsText = dotPrev.player.parts
      .map((part) =>
        part.mistAdded > 0
          ? `${part.label} ${part.amount}(기존 ${part.baseStacks}+안개 ${part.mistAdded})`
          : `${part.label} ${part.amount}`
      )
      .join(' · ');
    const cls =
      dotPrev.isLethal || dotPrev.mayBeLethal || dotPrev.wouldReachZero
        ? 'badge b-danger dot-pill'
        : 'badge b-curse dot-pill';
    const tag = dotPrev.isLethal
      ? ' · 사망 위험'
      : dotPrev.mayBeLethal
        ? ' · 사망 가능'
        : dotPrev.reviveUsed
          ? ' · 부적 생존'
          : '';
    const detail = partsText ? ` (${partsText})` : dotPrev.lethalReason ? ` (${dotPrev.lethalReason})` : '';
    playerPillHtml = `<span class="${cls}">${icon} 턴 종료 나 -${dotPrev.player.total}${detail}${tag}</span>`;
  }

  let enemyPillHtml = '';
  if (dotPrev.enemy.total > 0 || dotPrev.willKillEnemy || dotPrev.mayKillEnemy) {
    const singleBurn =
      dotPrev.enemy.parts.length === 1 && dotPrev.enemy.parts[0].id === 'enemy_burn';
    const icon = singleBurn ? '🔥' : '☠️';
    const partsText =
      dotPrev.enemy.parts.length === 1
        ? `${dotPrev.enemy.parts[0].label} ${dotPrev.enemy.parts[0].stacks}중첩`
        : dotPrev.enemy.parts.map((part) => `${part.label} ${part.amount}`).join(' · ');
    const cls =
      dotPrev.willKillEnemy || dotPrev.mayKillEnemy
        ? 'badge b-overclock dot-pill'
        : 'badge b-good dot-pill';
    const tag = dotPrev.willKillEnemy
      ? ' · 처치 예정'
      : dotPrev.mayKillEnemy
        ? ' · 도트 처치 가능'
        : '';
    const detail = partsText ? ` (${partsText})` : '';
    enemyPillHtml = `<span class="${cls}">${icon} 턴 종료 적 -${dotPrev.enemy.total}${detail}${tag}</span>`;
  }

  return { playerPillHtml, enemyPillHtml };
}

function formatEndTurnDots(dotPrev) {
  if (!dotPrev) return '';
  const hasContent =
    dotPrev.player.total > 0 ||
    dotPrev.enemy.total > 0 ||
    dotPrev.otherEvents.length > 0 ||
    dotPrev.nextEffects.length > 0 ||
    dotPrev.conditional.length > 0 ||
    dotPrev.branches.length > 1 ||
    Boolean(dotPrev.preEnemyOutcome);
  if (!hasContent) return '';

  const lines = [];
  if (dotPrev.player.total > 0) {
    const pParts = dotPrev.player.parts
      .map((part) => {
        const mist =
          part.mistAdded > 0 ? `(기존 ${part.baseStacks}+안개 ${part.mistAdded})` : '';
        const excess = part.hpLoss < part.amount ? ` · 실제 HP −${part.hpLoss}` : '';
        return `${part.label} ${part.amount}${mist}${excess}`;
      })
      .join(' / ');
    lines.push(
      `<div class="dot-line">내 피해 <strong class="mono">${dotPrev.player.total}</strong> · ${pParts}${
        dotPrev.isLethal
          ? ' <span class="badge b-danger">사망 위험</span>'
          : dotPrev.mayBeLethal
            ? ' <span class="badge b-danger">사망 가능</span>'
            : dotPrev.reviveUsed
              ? ' <span class="badge b-overclock">부적 생존</span>'
              : ''
      }</div>`
    );
  }
  if (dotPrev.enemy.total > 0) {
    const eParts = dotPrev.enemy.parts
      .map((part) => {
        const excess = part.hpLoss < part.amount ? ` · 실제 HP −${part.hpLoss}` : '';
        return `${part.label} ${part.amount}${excess}`;
      })
      .join(' / ');
    lines.push(
      `<div class="dot-line">적 피해 <strong class="mono">${dotPrev.enemy.total}</strong> · ${eParts}${
        dotPrev.willKillEnemy
          ? ' <span class="badge b-overclock">처치 예정</span>'
          : dotPrev.mayKillEnemy
            ? ' <span class="badge b-overclock">도트 처치 가능</span>'
            : ''
      }</div>`
    );
  }
  if (dotPrev.otherEvents.length > 0) {
    const oText = dotPrev.otherEvents.map((ev) => ev.text).join(' · ');
    lines.push(`<div class="dot-line muted">기타: ${oText}</div>`);
  }
  if (dotPrev.nextEffects.length > 0) {
    lines.push(`<div class="dot-line c-amber">다음 효과: ${dotPrev.nextEffects.join(' · ')}</div>`);
  }
  if (dotPrev.branches.length > 1) {
    const bText = dotPrev.branches
      .map((br) => {
        const pct = Math.round(br.probability * 100);
        const res = br.isLethal
          ? `패배(${br.lethalReason || '치명'})`
          : br.willKillEnemy
            ? '승리'
            : `나 HP ${br.playerHpAfter}`;
        return `[${br.label} ${pct}%] ${res}`;
      })
      .join(' | ');
    lines.push(`<div class="dot-line muted">조건별 결과: ${bText}</div>`);
  } else if (dotPrev.conditional.length > 0) {
    lines.push(`<div class="dot-line muted">조건: ${dotPrev.conditional.join(' · ')}</div>`);
  }

  const boxCls = dotPrev.isLethal
    ? 'incoming-preview dot-preview is-lethal'
    : dotPrev.willKillEnemy
      ? 'incoming-preview dot-preview is-safe'
      : 'incoming-preview dot-preview is-dot';

  return `<div class="${boxCls}" id="ui-dot-preview">${lines.join('')}</div>`;
}

export function renderCombatView(container, combatCtx) {
  const { state, data, combat } = combatCtx;
  const e = combat.enemy;
  const intent = getEnemyIntent(combat);
  const dmgPrev = previewEnemyIncomingDamage(state, data, combat);
  const dotPrev = previewEndTurnDots(state, combat, data);
  const { playerPillHtml, enemyPillHtml } = formatEndTurnDotPills(dotPrev);
  const masteryBonus = getCodexMasteryBonus(state, data, e.id);
  const ocAt = data.statsConfig.combatConstants.calcOverclockAt;
  const ocReady = combat.calcGauge >= ocAt;
  const maxApDisplay = Math.max(data.statsConfig.baseStatsLv1.ap, combat.ap);
  const freeFlask = hasGear(state, 'flask_alchemist') && !combat.freePotionUsedThisTurn;
  const itemAp = freeFlask ? 0 : 1;
  const hasPhysConvert = Boolean(findEquippedEngraving(state, 'phys_convert'));
  const activeCurses = getActiveCurseCount(state, data);
  const axiomPhase = getAxiomPhase(e);
  const omegaPhase = getOmegaPhase(e);
  const coreStage = getCoreCycleStage(combat);

  const skillButtonsHtml = state.equippedSkills
    .map((skillId) => {
      const sk = data.skillsById[skillId];
      if (!sk) return '';
      const isFrozen = combat.frozenSkillId === skillId;
      const isSilenced = combat.playerSilenced && sk.kind === 'magic' && !hasPhysConvert;
      const cost = getEffectiveSkillCost(state, combat, sk, data);
      const disabled = isFrozen || isSilenced || combat.ap < cost.ap || state.mp < cost.mp;
      const skillPrev = previewPlayerSkillEffect(state, combat, sk, data);
      const extraCls = isFrozen
        ? 'frozen-slot'
        : isSilenced
          ? 'silenced-slot'
          : ocReady && sk.canOverclock
            ? 'overclock-ready'
            : '';
      const kindTag =
        sk.kind === 'magic' && hasPhysConvert ? '물리변환' : KIND_LABELS[sk.kind] || sk.kind;
      const statusLabel = isFrozen
        ? '동결 봉인'
        : isSilenced
          ? '침묵 봉인'
          : `AP${cost.ap} · MP${cost.mp}`;
      return `
        <button type="button" class="skill-btn ${extraCls}" data-action="use-skill" data-skill-id="${sk.id}" ${disabled ? 'disabled' : ''}>
          <div class="skill-top">
            <span>${isFrozen ? '❄️ ' : isSilenced ? '🔕 ' : ''}${sk.name}</span>
            <span class="skill-cost">${statusLabel}</span>
          </div>
          <div class="skill-desc">[${kindTag}] ${sk.desc}</div>
          ${formatSkillPreview(skillPrev)}
        </button>
      `;
    })
    .join('');

  const logsHtml = combat.log
    .map((entry) => `<div class="log-line ${entry.cls || ''}">${entry.msg}</div>`)
    .join('');

  const showBossCalc =
    e.passive === 'boss_overclock_mirror' || (e.passive === 'omega_3phase' && omegaPhase >= 2);
  const bossCalcHtml = showBossCalc
    ? `<div class="bar-box" style="margin-top: 6px;">
        <div class="bar-head"><span>⚙️ 보스 연산 게이지 (100 시 오버클럭 포격!)</span><span class="bar-val">${e.calcGauge}/100</span></div>
        <div class="bar-track"><div class="bar-fill fill-calc" style="width: ${e.calcGauge}%"></div></div>
      </div>`
    : '';

  const gravityBadge = combat.gravityFieldActive
    ? combat.turn % 2 === 1
      ? `<span class="badge b-curse">🪐 홀수 중력 (보호막 -50%)</span>`
      : `<span class="badge b-good">🪐 짝수 중력 (회피 2배!)</span>`
    : '';

  const silenceFieldBadge = combat.silenceFieldActive
    ? combat.turn % 2 === 0
      ? `<span class="badge b-danger">🔕 무음 짝수 턴 (순수마법 -50%)</span>`
      : `<span class="badge b-shield">🔕 무음 회랑 (홀수 정상)</span>`
    : '';

  const coreCycleBadge =
    coreStage === 1
      ? `<span class="badge b-curse">🧬 코어순환 1: 독안개 +2</span>`
      : coreStage === 2
        ? `<span class="badge b-reflect">🧬 코어순환 2: MP -8 증발</span>`
        : coreStage === 3
          ? `<span class="badge b-danger">🧬 코어순환 3: 순수마법 -40%</span>`
          : '';

  const automatonBadge =
    e.passive === 'immunity_switch'
      ? combat.turn % 2 === 1
        ? `<span class="badge b-reflect">⚙️ 홀수 턴: 순수 마법 -85%!</span>`
        : `<span class="badge b-curse">⚙️ 짝수 턴: 물리 피해 -85%!</span>`
      : '';

  const axiomPhaseBadge =
    axiomPhase === 1
      ? `<span class="badge b-overclock">⚖️ 액시엄 1P (3행동째 반격 18)</span>`
      : axiomPhase === 2
        ? `<span class="badge b-danger">⚖️ 액시엄 2P (보호막 관통!)</span>`
        : axiomPhase === 3
          ? `<span class="badge b-curse">⚖️ 액시엄 3P (치명 +40% / 비치명 -50%)</span>`
          : '';

  const omegaPhaseBadge =
    omegaPhase === 1
      ? `<span class="badge b-shield">🧬 오메가 1P (반사·독)</span>`
      : omegaPhase === 2
        ? `<span class="badge b-reflect">🧬 오메가 2P (오버클럭·임시저주)</span>`
        : omegaPhase === 3
          ? `<span class="badge b-danger">🧬 오메가 3P (내 저주 ${activeCurses}개 복사!)</span>`
          : '';

  // Exact live incoming enemy damage preview panel (uses post-DoT snapshot when battle continues)
  const warningsHtml =
    Array.isArray(dmgPrev.warnings) && dmgPrev.warnings.length > 0
      ? `<div class="status-row" style="margin-top: 4px;">${dmgPrev.warnings
          .map((w) => `<span class="badge b-danger">${w}</span>`)
          .join('')}</div>`
      : '';
  const dotSummaryHtml = formatEndTurnDots(dotPrev);
  let incomingHtml = '';
  if (dotPrev.preEnemyOutcome === 'victory') {
    incomingHtml = `
      <div class="incoming-preview is-safe" id="ui-incoming-preview">
        <div class="incoming-top">
          <span>🏆 적 행동 전 승리 확정! (지속 피해로 처치 · 적 행동 취소)</span>
        </div>
      </div>
    `;
  } else if (dotPrev.preEnemyOutcome === 'defeat') {
    incomingHtml = `
      <div class="incoming-preview is-lethal" id="ui-incoming-preview">
        <div class="incoming-top">
          <span>☠️ 적 행동 전 패배 확정 (${dotPrev.lethalReason || '지속 피해'})</span>
        </div>
      </div>
    `;
  } else {
    const effectiveIncoming = dotPrev.incomingAfterDots || dmgPrev;
    if (effectiveIncoming.hasAttack) {
      const previewCls = effectiveIncoming.isLethal
        ? 'is-lethal'
        : effectiveIncoming.hpDamage === 0
          ? 'is-safe'
          : 'is-danger';
      const breakdownText =
        effectiveIncoming.hpDamage === 0
          ? `🛡️ 보호막 완전 방어! (🛡️ ${effectiveIncoming.shieldAbsorbed} 흡수 → ❤️ HP -0)`
          : effectiveIncoming.shieldAbsorbed > 0
            ? `🛡️ 보호막 ${effectiveIncoming.shieldAbsorbed} 흡수 → ❤️ <strong>HP -${effectiveIncoming.hpDamage}</strong>`
            : `❤️ 내 HP 예상 피해: <strong>-${effectiveIncoming.hpDamage}</strong>${effectiveIncoming.rawDmg !== effectiveIncoming.mitigatedDmg ? ` <span class="muted">(원피해 ${effectiveIncoming.rawDmg} → 방어 적용)</span>` : ''}`;
      const tagsHtml = effectiveIncoming.extraTags
        .map((t) => `<span class="badge b-danger">${t}</span>`)
        .join('');
      incomingHtml = `
        <div class="incoming-preview ${previewCls}" id="ui-incoming-preview">
          <div class="incoming-top">
            <span>💥 내 예상 피격: <strong class="mono">${effectiveIncoming.mitigatedDmg}</strong>${effectiveIncoming.isLethal ? ' <span class="badge b-danger">☠️ 치명 위험!</span>' : ''}</span>
            <span class="mono muted">💨 회피 ${effectiveIncoming.dodgePct}%</span>
          </div>
          <div class="incoming-sub">${breakdownText}</div>
          ${tagsHtml ? `<div class="status-row" style="margin-top: 4px;">${tagsHtml}</div>` : ''}
          ${warningsHtml}
        </div>
      `;
    } else {
      const tagsHtml = effectiveIncoming.extraTags
        .map((t) => `<span class="badge b-reflect">${t}</span>`)
        .join('');
      incomingHtml = `
        <div class="incoming-preview is-safe" id="ui-incoming-preview">
          <div class="incoming-top">
            <span>🛡️ 이번 턴 직접 공격 없음 (예상 피격: <strong class="mono">0</strong>)</span>
          </div>
          ${tagsHtml ? `<div class="status-row" style="margin-top: 4px;">${tagsHtml}</div>` : ''}
          ${warningsHtml}
        </div>
      `;
    }
  }

  const endTurnBadges = [
    dotPrev.isLethal
      ? `<span class="badge b-danger">☠️ 사망 위험</span>`
      : dotPrev.mayBeLethal
        ? `<span class="badge b-danger">☠️ 사망 가능</span>`
        : '',
    dotPrev.willKillEnemy
      ? `<span class="badge b-overclock">🏆 처치 확정</span>`
      : dotPrev.mayKillEnemy
        ? `<span class="badge b-overclock">🏆 도트 처치 가능</span>`
        : '',
  ]
    .filter(Boolean)
    .join('');

  // Last-hit feedback pill
  let lastHitHtml = '';
  if (combat.lastPlayerHit) {
    const lh = combat.lastPlayerHit;
    lastHitHtml = lh.dodged
      ? `<div class="last-hit-pill is-dodged">💨 직전(${lh.turn}턴) 적 공격 완벽 회피! (❤️ HP -0)</div>`
      : `<div class="last-hit-pill">💥 직전(${lh.turn}턴) 피격: ❤️ <strong>-${lh.hpLoss}</strong>${
          lh.blocked > 0 ? ` (🛡️ 보호막 ${lh.blocked} 흡수)` : ''
        }${lh.enemyCritted ? ' · 적 치명타!' : ''}</div>`;
  }

  container.innerHTML = `
    <section class="enemy-card">
      <div class="enemy-header">
        ${renderMobArtHtml(e.id, e.name)}
        <div class="enemy-info">
          <div class="row-between">
            <div><strong style="font-size: 14.5px;">${e.name}</strong> <span class="badge">${e.tier}</span></div>
            <span class="muted mono">DEF ${e.def} · ${combat.turn}턴</span>
          </div>
          <div class="bar-box" style="margin-top: 5px;">
            <div class="bar-head"><span>적 HP</span><span class="bar-val">${e.hp}/${e.maxHp}</span></div>
            <div class="bar-track"><div class="bar-fill fill-ehp" style="width: ${(e.hp / e.maxHp) * 100}%"></div></div>
          </div>
        </div>
      </div>

      ${bossCalcHtml}

      <div class="status-row">
        ${masteryBonus > 0 ? `<span class="badge b-overclock">🎯 도감 숙련 +${Math.round(masteryBonus * 100)}%</span>` : ''}
        ${combat.b9fAxiom ? `<span class="badge b-overclock">⚖️ 공리: ${combat.b9fAxiom.name}</span>` : ''}
        ${coreCycleBadge}
        ${combat.eternalFieldActive ? `<span class="badge b-curse">🌌 EX 심도 ${state.exDepth || 1} (×${combat.exScale.toFixed(2)})</span>` : ''}
        ${automatonBadge}
        ${axiomPhaseBadge}
        ${omegaPhaseBadge}
        ${combat.toxicFieldActive ? `<span class="badge b-curse">☠️ 독안개 심부 (+2/턴)</span>` : ''}
        ${combat.reactorFieldActive ? `<span class="badge b-reflect">⚡ 기관실 (3턴 MP-10)</span>` : ''}
        ${combat.cryoFieldActive ? `<span class="badge ${combat.cryoEmptyTurns > 0 ? 'b-danger' : 'b-shield'}">❄️ 영창 보존고 (연속 AP0 ${combat.cryoEmptyTurns || 0}/2)</span>` : ''}
        ${gravityBadge}
        ${combat.reservoirFieldActive ? `<span class="badge b-curse">🌊 저주공명 (활성 ${activeCurses})</span>` : ''}
        ${combat.furnaceFieldActive ? `<span class="badge b-danger">🔥 소각열기 (회복-40%·화상)</span>` : ''}
        ${silenceFieldBadge}
        ${e.passive === 'venoma_mist' ? `<span class="badge ${combat.venomaMistLevel >= 3 ? 'b-danger' : 'b-reflect'}">🌫️ 베노마 농도 ${combat.venomaMistLevel}/3</span>` : ''}
        ${e.passive === 'inferno_8turn_race' ? `<span class="badge ${combat.turn >= 10 ? 'b-danger' : 'b-reflect'}">🌋 소각 카운트 ${combat.turn}/11턴</span>` : ''}
        ${e.mirageClones > 0 ? `<span class="badge b-curse">🌊 환영 분신 ${e.mirageClones}체 (-50%)</span>` : ''}
        ${e.armorShatteredTurns > 0 ? `<span class="badge b-overclock">💥 장갑 파괴 ${e.armorShatteredTurns}턴 (피해 2배!)</span>` : ''}
        ${e.iceShell > 0 ? `<span class="badge b-shield">🧊 빙결 갑각 ${e.iceShell}타</span>` : ''}
        ${e.berserk ? `<span class="badge b-danger">🔥 폭주 (공격 1.75배)</span>` : ''}
        ${combat.enemyWeakened ? `<span class="badge b-shield">❄️ 적 약화 (-30%)</span>` : ''}
        ${e.shield > 0 ? `<span class="badge b-shield">🛡️ 적 보호막 ${e.shield}</span>` : ''}
        ${e.reflect ? `<span class="badge b-reflect">🪞 마법 반사 활성</span>` : ''}
        ${e.poison > 0 ? `<span class="badge b-good">☠️ 적 독 ${e.poison}</span>` : ''}
        ${e.burn > 0 ? `<span class="badge b-reflect">🔥 적 화상 ${e.burn}</span>` : ''}
      </div>

      ${enemyPillHtml ? `<div class="enemy-dot-row">${enemyPillHtml}</div>` : ''}

      <div class="intent-banner">
        <div>🎯 다음 행동 예고: ${intent.label}</div>
        ${dotSummaryHtml}
        ${incomingHtml}
      </div>
      ${lastHitHtml}
    </section>

    <section class="card">
      <div class="row-between" style="margin-bottom: 6px;">
        <div>
          <strong>AP</strong>
          <span class="ap-diamonds">${'◆'.repeat(combat.ap)}${'◇'.repeat(Math.max(0, maxApDisplay - combat.ap))}</span>
          <span class="muted mono">(${combat.ap})</span>
        </div>
        <div class="row-gap" style="flex-wrap: wrap;">
          ${combat.chainFreeReady ? `<span class="badge b-overclock">⚡ 3타(AP1) 무료!</span>` : ''}
          ${combat.playerTempCurse ? `<span class="badge b-curse">🧬 임시저주 (피격+20%)</span>` : ''}
          ${combat.playerSilenced ? `<span class="badge b-danger">🔕 침묵</span>` : ''}
          ${combat.shield > 0 ? `<span class="badge b-shield">🛡️ 보호막 ${combat.shield}</span>` : ''}
          ${combat.guardFocus ? `<span class="badge b-shield">✨ 집중방어</span>` : ''}
          ${combat.disruptedTurns > 0 ? `<span class="badge b-danger">⚡ 흐트러짐</span>` : ''}
          ${combat.playerPoison > 0 ? `<span class="badge b-curse">☠️ 독 ${combat.playerPoison}</span>` : ''}
          ${combat.playerBurn > 0 ? `<span class="badge b-reflect">🔥 화상 ${combat.playerBurn}</span>` : ''}
          ${combat.playerChill > 0 ? `<span class="badge b-shield">❄️ 냉기 ${combat.playerChill}/3</span>` : ''}
          ${combat.nextCritBonus > 0 ? `<span class="badge b-overclock">🎯 치명 +${Math.round(combat.nextCritBonus * 100)}%</span>` : ''}
          ${combat.chantElixirTurns > 0 ? `<span class="badge b-shield">✨ 영창가속 ${combat.chantElixirTurns}턴(+6MP)</span>` : ''}
          ${ocReady ? `<span class="badge b-overclock">⚡ 오버클럭!</span>` : ''}
          ${playerPillHtml}
        </div>
      </div>

      <div class="bar-box" style="margin-bottom: 9px;">
        <div class="bar-head">
          <span>연산 게이지 (50+: 마법+20% / 100: 오버클럭)</span>
          <span class="bar-val">${combat.calcGauge}/${ocAt}</span>
        </div>
        <div class="bar-track">
          <div class="bar-fill fill-calc" style="width: ${(combat.calcGauge / ocAt) * 100}%"></div>
          <div class="bar-tick" style="left: 50%"></div>
        </div>
      </div>

      <div class="skill-grid">${skillButtonsHtml}</div>

      <div class="row-gap" style="margin-top: 8px;">
        <button type="button" class="btn btn-sm" data-action="use-skill" data-skill-id="potion" ${combat.ap < itemAp || state.potions < 1 ? 'disabled' : ''}>
          🧪 포션(${state.potions})${freeFlask ? '·0AP' : ''}
        </button>
        <button type="button" class="btn btn-sm" data-action="use-skill" data-skill-id="antidote" ${combat.ap < itemAp || (state.antidotes || 0) < 1 ? 'disabled' : ''}>
          🌿 해독(${state.antidotes || 0})
        </button>
        <button type="button" class="btn btn-gold end-turn-btn" style="flex: 1;" data-action="end-turn">⏭️ 턴 종료${endTurnBadges}</button>
        <button type="button" class="btn btn-danger btn-sm" data-action="flee-combat">도주</button>
      </div>

      <div class="row-gap" style="margin-top: 6px; flex-wrap: wrap;">
        <button type="button" class="btn btn-sm" data-action="use-skill" data-skill-id="mana_potion" ${combat.ap < itemAp || (state.manaPotions || 0) < 1 ? 'disabled' : ''}>
          💧 마력(${state.manaPotions || 0})${freeFlask ? '·0AP' : ''}
        </button>
        <button type="button" class="btn btn-sm" data-action="use-skill" data-skill-id="ether_ampoule" ${combat.ap < itemAp || (state.etherAmpoules || 0) < 1 ? 'disabled' : ''}>
          ⚗️ 에테르(${state.etherAmpoules || 0})${freeFlask ? '·0AP' : ''}
        </button>
        <button type="button" class="btn btn-sm" data-action="use-skill" data-skill-id="unstable_mana_drink" ${(state.unstableManaDrinks || 0) < 1 ? 'disabled' : ''}>
          ⚡ 드링크(${state.unstableManaDrinks || 0})·0AP
        </button>
        <button type="button" class="btn btn-sm" data-action="use-skill" data-skill-id="chant_elixir" ${combat.ap < itemAp || (state.chantElixirs || 0) < 1 ? 'disabled' : ''}>
          ✨ 엘릭서(${state.chantElixirs || 0})${freeFlask ? '·0AP' : ''}
        </button>
      </div>

      <div class="log-box" aria-label="전투 로그">${logsHtml}</div>
    </section>
  `;

  hydrateMobArt(container);
}
