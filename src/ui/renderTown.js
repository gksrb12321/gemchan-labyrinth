/**
 * Layered Town Hub (미궁도시):
 * - Hub is one screen: the dungeon gate, three loadout presets, the Inn (paid rest + sortie blessings) and 5 facility cards.
 * - Each facility has its own sub-view:
 *   Workshop uses a lobby menu; Library, Shop and Appraiser use two tabs under the back bar.
 * - Library is one screen without OS dropdowns: state.selectedSkillSlot is the slot to fill,
 *   state.selectedLibrarySkillId is the open skill tile (shared by the loadout and decode tabs),
 *   state.librarySkillDetail shows its full maths in place of the tiles.
 * - Stage 5 Farming-Only Policy: Shop sells ONLY expedition supplies (no weapons, armors, accessories, or engravings!).
 */

import { EQUIP_SLOT_ORDER } from '../engine/state.js';
import { describeSkillStatScaling, getEffectiveStats } from '../engine/stats.js';
import { getCodexExplorationSummary, canClaimSurvey } from '../engine/exploration.js';
import { getClaimableCodexRewards } from '../engine/codex.js';
import { getLibrarySnapshot } from '../engine/library.js';
import { getSkillMastery, getSkillTrainingQuote, resolveSkill } from '../engine/skillMastery.js';
import { presetCount, townEffects } from '../engine/town.js';
import { innMenu, getRestCost } from '../engine/workshop.js';
import { renderKeepingScroll, getRarityBadgeClass } from './gearSlots.js';
import { filterSkills } from './skillFilters.js';
import { ELEMENT_NAMES, skillElement, skillCombo } from '../engine/elements.js';
import { renderBookTracking } from './bookTracking.js';
import { icon } from './icons.js';
import { renderWorkshopView } from './renderWorkshop.js';
import { previewDismantle, renderAppraiserView } from './renderAppraiser.js';
import { renderCodexView } from './renderCodex.js';

const NO_MATCH = '<div class="pick-hint">맞는 술식이 없어. 필터를 열어 전체를 선택해 봐.</div>';
const KIND_LABELS = { magic: '마법', physical: '물리', defense: '방어', utility: '보조' };

/** Preset names come from the save file, which a player can edit or import. */
function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

function isPresetWorn(state, preset) {
  if (preset.members) return state.party.every(m=>isPresetWorn(m,preset.members[m.id]));
  return (
    EQUIP_SLOT_ORDER.every((slot) => (preset.equipped[slot] ?? null) === (state.equipped[slot] ?? null)) &&
    preset.equippedSkills.every((id, i) => id === state.equippedSkills[i])
  );
}

/** One row: tap a preset to wear it, 저장 stores the current gear and skills. */
function renderPresetStripHtml(state) {
  const cells = Array.from({length:presetCount(state)}, (_,i) => {
    const preset = state.presets?.[i] || null;
    const worn = Boolean(preset) && isPresetWorn(state, preset);
    return `
      <div class="preset-cell ${worn ? 'is-worn' : ''} ${preset ? '' : 'is-empty'}">
        <button type="button" class="preset-apply" data-action="apply-preset" data-preset-index="${i}" aria-pressed="${worn}" ${preset ? '' : 'disabled'}>
          <small>프리셋 ${i + 1}${worn ? ' ✓' : ''}</small>
          <strong>${preset ? escapeHtml(preset.name) : '비어 있음'}</strong>
        </button>
        <button type="button" class="preset-save" data-action="save-preset" data-preset-index="${i}" aria-label="프리셋 ${i + 1}에 현재 장비와 스킬 저장" ${worn ? 'disabled' : ''}>저장</button>
      </div>
    `;
  });
  return `<div class="preset-strip${cells.length>3?' extended':''}" style="--slots:${cells.length}" role="group" aria-label="장비·스킬 프리셋">${cells.join('')}</div>`;
}

