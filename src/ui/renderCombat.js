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
  previewEnemyIncomingDamage,
} from '../engine/combat.js';
import { getCodexMasteryBonus } from '../engine/codex.js';
import { findEquippedEngraving, getActiveCurseCount, hasGear } from '../engine/state.js';
import { hydrateMobArt, renderMobArtHtml } from './assets.js';

const KIND_LABELS = { magic: '마법', physical: '물리', defense: '방어', utility: '보조' };

export function renderCombatView(container, combatCtx) {
  const { state, data, combat } = combatCtx;
  const e = combat.enemy;
  const intent = getEnemyIntent(combat);
  const dmgPrev = previewEnemyIncomingDamage(state, data, combat);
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

  // Exact live incoming enemy damage preview panel!
  const warningsHtml =
    Array.isArray(dmgPrev.warnings) && dmgPrev.warnings.length > 0
      ? `<div class="status-row" style="margin-top: 4px;">${dmgPrev.warnings
          .map((w) => `<span class="badge b-danger">${w}</span>`)
          .join('')}</div>`
      : '';
  let incomingHtml = '';
  if (dmgPrev.hasAttack) {
    const previewCls = dmgPrev.isLethal
      ? 'is-lethal'
      : dmgPrev.hpDamage === 0
        ? 'is-safe'
        : 'is-danger';
    const breakdownText =
      dmgPrev.hpDamage === 0
        ? `🛡️ 보호막 완전 방어! (🛡️ ${dmgPrev.shieldAbsorbed} 흡수 → ❤️ HP -0)`
        : dmgPrev.shieldAbsorbed > 0
          ? `🛡️ 보호막 ${dmgPrev.shieldAbsorbed} 흡수 → ❤️ <strong>HP -${dmgPrev.hpDamage}</strong>`
          : `❤️ 내 HP 예상 피해: <strong>-${dmgPrev.hpDamage}</strong>${dmgPrev.rawDmg !== dmgPrev.mitigatedDmg ? ` <span class="muted">(원피해 ${dmgPrev.rawDmg} → 방어 적용)</span>` : ''}`;
    const tagsHtml = dmgPrev.extraTags
      .map((t) => `<span class="badge b-danger">${t}</span>`)
      .join('');
    incomingHtml = `
      <div class="incoming-preview ${previewCls}" id="ui-incoming-preview">
        <div class="incoming-top">
          <span>💥 내 예상 피격: <strong class="mono">${dmgPrev.mitigatedDmg}</strong>${dmgPrev.isLethal ? ' <span class="badge b-danger">☠️ 치명 위험!</span>' : ''}</span>
          <span class="mono muted">💨 회피 ${dmgPrev.dodgePct}%</span>
        </div>
        <div class="incoming-sub">${breakdownText}</div>
        ${tagsHtml ? `<div class="status-row" style="margin-top: 4px;">${tagsHtml}</div>` : ''}
        ${warningsHtml}
      </div>
    `;
  } else {
    const tagsHtml = dmgPrev.extraTags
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

      <div class="intent-banner">
        <div>🎯 다음 행동 예고: ${intent.label}</div>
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
        <button type="button" class="btn btn-gold" style="flex: 1;" data-action="end-turn">⏭️ 턴 종료</button>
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
