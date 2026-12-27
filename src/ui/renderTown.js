/**
 * The city: one hub screen (sortie card, two-column facility grid, inn, presets) and the facilities behind it.
 * - Workshop, Appraiser and Codex have their own modules. Shop and Library are here.
 * - Library: state.selectedSkillSlot is the slot to fill, state.selectedLibrarySkillId the open skill (shared by
 *   the loadout and decode tabs), state.librarySkillDetail its full maths. Both members have their own loadout.
 * - Farming-only policy: the shop sells expedition supplies, never gear or engravings.
 */

import { getClaimableCodexRewards } from '../engine/codex.js';
import { ELEMENT_NAMES, skillCombo, skillElement } from '../engine/elements.js';
import { canClaimSurvey, getCodexExplorationSummary } from '../engine/exploration.js';
import { getLibrarySnapshot } from '../engine/library.js';
import { getSkillMastery, getSkillTrainingQuote, resolveSkill } from '../engine/skillMastery.js';
import { EQUIP_SLOT_ORDER, isFloorUnlocked } from '../engine/state.js';
import { describeSkillStatScaling, getEffectiveStats } from '../engine/stats.js';
import { presetCount, townEffects } from '../engine/town.js';
import { getRestCost, innMenu } from '../engine/workshop.js';
import { renderBookTracking } from './bookTracking.js';
import { renderFacilityBarHtml, renderSegTabsHtml } from './facility.js';
import { ITEM_RARITY, getRarityBadgeClass, rTag, renderItemRowHtml, renderKeepingScroll } from './gearSlots.js';
import { escapeHtml, heroName, heroView, renderHeroSwitchHtml, selectedHero } from './heroes.js';
import { icon } from './icons.js';
import { previewDismantle, renderAppraiserView } from './renderAppraiser.js';
import { renderCodexView } from './renderCodex.js';
import { FLOOR_TABS, getSortieContracts, getSortieFloor, renderBlessingNotice } from './renderDungeon.js';
import { renderPartyVitalsHtml } from './renderHeader.js';
import { renderWorkshopView } from './renderWorkshop.js';
import { filterSkills } from './skillFilters.js';

const NO_MATCH = '<div class="empty-row">맞는 술식이 없어. 필터를 열어 전체를 선택해 봐.</div>';
const KIND_LABELS = { magic: '마법', physical: '물리', defense: '방어', utility: '보조' };

/* ---------- Hub ---------- */

function isPresetWorn(state, preset) {
  if (preset.members) return state.party.every((m) => isPresetWorn(m, preset.members[m.id]));
  return (
    EQUIP_SLOT_ORDER.every((slot) => (preset.equipped[slot] ?? null) === (state.equipped[slot] ?? null)) &&
    preset.equippedSkills.every((id, i) => id === state.equippedSkills[i])
  );
}

/** One row: tap a preset to wear it, 저장 stores the current gear and skills of both members. */
function renderPresetStripHtml(state) {
  const cells = Array.from({ length: presetCount(state) }, (_, i) => {
    const preset = state.presets?.[i] || null;
    const worn = Boolean(preset) && isPresetWorn(state, preset);
    return `
      <div class="preset-cell ${worn ? 'is-worn' : ''} ${preset ? '' : 'is-empty'}">
        <button type="button" class="preset-apply" data-action="apply-preset" data-preset-index="${i}" aria-pressed="${worn}" ${preset ? '' : 'disabled'}>
          <small>프리셋 ${i + 1}${worn ? ' ✓' : ''}</small>
          <strong>${preset ? escapeHtml(preset.name) : '비어 있음'}</strong>
        </button>
        <button type="button" class="preset-save" data-action="save-preset" data-preset-index="${i}" aria-label="프리셋 ${i + 1}에 두 사람의 장비와 스킬 저장" ${worn ? 'disabled' : ''}>저장</button>
      </div>`;
  });
  return `<div class="preset-strip" role="group" aria-label="장비·스킬 프리셋">${cells.join('')}</div>`;
}

function getVitals(state, data) {
  const members = (state.party || [state]).map((m) => {
    const st = getEffectiveStats(state, data, m.id);
    return { hp: m.hp / st.maxHp, mp: m.mp / st.maxMp };
  });
  return { full: members.every((m) => m.hp >= 1 && m.mp >= 1), low: members.some((m) => m.hp < 0.75) };
}