export function renderTownView(container, state, data, opts = {}) {
  const facility = state.townFacility || 'hub';

  if (facility === 'workshop') {
    renderWorkshopView(container, state, data, {
      showBackBar: true,
      stabilizerChoices: opts.stabilizerChoices || {},
    });
    return;
  }
  if (facility === 'appraiser') {
    renderAppraiserView(container, state, data);
    return;
  }
  if (facility === 'codex') {
    renderCodexView(container, state, data);
    return;
  }
  if (facility === 'library') {
    renderLibraryScreen(container, state, data);
    return;
  }
  if (facility === 'shop') {
    renderShopScreen(container, state, data);
    return;
  }

  // Main Town Hub
  const relicCount = (state.unidentifiedRelics || []).length;
  const junkCount = previewDismantle(state, data).count || 0;
  const claimableCodex = getClaimableCodexRewards(state, data).length;
  const seenMobs = Object.values(state.codex?.seenMobs || {}).filter((m) => m.encounters > 0).length;
  const totalMobs = (data.allMonsters || []).length;
  const { avgPct: avgExp, floors, mainTasks, exTasks } = getCodexExplorationSummary(state);
  const surveyRewards = floors.filter(f => canClaimSurvey(state, f.fId)).length;
  const st = getEffectiveStats(state, data);
  const restCost = getRestCost(state);
  const isFullVitals = state.hp >= st.maxHp && state.mp >= st.maxMp;
  const canRest = !isFullVitals && (state.gold || 0) >= restCost;
  const restLabel = restCost === 0 ? '무료' : `${restCost}G`;
  const booked=[state.pendingBlessing,state.extraBooking].filter(Boolean);
  const cap=townEffects(state,'inn').maxBookedBlessings || 1;

  const blessingBtnsHtml = Object.values(innMenu(state))
    .map((b) => {
      const isBooked = booked.includes(b.id);
      const disabled = isBooked || booked.length>=cap || (state.gold || 0) < b.cost;
      const effect = b.focusProtect ? '집중 보호 1회' : b.shield > 0 ? `시작 보호막 +${b.shield}` : `시작 연산 +${b.calc}`;
      return `
        <button type="button" class="btn btn-sm ${isBooked ? 'btn-gold' : ''}" id="btn-blessing-${b.id}" data-action="buy-blessing" data-blessing-id="${b.id}" ${disabled ? 'disabled' : ''}>
          <span>${isBooked ? `✓ ${b.name}` : `${icon(b.id === 'meal' ? 'meal' : 'burn')} ${b.name} (${b.cost}G)`}</span>
          <small>${effect} <span class="blessing-length">· ${b.uses}전투</span></small>
        </button>
      `;
    })
    .join('');

  const alert = (title, count, label) =>
    count > 0 ? `<span class="badge b-danger" aria-label="${label} ${count}">${title} ${count}</span>` : '';

  renderKeepingScroll(
    container,
    `
    <div class="one-screen town-screen">
      <button type="button" class="btn btn-gold town-gate" data-action="open-view" data-view="dungeon">${icon('sword')} 던전 출정</button>

      ${renderPresetStripHtml(state)}

      <section class="card inn-card">
        <div class="card-head">
          <span>${icon('inn')} 광장 여관</span>
          <small>축복 ${booked.length}/${cap}</small>
          <button type="button" class="btn btn-sm town-invest" data-action="town-invest">도시 투자 ↗</button>
        </div>
        <button type="button" class="btn btn-primary" id="btn-rest-town" data-action="rest-town" ${canRest ? '' : 'disabled'}>
          ${isFullVitals ? 'HP·MP가 이미 가득 찼어' : `휴식 (${restLabel}) · HP·MP 전부 회복 <small>연승 초기화</small>`}
        </button>
        <div class="blessing-grid">${blessingBtnsHtml}</div>
      </section>

      <div class="facility-grid" data-scroll-key="facilities">
        <button type="button" class="facility-card" id="fac-shop" data-action="town-facility" data-facility="shop">
          <span class="facility-name">${icon('shop')} 원정 보급상점</span>
          <span class="facility-desc">포션 · 부적 · 강화 재료</span>
        </button>

        <button type="button" class="facility-card" id="fac-library" data-action="town-facility" data-facility="library">
          <span class="facility-name">${icon('library')} 마법 도서관</span>
          <span class="facility-desc">스킬 편성 · 스킬북 (${state.unlockedSkills.length}/${data.skills.length})</span>
        </button>

        <button type="button" class="facility-card" id="fac-workshop" data-action="town-facility" data-facility="workshop">
          <span class="facility-name">${icon('workshop')} 연금 공방</span>
          <span class="facility-desc">강화 · 장비 가공 · 각인 · 연성</span>
        </button>

        <button type="button" class="facility-card" id="fac-appraiser" data-action="town-facility" data-facility="appraiser">
          <span class="facility-name">${icon('appraiser')} 감정소 · 분해소</span>
          ${
            relicCount + junkCount > 0
              ? `<span class="facility-alerts">${alert(`${icon('relic')} 유물`, relicCount, '감정 대기 유물')}${junkCount > 0 ? `<span class="badge">${icon('dismantle')} 잡템 ${junkCount}</span>` : ''}</span>`
              : '<span class="facility-desc">유물 감정 · 여분 장비 분해</span>'
          }
        </button>

        <button type="button" class="facility-card facility-wide" id="fac-codex" data-action="town-facility" data-facility="codex">
          <span class="row-between">
            <span class="facility-name">${icon('codex')} 미궁 도감 · 토벌 보상</span>
            ${surveyRewards > 0 ? alert(`${icon('gift')} 탐사`, surveyRewards, '완전 탐사 보상') : claimableCodex > 0 ? alert(`${icon('gift')} 보상`, claimableCodex, '받을 수 있는 도감 보상') : `<span class="badge b-overclock mono">탐사 ${avgExp}%</span>`}
          </span>
          <span class="facility-desc">조사 ${mainTasks}/100 · EX ${exTasks}/10 · 몬스터 ${seenMobs}/${totalMobs} · 변이 ${(state.codex?.discoveredMutations || []).length}/${(data.mutationRecipes || []).length}</span>
        </button>
      </div>
    </div>
  `
  );
}

