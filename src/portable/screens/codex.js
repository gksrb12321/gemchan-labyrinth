import {
  codexWeakness,
  getClaimableCodexRewards,
  getCodexMasteryBonus,
  getMobMilestones,
  isCodexMilestoneClaimed,
} from '../../engine/codex.js';
import {
  FLOOR_IDS,
  canClaimSurvey,
  getCodexExplorationSummary,
  isFloorUnlocked,
} from '../../engine/stage10.js';
import { getFloorUnlockRequirementText } from '../../engine/state.js';
import { RESPONSE_NAMES } from '../../engine/tactics.js';
import { icon } from '../../ui/icons.js';
import { facilityHeading, itemRow, renderKeepingScroll, subTabs } from '../components/markup.js';
import { engravingRarity } from '../components/rarity.js';

function taskCell(task, index, survey) {
  const progress =
    {
      events: ` ${Math.min(2, survey.eventCount)}/2`,
      finds: ` ${Math.min(3, survey.findCount)}/3`,
    }[task.id] || '';
  return `
    <div class="task-cell ${task.complete ? 'done' : ''}">
      <span class="mono task-state">#${String(index + 1).padStart(2, '0')} ${task.complete ? '완료' : '미달성'}${progress}</span>
      <span>${task.label}</span>
    </div>`;
}

function surveyCard(state, data, survey) {
  const { fId: floorId } = survey;
  const floor = data.floors[floorId];
  if (!isFloorUnlocked(state, floorId)) {
    return `
      <div class="item-row dim codex-floor-row locked">
        <div class="item-info"><span class="item-title">${icon('lock')}<span>${floorId} · ${floor.name}</span></span><span class="item-sub">${getFloorUnlockRequirementText(floorId)}</span></div>
      </div>`;
  }
  const cleared = floorId === 'EX' ? state.exMaxDepth > 1 : !!state[`${floorId.toLowerCase()}Cleared`];
  const status =
    floorId === 'EX'
      ? `<span class="s-pill curse mono">최고 심도 ${state.exMaxDepth || 1}</span>`
      : cleared
        ? '<span class="s-pill good">수문장 격파</span>'
        : '<span class="s-pill">미격파</span>';
  const claimed = state.codex?.claimedRewards?.[`survey:${floorId}`];
  const canClaim = canClaimSurvey(state, floorId);
  const rewardButton =
    canClaim || !claimed
      ? `<button type="button" class="pill-btn ${canClaim ? 'accent' : ''}" data-action="claim-survey" data-floor="${floorId}" ${canClaim ? '' : 'disabled'}>촉매 수령</button>`
      : '<span class="s-pill good">촉매 수령됨</span>';
  return `
    <section class="card codex-floor-row">
      <div class="section-head"><b class="card-title">${floorId} · ${floor.name}</b>${status}</div>
      <div class="bar-group">
        <div class="bar-meta"><span class="bar-label">조사 과제</span><span class="bar-num mono num-cyan">${survey.completed}/10</span></div>
        <div class="bar-track lg"><div class="bar-fill fill-mp" style="width:${survey.surveyPct}%"></div></div>
      </div>
      <details class="survey-list" ${survey.completed > 0 && survey.completed < 10 && state.currentFloor === floorId ? 'open' : ''}>
        <summary>과제 10개 보기 · 최고 도달 <span class="mono">${survey.bestPct}%</span></summary>
        <div class="task-grid">${survey.tasks.map((task, index) => taskCell(task, index, survey)).join('')}</div>
      </details>
      <div class="row-between">
        <button type="button" class="pill-btn" data-action="codex-jump-floor" data-floor="${floorId}" ${state.inDungeon ? 'disabled' : ''}>출정 준비 ›</button>
        ${rewardButton}
      </div>
    </section>`;
}

function surveyList(state, data, summary) {
  return `${state.endingCleared ? `<div class="notice good"><span>${icon('victory')} 최종 보스 디버깅 완료!</span><button type="button" class="pill-btn" data-action="open-ending">엔딩 보기</button></div>` : ''}<div class="list-col">${summary.floors.map(survey => surveyCard(state, data, survey)).join('')}</div>`;
}

const TIER_TONES = {
  정예: 'warn',
  수문장: 'bad',
  '최종 보스': 'bad',
};