function renderExpedition(state, data, rest) {
  const floor = getSortieFloor(state);
  const contracts = getSortieContracts(state, floor.id);
  const pills = FLOOR_TABS.map((ft) => `<button type="button" class="floor-pill ${ft === floor ? 'active' : ''}" data-action="select-sortie-floor" data-floor="${ft.id}" aria-pressed="${ft === floor}" ${isFloorUnlocked(state, ft.id) ? '' : 'disabled'}>${ft.id}</button>`).join('');
  return `
    <section class="hero-expedition" id="expedition-card">
      <div class="section-head">
        <div><b class="card-title">미궁 출정 · ${floor.sub}</b><p class="muted">층을 고르고 바로 노드 맵으로 들어가</p></div>
        <span class="pill-chip mono num-cyan">권장 Lv.${floor.level}</span>
      </div>
      ${renderPartyVitalsHtml(state, (_view, id) => getEffectiveStats(state, data, id))}
      <div class="floor-pills" role="group" aria-label="출정 층">${pills}</div>
      ${renderBlessingNotice(state)}
      <div class="cta-row">
        <button type="button" class="cta-btn" id="btn-hub-sortie" data-action="confirm-sortie" data-floor="${floor.id}">${icon('sword')} 미궁 출정 · ${floor.id}</button>
        ${rest.show ? `<button type="button" class="cta-btn secondary is-rest" data-action="rest-town" ${rest.can ? '' : 'disabled'}>휴식 ${rest.label}</button>` : ''}
      </div>
      <button type="button" class="pill-btn" data-action="open-view" data-view="dungeon">${floor.id} 브리핑 · 리스크 계약 ${contracts.length}/2 ›</button>
    </section>`;
}

function renderFacility({ id, name, desc, pill, action = 'town-facility', wide = false }) {
  return `
    <button type="button" class="facility-card ${wide ? 'is-wide' : ''}" id="fac-${id}" data-action="${action}" ${action === 'town-facility' ? `data-facility="${id}"` : ''}>
      <span class="fac-top"><span class="fac-name">${icon(name[0])} ${name[1]}</span>${pill}</span>
      <span class="fac-desc">${desc}</span>
    </button>`;
}

function renderInn(state, rest) {
  const booked = [state.pendingBlessing, state.extraBooking].filter(Boolean);
  const cap = townEffects(state, 'inn').maxBookedBlessings || 1;
  const buttons = Object.values(innMenu(state)).map((b) => {
    const isBooked = booked.includes(b.id);
    const disabled = isBooked || booked.length >= cap || (state.gold || 0) < b.cost;
    const effect = b.focusProtect ? '집중 보호 1회' : b.shield > 0 ? `시작 보호막 +${b.shield}` : `시작 연산 +${b.calc}`;
    return `
      <button type="button" class="contract-chip ${isBooked ? 'is-on' : ''}" id="btn-blessing-${b.id}" data-action="buy-blessing" data-blessing-id="${b.id}" ${disabled ? 'disabled' : ''}>
        <strong>${isBooked ? `✓ ${b.name}` : `${icon(b.id === 'meal' ? 'meal' : 'burn')} ${b.name}`} <span class="mono num-amber">${b.cost}G</span></strong>
        <small>${effect} · ${b.uses}전투</small>
      </button>`;
  }).join('');
  return `
    <section class="card is-wide inn-card" id="fac-inn">
      <div class="section-head"><b class="card-title">${icon('inn')} 여관</b><span class="s-pill">축복 ${booked.length}/${cap}</span></div>
      <button type="button" class="cta-btn secondary" id="btn-rest-town" data-action="rest-town" ${rest.can ? '' : 'disabled'}>
        ${rest.full ? '두 사람 모두 HP·MP가 가득 찼어' : `휴식 (${rest.label}) · 두 사람 HP·MP 전부 회복`}
      </button>
      <div class="contract-row">${buttons}</div>
    </section>`;
}

