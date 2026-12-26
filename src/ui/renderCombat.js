/**
 * Combat screen renderer (B1F~B10F + EX): one-screen "cockpit" without vertical scrolling.
 * - Always visible: enemy + intent + expected hit, player AP/gauge/status, 2x2 skills, action row, latest log line
 * - On tap: battle detail sheet, per-skill detail sheet, item drawer, log drawer
 * Panel open/close state is owned by src/main.js and applied via `uiState` / `applyCombatPanelState`.
 * Game actions keep using data-action (handled in main.js).
 */

import {
  fieldAction,
  getAxiomPhase,
  getCoreCycleStage,
  getEffectiveSkillCost,
  getEnemyIntent,
  getOmegaPhase,
  previewEndTurnDots,
  previewEnemyIncomingDamage,
  previewPlayerSkillEffect,
} from '../engine/combat.js';
import { waveStatus, SWARM } from '../engine/waves.js';
import { chaserDefense } from '../engine/chasers.js';
import { RESPONSE_NAMES } from '../engine/tactics.js';
import { bloodChantQuote } from '../engine/bloodChant.js';
import { getCodexMasteryBonus } from '../engine/codex.js';
import { findEquippedEngraving, getActiveCurseCount, hasGear } from '../engine/state.js';
import { describeSkillStatScaling, getEffectiveStats } from '../engine/stats.js';
import { hydrateMobArt, renderMobArtHtml } from './assets.js';
import { icon } from './icons.js';
import { ELEMENT_NAMES, skillElement } from '../engine/elements.js';
import { resolveSkill } from '../engine/skillMastery.js';

const KIND_LABELS = { magic: '마법', physical: '물리', defense: '방어', utility: '보조' };

// `ap: 0` means the item never costs AP. The other items cost 1 AP unless the alchemist flask makes them free.
// Healing has no number here because curses and the B7F furnace reduce it.
const COMBAT_ITEMS = [
  { id: 'potion', stock: 'potions', icon: icon('potion'), name: '포션', effect: 'HP 회복' },
  { id: 'antidote', stock: 'antidotes', icon: icon('antidote'), name: '해독', effect: '상태이상 해제' },
  { id: 'mana_potion', stock: 'manaPotions', icon: icon('mana'), name: '마력', effect: 'MP +20' },
  { id: 'ether_ampoule', stock: 'etherAmpoules', icon: icon('ether'), name: '에테르', effect: 'MP +38' },
  { id: 'unstable_mana_drink', stock: 'unstableManaDrinks', icon: icon('spark'), name: '드링크', effect: 'MP +30·HP -6', ap: 0 },
  { id: 'chant_elixir', stock: 'chantElixirs', icon: icon('sparkle'), name: '엘릭서', effect: '3턴 MP +6' },
];

const clampPct = (val) => Math.max(0, Math.min(100, Number.isFinite(val) ? val : 0));

/* ---------- Long-form text (detail sheets) ---------- */