/** Back bar plus two sub-view tabs, shared by Shop and Library. */
function renderFacilityHeadHtml(title, tabs, activeSub) {
  return `
    <div class="back-bar">
      <button type="button" class="btn btn-sm" data-action="town-facility" data-facility="hub">← 도시 광장</button>
      <strong style="color: var(--gold);">${title}</strong>
    </div>
    <div class="sub-tabs" style="--tabs: ${tabs.length};">
      ${tabs
        .map(
          (t) =>
            `<button type="button" class="sub-tab-btn ${t.sub === activeSub ? 'active' : ''}" data-action="facility-sub" data-sub="${t.sub}">${t.label}</button>`
        )
        .join('')}
    </div>
  `;
}

const POTION_KINDS = new Set([
  'potion',
  'antidote',
  'mana_potion',
  'ether_ampoule',
  'unstable_mana_drink',
  'chant_elixir',
]);

function renderShopRow(item, state) {
  const isShards = item.currency === 'shards';
  const canAfford = (isShards ? state.shards : state.gold) >= item.cost;
  const costText = isShards ? `◆ ${item.cost}` : `${item.cost}G`;
  const stockBadge =
    item.kind === 'potion'
      ? ` <span class="badge mono">보유 ${state.potions}</span>`
      : item.kind === 'antidote'
        ? ` <span class="badge mono">보유 ${state.antidotes || 0}</span>`
        : item.kind === 'mana_potion'
          ? ` <span class="badge mono">보유 ${state.manaPotions || 0}</span>`
          : item.kind === 'ether_ampoule'
            ? ` <span class="badge mono">보유 ${state.etherAmpoules || 0}</span>`
            : item.kind === 'unstable_mana_drink'
              ? ` <span class="badge mono">보유 ${state.unstableManaDrinks || 0}</span>`
              : item.kind === 'chant_elixir'
                ? ` <span class="badge mono">보유 ${state.chantElixirs || 0}</span>`
                : item.kind === 'stabilizer'
                  ? ` <span class="badge mono">보유 ${state.stabilizers || 0}</span>`
                  : item.kind === 'suppressant'
                    ? ` <span class="badge mono">보유 ${state.suppressants || 0}</span>`
                    : item.kind === 'mana_capsule' && (state.carryCalcGauge || 0) > 0
                      ? ` <span class="badge b-overclock mono">충전 ${state.carryCalcGauge}</span>`
                      : item.kind === 'ward_charm' && (state.carryShield || 0) > 0
                        ? ` <span class="badge b-shield mono">예약 보호막 ${state.carryShield}</span>`
                        : '';

  return `
    <div class="item-row row-between">
      <div style="flex: 1; min-width: 170px;">
        <strong>${item.name}</strong>${stockBadge}
        <div class="muted">${item.desc}</div>
      </div>
      <button type="button" class="btn btn-sm ${isShards ? 'btn-primary' : 'btn-gold'}" data-action="buy-shop" data-shop-id="${item.id}" ${canAfford ? '' : 'disabled'}>
        ${costText}
      </button>
    </div>
  `;
}