function renderHub(container, state, data) {
  const relics = (state.unidentifiedRelics || []).length;
  const junk = previewDismantle(state, data).count || 0;
  const claimable = getClaimableCodexRewards(state, data).length;
  const { floors, mainTasks, exTasks } = getCodexExplorationSummary(state);
  const surveys = floors.filter((f) => canClaimSurvey(state, f.fId)).length;
  const fractured = state.inventoryGear.filter((g) => g.fractured).length;
  const vitals = getVitals(state, data);
  const cost = getRestCost(state);
  const rest = {
    full: vitals.full, show: vitals.low, can: !vitals.full && state.gold >= cost, label: cost === 0 ? '무료' : `${cost}G`,
  };
  const cards = [
    { id: 'workshop', name: ['workshop', '공방'], desc: '강화 · 각인 · 합성', pill: fractured ? `<span class="s-pill bad">균열 ${fractured}</span>` : '<span class="s-pill good">정상</span>' },
    { id: 'appraiser', name: ['appraiser', '감정소'], desc: '유물 감정 · 장비 분해', pill: relics ? `<span class="s-pill warn">미감정 ${relics}</span>` : junk ? `<span class="s-pill">분해 ${junk}</span>` : '<span class="s-pill">대기 없음</span>' },
    { id: 'codex', name: ['codex', '서고'], desc: `층 과제 ${mainTasks}/100 · EX ${exTasks}/10`, pill: surveys + claimable ? `<span class="s-pill warn">보상 ${surveys + claimable}</span>` : '<span class="s-pill info">도감·과제</span>' },
    { id: 'library', name: ['library', '도서관'], desc: '스킬 편성 · 해독 · 숙련', pill: `<span class="s-pill">${state.unlockedSkills.length}/${data.skills.filter((sk) => sk.owner !== 'gptchan').length}</span>` },
    { id: 'shop', name: ['shop', '상점'], desc: '물약 · 부적 · 강화 재료', pill: '<span class="s-pill">원정 보급</span>' },
    { id: 'invest', name: ['town', '도시 투자'], desc: '시설 단계 · 파편 교환', pill: '<span class="s-pill">영구 혜택</span>', action: 'town-invest' },
  ];
  renderKeepingScroll(container, `
    <div class="page town-screen">
      ${renderExpedition(state, data, rest)}
      <div class="section-head"><span class="section-title">도시 시설</span><span class="muted mono">${cards.length + 1}개 구역</span></div>
      <div class="facility-grid">
        ${cards.map(renderFacility).join('')}
        ${renderInn(state, rest)}
      </div>
      <div class="section-head"><span class="section-title">장비·스킬 프리셋</span><span class="muted">두 사람 세팅을 함께 저장</span></div>
      ${renderPresetStripHtml(state)}
    </div>`);
}

export function renderTownView(container, state, data, opts = {}) {
  switch (state.townFacility) {
    case 'workshop':
      renderWorkshopView(container, state, data, { showBackBar: true, stabilizerChoices: opts.stabilizerChoices || {} });
      return;
    case 'appraiser': renderAppraiserView(container, state, data); return;
    case 'codex': renderCodexView(container, state, data); return;
    case 'library': renderLibraryScreen(container, state, data); return;
    case 'shop': renderShopScreen(container, state, data); return;
    default: renderHub(container, state, data);
  }
}

/* ---------- Shop ---------- */

const POTION_STOCK = {
  potion: 'potions', antidote: 'antidotes', mana_potion: 'manaPotions', ether_ampoule: 'etherAmpoules',
  unstable_mana_drink: 'unstableManaDrinks', chant_elixir: 'chantElixirs',
};
const TOOL_STOCK = { stabilizer: 'stabilizers', suppressant: 'suppressants' };

function getStockPill(item, state) {
  const key = POTION_STOCK[item.kind] || TOOL_STOCK[item.kind];
  if (key) return `<span class="s-pill mono">보유 ${state[key] || 0}</span>`;
  if (item.kind === 'mana_capsule' && state.carryCalcGauge > 0) return `<span class="s-pill info mono">충전 ${state.carryCalcGauge}</span>`;
  if (item.kind === 'ward_charm' && state.carryShield > 0) return `<span class="s-pill info mono">예약 보호막 ${state.carryShield}</span>`;
  return '';
}

function renderShopRow(item, state) {
  const isShards = item.currency === 'shards';
  const canAfford = (isShards ? state.shards : state.gold) >= item.cost;
  return renderItemRowHtml({
    rarity: ITEM_RARITY[item.kind] || '고급',
    name: item.name,
    pills: getStockPill(item, state),
    sub: item.desc,
    side: `<button type="button" class="pill-btn accent mono" data-action="buy-shop" data-shop-id="${item.id}" ${canAfford ? '' : 'disabled'}>${isShards ? `◆${item.cost}` : `${item.cost}G`}</button>`,
  });
}