function monsterCard(state, data, monster, floorId) {
  const record = state.codex?.seenMobs?.[monster.id];
  if (!(record?.encounters > 0)) {
    return `
      <div class="item-row dim codex-mob-card unseen">
        <div class="item-info"><span class="item-title"><span class="s-pill">${monster.tier}</span><span>???</span></span><span class="item-sub">${monster.baseId ? `${floorId} · 변종 조우 가능` : `출현 구역 ${floorId} · 아직 만나지 못했어`}</span></div>
      </div>`;
  }
  const kills = record.kills || 0;
  const damageBonus = getCodexMasteryBonus(state, data, monster.id);
  const weakness = codexWeakness(state, monster);
  const hint = weakness.answers.length
    ? `약점 · 기본 예고 순서 ${weakness.answers.map(answer => RESPONSE_NAMES[answer]).join(' → ')}`
    : `약점 공개까지 ${weakness.required - kills}회 처치`;
  const rewards = getMobMilestones(monster)
    .map(reward =>
      isCodexMilestoneClaimed(state, monster.id, reward.tierIdx)
        ? `<span class="s-pill good" title="${reward.rewardText}">✓ ${reward.label}</span>`
        : kills >= reward.killsReq
          ? `<button type="button" class="pill-btn accent ms-ready" data-action="claim-codex-reward" data-mob-id="${monster.id}" data-tier-idx="${reward.tierIdx}" ${state.inDungeon ? 'disabled' : ''}>${reward.label} 수령 · ${reward.rewardText}</button>`
          : `<span class="s-pill" title="${reward.rewardText}"><span class="mono">${kills}/${reward.killsReq}</span> · ${reward.rewardText}</span>`
    )
    .join('');
  return `
    <div class="item-row codex-mob-card">
      <div class="item-info">
        <span class="item-title"><span class="s-pill ${TIER_TONES[monster.tier] || 'info'}">${monster.tier}</span><span>${monster.name}</span>${damageBonus > 0 ? `<span class="s-pill warn">피해 +${Math.round(damageBonus * 100)}%</span>` : ''}</span>
        <span class="item-sub mono">HP ${monster.maxHp} · DEF ${monster.def} · 조우 ${record.encounters} · 처치 ${kills}</span>
        <span class="item-sub">${monster.passiveDesc || '특수 기믹 없음'}</span>
        <span class="item-sub num-cyan">${hint}</span>
        ${monster.tactic ? `<span class="item-sub">대응 · ${monster.tactic}</span>` : ''}
        <span class="row-wrap">${rewards}</span>
      </div>
    </div>`;
}

function monsterList(state, data, rewardCount) {
  const monsters = data.allMonsters || [];
  const countSeen = group =>
    group.filter(monster => state.codex?.seenMobs?.[monster.id]?.encounters > 0).length;
  const sections = [...FLOOR_IDS, '특수 난입']
    .map(floorId => {
      const group = monsters.filter(monster => monster.codexFloor === floorId);
      return group.length === 0
        ? ''
        : `
      <div class="section-head"><span class="section-title">${floorId === '특수 난입' ? floorId : `${floorId} · ${data.floors[floorId].name.replace(/^EX /, '')}`}</span><span class="muted mono">${countSeen(group)}/${group.length}</span></div>
      <div class="list-col">${group.map(monster => monsterCard(state, data, monster, floorId)).join('')}</div>`;
    })
    .join('');
  return (
    (rewardCount > 0
      ? `<button type="button" class="cta-btn" id="btn-claim-all-codex" data-action="claim-all-codex" ${state.inDungeon ? 'disabled' : ''}>${icon('gift')} 토벌 보상 ${rewardCount}건 일괄 수령</button>`
      : '<div class="notice"><span>몬스터를 누적 처치하면 유물·각인·촉매 보상과 영구 피해 +10%/+20% 숙련이 열려!</span></div>') +
    sections
  );
}

function recipeList(state, data, discovered) {
  const rows = (data.mutationRecipes || []).map((recipe, index) => {
    const [first, second, result] = [recipe.a, recipe.b, recipe.result].map(
      engravingId => data.engravingsById[engravingId]
    );
    return discovered.has(recipe.id)
      ? itemRow({
          rarity: engravingRarity(result),
          name: result.name,
          pills: '<span class="s-pill good">해금</span>',
          sub: `${first?.name} + ${second?.name}<br>${result.optDesc || ''}`,
        })
      : `
        <div class="item-row dim">
          <div class="item-info"><span class="item-title"><span>미발견 변이 공식 #${index + 1}</span></span><span class="item-sub">힌트 · [${first?.name || '???'}] + [ ??? ] → ★ ???</span></div>
          <div class="item-side"><span class="s-pill">미해금</span></div>
        </div>`;
  });
  return `
    <div class="notice"><span>공방의 변이 합성으로 두 각인을 섞으면 공식이 열려.</span><button type="button" class="pill-btn" data-action="open-facility" data-facility="workshop" data-sub="mutate" ${state.inDungeon ? 'disabled' : ''}>공방 합성 ›</button></div>
    <div class="list-col">${rows.join('')}</div>`;
}

export function codexBody(state, data) {
  const selected = ['monsters', 'recipes'].includes(state.codexTab) ? state.codexTab : 'floors';
  const summary = getCodexExplorationSummary(state);
  const discovered = new Set([
    ...(state.discoveredRecipes || []),
    ...(state.codex?.discoveredMutations || []),
  ]);
  const monsters = data.allMonsters || [];
  const seenCount = monsters.filter(monster => state.codex?.seenMobs?.[monster.id]?.encounters > 0).length;
  const rewardCount = getClaimableCodexRewards(state, data).length;
  const tabs = [
    ['floors', '층 조사', `${summary.mainTasks + summary.exTasks}/110`],
    ['monsters', rewardCount > 0 ? `보상 ${rewardCount}` : '몬스터', `${seenCount}/${monsters.length}`],
    ['recipes', '변이', `${discovered.size}/${(data.mutationRecipes || []).length}`],
  ];
  const content =
    selected === 'floors'
      ? surveyList(state, data, summary)
      : selected === 'monsters'
        ? monsterList(state, data, rewardCount)
        : recipeList(state, data, discovered);
  return `${subTabs(tabs, selected, {
    action: 'codex-tab',
    key: 'codex-tab',
    label: '도감 분류',
  })}${content}`;
}

export function renderCodex(root, state, data) {
  renderKeepingScroll(
    root,
    `
    <div class="page codex-screen">
      ${facilityHeading(`${icon('codex')} 서고 · 미궁 도감`)}
      ${codexBody(state, data)}
    </div>`
  );
}