function renderShopScreen(container, state, data) {
  const supplies = data.shopItems.filter(
    (item) => item.kind !== 'gear' && item.kind !== 'engraving'
  );
  const potions = supplies.filter((item) => POTION_KINDS.has(item.kind));
  const tools = supplies.filter((item) => !POTION_KINDS.has(item.kind));
  const sub = state.shopSubView === 'tools' ? 'tools' : 'potions';
  const items = sub === 'tools' ? tools : potions;

  container.innerHTML = `
    ${renderFacilityHeadHtml(
      `${icon('shop')} 원정 보급상점`,
      [
        { sub: 'potions', label: `${icon('potion')} 회복·마력 포션 (${potions.length})` },
        { sub: 'tools', label: `${icon('shield')} 부적·강화 재료 (${tools.length})` },
      ],
      sub
    )}

    <section class="card">
      <div class="card-head">
        <span>${sub === 'tools' ? `${icon('shield')} 전투 부적·강화 재료` : `${icon('potion')} 회복·마력 포션`}</span>
        <span class="muted">${sub === 'tools' ? '전투 예열 & 공방용' : '가방·전투에서 사용'}</span>
      </div>
      ${items.map((it) => renderShopRow(it, state)).join('')}
    </section>

    <section class="card" id="shop-farming-notice">
      <div class="card-head"><span>${icon('sword')} 장비·각인은 던전 파밍 전용!</span></div>
      <div class="muted">상점에선 안 팔아! 몬스터, 한 칸 탐색, 보라 상자, 도감 처치 보상으로 직접 구해 봐♡</div>
      <div class="row-gap" style="margin-top: 8px;">
        <button type="button" class="btn btn-sm btn-primary" style="flex: 1;" data-action="town-facility" data-facility="appraiser">${icon('appraiser')} 감정소로</button>
        <button type="button" class="btn btn-sm btn-gold" style="flex: 1;" data-action="town-facility" data-facility="codex">${icon('codex')} 도감 보상</button>
      </div>
    </section>
  `;
}

/* ---------- Library: one screen, only what the current step needs ---------- */

const LIBRARY_TABS = Object.freeze([
  { sub: 'loadout', label: () => `${icon('spark')} 전투 편성` },
  { sub: 'decode', label: (snap) => `${icon('library')} 스킬북 · 해독 (${snap.visibleDecode.length})` },
]);

