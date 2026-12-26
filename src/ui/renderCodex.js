/**
 * Stage 5 Codex & Floor Exploration Progress Screen (도감 · 탐사율 · 토벌 보상):
 * - Tab 1: B1F~B10F + EX Floor Exploration % bars, Boss Clear stars & EX Depth record
 * - Tab 2: Monster Codex (74 monsters) with Kill-Count Milestone Rewards (claimable individually or batch) + Passive Damage Mastery (+10%/+20%)
 * - Tab 3: Hidden Mutation Recipe Codex (8 recipes)
 */

import { FLOOR_IDS, getFloorUnlockRequirementText, isFloorUnlocked } from '../engine/state.js';
import { getCodexExplorationSummary, canClaimSurvey } from '../engine/exploration.js';
import {
  codexWeakness,
  getClaimableCodexRewards,
  getCodexMasteryBonus,
  getMobMilestones,
  isCodexMilestoneClaimed,
} from '../engine/codex.js';
import { RESPONSE_NAMES } from '../engine/tactics.js';
import { hydrateMobArt, renderMobArtHtml } from './assets.js';
import { icon } from './icons.js';

export function renderCodexView(container, state, data) {
  const tab = state.codexTab || 'floors';
  const seenMobs = state.codex?.seenMobs || {};
  const discoveredMutations = new Set([
    ...(state.discoveredRecipes || []),
    ...(state.codex?.discoveredMutations || []),
  ]);

  const { floors, avgPct, mainTasks, exTasks } = getCodexExplorationSummary(state);
  const floorStats = floors.map(({ fId, ...exp }) => {
    const cleared = fId === 'EX' ? Boolean(state.exMaxDepth > 1) : Boolean(state[`${fId.toLowerCase()}Cleared`]);
    return { fId, meta: data.floors[fId], cleared, ...exp };
  });
  const mainClearedCount = floorStats.filter((f) => f.fId !== 'EX' && f.cleared).length;

  const allMobs = data.allMonsters || [];
  const seenMobCount = allMobs.filter((m) => (seenMobs[m.id]?.encounters || 0) > 0).length;
  const claimable = getClaimableCodexRewards(state, data);
  const mutCount = discoveredMutations.size;
  const totalMut = (data.mutationRecipes || []).length;

  const backBarHtml = `
    <div class="back-bar">
      <button type="button" class="btn btn-sm" data-action="town-facility" data-facility="hub">← 도시 광장</button>
      <strong style="color: var(--gold);">${icon('codex')} 미궁 도감 · 토벌 보상</strong>
    </div>
  `;

  const tabsHtml = `
    <div class="sub-tabs" style="--tabs: 3;" role="tablist">
      <button type="button" class="sub-tab-btn ${tab === 'floors' ? 'active' : ''}" id="codex-tab-floors" data-action="codex-tab" data-codex-tab="floors">${icon('map')} 조사 ${mainTasks}/100 · EX ${exTasks}/10</button>
      <button type="button" class="sub-tab-btn ${tab === 'monsters' ? 'active' : ''}" id="codex-tab-monsters" data-action="codex-tab" data-codex-tab="monsters">${icon('monster')} 몬스터${claimable.length > 0 ? ` ${icon('gift')} ${claimable.length}` : ` (${seenMobCount}/${allMobs.length})`}</button>
      <button type="button" class="sub-tab-btn ${tab === 'recipes' ? 'active' : ''}" id="codex-tab-recipes" data-action="codex-tab" data-codex-tab="recipes">${icon('gene')} 변이 (${mutCount}/${totalMut})</button>
    </div>
  `;

  if (tab === 'floors') {
    const rowsHtml = floorStats
      .map((f) => {
        const unlocked = isFloorUnlocked(state, f.fId);
        const reqText = unlocked ? '' : getFloorUnlockRequirementText(f.fId);
        const total = state.codex.floorTotals?.[f.fId];
        const statusBadge =
          !unlocked
            ? `<span class="badge b-danger">${icon('lock')} 잠김</span>`
            : f.fId === 'EX'
              ? `<span class="badge b-curse mono">최고 심도 ${state.exMaxDepth || 1}</span>`
              : f.cleared
                ? `<span class="badge b-overclock">${icon('star')} 수문장 격파</span>`
                : '<span class="badge">미격파</span>';
        return `
          <div class="item-row codex-floor-row ${unlocked ? '' : 'locked'}">
            <div class="row-between" style="margin-bottom: 5px;">
              <div>
                <strong>${f.fId} · ${f.meta?.name || f.fId}</strong>
                ${statusBadge}
              </div>
              <button type="button" class="btn btn-sm" data-action="codex-jump-floor" data-floor="${f.fId}" ${unlocked ? '' : 'disabled'}>${unlocked ? '출정 →' : `${icon('lock')} ${reqText}`}</button>
            </div>
            <details class="survey-list">
              <summary>층 조사도 ${f.surveyPct}% · 과제 ${f.completed}/10</summary>
              <div class="survey-grid">${f.tasks.map(t=>`<span class="${t.complete?'done':''}">${t.complete?'✓':'○'} ${t.label}${t.id==='events'?' ('+f.eventCount+'/2)':t.id==='finds'?' ('+f.findCount+'/3)':''}</span>`).join('')}</div>
            </details>
            <div class="bar-box">
              <div class="bar-head">
                <span>역대 최고 (${f.visited}/${f.total}방)</span>
                <span class="bar-val">${f.pct}%</span>
              </div>
              <div class="bar-track"><div class="bar-fill fill-exp" style="width: ${f.pct}%"></div></div>
            </div>
            <div class="muted" style="margin-top: 4px;">${unlocked ? f.meta?.subtitle || '' : reqText}</div>
            ${unlocked ? `<div class="row-between survey-record">
              <span>누적 ${total?.rooms || 0}방 · 지도 ${total?.runs || 0}개</span>
              ${canClaimSurvey(state, f.fId)
                ? `<button type="button" class="btn btn-sm btn-gold" data-action="claim-survey" data-floor="${f.fId}">조사 완료 · 촉매 1개 수령</button>`
                : `<span>${state.codex?.claimedRewards?.['survey:' + f.fId] ? '✓ 조사 완료 보상 수령' : '조사도 100% · 촉매 1개'}</span>`}
            </div>` : ''}
          </div>
        `;
      })
      .join('');

    container.innerHTML = `
      ${backBarHtml}
      ${tabsHtml}
      <section class="card">
        <div class="card-head">
          <span>${icon('map')} B1F~B10F + EX 탐사 현황</span>
          <span class="badge b-overclock mono">수문장 ${mainClearedCount}/10 · 본편 최고 평균 ${avgPct}%</span>
        </div>
        ${
          state.endingCleared
            ? `<div class="gimmick-banner theme-tribunal" style="display:flex; justify-content:space-between; align-items:center; gap:8px;">
                 <span>${icon('victory')} 최종 보스 디버깅 완료!</span>
                 <button type="button" class="btn btn-sm btn-gold" data-action="open-ending">엔딩 보기</button>
               </div>`
            : ''
        }
        ${rowsHtml}
      </section>
    `;
    return;
  }

  if (tab === 'monsters') {
    const groups = [...FLOOR_IDS, '특수 난입'];
    const sectionsHtml = groups
      .map((grp) => {
        const list = allMobs.filter((m) => m.codexFloor === grp);
        if (list.length === 0) return '';
        const cards = list
          .map((m) => {
            const rec = seenMobs[m.id];
            const seen = Boolean(rec && rec.encounters > 0);
            const kills = rec?.kills || 0;
            const milestones = getMobMilestones(m);
            const mastery = getCodexMasteryBonus(state, data, m.id);

            if (!seen) {
              return `
                <div class="item-row codex-mob-card unseen">
                  <div class="mob-art unseen-art"><span>?</span></div>
                  <div style="flex: 1; min-width: 0;">
                    <div class="row-between">
                      <strong class="muted">??? (${m.tier})</strong>
                      <span class="badge">미조우</span>
                    </div>
                    <div class="muted" style="margin-top: 3px;">${m.baseId ? `${grp} · 변종 조우 가능` : `출현 구역: ${grp} — 처치 누적 시 유물·피해 +20% 해금`}</div>
                  </div>
                </div>
              `;
            }

            const weakness = codexWeakness(state, m);
            const weaknessText = weakness.answers.length
              ? '약점 · 기본 예고 순서 ' + weakness.answers.map(answer => RESPONSE_NAMES[answer]).join(' → ')
              : `약점 공개까지 ${weakness.required - kills}회 처치`;
            const msHtml = milestones
              .map((ms) => {
                const claimed = isCodexMilestoneClaimed(state, m.id, ms.tierIdx);
                const ready = kills >= ms.killsReq && !claimed;
                if (ready) {
                  return `
                    <button type="button" class="ms-chip ms-ready" data-action="claim-codex-reward" data-mob-id="${m.id}" data-tier-idx="${ms.tierIdx}" title="${ms.rewardText}">
                      ${icon('gift')} ${ms.label} 수령 (${ms.rewardText})
                    </button>
                  `;
                }
                if (claimed) {
                  return `<span class="ms-chip ms-done" title="${ms.rewardText}">✓ ${ms.label}</span>`;
                }
                return `<span class="ms-chip ms-lock" title="${ms.rewardText}">${icon('lock')} ${kills}/${ms.killsReq} · ${ms.rewardText}</span>`;
              })
              .join('');

            return `
              <div class="item-row codex-mob-wrap">
                <div class="codex-mob-card">
                  ${renderMobArtHtml(m.id, m.name)}
                  <div style="flex: 1; min-width: 0;">
                    <div class="row-between">
                      <strong>${m.name}</strong>
                      <span class="badge ${m.tier === '최종 보스' ? 'b-danger' : m.tier === '수문장' ? 'b-overclock' : m.tier === '정예' ? 'b-danger' : 'b-shield'}">${m.tier}</span>
                    </div>
                    <div class="status-row" style="margin-top: 3px;">
                      <span class="badge mono">HP ${m.maxHp}</span>
                      <span class="badge mono">DEF ${m.def}</span>
                      <span class="badge b-good mono">조우 ${rec.encounters} · 처치 ${kills}</span>
                      ${mastery > 0 ? `<span class="badge b-overclock">${icon('crit')} 피해 +${Math.round(mastery * 100)}%</span>` : ''}
                    </div>
                    <div class="muted" style="margin-top: 4px;">${m.passiveDesc || '특수 기믹 없음'}</div>
                    <div class="ck-note">${weaknessText}</div>
                    ${m.tactic ? `<div class="ck-note">대응 · ${m.tactic}</div>` : ''}
                  </div>
                </div>
                <div class="codex-milestones">${msHtml}</div>
              </div>
            `;
          })
          .join('');
        return `
          <div class="slot-group-head">
            <span>${grp === '특수 난입' ? `${icon('spark')} 특수 난입 몬스터` : `${icon('map')} ${grp} — ${data.floors[grp]?.name || grp}`}</span>
            <span class="muted mono">${list.filter((m) => (seenMobs[m.id]?.encounters || 0) > 0).length}/${list.length}</span>
          </div>
          ${cards}
        `;
      })
      .join('');

    const claimBarHtml =
      claimable.length > 0
        ? `<div class="codex-claim-banner">
             <span>${icon('gift')} 수령 가능한 도감 토벌 보상 <strong>${claimable.length}건</strong>!</span>
             <button type="button" class="btn btn-sm btn-gold" id="btn-claim-all-codex" data-action="claim-all-codex">${icon('gift')} 일괄 수령</button>
           </div>`
        : `<div class="muted" style="margin-bottom: 6px;">${icon('tip')} 몬스터를 누적 처치하면 미감정 장비·각인·촉매 보상과 영구 피해 +10%/+20% 숙련이 열려!</div>`;

    container.innerHTML = `
      ${backBarHtml}
      ${tabsHtml}
      <section class="card">
        <div class="card-head">
          <span>${icon('monster')} 몬스터 도감 (${seenMobCount}/${allMobs.length})</span>
          <span class="badge b-overclock">처치 마일스톤 보상</span>
        </div>
        ${claimBarHtml}
        ${sectionsHtml}
      </section>
    `;
    hydrateMobArt(container);
    return;
  }

  // Tab 3: Hidden Mutation Recipes (8)
  const recipesHtml = (data.mutationRecipes || [])
    .map((rec, idx) => {
      const unlocked = discoveredMutations.has(rec.id);
      const aDb = data.engravingsById[rec.a];
      const bDb = data.engravingsById[rec.b];
      const resDb = data.engravingsById[rec.result];
      if (!unlocked) {
        return `
          <div class="item-row">
            <div class="row-between">
              <strong class="muted">${icon('gene')} 미발견 변이 공식 #${idx + 1}</strong>
              <span class="badge">미해금</span>
            </div>
            <div class="muted" style="margin-top: 3px;">힌트: [${aDb?.name || '???'}] + [ ??? ] → ★ ???</div>
            <div class="muted">공방 변이 합성 또는 던전 논문/용해로 이벤트에서 해금!</div>
          </div>
        `;
      }
      return `
        <div class="item-row">
          <div class="row-between">
            <strong style="color: var(--gold);">${resDb?.name || rec.result}</strong>
            <span class="badge b-overclock">✓ 해금 완료</span>
          </div>
          <div class="status-row" style="margin-top: 4px;">
            <span class="badge b-curse">${aDb?.name}</span>
            <span class="muted">+</span>
            <span class="badge b-curse">${bDb?.name}</span>
          </div>
          <div class="muted" style="margin-top: 4px;">${resDb?.optDesc || ''}</div>
        </div>
      `;
    })
    .join('');

  container.innerHTML = `
    ${backBarHtml}
    ${tabsHtml}
    <section class="card">
      <div class="card-head">
        <span>${icon('gene')} 히든 변이 레시피 도감 (${mutCount}/${totalMut})</span>
        <button type="button" class="btn btn-sm btn-primary" data-action="town-facility" data-facility="workshop">공방 합성 →</button>
      </div>
      ${recipesHtml}
    </section>
  `;
}
