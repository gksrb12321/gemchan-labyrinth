/**
 * 서고: floor surveys, monster records with their kill rewards, and discovered mutation recipes.
 * The same body is the 도감 tab of the bag. Rewards can only be claimed in town.
 */

import {
  codexWeakness,
  getClaimableCodexRewards,
  getCodexMasteryBonus,
  getMobMilestones,
  isCodexMilestoneClaimed,
} from '../engine/codex.js';
import { canClaimSurvey, getCodexExplorationSummary } from '../engine/exploration.js';
import { FLOOR_IDS, getFloorUnlockRequirementText, isFloorUnlocked } from '../engine/state.js';
import { RESPONSE_NAMES } from '../engine/tactics.js';
import { renderFacilityBarHtml, renderSegTabsHtml } from './facility.js';
import { getEngravingRarity, renderItemRowHtml, renderKeepingScroll } from './gearSlots.js';
import { icon } from './icons.js';

/* ---------- Floors ---------- */

function renderTask(task, index, floor) {
  const progress = { events: ` ${Math.min(2, floor.eventCount)}/2`, finds: ` ${Math.min(3, floor.findCount)}/3` }[task.id] || '';
  return `
    <div class="task-cell ${task.complete ? 'done' : ''}">
      <span class="mono task-state">#${String(index + 1).padStart(2, '0')} ${task.complete ? '완료' : '미달성'}${progress}</span>
      <span>${task.label}</span>
    </div>`;
}

function renderFloorCard(state, data, floor) {
  const { fId } = floor;
  const meta = data.floors[fId];
  if (!isFloorUnlocked(state, fId)) {
    return `
      <div class="item-row dim codex-floor-row locked">
        <div class="item-info"><span class="item-title">${icon('lock')}<span>${fId} · ${meta.name}</span></span><span class="item-sub">${getFloorUnlockRequirementText(fId)}</span></div>
      </div>`;
  }
  const cleared = fId === 'EX' ? state.exMaxDepth > 1 : Boolean(state[`${fId.toLowerCase()}Cleared`]);
  const status = fId === 'EX'
    ? `<span class="s-pill curse mono">최고 심도 ${state.exMaxDepth || 1}</span>`
    : cleared ? '<span class="s-pill good">수문장 격파</span>' : '<span class="s-pill">미격파</span>';
  const claimed = state.codex?.claimedRewards?.[`survey:${fId}`];
  const ready = canClaimSurvey(state, fId);
  const reward = ready || !claimed
    ? `<button type="button" class="pill-btn ${ready ? 'accent' : ''}" data-action="claim-survey" data-floor="${fId}" ${ready ? '' : 'disabled'}>촉매 수령</button>`
    : '<span class="s-pill good">촉매 수령됨</span>';
  return `
    <section class="card codex-floor-row">
      <div class="section-head"><b class="card-title">${fId} · ${meta.name}</b>${status}</div>
      <div class="bar-group">
        <div class="bar-meta"><span class="bar-label">조사 과제</span><span class="bar-num mono num-cyan">${floor.completed}/10</span></div>
        <div class="bar-track lg"><div class="bar-fill fill-mp" style="width:${floor.surveyPct}%"></div></div>
      </div>
      <details class="survey-list" ${floor.completed > 0 && floor.completed < 10 && state.currentFloor === fId ? 'open' : ''}>
        <summary>과제 10개 보기 · 최고 도달 <span class="mono">${floor.bestPct}%</span></summary>
        <div class="task-grid">${floor.tasks.map((task, i) => renderTask(task, i, floor)).join('')}</div>
      </details>
      <div class="row-between">
        <button type="button" class="pill-btn" data-action="codex-jump-floor" data-floor="${fId}" ${state.inDungeon ? 'disabled' : ''}>출정 준비 ›</button>
        ${reward}
      </div>
    </section>`;
}

function renderFloors(state, data, summary) {
  const ending = state.endingCleared
    ? `<div class="notice good"><span>${icon('victory')} 최종 보스 디버깅 완료!</span><button type="button" class="pill-btn" data-action="open-ending">엔딩 보기</button></div>`
    : '';
  return `${ending}<div class="list-col">${summary.floors.map((f) => renderFloorCard(state, data, f)).join('')}</div>`;
}

/* ---------- Monsters ---------- */

const TIER_TONE = { 정예: 'warn', 수문장: 'bad', '최종 보스': 'bad' };