function renderLibraryScreen(container, state, data) {
  const snap = getLibrarySnapshot(state, data);
  const stats = getEffectiveStats(state, data);
  const sub = state.librarySubView === 'decode' ? 'decode' : 'loadout';
  const bodyHtml =
    sub === 'decode' ? renderDecodeSection(snap, state, stats, data) : renderLoadoutSection(snap, state, stats, data);

  renderKeepingScroll(
    container,
    `
    <div class="one-screen library-screen" data-tab="${sub}">
      <div class="picker-head">
        <button type="button" class="btn btn-sm" data-action="town-facility" data-facility="hub" aria-label="도시 광장으로">←</button>
        ${LIBRARY_TABS.map(
          (t) =>
            `<button type="button" class="sub-tab-btn ${t.sub === sub ? 'active' : ''}" data-action="facility-sub" data-sub="${t.sub}">${t.label(snap)}</button>`
        ).join('')}
      </div>
      ${bodyHtml}
    </div>
  `
  );
}

function kindBadgeHtml(skill) {
  return `<span class="kind-badge">${KIND_LABELS[skill.kind] || skill.kind}</span>`;
}

function costHtml(skill) {
  return `<span class="skill-cost">AP${skill.ap}·MP${skill.mp}</span>`;
}

/** One skill in a 3-column grid. The kind colours the tile, `badge` is the equipped slot or the decode cost. */
function renderSkillTileHtml(skill, { open, badge = '', extraClass = '' }) {
  return `
    <button type="button" class="skill-tile kind-${skill.kind} ${extraClass} ${open ? 'is-open' : ''}" data-action="select-library-skill" data-skill-id="${skill.id}" aria-expanded="${open}">
      <span class="skill-tile-name">${skill.name}</span>
      ${skill.masteryLevel ? `<span class="tile-mastery">숙련 ${skill.masteryLevel}${skill.masteryLevel >= skill.mastery.branchLevel && !skill.masteryBranch ? ' · 분기' : ''}</span>` : ''}
      ${costHtml(skill)}
      ${badge}
    </button>
  `;
}

/** What the skill is worth right now, in one phrase. Conditions stay in the expanded lines. */
function getPowerText(scaling) {
  if (scaling.effect === 'shield') return `보호막 ${scaling.base}`;
  if (scaling.effect === 'damage') return `기본 피해 ${scaling.base}${scaling.hits > 1 ? ` × ${scaling.hits}타` : ''}`;
  return '';
}

const BONUS_NAMES = {
  atkRatio: '타격 계수', calcGain: '연산', mp: 'MP 소모', mpRestore: 'MP 회수',
  shieldAtkRatio: '보호막 출력 계수', shieldDefRatio: '보호막 내구 계수', barrierMult: '결계 배율',
  cleansePoison: '독 정화', cleanseChill: '해동', nextCritBonus: '다음 치명타율', drainEnemyCalc: '적 연산 감소량',
  nextMagicBonus: '다음 마법', calcScaleBonus: '연산 계수', overclockBonusCalcSplash: '오버클럭 계수',
  shieldDamageRatio: '보호막 계수', detonateEnemyPoisonRatio: '독 계수',
};

function describeBranchBonus(modifier) {
  return Object.entries(modifier).map(([key, value]) => {
    const suffix = key === 'nextCritBonus' ? '%p' : key === 'nextMagicBonus' ? '%' : '';
    const n = suffix ? Number((value * 100).toFixed(3)) : value;
    return `${BONUS_NAMES[key]} ${n > 0 ? '+' : ''}${n}${suffix}`;
  }).join(' · ');
}