function formatSkillPreview(p) {
  if (!p) return '';
  if (!p.ok) {
    if (p.reason === 'chant_skill') {
      return '<p class="ck-note">혈액 영창은 기본 MP를 쓰는 공격 전용이야. 영창 예약을 취소하면 이 스킬을 쓸 수 있어.</p>';
    }
    if (p.reason === 'chant_hp') return '<p class="ck-note">영창 비용을 지불한 뒤 HP가 1 이상 남아야 해.</p>';
    const reasonText =
      p.reason === 'frozen'
        ? `${icon('chill')} 동결 봉인`
        : p.reason === 'silenced'
          ? `${icon('silence')} 침묵 봉인`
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
    chips.push(`<span class="sp-chip sp-danger">${icon('warn')}반사 · 내 HP −${p.reflected}</span>`);
  } else if (p.kind === 'defense') {
    chips.push(`<span class="sp-chip sp-shield">${icon('shield')} +${p.shieldGain}</span>`);
  } else if (p.kind === 'utility') {
    if (p.calcGain > 0) {
      chips.push(`<span class="sp-chip sp-util">${icon('spark')} 연산 +${p.calcGain}</span>`);
    } else if (p.calcAfter !== p.calcBefore) {
      chips.push(`<span class="sp-chip sp-util">${icon('spark')} 연산 ${p.calcBefore}→${p.calcAfter}</span>`);
    }
  } else if (mainHits.length > 0) {
    const allEvaded = mainHits.every((h) => h.reason === 'evaded');
    const allForcedCrit = mainHits.every((h) => h.forced);
    const dmgCls = p.isOverclock ? 'sp-chip sp-overclock' : 'sp-chip sp-dmg';
    const ico = icon(p.isOverclock ? 'spark' : 'sword');
    if (allEvaded) {
      chips.push(`<span class="sp-chip sp-muted">${icon('dodge')} 회피됨 0</span>`);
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
    chips.push(`<span class="sp-chip sp-kill">${icon('victory')} 처치 예정</span>`);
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
    const ico = icon(isBurnOnly ? 'burn' : 'poison');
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
    playerPillHtml = `<span class="${cls}">${ico} 턴 종료 나 -${dotPrev.player.total}${detail}${tag}</span>`;
  }

  let enemyPillHtml = '';
  if (dotPrev.enemy.total > 0 || dotPrev.willKillEnemy || dotPrev.mayKillEnemy) {
    const singleBurn =
      dotPrev.enemy.parts.length === 1 && dotPrev.enemy.parts[0].id === 'enemy_burn';
    const ico = icon(singleBurn ? 'burn' : 'poison');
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
    enemyPillHtml = `<span class="${cls}">${ico} 턴 종료 적 -${dotPrev.enemy.total}${detail}${tag}</span>`;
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

/** Full version of the expected-hit box. The one-screen banner uses `formatHitSummary` instead. */
function formatIncomingDetail(dmgPrev, dotPrev) {
  if (dotPrev.preEnemyOutcome === 'victory') {
    return `<div class="incoming-preview is-safe">${icon('victory')} 적 행동 전 승리 확정! (지속 피해로 처치 · 적 행동 취소)</div>`;
  }
  if (dotPrev.preEnemyOutcome === 'defeat') {
    return `<div class="incoming-preview is-lethal">${icon('poison')} 적 행동 전 패배 확정 (${dotPrev.lethalReason || '지속 피해'})</div>`;
  }

  const hit = dotPrev.incomingAfterDots || dmgPrev;
  const tagsHtml = [
    ...hit.extraTags.map((t) => `<span class="badge ${hit.hasAttack ? 'b-danger' : 'b-reflect'}">${t}</span>`),
    ...(dmgPrev.warnings || []).map((w) => `<span class="badge b-danger">${w}</span>`),
  ].join('');
  const tagRow = tagsHtml ? `<div class="status-row">${tagsHtml}</div>` : '';
  if (!hit.hasAttack) {
    return `<div class="incoming-preview is-safe">${icon('shield')} 이번 턴 직접 공격 없음 (예상 피격: <strong class="mono">0</strong>)${tagRow}</div>`;
  }

  const cls = hit.isLethal ? 'is-lethal' : hit.hpDamage === 0 ? 'is-safe' : 'is-danger';
  const breakdown =
    hit.hpDamage === 0
      ? `${icon('shield')} 보호막 완전 방어! (${icon('shield')} ${hit.shieldAbsorbed} 흡수 → ${icon('heart')} HP -0)`
      : hit.shieldAbsorbed > 0
        ? `${icon('shield')} 보호막 ${hit.shieldAbsorbed} 흡수 → ${icon('heart')} <strong>HP -${hit.hpDamage}</strong>`
        : `${icon('heart')} 내 HP 예상 피해: <strong>-${hit.hpDamage}</strong>${
            hit.rawDmg !== hit.mitigatedDmg
              ? ` <span class="muted">(원피해 ${hit.rawDmg} → 방어 적용)</span>`
              : ''
          }`;
  return `
    <div class="incoming-preview ${cls}">
      <div class="incoming-top">
        <span>${icon('hit')} 내 예상 피격: <strong class="mono">${hit.mitigatedDmg}</strong>${hit.isLethal ? ` <span class="badge b-danger">${icon('poison')} 치명 위험!</span>` : ''}</span>
        <span class="mono muted">${icon('dodge')} 회피 ${hit.dodgePct}%</span>
      </div>
      <div class="incoming-sub">${breakdown}</div>
      ${tagRow}
    </div>
  `;
}

function formatLastHit(lastHit) {
  if (!lastHit) return '';
  if (lastHit.dodged) {
    return `<div class="last-hit-pill is-dodged">${icon('dodge')} 직전(${lastHit.turn}턴) 적 공격 완벽 회피! (${icon('heart')} HP -0)</div>`;
  }
  return `<div class="last-hit-pill">${icon('hit')} 직전(${lastHit.turn}턴) 피격: ${icon('heart')} <strong>-${lastHit.hpLoss}</strong>${
    lastHit.blocked > 0 ? ` (${icon('shield')} 보호막 ${lastHit.blocked} 흡수)` : ''
  }${lastHit.enemyCritted ? ' · 적 치명타!' : ''}</div>`;
}

/* ---------- Status lists: { cls, ico, mini, full } ----------
   `full` is also a title="" tooltip, so the icon stays in its own field. */

/** Ordered by how much each entry changes the next decision, because the chip row shows the first ones. */
function collectEnemyStatuses({ state, data, combat }) {
  const e = combat.enemy;
  const oddTurn = combat.turn % 2 === 1;
  const axiomPhase = getAxiomPhase(e);
  const omegaPhase = getOmegaPhase(e);
  const coreStage = getCoreCycleStage(combat);
  const activeCurses = getActiveCurseCount(state, data);
  const masteryBonus = getCodexMasteryBonus(state, data, e.id);
  const list = [];
  const add = (cls, ico, mini, full) => list.push({ cls, ico: icon(ico), mini, full });

  const wave = waveStatus(combat);
  if (wave.chip) add('b-overclock', 'system', wave.chip, wave.chip + ' · ' + combat.wave.config.name);
  const chase = combat.chaser;
  if (chase) {
    if (chase.resist) add('b-shield', 'shield', (chase.resist === 'magic' ? '마법' : '물리') + ' −35%', '직전 주력 공격 감쇠');
    if (chase.mitigation) add('b-shield', 'shield', '감쇠 20%', '보류 시 피해 감쇠 해제');
    if (chase.quiet) add('b-shield', 'shield', '강타 −30%', '기척 숨기기 · 강타 피해 감소');
    if (chase.streak >= 2) add('b-danger', 'crit', '강타 +25%', '공격 2턴 연속 · 강타 강화');
    if (chase.counter.enemyDodgeReducePct && !oddTurn) add('b-reflect', 'reflect', '회피 ' + (chase.debuffTurn === combat.turn ? 5 : 30) + '%', '중력 닻으로 회피 감소 가능');
    const weak = chase.weaknesses.join('·');
    add('b-overclock', 'crit', weak, '약점 ' + weak + ' 피해 +20%');
  }
  if (e.reflect) add('b-reflect', 'reflect', '반사', '마법 반사 활성');
  if (e.shield > 0) add('b-shield', 'shield', `${e.shield}`, `적 보호막 ${e.shield}`);
  if (e.chill > 0) add('b-shield', 'chill', `냉기 ${e.chill}`, `냉기 ${e.chill}중첩 · 파쇄 시 전부 소모`);
  if (combat.quench) add('b-shield', 'chill', '급랭', `다음 피해 −${combat.quench * 100}%`);
  if (e.iceShell > 0) add('b-shield', 'chill', `갑각 ${e.iceShell}`, `빙결 갑각 ${e.iceShell}타`);
  if (e.mirageClones > 0) add('b-curse', 'clone', `분신 ${e.mirageClones}`, `환영 분신 ${e.mirageClones}체 (-50%)`);
  if (e.armorShatteredTurns > 0) {
    add('b-overclock', 'hit', `파괴 ${e.armorShatteredTurns}턴`, `장갑 파괴 ${e.armorShatteredTurns}턴 (피해 2배!)`);
  }
  if (e.berserk) add('b-danger', 'burn', '폭주', '폭주 (공격 1.75배)');
  if (combat.enemyWeakened) add('b-shield', 'chill', '약화', '적 약화 (-30%)');
  if (e.poison > 0) add('b-good', 'poison', `${e.poison}`, `적 독 ${e.poison}`);
  if (e.burn > 0) add('b-reflect', 'burn', `${e.burn}`, `적 화상 ${e.burn}`);

  if (e.passive === 'immunity_switch') {
    if (oddTurn) add('b-reflect', 'system', '마법 -85%', '홀수 턴: 순수 마법 -85%!');
    else add('b-curse', 'system', '물리 -85%', '짝수 턴: 물리 피해 -85%!');
  }
  if (axiomPhase === 1) add('b-overclock', 'scale', '1P 3타반격', '액시엄 1P (3행동째 반격 18)');
  if (axiomPhase === 2) add('b-danger', 'scale', '2P 관통', '액시엄 2P (보호막 관통!)');
  if (axiomPhase === 3) add('b-curse', 'scale', '3P 치명전', '액시엄 3P (치명 +40% / 비치명 -50%)');
  if (omegaPhase === 1) add('b-shield', 'gene', '1P', '오메가 1P (반사·독)');
  if (omegaPhase === 2) add('b-reflect', 'gene', '2P', '오메가 2P (오버클럭·임시저주)');
  if (omegaPhase === 3) {
    add('b-danger', 'gene', `3P 저주${activeCurses}`, `오메가 3P (내 저주 ${activeCurses}개 복사!)`);
  }
  if (e.passive === 'venoma_mist') {
    add(
      combat.venomaMistLevel >= 3 ? 'b-danger' : 'b-reflect',
      'mist',
      `${combat.venomaMistLevel}/3`,
      `베노마 농도 ${combat.venomaMistLevel}/3`
    );
  }
  if (e.passive === 'inferno_8turn_race') {
    add(combat.turn >= 10 ? 'b-danger' : 'b-reflect', 'timer', `${combat.turn}/11`, `소각 카운트 ${combat.turn}/11턴`);
  }

  if (combat.gravityFieldActive) {
    if (oddTurn) add('b-curse', 'gravity', '보호막 -50%', '홀수 중력 (보호막 -50%)');
    else add('b-good', 'gravity', '회피 2배', '짝수 중력 (회피 2배!)');
  }
  if (combat.silenceFieldActive) {
    if (oddTurn) add('b-shield', 'silence', '홀수 정상', '무음 회랑 (홀수 정상)');
    else add('b-danger', 'silence', '마법 -50%', '무음 짝수 턴 (순수마법 -50%)');
  }
  if (coreStage === 1) add('b-curse', 'gene', '독 +2', '코어순환 1: 독안개 +2');
  if (coreStage === 2) add('b-reflect', 'gene', 'MP -8', '코어순환 2: MP -8 증발');
  if (coreStage === 3) add('b-danger', 'gene', '마법 -40%', '코어순환 3: 순수마법 -40%');
  if (combat.toxicFieldActive) add('b-curse', 'poison', `안개 +${combat.mistPoisonPerTurn}`, `독안개 심부 (+${combat.mistPoisonPerTurn}/턴)`);
  if (combat.reactorFieldActive) add('b-reflect', 'spark', '3턴 MP-10', '기관실 (3턴 MP-10)');
  if (combat.cryoFieldActive) {
    const empty = combat.cryoEmptyTurns || 0;
    add(empty > 0 ? 'b-danger' : 'b-shield', 'chill', `AP0 ${empty}/2`, `영창 보존고 (연속 AP0 ${empty}/2)`);
  }
  if (combat.reservoirFieldActive) add('b-curse', 'engrave', `저주 ${activeCurses}`, `저주공명 (활성 ${activeCurses})`);
  if (combat.furnaceFieldActive) add('b-danger', 'burn', '회복 -40%', '소각열기 (회복-40%·화상)');
  if (combat.b9fAxiom) add('b-overclock', 'scale', `${combat.b9fAxiom.name}`, `공리: ${combat.b9fAxiom.name}`);
  if (combat.eternalFieldActive) {
    const depth = state.exDepth || 1;
    add('b-curse', 'rift', `심도 ${depth}`, `EX 심도 ${depth} (×${combat.exScale.toFixed(2)})`);
  }
  if (masteryBonus > 0) {
    const pct = Math.round(masteryBonus * 100);
    add('b-overclock', 'crit', `+${pct}%`, `도감 숙련 +${pct}%`);
  }
  return list;
}

function collectPlayerStatuses({ combat }, ocReady) {
  const list = [];
  const add = (cls, ico, mini, full) => list.push({ cls, ico: icon(ico), mini, full });

  if (combat.shield > 0) add('b-shield', 'shield', `${combat.shield}`, `보호막 ${combat.shield}`);
  if (ocReady) add('b-overclock', 'spark', '오버클럭!', '오버클럭!');
  if (combat.playerSilenced) add('b-danger', 'silence', '침묵', '침묵');
  if (combat.chainFreeReady) add('b-overclock', 'spark', '3타 무료', '3타(AP1) 무료!');
  if (combat.playerPoison > 0) add('b-curse', 'poison', `${combat.playerPoison}`, `독 ${combat.playerPoison}`);
  if (combat.playerBurn > 0) add('b-reflect', 'burn', `${combat.playerBurn}`, `화상 ${combat.playerBurn}`);
  if (combat.playerChill > 0) add('b-shield', 'chill', `${combat.playerChill}/3`, `냉기 ${combat.playerChill}/3`);
  if (combat.disruptedTurns > 0) add('b-danger', 'spark', '집중 끊김', '집중 끊김 (연산 획득량 절반)');
  if (combat.playerTempCurse) add('b-curse', 'gene', '피격 +20%', '임시저주 (피격+20%)');
  if (combat.comboDodge) add('b-good', 'sparkle', `회피 +${combat.comboDodge * 100}%p`, '물러서며 막기 · 이번 턴 회피 증가');
  if (combat.guardFocus) add('b-shield', 'sparkle', '집중 보호', '집중 보호 (이번 턴 1회)');
  if (combat.nextCritBonus > 0) {
    const pct = Math.round(combat.nextCritBonus * 100);
    add('b-overclock', 'crit', `치명 +${pct}%`, `치명 +${pct}%`);
  }
  if (combat.chantElixirTurns > 0) {
    add('b-shield', 'sparkle', `MP+6 ${combat.chantElixirTurns}턴`, `영창가속 ${combat.chantElixirTurns}턴(+6MP)`);
  }
  if (combat.lastPlayerHit) {
    const lh = combat.lastPlayerHit;
    if (lh.dodged) add('b-good', 'dodge', '직전 회피', `직전(${lh.turn}턴) 회피`);
    else if (lh.hpLoss === 0) add('b-shield', 'shield', '직전 방어', `직전(${lh.turn}턴) 완전 방어`);
    else add('', 'hit', `직전 -${lh.hpLoss}`, `직전(${lh.turn}턴) 피격 -${lh.hpLoss}`);
  }
  return list;
}

const renderMiniChips = (list) =>
  list.map((s) => `<span class="badge mini-chip ${s.cls}" title="${s.full}">${s.ico}${s.mini}</span>`).join('');

const renderFullBadges = (list) =>
  list.length > 0
    ? `<div class="status-row">${list.map((s) => `<span class="badge ${s.cls}">${s.ico}${s.full}</span>`).join('')}</div>`
    : '<p class="ck-note">적용 중인 상태 없음</p>';

/* ---------- One-screen summaries ---------- */

/** "Expected hit" part of the banner. Its tone also colours the banner frame. */
function formatHitSummary(dmgPrev, dotPrev) {
  if (dotPrev.preEnemyOutcome === 'victory') return { tone: 'is-safe', html: `<b>${icon('victory')} 적 행동 전 처치!</b>` };
  if (dotPrev.preEnemyOutcome === 'defeat') return { tone: 'is-lethal', html: `<b>${icon('poison')} 적 행동 전 패배 위험!</b>` };

  const hit = dotPrev.incomingAfterDots || dmgPrev;
  if (!hit.hasAttack) return { tone: 'is-safe', html: `<b>${icon('shield')} 직접 공격 없음</b>` };

  const absorbed = hit.pierceShield
    ? hit.halfPierce ? ' <small>(관통 50%)</small>' : ' <small>(관통)</small>'
    : hit.shieldAbsorbed > 0
      ? ` <small>(${icon('shield')}${hit.shieldAbsorbed}흡수)</small>`
      : '';
  const dodge = hit.cantDodge ? '필중' : `${hit.dodgePct}%`;
  return {
    tone: hit.isLethal ? 'is-lethal' : hit.hpDamage === 0 ? 'is-safe' : 'is-danger',
    html: `<b>${icon(hit.isLethal ? 'poison' : 'hit')}예상 HP -${hit.hpDamage}</b>${absorbed} <span class="ck-dodge">${icon('dodge')}${dodge}</span>`,
  };
}

/** "End of turn" damage-over-time part of the banner. Empty when neither side takes any. */
function formatDotSummary(dotPrev) {
  const { player, enemy } = dotPrev;
  const parts = [];
  if (player.total > 0) parts.push(`<span class="ck-dot-me">나 -${player.total}</span>`);
  if (enemy.total > 0) parts.push(`<span class="ck-dot-foe">적 -${enemy.total}</span>`);
  if (parts.length === 0) return '';
  return `<span class="ck-dot">${icon('poison')}종료: ${parts.join(' / ')}</span>`;
}

const chip = (cls, text) => `<span class="sp-chip ${cls}">${text}</span>`;

/** The one number that matters for a skill, then only the extras that change the decision. */
function formatSkillBadges(p) {
  if (!p.ok) {
    if (p.reason === 'chant_skill') return chip('sp-muted', '영창 대상 아님');
    if (p.reason === 'chant_hp') return chip('sp-danger', 'HP 부족');
    if (p.reason === 'frozen') return chip('sp-muted', `${icon('chill')} 동결`);
    if (p.reason === 'silenced') return chip('sp-muted', `${icon('silence')} 침묵`);
    if (p.lackAp && p.lackMp) return chip('sp-muted', 'AP·MP 부족');
    if (p.lackAp) return chip('sp-muted', 'AP 부족');
    if (p.lackMp) return chip('sp-muted', 'MP 부족');
    return chip('sp-muted', '사용 불가');
  }

  const main = p.hits.filter((h) => h.source === 'main');
  const chips = [];
  if (p.reflected > 0) {
    chips.push(chip('sp-main sp-danger', `${icon('warn')}반사 -${p.reflected}`));
  } else if (p.kind === 'defense') {
    chips.push(chip('sp-main sp-shield', `${icon('shield')} +${p.shieldGain}`));
  } else if (p.kind === 'utility') {
    chips.push(
      chip('sp-main sp-util', p.calcGain > 0 ? `연산 +${p.calcGain}` : `연산 ${p.calcBefore}→${p.calcAfter}`)
    );
  } else if (main.length > 0 && main.every((h) => h.reason === 'evaded')) {
    chips.push(chip('sp-main sp-muted', `${icon('dodge')} 회피됨`));
  } else if (main.length > 0) {
    const ico = icon(p.isOverclock ? 'spark' : 'sword');
    const hits = main.length > 1 ? `<small>·${main.length}타</small>` : '';
    chips.push(chip(`sp-main ${p.isOverclock ? 'sp-overclock' : 'sp-dmg'}`, `${ico} ${p.mainDamage}${hits}`));
  }

  if (p.enemyHpAfter <= 0) chips.push(chip('sp-kill', `${icon('victory')}처치`));
  // Self damage other than reflection, such as a counter attack.
  if (p.cost?.chant) chips.push(chip('sp-danger', 'HP→' + p.playerHpAfter));
  else if (p.selfDamage > 0) chips.push(chip('sp-danger', `${icon('warn')}내 HP -${p.selfDamage}`));
  if (p.extraDamage > 0) chips.push(chip('sp-crit', `추가 +${p.extraDamage}`));
  if (p.critCase && p.critCase.totalDamage > p.totalDamage && p.enemyHpAfter > 0) chips.push(chip('sp-crit', `치명 ${p.critCase.totalDamage}`));
  if (p.shieldAbsorbed > 0) chips.push(chip('sp-shield', `막힘 ${p.shieldAbsorbed}`));
  if (p.poisonAdded > 0) chips.push(chip('sp-util', `독 +${p.poisonAdded}`));
  if (p.burnAdded > 0) chips.push(chip('sp-overclock', `화상 +${p.burnAdded}`));
  if (p.mpRestore > 0) chips.push(chip('sp-util', `MP +${p.mpRestore}`));
  return chips.join('');
}

/** `출력 ×0.9 + 내구 ×1.5` -> `출력×0.9+내구×1.5`, which may only wrap after a plus sign. */
function shortenScaling(label) {
  return label
    .replace('연산 게이지 비례', '연산비례')
    .replace('게이지 +', '연산+')
    .replace(' · 다음 ', ' · ')
    .replace('%p', '%')
    .replaceAll(' ×', '&NoBreak;×')
    .replaceAll('독당 ', '독당&nbsp;')
    .replaceAll(' + ', '+<wbr>')
    .replace('치명 +', '치명+')
    .replace('마법 +', '마법+');
}


function formatTactics(combat, data) {
  const t = combat.tactics;
  if (!t) return { header: '', detail: '' };
  const { rules, posture, threshold } = t;
  const broken = posture >= threshold;
  const role = RESPONSE_NAMES[t.answer];
  const guide = broken ? '자세 붕괴' : t.answered ? '대응 성공' : `대응 · ${role}`;
  const tag = t.exposed ? `위력 ×${combat.chaser?.counter.deferCoreCycleThisTurn ? 1.35 : rules.breakPower}` : t.reason ? '반응' : '';
  const header = `
    <div class="ck-tactics${broken || t.answered ? ' is-answered' : ''}" data-ck-toggle="battle">
      <strong>${guide}</strong>${tag ? `<span>${tag}</span>` : ''}
      <span class="ck-posture" aria-hidden="true"><i style="width:${clampPct(100 * posture / threshold)}%"></i></span>
      <span class="ck-posture-val">자세 <b>${posture}/${threshold}</b></span>
    </div>`;
  const target = data.monstersById[combat.mobId] || data.chasersById[combat.mobId];
  const answerPower = Math.round(100 * rules.counterDamageTaken);
  const detail = `
    <h3 class="ck-label">전술 · ${guide} · 자세 ${posture}/${threshold}</h3>
    ${target.tactic ? `<p class="ck-text">${target.tactic}</p>` : ''}
    ${t.reason ? `<p class="ck-note">반응 조건 · ${data.tacticalConditions[t.reason]}</p>` : ''}
    <ul class="ck-lines">
      <li>턴당 한 번, ${role} 시전${t.answer === 'defense' ? '' : ' 후 적중'} 시 자세 +${rules.correctBonus}. 예고 피해는 ${answerPower}%로 감소합니다.</li>
      <li>공격은 기본 AP당 자세 +${rules.perAttackAP}. 적의 자세를 무너뜨리면 턴 종료 시 예고가 취소되고 MP ${rules.breakMP} 회복, 다음 턴 공격 위력 ×${combat.chaser?.counter.deferCoreCycleThisTurn ? 1.35 : rules.breakPower}. 필드 효과와 강제 공격은 유지됩니다.</li>
      ${combat.contracts.includes('fatigue') ? `<li>식지 않는 손 · 같은 공격을 연달아 쓰면 두 번째부터 위력이 ${100 * rules.repeatPower.at(-1)}%로 줄어듭니다.</li>` : ''}
      <li>직전 스킬과 속성이 맞으면 연계가 발동합니다. 턴이 바뀌어도 이어지며 같은 연계가 연속 발동하면 효과가 절반으로 줄어듭니다.</li>
      ${t.counterPower !== 1 ? `<li>대응 성공부터 이번 턴 공격 위력 ×${t.counterPower}</li>` : ''}
    </ul>`;
  return { header, detail };
}

function chantChip(q) {
  if (!q) return '';
  const label = q.used ? '사용 완료' : q.reason === 'chant_hp' ? 'HP 부족' :
    q.active ? '예약 · HP→' + q.remaining : 'HP−' + q.hp;
  const tone = q.critical ? ' is-critical' : q.danger ? ' is-danger' : '';
  return `<button type="button" class="ck-chant${tone}" data-action="toggle-blood-chant"
    aria-pressed="${q.active}" ${q.used ? 'disabled' : ''} title="전투당 1회 · MP 대신 HP 지불 · 다시 누르면 예약 취소">혈액 영창 <b>${label}</b></button>`;
}

function chantDetails(q, rules) {
  if (!q) return '';
  const amp = rules.amplification;
  return `<h3 class="ck-label">혈액 영창 · ${q.used ? '사용 완료' : '전투당 1회'}</h3>
    <p class="ck-text">기본 MP가 1 이상인 공격에만 적용돼. AP는 그대로 쓰고 MP 대신 HP ${q.hp}를 소모해.
    최대 HP의 ${q.pct}%를 올림해 최소 ${rules.cost.minFlatHpCost}를 지불해. 보호막을 무시하고 집중은 유지돼.</p>
    <p class="ck-note">위력 ×${amp.damageMultiplier} · 자세 ×${amp.poiseDamageMultiplier} · 속성 연계 ×${amp.elementalComboMultiplier} · 연산 +${amp.extraCalcGain} · 오버클럭과 합산 최대 ×${amp.overclockCombinedCapMultiplier} · AP 환급 불가</p>
    <p class="ck-note">직전 스킬과 연계되지 않으면 영창이 연결해 줘. 비용 지불 후 HP가 15% 이하면 같은 스킬을 두 번 눌러 확정해. 턴을 끝내면 예약은 자동 취소돼.</p>`;
}

function skillHint(skill, preview, kindTag, scaling) {
  if (preview.ok && preview.cost?.chant?.needsConfirmation) {
    return preview.cost.chant.confirmed ? '<b class="chant-confirm">다시 눌러 확정</b>' : '<b class="chant-confirm">위험 · 2회 탭</b>';
  }
  const t = preview.tactic;
  const labels = [];
  if (preview.combo) labels.push(preview.combo.name + (preview.combo.half ? ' ½' : ''));
  else if (skill.comboActive) labels.push('연계');
  if (t?.responds) labels.push('대응');
  if (t?.points) labels.push(t.breaks ? '붕괴' : `자세+${t.points}`);
  if (t?.fatigue < 1) labels.push(`피로 ${Math.round(t.fatigue * 100)}%`);
  if (labels.length) return `<b>${labels.join(' · ')}</b>`;
  return `<b>${kindTag}</b> ${scaling ? shortenScaling(scaling.shortLabel) : ''}`;
}

/* ---------- Panels ---------- */

function renderSheet(id, title, bodyHtml, isOpen = false) {
  return `
    <section class="ck-sheet" data-ck-panel="${id}" role="dialog" aria-label="${title}" ${isOpen ? '' : 'hidden'}>
      <div class="ck-sheet-head">
        <strong>${title}</strong>
        <button type="button" class="btn btn-sm" data-ck-close>닫기</button>
      </div>
      <div class="ck-sheet-body">${bodyHtml}</div>
    </section>
  `;
}

/** Applies the single open drawer/sheet state to an already rendered cockpit DOM. */
export function applyCombatPanelState(container, panelId) {
  const root = container?.querySelector?.('.cockpit') || container;
  if (!root?.querySelectorAll) return null;
  const targetPanel = panelId ? root.querySelector(`[data-ck-panel="${panelId}"]`) : null;
  const activeId = targetPanel ? panelId : null;
  for (const panel of root.querySelectorAll('[data-ck-panel]')) {
    panel.hidden = panel.dataset.ckPanel !== activeId;
  }
  for (const btn of root.querySelectorAll('button[data-ck-toggle]')) {
    btn.setAttribute('aria-expanded', String(btn.dataset.ckToggle === activeId));
  }
  const backdrop = root.querySelector?.('.ck-backdrop');
  if (backdrop) backdrop.hidden = !activeId;
  return activeId;
}

/* ---------- Screen ---------- */

export function renderCombatView(container, combatCtx, uiState = {}) {
  const { state, data, combat } = combatCtx;
  const e = combat.enemy;
  const tactics = formatTactics(combat, data);
  const wave = waveStatus(combat);
  const intent = getEnemyIntent(combat);
  const intentTitle = combat.tactics && combat.tactics.posture >= combat.tactics.threshold
    ? '자세 붕괴 · 예고 취소'
    : combat.tactics?.answered ? intent.label.split(' (')[0] : intent.label;
  const stats = getEffectiveStats(state, data);
  const dmgPrev = previewEnemyIncomingDamage(state, data, combat);
  const field = fieldAction(combat);
  const dotPrev = previewEndTurnDots(state, combat, data, {hold: !!field});
  const plain = field && previewEndTurnDots(state, combat, data);
  const forecast = dotPrev.incomingAfterDots || dmgPrev;
  const waveBanner = combat.wave?.id === SWARM && forecast.hits.length
    ? forecast.hits[0] + '×' + forecast.hits.length + '타' : wave.banner;
  const { playerPillHtml, enemyPillHtml } = formatEndTurnDotPills(dotPrev);
  const ocAt = data.statsConfig.combatConstants.calcOverclockAt;
  const ocReady = combat.calcGauge >= ocAt;
  const maxApDisplay = Math.max(data.statsConfig.baseStatsLv1.ap, combat.ap);
  const hasPhysConvert = Boolean(findEquippedEngraving(state, 'phys_convert'));
  const chant = bloodChantQuote(state, combat, data);
  const enemyStatuses = collectEnemyStatuses(combatCtx);
  const playerStatuses = collectPlayerStatuses(combatCtx, ocReady);
  const hitSummary = formatHitSummary(dmgPrev, dotPrev);
  const warnings = dmgPrev.warnings || [];

  /* Skills: a compact 2x2 button each, plus one detail sheet each */
  const skills = state.equippedSkills
    .map((skillId) => resolveSkill(state, data.skillsById[skillId], combat, data))
    .filter(Boolean)
    .map((sk) => {
      const preview = previewPlayerSkillEffect(state, combat, sk, data);
      const isFrozen = combat.frozenSkillId === sk.id;
      const isSilenced = preview.reason === 'silenced';
      const cost = preview.cost || getEffectiveSkillCost(state, combat, sk, data);
      return {
        sk,
        preview,
        cost,
        scaling: describeSkillStatScaling(sk, stats, data),
        kindTag: sk.kind === 'magic' && hasPhysConvert ? '물리변환' : KIND_LABELS[sk.kind] || sk.kind,
        disabled: !preview.ok,
        stateCls: isFrozen
          ? 'frozen-slot'
          : isSilenced
            ? 'silenced-slot'
            : ocReady && sk.canOverclock
              ? 'overclock-ready'
              : '',
      };
    });

  /* Items: only what the player owns */
  const freeFlask = hasGear(state, 'flask_alchemist') && !combat.freePotionUsedThisTurn;
  const items = COMBAT_ITEMS.map((item) => ({
    ...item,
    count: state[item.stock] || 0,
    apCost: item.ap ?? (freeFlask ? 0 : 1),
  })).filter((item) => item.count > 0);
  const itemTotal = items.reduce((sum, item) => sum + item.count, 0);

  const availablePanels = new Set(['battle', 'log']);
  if (items.length > 0) availablePanels.add('items');
  for (const { sk } of skills) availablePanels.add(`skill-${sk.id}`);
  const openPanel = availablePanels.has(uiState?.openPanel) ? uiState.openPanel : null;

  const skillButtonsHtml = skills
    .map(
      ({ sk, preview, cost, scaling, kindTag, disabled, stateCls }) => `
        <div class="skill-cell">
          <button type="button" class="skill-btn ${stateCls}${preview.tactic?.responds ? ' is-response' : ''}${preview.combo ? ' is-combo' : ''}${cost.chant?.confirmed ? ' chant-ready' : ''}" data-action="use-skill" data-skill-id="${sk.id}" ${disabled ? 'disabled' : ''}>
            <span class="skill-top">
              <span class="skill-name">${sk.name}</span>
              <span class="skill-cost">AP${cost.ap}·MP${cost.mp}</span>
            </span>
            <span class="skill-badges">${formatSkillBadges(preview)}</span>
            <span class="skill-scale">${skillHint(sk, preview, kindTag, scaling)}</span>
          </button>
          <button type="button" class="info-btn" data-ck-toggle="skill-${sk.id}" aria-expanded="${openPanel === `skill-${sk.id}`}" aria-label="${sk.name} 상세">ⓘ</button>
        </div>
      `
    )
    .join('');

  const skillSheetsHtml = skills
    .map(({ sk, preview, cost, scaling, kindTag }) =>
      renderSheet(
        `skill-${sk.id}`,
        `${sk.name} · AP${cost.ap} MP${cost.mp}`,
        `
          <p class="ck-text">[${kindTag}${['magic', 'physical'].includes(sk.kind) ? ' · ' + ELEMENT_NAMES[skillElement(sk)] : ''}] ${sk.mastery ? '기본 효과 · ' : ''}${sk.desc}</p>
          ${sk.mastery ? `<p class="ck-note">숙련 Lv.${sk.masteryLevel} · ${sk.mastery.branches.find(b => b.id === sk.masteryBranch)?.name || '분기 미선택'}</p>` : ''}
          <h3 class="ck-label">지금 쓰면</h3>
          ${preview.ok && cost.chant ? `<p class="ck-note">혈액 영창 · HP ${state.hp} → ${preview.playerHpAfter}${cost.chant.needsConfirmation ? ' · 같은 스킬을 두 번 눌러 확정' : ''}</p>` : ''}
          ${formatSkillPreview(preview)}
          ${
            scaling
              ? `<h3 class="ck-label">스탯 반영 · ${scaling.shortLabel}</h3>
                 <ul class="ck-lines">${scaling.detailLines.map((line) => `<li>${line}</li>`).join('')}</ul>`
              : ''
          }
        `,
        openPanel === `skill-${sk.id}`
      )
    )
    .join('');

  /* Enemy */
  const waveBar = wave.bar && `<div class="ck-gauge ck-wave">
    <span>${wave.bar.label}</span>
    <div class="bar-track"><div class="bar-fill fill-wave" style="width:${clampPct(100 * wave.bar.value / wave.bar.max)}%"></div></div>
    <span class="bar-val">${wave.bar.value}/${wave.bar.max}</span>
  </div>`;
  const showBossCalc = combat.chaser?.counter.deferCoreCycleThisTurn ||
    e.passive === 'boss_overclock_mirror' || (e.passive === 'omega_3phase' && getOmegaPhase(e) >= 2);
  const bossCalcHtml = showBossCalc
    ? `<div class="ck-gauge" title="보스 연산 게이지 (100 시 오버클럭 포격!)">
        <span>${icon('system')}연산</span>
        <div class="bar-track"><div class="bar-fill fill-calc" style="width: ${clampPct(e.calcGauge)}%"></div></div>
        <span class="bar-val">${e.calcGauge}/100</span>
      </div>`
    : '';

  const battleSheetHtml = renderSheet(
    'battle',
    `${e.name} · 전투 상세`,
    `
      ${wave.detail ? `<h3 class="ck-label">${combat.wave.config.name}</h3><p class="ck-text">${wave.detail}</p>` : ''}
      ${e.passiveDesc ? `<h3 class="ck-label">고유 기믹</h3><p class="ck-text">${e.passiveDesc}</p>` : ''}
      ${field ? `<h3 class="ck-label">남은 AP로 보류 · ${field.name}</h3>
        <p class="ck-text">${field.effect}. 남은 AP 수와 관계없이 한 번만 적용돼. 아래 예상값은 보류 기준이야.</p>
        <button type="button" class="btn btn-sm" data-action="end-turn">보류 없이 턴 종료 · 지속 피해 ${plain.player.total}${plain.incomingAfterDots?.hasAttack ? ` · 피격 시 HP −${plain.incomingAfterDots.hpDamage}` : ''}</button>` : ''}
      <h3 class="ck-label">다음 행동 예고</h3>
      <p class="ck-text">${icon('crit')} ${intent.label}</p>
      ${formatIncomingDetail(dmgPrev, dotPrev)}
      <button type="button" class="btn btn-sm" data-action="glossary">전투 용어</button>
      ${chantDetails(chant, data.stage9Pack?.bloodChant)}
      ${tactics.detail}
      ${formatLastHit(combat.lastPlayerHit)}
      ${playerPillHtml || enemyPillHtml ? `<div class="status-row">${playerPillHtml}${enemyPillHtml}</div>` : ''}
      ${formatEndTurnDots(dotPrev)}
      <h3 class="ck-label">적·필드 상태</h3>
      ${renderFullBadges(enemyStatuses)}
      ${showBossCalc ? `<p class="ck-note">${icon('system')} 보스 연산 게이지 ${e.calcGauge}/100 (100 시 오버클럭 포격!)</p>` : ''}
      <h3 class="ck-label">내 상태</h3>
      ${renderFullBadges(playerStatuses)}
      <p class="ck-note">연산 게이지 ${combat.calcGauge}/${ocAt} (50+: 마법+20% / 100: 오버클럭)</p>
    `,
    openPanel === 'battle'
  );

  const itemDrawerHtml =
    items.length > 0
      ? `<div class="ck-drawer ck-items" data-ck-panel="items" role="group" aria-label="전투 아이템" ${openPanel === 'items' ? '' : 'hidden'}>
          ${items
            .map(
              (item) => `
                <button type="button" class="item-btn" data-action="use-skill" data-skill-id="${item.id}" ${combat.ap < item.apCost ? 'disabled' : ''}>
                  <span>${item.icon} ${item.name} <b>×${item.count}</b></span>
                  <small>${item.effect} · AP${item.apCost}</small>
                </button>
              `
            )
            .join('')}
        </div>`
      : '';

  /* End turn: outcome badge first, otherwise the DoT numbers */
  const endTurnBadges = [
    dotPrev.isLethal
      ? `<span class="badge b-danger">${icon('poison')} 사망 위험</span>`
      : dotPrev.mayBeLethal
        ? `<span class="badge b-danger">${icon('poison')} 사망 가능</span>`
        : '',
    dotPrev.willKillEnemy
      ? `<span class="badge b-overclock">${icon('victory')} 처치 확정</span>`
      : dotPrev.mayKillEnemy
        ? `<span class="badge b-overclock">${icon('victory')} 도트 처치 가능</span>`
        : '',
  ].join('');
  const endTurnDots =
    !endTurnBadges && (dotPrev.player.total > 0 || dotPrev.enemy.total > 0)
      ? `<span class="badge b-curse">${icon('poison')}${[
          dotPrev.player.total > 0 ? `나 -${dotPrev.player.total}` : '',
          dotPrev.enemy.total > 0 ? `적 -${dotPrev.enemy.total}` : '',
        ]
          .filter(Boolean)
          .join(' · ')}</span>`
      : '';

  /* Log: newest entry first */
  const latestLog = combat.log[0];
  const logsHtml = combat.log
    .map((entry) => `<div class="log-line ${entry.cls || ''}">${entry.msg}</div>`)
    .join('');

  const enemyHpPct = clampPct((e.hp / Math.max(1, e.maxHp)) * 100);
  const calcPct = clampPct((combat.calcGauge / Math.max(1, ocAt)) * 100);

  container.innerHTML = `
    <div class="cockpit">
      <section class="ck-enemy" aria-label="적 정보">
        <div class="ck-enemy-head" data-ck-toggle="battle">
          ${renderMobArtHtml(e.id, e.name)}
          <div class="enemy-info">
            <div class="ck-enemy-name">
              <strong>${combat.chaser ? e.name.split("'")[1] || e.name : e.name}</strong>
              <span class="badge">${wave.badge || e.tier}</span>
            </div>
            <div class="ck-gauge">
              <span>HP</span>
              <div class="bar-track"><div class="bar-fill fill-ehp" style="width: ${enemyHpPct}%"></div></div>
              <span class="bar-val">${e.hp}/${e.maxHp}</span>
            </div>
            ${waveBar || bossCalcHtml}
          </div>
          <button type="button" class="info-btn" data-ck-toggle="battle" aria-expanded="${openPanel === 'battle'}" aria-label="전투 상세">ⓘ</button>
        </div>
        <div class="ck-status" data-ck-toggle="battle">
          <span class="ck-enemy-meta">DEF ${chaserDefense(combat)} · ${combat.turn}턴</span>
          <div class="chip-row">${renderMiniChips(enemyStatuses)}</div>
        </div>
        ${tactics.header}
        <div class="ck-banner ${hitSummary.tone}" id="ui-incoming-preview" data-ck-toggle="battle">
          <span class="ck-intent">${icon('crit')} ${waveBanner ? waveBanner + ' · ' + forecast.intent.label.split(' (')[0] : intentTitle}</span>
          <span class="ck-hit">${hitSummary.html}</span>
          ${formatDotSummary(dotPrev)}
          ${field ? `<span class="ck-next ck-hold">보류 · ${field.effect.split(' · ')[0]}</span>` : ''}
          ${warnings.map((w) => `<span class="ck-warn">${w}</span>`).join('')}
          ${dotPrev.nextEffects.map((t) => `<span class="ck-next">다음: ${t}</span>`).join('')}
        </div>
      </section>

      <section class="ck-player" aria-label="내 상태">
        <div class="ck-player-row">
          <span class="ck-ap"><strong>AP</strong> <span class="ap-diamonds">${'◆'.repeat(combat.ap)}${'◇'.repeat(Math.max(0, maxApDisplay - combat.ap))}</span> <span class="mono">(${combat.ap})</span></span>
          <div class="chip-row" data-ck-toggle="battle">${renderMiniChips(playerStatuses)}</div>
          ${chantChip(chant)}
        </div>
        <div class="ck-gauge" title="연산 게이지 (50+: 마법+20% / 100: 오버클럭)">
          <span>연산</span>
          <div class="bar-track">
            <div class="bar-fill fill-calc" style="width: ${calcPct}%"></div>
            <div class="bar-tick" style="left: 50%"></div>
          </div>
          <span class="bar-val">${combat.calcGauge}/${ocAt}</span>
        </div>
      </section>

      <div class="skill-grid">${skillButtonsHtml}</div>

      <div class="ck-backdrop" data-ck-close ${openPanel ? '' : 'hidden'}></div>

      <div class="ck-dock">
        ${itemDrawerHtml}
        <div class="ck-actions">
          ${
            items.length > 0
              ? `<button type="button" class="btn" data-ck-toggle="items" aria-expanded="${openPanel === 'items'}">${icon('potion')} 아이템(${itemTotal})</button>`
              : ''
          }
          <button type="button" class="btn btn-gold end-turn-btn" data-action="end-turn" data-hold="${field ? 'yes' : 'no'}"><span class="turn-label">${icon('turn')} ${field ? '보류 · ' + field.name : '턴 종료'}</span>${endTurnBadges}${endTurnDots}</button>
          <button type="button" class="btn btn-danger" data-action="flee-combat">${icon('flee')} ${combat.practice ? '종료' : '도주'}</button>
        </div>
        <div class="ck-log">
          <div class="ck-drawer ck-log-list" data-ck-panel="log" role="log" aria-label="전투 로그" tabindex="0" ${openPanel === 'log' ? '' : 'hidden'}>${logsHtml}</div>
          <button type="button" class="ck-ticker" data-ck-toggle="log" aria-expanded="${openPanel === 'log'}" aria-label="전투 로그 펼치기">
            <span class="ck-ticker-msg ${latestLog?.cls || ''}">${latestLog?.msg || '전투 기록 없음'}</span>
            <span class="ck-ticker-more">로그 ${combat.log.length}</span>
          </button>
        </div>
      </div>

      ${battleSheetHtml}
      ${skillSheetsHtml}
    </div>
  `;

  hydrateMobArt(container);
}