function renderShopScreen(container, state, data) {
  const supplies = data.shopItems.filter((item) => item.kind !== 'gear' && item.kind !== 'engraving');
  const potions = supplies.filter((item) => POTION_STOCK[item.kind]);
  const tools = supplies.filter((item) => !POTION_STOCK[item.kind]);
  const sub = state.shopSubView === 'tools' ? 'tools' : 'potions';
  renderKeepingScroll(container, `
    <div class="page shop-screen">
      ${renderFacilityBarHtml(`${icon('shop')} 원정 보급상점`)}
      ${renderSegTabsHtml([['potions', '회복·마력 물약', potions.length], ['tools', '부적·강화 재료', tools.length]], sub, { action: 'facility-sub', key: 'sub', label: '상점 품목' })}
      <div class="list-col">${(sub === 'tools' ? tools : potions).map((item) => renderShopRow(item, state)).join('')}</div>
      <section class="card" id="shop-farming-notice">
        <b class="card-title">${icon('sword')} 장비·각인은 던전 파밍 전용!</b>
        <p class="card-text">상점에선 안 팔아! 전투, 보물상자, 사건, 도감 보상으로 직접 구해 봐♡</p>
        <div class="cta-row">
          <button type="button" class="pill-btn" data-action="town-facility" data-facility="appraiser">${icon('appraiser')} 감정소로</button>
          <button type="button" class="pill-btn" data-action="town-facility" data-facility="codex">${icon('codex')} 도감 보상</button>
        </div>
      </section>
    </div>`);
}

/* ---------- Library ---------- */

function renderLibraryScreen(container, state, data) {
  const hero = selectedHero(state);
  const me = heroView(state, hero);
  const snap = getLibrarySnapshot(state, data, hero);
  const stats = getEffectiveStats(state, data, hero);
  const fixed = me.memberId === 'gptchan';
  const sub = !fixed && state.librarySubView === 'decode' ? 'decode' : 'loadout';
  const body = fixed
    ? renderFixedLoadout(me, stats, data)
    : sub === 'decode' ? renderDecodeSection(snap, me, stats, data) : renderLoadoutSection(snap, me, stats, data);
  renderKeepingScroll(container, `
    <div class="page library-screen" data-tab="${sub}">
      ${renderFacilityBarHtml(`${icon('library')} 마법 도서관`)}
      ${renderHeroSwitchHtml(state, data)}
      ${fixed ? '' : renderSegTabsHtml([['loadout', '전투 편성'], ['decode', '해독·스킬북', snap.visibleDecode.length]], sub, { action: 'facility-sub', key: 'sub', label: '도서관' })}
      ${body}
    </div>`);
}

const costText = (skill) => `AP ${skill.ap} · MP ${skill.mp}`;