function renderMasteryHtml(skill, state, data, expanded) {
  const mastery = getSkillMastery(state, skill);
  if (!mastery) return '';
  const { xp, current, next, branch, canChoose } = mastery;
  const spec = skill.mastery;
  const quote = expanded && getSkillTrainingQuote(state, skill);
  const training = quote ? `<button type="button" class="btn btn-sm mastery-train"
      data-action="train-skill" data-skill="${skill.id}" ${quote.canPay ? '' : 'disabled'}>
      Lv.${quote.nextLevel}까지 ${quote.nextXp - xp} XP 채우기 · ◆${quote.cost}
    </button>` : '';
  const partners = data.skills.filter((sk) =>
    sk.comboTags?.includes(skill.combo?.requiresTag)
  );
  const example = partners.find((sk) => state.equippedSkills.includes(sk.id))
    || partners.find((sk) => state.unlockedSkills.includes(sk.id)) || partners[0];
  const partnerHint = example ? `<div>추천 순서 · ${example.name} → ${skill.name}</div>` : '';
  const available = data.skills.filter(sk => sk.id !== skill.id && state.unlockedSkills.includes(sk.id));
  const links = new Map();
  for (const other of [...available.filter(sk => state.equippedSkills.includes(sk.id)), ...available]) {
    for (const [from, to] of [[other, skill], [skill, other]]) {
      const combo = skillCombo(from, to);
      if (!combo || links.has(combo.id)) continue;
      links.set(combo.id, `<div><b>${combo.name}</b> · ${from.name} → ${to.name}${expanded ? ' · ' + combo.desc : ''}</div>`);
    }
  }
  const choiceHint = canChoose ? branch?.name || '분기 선택 가능' : `Lv.${spec.branchLevel} 분기 개방`;
  const choices = spec.branches.map((option) => {
    const picked = option.id === branch?.id;
    return `<button type="button" aria-pressed="${picked}" data-action="skill-branch"
        data-skill="${skill.id}" data-branch="${option.id}" ${!canChoose || picked ? 'disabled' : ''}>
        <strong>${option.id} · ${picked ? '✓ ' : ''}${option.name}</strong>
        ${canChoose && next ? `<span>현재 · ${describeBranchBonus(current.branches[option.id])}</span>` : ''}
        <span>${next ? '최대 · ' : ''}${option.desc}</span>
      </button>`;
  }).join('');
  return `<div class="mastery-panel">
    <div class="mastery-heading">
      <strong>숙련 Lv.${current.level}</strong>
      <span>${next ? `${(xp * 100 + mastery.credit) / 100}/${next.xp} XP` : '최고 단계'}</span>
      <b>${choiceHint}</b>
    </div>
    ${expanded ? `
      <div>출정 중 시전당 ${spec.xpPerCast} XP · 분기는 도시에서 자유롭게 변경</div>
      ${quote?.skillMasteryXpBonusPct ? `<div>도서관 · 전투 종료 시 숙련 XP +${quote.skillMasteryXpBonusPct}% · 훈련 파편 −${quote.skillMasteryShardDiscountPct}%</div>` : ''}
      ${training}
      <div class="mastery-choices">${choices}</div>`
      : ''}
    ${skill.combo ? `<div>태그 연계 · ${skill.combo.desc}</div>${partnerHint}` : ''}
    ${[...links.values()].slice(0, expanded ? links.size : 1).join('')}
  </div>`;
}