function renderMob(state, data, mob, group) {
  const rec = state.codex?.seenMobs?.[mob.id];
  if (!(rec?.encounters > 0)) {
    return `
      <div class="item-row dim codex-mob-card unseen">
        <div class="item-info"><span class="item-title"><span class="s-pill">${mob.tier}</span><span>???</span></span><span class="item-sub">${mob.baseId ? `${group} · 변종 조우 가능` : `출현 구역 ${group} · 아직 만나지 못했어`}</span></div>
      </div>`;
  }
  const kills = rec.kills || 0;
  const mastery = getCodexMasteryBonus(state, data, mob.id);
  const weakness = codexWeakness(state, mob);
  const weaknessText = weakness.answers.length
    ? `약점 · 기본 예고 순서 ${weakness.answers.map((answer) => RESPONSE_NAMES[answer]).join(' → ')}`
    : `약점 공개까지 ${weakness.required - kills}회 처치`;
  const milestones = getMobMilestones(mob).map((ms) => {
    const claimed = isCodexMilestoneClaimed(state, mob.id, ms.tierIdx);
    if (claimed) return `<span class="s-pill good" title="${ms.rewardText}">✓ ${ms.label}</span>`;
    if (kills >= ms.killsReq) {
      return `<button type="button" class="pill-btn accent ms-ready" data-action="claim-codex-reward" data-mob-id="${mob.id}" data-tier-idx="${ms.tierIdx}" ${state.inDungeon ? 'disabled' : ''}>${ms.label} 수령 · ${ms.rewardText}</button>`;
    }
    return `<span class="s-pill" title="${ms.rewardText}"><span class="mono">${kills}/${ms.killsReq}</span> · ${ms.rewardText}</span>`;
  }).join('');
  return `
    <div class="item-row codex-mob-card">
      <div class="item-info">
        <span class="item-title"><span class="s-pill ${TIER_TONE[mob.tier] || 'info'}">${mob.tier}</span><span>${mob.name}</span>${mastery > 0 ? `<span class="s-pill warn">피해 +${Math.round(mastery * 100)}%</span>` : ''}</span>
        <span class="item-sub mono">HP ${mob.maxHp} · DEF ${mob.def} · 조우 ${rec.encounters} · 처치 ${kills}</span>
        <span class="item-sub">${mob.passiveDesc || '특수 기믹 없음'}</span>
        <span class="item-sub num-cyan">${weaknessText}</span>
        ${mob.tactic ? `<span class="item-sub">대응 · ${mob.tactic}</span>` : ''}
        <span class="row-wrap">${milestones}</span>
      </div>
    </div>`;
}

function renderMonsters(state, data, claimable) {
  const mobs = data.allMonsters || [];
  const seen = (list) => list.filter((m) => state.codex?.seenMobs?.[m.id]?.encounters > 0).length;
  const sections = [...FLOOR_IDS, '특수 난입'].map((group) => {
    const list = mobs.filter((m) => m.codexFloor === group);
    if (list.length === 0) return '';
    return `
      <div class="section-head"><span class="section-title">${group === '특수 난입' ? group : `${group} · ${data.floors[group].name.replace(/^EX /, '')}`}</span><span class="muted mono">${seen(list)}/${list.length}</span></div>
      <div class="list-col">${list.map((m) => renderMob(state, data, m, group)).join('')}</div>`;
  }).join('');
  const claim = claimable > 0
    ? `<button type="button" class="cta-btn" id="btn-claim-all-codex" data-action="claim-all-codex" ${state.inDungeon ? 'disabled' : ''}>${icon('gift')} 토벌 보상 ${claimable}건 일괄 수령</button>`
    : '<div class="notice"><span>몬스터를 누적 처치하면 유물·각인·촉매 보상과 영구 피해 +10%/+20% 숙련이 열려!</span></div>';
  return claim + sections;
}

/* ---------- Mutation recipes ---------- */

function renderRecipes(state, data, discovered) {
  const rows = (data.mutationRecipes || []).map((recipe, i) => {
    const [a, b, result] = [recipe.a, recipe.b, recipe.result].map((id) => data.engravingsById[id]);
    if (!discovered.has(recipe.id)) {
      return `
        <div class="item-row dim">
          <div class="item-info"><span class="item-title"><span>미발견 변이 공식 #${i + 1}</span></span><span class="item-sub">힌트 · [${a?.name || '???'}] + [ ??? ] → ★ ???</span></div>
          <div class="item-side"><span class="s-pill">미해금</span></div>
        </div>`;
    }
    return renderItemRowHtml({
      rarity: getEngravingRarity(result), name: result.name, pills: '<span class="s-pill good">해금</span>', sub: `${a?.name} + ${b?.name}<br>${result.optDesc || ''}`,
    });
  });
  return `
    <div class="notice"><span>공방의 변이 합성으로 두 각인을 섞으면 공식이 열려.</span><button type="button" class="pill-btn" data-action="open-facility" data-facility="workshop" data-sub="mutate" ${state.inDungeon ? 'disabled' : ''}>공방 합성 ›</button></div>
    <div class="list-col">${rows.join('')}</div>`;
}

/* ---------- Screen ---------- */

export function renderCodexBodyHtml(state, data) {
  const tab = ['monsters', 'recipes'].includes(state.codexTab) ? state.codexTab : 'floors';
  const summary = getCodexExplorationSummary(state);
  const discovered = new Set([...(state.discoveredRecipes || []), ...(state.codex?.discoveredMutations || [])]);
  const mobs = data.allMonsters || [];
  const seen = mobs.filter((m) => state.codex?.seenMobs?.[m.id]?.encounters > 0).length;
  const claimable = getClaimableCodexRewards(state, data).length;
  const tabs = [
    ['floors', '층 조사', `${summary.mainTasks + summary.exTasks}/110`],
    ['monsters', claimable > 0 ? `보상 ${claimable}` : '몬스터', `${seen}/${mobs.length}`],
    ['recipes', '변이', `${discovered.size}/${(data.mutationRecipes || []).length}`],
  ];
  const body = tab === 'floors'
    ? renderFloors(state, data, summary)
    : tab === 'monsters' ? renderMonsters(state, data, claimable) : renderRecipes(state, data, discovered);
  return `${renderSegTabsHtml(tabs, tab, { action: 'codex-tab', key: 'codex-tab', label: '도감 분류' })}${body}`;
}

export function renderCodexView(container, state, data) {
  renderKeepingScroll(container, `
    <div class="page codex-screen">
      ${renderFacilityBarHtml(`${icon('codex')} 서고 · 미궁 도감`)}
      ${renderCodexBodyHtml(state, data)}
    </div>`);
}