/** One skill in a 2-column grid. The frame is its grade, `badge` the equipped slot or the decode cost. */
function renderSkillTileHtml(skill, { open, badge = '', extraClass = '' }) {
  const mastery = skill.masteryLevel
    ? `<span class="tile-mastery">숙련 ${skill.masteryLevel}${skill.masteryLevel >= skill.mastery.branchLevel && !skill.masteryBranch ? ' · 분기' : ''}</span>`
    : '';
  return `
    <button type="button" class="skill-tile ${getRarityBadgeClass(skill.rarity)} ${extraClass} ${open ? 'is-open' : ''}" data-action="select-library-skill" data-skill-id="${skill.id}" aria-expanded="${open}">
      <span class="skill-tile-name">${skill.name}</span>
      <span class="skill-tile-meta"><span>${KIND_LABELS[skill.kind] || skill.kind}</span><span class="mono">${costText(skill)}</span></span>
      ${mastery || badge ? `<span class="skill-tile-meta">${mastery}${badge}</span>` : ''}
    </button>`;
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
  const training = quote ? `<button type="button" class="pill-btn accent mastery-train"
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

/** Skill card: description and current power. It opens right under the tapped tile, across both columns. */
function renderSkillDetailHtml(skill, state, stats, data, actionHtml) {
  const scaling = describeSkillStatScaling(skill, stats, data);
  const expanded = Boolean(state.librarySkillDetail);
  const power = scaling && getPowerText(scaling);
  return `
    <div class="inspect-card skill-detail ${getRarityBadgeClass(skill.rarity)}" id="library-skill-detail">
      <div class="inspect-title">
        ${rTag(skill.rarity)}<strong>${skill.name}</strong><span class="s-pill">${KIND_LABELS[skill.kind]}</span><span class="s-pill mono">${costText(skill)}</span>
      </div>
      <div class="inspect-body">
        <div class="skill-keywords">${ELEMENT_NAMES[skillElement(skill)]} ${expanded ? '' : skill.comboTags?.map((tag) => `#${tag}`).join(' ') || ''}</div>
        <div class="inspect-text">${skill.masteryLevel > 1 ? '기본 효과 · ' : ''}${skill.desc}</div>
        ${scaling ? `<div class="skill-ratio">${power ? `<b>${power}</b> ` : ''}<span>${scaling.shortLabel}</span></div>` : ''}
        ${renderMasteryHtml(skill, state, data, expanded)}
        ${expanded && scaling ? `<ul class="skill-lines">${scaling.detailLines.map((line) => `<li>${line}</li>`).join('')}</ul>` : ''}
      </div>
      <div class="inspect-actions has-more">
        <button type="button" class="pill-btn" data-action="toggle-skill-detail" aria-expanded="${expanded}">${expanded ? '접기 ▴' : skill.mastery ? '숙련 · 계산식 ▾' : '계산식 ▾'}</button>
        ${actionHtml}
      </div>
    </div>`;
}

/** Slot that the next equip goes to. Out-of-range values from old saves fall back to slot 1. */
function getSelectedSlot(state, maxSlots) {
  const index = state.selectedSkillSlot;
  return Number.isInteger(index) && index >= 0 && index < maxSlots ? index : 0;
}

function renderLoadoutSlotHtml(skill, index, { selected, stats, data }) {
  const common = `data-action="select-library-slot" data-slot-index="${index}" aria-pressed="${selected}"`;
  if (!skill) {
    return `<button type="button" class="loadout-slot is-empty ${selected ? 'is-selected' : ''}" ${common}><span class="loadout-top"><span class="slot-num mono">${index + 1}</span><strong>빈 슬롯</strong></span></button>`;
  }
  const scaling = describeSkillStatScaling(skill, stats, data);
  return `
    <button type="button" class="loadout-slot ${getRarityBadgeClass(skill.rarity)} ${selected ? 'is-selected' : ''}" ${common}>
      <span class="loadout-top"><span class="slot-num mono">${index + 1}</span><strong>${skill.name}</strong></span>
      <span class="loadout-scale"><span class="mono">${costText(skill)}</span> ${scaling?.shortLabel || ''}</span>
    </button>`;
}

function renderEquipButtonHtml(skill, slotIndex, equippedIds) {
  const slotNo = slotIndex + 1;
  const equippedAt = equippedIds.indexOf(skill.id);
  if (equippedAt === slotIndex) {
    return `<button type="button" class="pill-btn accent" disabled>✓ ${slotNo}번 슬롯에 장착 중</button>`;
  }
  const label =
    equippedAt !== -1
      ? `${equippedAt + 1}번 ↔ ${slotNo}번 자리 교체`
      : `선택 슬롯(${slotNo}번)에 ${equippedIds[slotIndex] ? '교체' : '장착'}`;
  return `<button type="button" class="pill-btn accent" data-action="quick-equip-skill" data-slot-index="${slotIndex}" data-skill-id="${skill.id}">${label}</button>`;
}

function renderLoadoutSection(snap, state, stats, data) {
  const slotIndex = getSelectedSlot(state, snap.maxSlots);
  const equippedIds = state.equippedSkills;
  const { skills: owned, controls } = filterSkills(state, 'loadout', data.skills
    .filter((sk) => state.unlockedSkills.includes(sk.id))
    .map((sk) => resolveSkill(state, sk)), data);
  const slots = Array.from({ length: snap.maxSlots }, (_, i) =>
    renderLoadoutSlotHtml(resolveSkill(state, data.skillsById[equippedIds[i]]), i, { selected: i === slotIndex, stats, data })).join('');
  const tiles = owned.map((sk) => {
    const at = equippedIds.indexOf(sk.id);
    const open = sk.id === state.selectedLibrarySkillId;
    return renderSkillTileHtml(sk, {
      open,
      badge: at === -1 ? '' : `<span class="tile-slot">${at + 1}번 장착</span>`,
      extraClass: at === -1 ? '' : 'is-equipped',
    }) + (open ? renderSkillDetailHtml(sk, state, stats, data, renderEquipButtonHtml(sk, slotIndex, equippedIds)) : '');
  }).join('');
  return `
    <div class="loadout-grid" role="group" aria-label="전투 4슬롯">${slots}</div>
    ${controls || `<div class="section-head"><b class="section-title">보유 술식 ${owned.length}종</b><span class="muted">칸을 고르고 술식을 눌러 봐~</span></div>`}
    ${owned.length ? `<div class="skill-tiles" role="group" aria-label="보유 술식">${tiles}</div>` : NO_MATCH}`;
}

/** gptchan knows four fixed techniques. Only their order on the combat screen can change. */
function renderFixedLoadout(state, stats, data) {
  const slotIndex = getSelectedSlot(state, state.equippedSkills.length);
  const rows = state.equippedSkills.map((id, i) => {
    const skill = data.skillsById[id];
    const scaling = describeSkillStatScaling(skill, stats, data);
    const side = i === slotIndex
      ? '<span class="s-pill info">옮길 자리</span>'
      : `<button type="button" class="pill-btn" data-action="quick-equip-skill" data-slot-index="${slotIndex}" data-skill-id="${id}">${slotIndex + 1}번으로</button>`;
    return renderItemRowHtml({
      rarity: skill.rarity,
      name: `${i + 1}. ${skill.name}`,
      pills: `<span class="s-pill mono">${costText(skill)}</span>`,
      sub: `${skill.desc}${scaling?.shortLabel ? `<br><span class="mono">${scaling.shortLabel}</span>` : ''}`,
      target: `data-action="select-library-slot" data-slot-index="${i}"`,
      label: `${skill.name}, ${i + 1}번 자리`,
      open: i === slotIndex,
      side,
    });
  }).join('');
  return `
    <div class="notice"><span>${heroName('gptchan')}의 기술 4종은 고정이야. 스킬북과 숙련은 ${heroName('gemchan')} 전용이고, 전투 화면에 놓이는 순서만 바꿀 수 있어.</span></div>
    <div class="list-col">${rows}</div>`;
}

/** Only ordinary skills the current level can decode. Later levels are one teaser line, skill books one notice. */
function renderDecodeSection(snap, state, stats, data) {
  const { skills, controls } = filterSkills(state, 'decode', snap.visibleDecode, data);
  const eligibility = new Map(snap.lockedDetails.map((elig) => [elig.skill.id, elig]));
  const tiles = skills.map((sk) => {
    const { cost, canLearn } = eligibility.get(sk.id);
    const open = sk.id === state.selectedLibrarySkillId;
    const learn = `<button type="button" class="pill-btn accent" data-action="learn-skill" data-skill-id="${sk.id}" ${canLearn ? '' : 'disabled'}>${canLearn ? `◆${cost}로 해독하기` : `파편 부족 · ◆${state.shards || 0}/${cost}`}</button>`;
    return renderSkillTileHtml(sk, {
      open,
      badge: `<span class="tile-cost mono ${canLearn ? 'num-cyan' : 'num-crimson'}">◆${cost}</span>`,
    }) + (open ? renderSkillDetailHtml(sk, state, stats, data, learn) : '');
  }).join('');
  const emptyText = data.skills.every((sk) => sk.owner === 'gptchan' || state.unlockedSkills.includes(sk.id))
    ? '모든 술식을 익혔어! 전투 편성에서 숙련도를 올려 봐.'
    : snap.nextUnlockLv === null ? '남은 스킬은 스킬북으로 익혀 봐!' : '스킬북은 레벨 제한 없이 무료로 익힐 수 있어!';
  const list = snap.visibleDecode.length === 0
    ? `<div class="empty-row">${emptyText}</div>`
    : `${controls || `<div class="section-head"><b class="section-title">해독 가능 ${skills.length}종</b><span class="muted">일반 4종만 유료 해독</span></div>`}
       ${skills.length ? `<div class="skill-tiles" role="group" aria-label="해독 가능한 서적">${tiles}</div>` : NO_MATCH}`;
  return `
    ${list}
    <div class="library-notes">
      ${snap.nextUnlockLv === null ? '' : `<div class="notice">${icon('lock')}<span>Lv.${snap.nextUnlockLv} 달성 시 일반 4종 해독 가능</span></div>`}
      ${renderBookTracking(state, data)}
    </div>`;
}