/** Skill card: description and current power. state.librarySkillDetail swaps the list below for the full maths. */
function renderSkillDetailHtml(skill, state, stats, data, actionHtml) {
  const scaling = describeSkillStatScaling(skill, stats, data);
  const expanded = Boolean(state.librarySkillDetail);
  const power = scaling && getPowerText(scaling);
  return `
    <div class="inspect-card skill-detail kind-${skill.kind}" id="library-skill-detail">
      <div class="inspect-title">
        <strong>${skill.name}</strong> ${kindBadgeHtml(skill)} ${costHtml(skill)}
        <button type="button" class="inspect-close" data-action="select-library-skill" data-skill-id="" aria-label="상세 닫기">✕</button>
      </div>
      <div class="inspect-body">
        <div class="skill-keywords">
          <b class="rarity-name ${getRarityBadgeClass(skill.rarity)}">${skill.rarity}</b>
          ${ELEMENT_NAMES[skillElement(skill)]} ${expanded ? '' : skill.comboTags?.map((tag) => '#' + tag).join(' ') || ''}
        </div>
        <div class="inspect-text">${skill.masteryLevel > 1 ? '기본 효과 · ' : ''}${skill.desc}</div>
        ${scaling ? `<div class="skill-ratio">${power ? `<b>${power}</b>` : ''}<span>${scaling.shortLabel}</span></div>` : ''}
        ${renderMasteryHtml(skill, state, data, expanded)}
        ${expanded && scaling ? `<ul class="skill-lines">${scaling.detailLines.map((line) => `<li>${line}</li>`).join('')}</ul>` : ''}
      </div>
      <div class="inspect-actions has-more">
        <button type="button" class="btn" data-action="toggle-skill-detail" aria-expanded="${expanded}">${expanded ? '접기 ▴' : skill.mastery ? '숙련 · 계산식 ▾' : '계산식 ▾'}</button>
        ${actionHtml}
      </div>
    </div>
  `;
}

/** Slot that the next equip goes to. Out-of-range values from old saves fall back to slot 1. */
function getSelectedSlot(state, maxSlots) {
  const index = state.selectedSkillSlot;
  return Number.isInteger(index) && index >= 0 && index < maxSlots ? index : 0;
}

/** `compact` is for choosing a target while a skill card is open: only the number and name matter then. */
function renderLoadoutSlotHtml(skill, index, { selected, compact, stats, data }) {
  const common = `data-action="select-library-slot" data-slot-index="${index}" aria-pressed="${selected}"`;
  const cls = `loadout-slot ${selected ? 'is-selected' : ''}`;
  if (!skill) {
    return `
      <button type="button" class="${cls} is-empty" ${common}>
        <span class="loadout-top"><span class="slot-num">${index + 1}</span><strong>빈 슬롯</strong></span>
      </button>
    `;
  }
  const scaling = compact ? null : describeSkillStatScaling(skill, stats, data);
  return `
    <button type="button" class="${cls} kind-${skill.kind}" ${common}>
      <span class="loadout-top"><span class="slot-num">${index + 1}</span><strong>${skill.name}</strong>${compact ? '' : kindBadgeHtml(skill)}</span>
      ${compact ? '' : `<span class="loadout-scale">${costHtml(skill)} ${scaling?.shortLabel || ''}</span>`}
    </button>
  `;
}

function renderEquipButtonHtml(skill, slotIndex, equippedIds) {
  const slotNo = slotIndex + 1;
  const equippedAt = equippedIds.indexOf(skill.id);
  if (equippedAt === slotIndex) {
    return `<button type="button" class="btn btn-gold" disabled>✓ ${slotNo}번 슬롯에 장착 중</button>`;
  }
  const label =
    equippedAt !== -1
      ? `${equippedAt + 1}번 ↔ ${slotNo}번 자리 교체`
      : `선택 슬롯(${slotNo}번)에 ${equippedIds[slotIndex] ? '교체' : '장착'}`;
  return `<button type="button" class="btn btn-gold" data-action="quick-equip-skill" data-slot-index="${slotIndex}" data-skill-id="${skill.id}">${label}</button>`;
}

function renderLoadoutSection(snap, state, stats, data) {
  const slotIndex = getSelectedSlot(state, snap.maxSlots);
  const equippedIds = state.equippedSkills;
  const { skills: owned, controls } = filterSkills(state, 'loadout', data.skills
    .filter((sk) => state.unlockedSkills.includes(sk.id))
    .map((sk) => resolveSkill(state, sk)), data);
  const picked = owned.find((sk) => sk.id === state.selectedLibrarySkillId);

  const slotsHtml = Array.from({ length: snap.maxSlots }, (_, i) =>
    renderLoadoutSlotHtml(resolveSkill(state, data.skillsById[equippedIds[i]]), i, {
      selected: i === slotIndex,
      compact: Boolean(picked),
      stats,
      data,
    })
  ).join('');

  const tilesHtml = owned
    .map((sk) => {
      const at = equippedIds.indexOf(sk.id);
      return renderSkillTileHtml(sk, {
        open: sk === picked,
        badge: at === -1 ? '' : `<span class="tile-slot">${at + 1}번</span>`,
        extraClass: at === -1 ? '' : 'is-equipped',
      });
    })
    .join('');

  return `
    <div class="loadout-grid" role="group" aria-label="전투 4슬롯">${slotsHtml}</div>
    ${picked ? '' : controls || `<div class="section-line"><strong>보유 술식 ${owned.length}종</strong><span>칸을 고르고 술식을 눌러 봐~</span></div>`}
    ${
      picked && state.librarySkillDetail
        ? ''
        : `<div class="inv-scroll ${picked ? 'has-gap' : ''}" data-scroll-key="owned-skills">
             ${owned.length ? `<div class="skill-tiles" role="group" aria-label="보유 술식">${tilesHtml}</div>` : NO_MATCH}
           </div>`
    }
    ${picked ? renderSkillDetailHtml(picked, state, stats, data, renderEquipButtonHtml(picked, slotIndex, equippedIds)) : ''}
  `;
}

/** Only ordinary skills the current level can decode. Later levels are one teaser line, skill books one notice. */
function renderDecodeSection(snap, state, stats, data) {
  const { skills, controls } = filterSkills(state, 'decode', snap.visibleDecode, data);
  const picked = skills.find((sk) => sk.id === state.selectedLibrarySkillId);
  const eligibility = new Map(snap.lockedDetails.map((elig) => [elig.skill.id, elig]));

  const tilesHtml = skills
    .map((sk) => {
      const { cost, canLearn } = eligibility.get(sk.id);
      return renderSkillTileHtml(sk, {
        open: sk === picked,
        badge: `<span class="tile-cost ${canLearn ? '' : 'is-short'}">◆${cost}</span>`,
      });
    })
    .join('');

  let detailHtml = '';
  if (picked) {
    const { cost, canLearn } = eligibility.get(picked.id);
    detailHtml = renderSkillDetailHtml(
      picked,
      state,
      stats,
      data,
      `<button type="button" class="btn btn-primary" data-action="learn-skill" data-skill-id="${picked.id}" ${canLearn ? '' : 'disabled'}>${canLearn ? `◆${cost}로 해독하기` : `파편 부족 · ◆${state.shards || 0}/${cost}`}</button>`
    );
  }

  const emptyText = state.unlockedSkills.length === data.skills.length
    ? '모든 술식을 익혔어! 전투 편성에서 숙련도를 올려 봐.'
    : snap.nextUnlockLv === null ? '남은 스킬은 스킬북으로 익혀 봐!' : '스킬북은 레벨 제한 없이 무료로 익힐 수 있어!';

  return `
    ${
      snap.visibleDecode.length === 0
        ? `<div class="pick-hint">${emptyText}</div>`
        : picked && state.librarySkillDetail
          ? ''
          : `${picked ? '' : controls || `<div class="section-line"><strong>해독 가능 ${skills.length}종</strong><span>일반 4종만 유료 해독</span></div>`}
             <div class="inv-scroll is-fit" data-scroll-key="decode-skills">
               ${skills.length ? `<div class="skill-tiles" role="group" aria-label="해독 가능한 서적">${tilesHtml}</div>` : NO_MATCH}
             </div>`
    }
    ${detailHtml}
    <div class="library-notes">
      ${snap.nextUnlockLv === null ? '' : `<div class="library-note is-locked">${icon('lock')} Lv.${snap.nextUnlockLv} 달성 시 일반 4종 해독 가능</div>`}
      ${renderBookTracking(state, data)}
    </div>
  `;
}
