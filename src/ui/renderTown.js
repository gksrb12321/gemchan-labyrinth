/**
 * Layered Town Hub (미궁도시):
 * - Hub screen shows the Inn (paid rest + sortie blessings), the dungeon gate, and 5 facility cards.
 * - Each facility has its own sub-view:
 *   Workshop uses a lobby menu; Library, Shop and Appraiser use two tabs under the back bar.
 * - Stage 5 Farming-Only Policy: Shop sells ONLY expedition supplies (no weapons, armors, accessories, or engravings!).
 */

import { FLOOR_IDS } from '../engine/state.js';
import { getEffectiveStats } from '../engine/stats.js';
import { getFloorExplorationStats } from '../engine/dungeon.js';
import { getClaimableCodexRewards } from '../engine/codex.js';
import { getLibrarySnapshot, getSkillLearnEligibility } from '../engine/library.js';
import { INN_BLESSINGS, getRestCost } from '../engine/workshop.js';
import { renderWorkshopView } from './renderWorkshop.js';
import { renderAppraiserView } from './renderAppraiser.js';
import { renderCodexView } from './renderCodex.js';

const KIND_LABELS = { magic: '마법', physical: '물리', defense: '방어', utility: '보조' };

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
  const claimableCodex = getClaimableCodexRewards(state, data).length;
  const seenMobs = Object.values(state.codex?.seenMobs || {}).filter((m) => m.encounters > 0).length;
  const totalMobs = (data.allMonsters || []).length;
  const avgExp = Math.round(
    FLOOR_IDS.reduce((sum, fId) => sum + getFloorExplorationStats(state, fId).pct, 0) / FLOOR_IDS.length
  );
  const st = getEffectiveStats(state, data);
  const restCost = getRestCost(state);
  const isFullVitals = state.hp >= st.maxHp && state.mp >= st.maxMp;
  const canRest = !isFullVitals && (state.gold || 0) >= restCost;
  const restLabel = restCost === 0 ? '무료' : `${restCost}G`;
  const pendingCfg = state.pendingBlessing ? INN_BLESSINGS[state.pendingBlessing] : null;

  const blessingBtnsHtml = Object.values(INN_BLESSINGS)
    .map((b) => {
      const isBooked = state.pendingBlessing === b.id;
      const disabled = Boolean(state.pendingBlessing) || (state.gold || 0) < b.cost;
      const effect = b.shield > 0 ? `시작 보호막 +${b.shield}` : `시작 연산 +${b.calc}`;
      return `
        <button type="button" class="btn btn-sm ${isBooked ? 'btn-gold' : ''}" id="btn-blessing-${b.id}" data-action="buy-blessing" data-blessing-id="${b.id}" ${disabled ? 'disabled' : ''}>
          <span>${isBooked ? `✓ ${b.name} 예약됨` : `${b.id === 'meal' ? '🍲' : '🔥'} ${b.name} (${b.cost}G)`}</span>
          <small>${effect} · ${b.uses}전투</small>
        </button>
      `;
    })
    .join('');

  container.innerHTML = `
    <button type="button" class="btn btn-gold" style="width: 100%; padding: 12px; margin-bottom: 10px; font-size: 14px;" data-action="open-view" data-view="dungeon">⚔️ 던전 출정</button>

    <section class="card">
      <div class="card-head">
        <span>🛏️ 광장 여관</span>
        <span class="muted">${pendingCfg ? `다음 출정: ${pendingCfg.name}` : '휴식 · 출정 축복'}</span>
      </div>
      <button type="button" class="btn btn-primary" style="width: 100%;" id="btn-rest-town" data-action="rest-town" ${canRest ? '' : 'disabled'}>
        ${isFullVitals ? 'HP·MP가 이미 가득 찼어' : `휴식하기 (${restLabel}) · HP·MP 전부 회복`}
      </button>
      ${isFullVitals ? '' : '<div class="muted" style="margin-top: 5px; font-size: 11px;">휴식하면 연승 기록이 초기화돼.</div>'}
      <div class="blessing-grid">${blessingBtnsHtml}</div>
      <div class="muted" style="margin-top: 5px; font-size: 11px;">출정 축복은 한 번에 하나만 예약할 수 있어.</div>
    </section>

    <div class="facility-grid">
      <button type="button" class="facility-card" id="fac-shop" data-action="town-facility" data-facility="shop">
        <span class="facility-icon">🛒</span>
        <span class="facility-name">원정 보급상점</span>
        <span class="facility-desc">회복·마력 포션 / 전투 부적·강화 재료</span>
      </button>

      <button type="button" class="facility-card" id="fac-library" data-action="town-facility" data-facility="library">
        <span class="facility-icon">📚</span>
        <span class="facility-name">마법 도서관</span>
        <span class="facility-desc">전투 4슬롯 편성 / 고대 서적 해독 (${state.unlockedSkills.length}/${data.skills.length})</span>
      </button>

      <button type="button" class="facility-card" id="fac-workshop" data-action="town-facility" data-facility="workshop">
        <span class="facility-icon">⚗️</span>
        <span class="facility-name">연금 공방</span>
        <span class="facility-desc">장비 강화 / 각인 전승 / 변이 / 슬롯 확장</span>
      </button>

      <button type="button" class="facility-card" id="fac-appraiser" data-action="town-facility" data-facility="appraiser">
        <span class="facility-icon">🔍</span>
        <span class="facility-name">감정소 · 분해소 ${relicCount > 0 ? `<span class="badge b-danger">${relicCount}</span>` : ''}</span>
        <span class="facility-desc">미감정 유물 감정 / 여분 장비 분해</span>
      </button>

      <button type="button" class="facility-card facility-wide" id="fac-codex" data-action="town-facility" data-facility="codex">
        <div class="row-between">
          <div>
            <span class="facility-icon" style="margin-right: 6px;">📖</span>
            <span class="facility-name">미궁 도감 · 토벌 보상 ${claimableCodex > 0 ? `<span class="badge b-danger">🎁 ${claimableCodex}</span>` : ''}</span>
          </div>
          <span class="badge b-overclock mono">탐사 ${avgExp}%</span>
        </div>
        <span class="facility-desc">B1F~B10F+EX 탐사율 · 몬스터 도감 (${seenMobs}/${totalMobs}) & 처치 마일스톤 보상 · 변이 레시피 (${(state.codex?.discoveredMutations || []).length}/${(data.mutationRecipes || []).length})</span>
      </button>
    </div>
  `;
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
      '🛒 원정 보급상점',
      [
        { sub: 'potions', label: `🧪 회복·마력 포션 (${potions.length})` },
        { sub: 'tools', label: `🛡️ 부적·강화 재료 (${tools.length})` },
      ],
      sub
    )}

    <section class="card">
      <div class="card-head">
        <span>${sub === 'tools' ? '🛡️ 전투 부적·강화 재료' : '🧪 회복·마력 포션'}</span>
        <span class="muted">${sub === 'tools' ? '전투 예열 & 공방용' : '가방·전투에서 사용'}</span>
      </div>
      ${items.map((it) => renderShopRow(it, state)).join('')}
    </section>

    <section class="card" id="shop-farming-notice">
      <div class="card-head"><span>⚔️ 장비·각인은 던전 파밍 전용!</span></div>
      <div class="muted">상점에선 안 팔아! 몬스터, 한 칸 탐색, 보라 상자, 도감 처치 보상으로 직접 구해 봐♡</div>
      <div class="row-gap" style="margin-top: 8px;">
        <button type="button" class="btn btn-sm btn-primary" style="flex: 1;" data-action="town-facility" data-facility="appraiser">🔍 감정소로</button>
        <button type="button" class="btn btn-sm btn-gold" style="flex: 1;" data-action="town-facility" data-facility="codex">📖 도감 보상</button>
      </div>
    </section>
  `;
}

function renderLibraryScreen(container, state, data) {
  const snap = getLibrarySnapshot(state, data);
  const sub = state.librarySubView === 'decode' ? 'decode' : 'loadout';
  const bodyHtml =
    sub === 'decode' ? renderDecodeSection(snap, state, data) : renderLoadoutSection(snap, state, data);

  container.innerHTML = `
    ${renderFacilityHeadHtml(
      '📚 마법 도서관',
      [
        { sub: 'loadout', label: '⚡ 전투 4슬롯 편성' },
        { sub: 'decode', label: `📖 고대 서적 해독 (${snap.locked.length})` },
      ],
      sub
    )}
    ${bodyHtml}
  `;
}

function renderLoadoutSection(snap, state, data) {
  const allUnlocked = state.unlockedSkills.map((id) => data.skillsById[id]).filter(Boolean);

  const equippedHtml = snap.equipped
    .map(({ slotIndex, skill }) => {
      if (!skill) return '';
      const optionsHtml = allUnlocked
        .map(
          (s) =>
            `<option value="${s.id}" ${s.id === skill.id ? 'selected' : ''}>${s.name} (AP${s.ap}/MP${s.mp} · ${KIND_LABELS[s.kind] || s.kind})</option>`
        )
        .join('');
      return `
        <div class="item-row">
          <div class="row-between">
            <div>
              <span class="slot-num">${slotIndex + 1}</span>
              <strong>${skill.name}</strong>
              <span class="badge">${KIND_LABELS[skill.kind] || skill.kind}</span>
            </div>
            <span class="skill-cost">AP${skill.ap} · MP${skill.mp}</span>
          </div>
          <div class="muted" style="margin: 4px 0 7px;">${skill.desc}</div>
          <div class="row-gap">
            <select class="select-input" data-action="equip-skill-select" data-slot-index="${slotIndex}" aria-label="${slotIndex + 1}번 스킬 슬롯 선택">
              ${optionsHtml}
            </select>
          </div>
        </div>
      `;
    })
    .join('');

  const reserveHtml =
    snap.reserve.length === 0
      ? '<div class="muted">대기 중인 보유 스킬이 없어. 고대 서적을 해독해 봐!</div>'
      : snap.reserve
          .map(
            (sk) => `
          <div class="item-row">
            <div class="row-between">
              <div><strong>${sk.name}</strong> <span class="badge">${KIND_LABELS[sk.kind] || sk.kind}</span></div>
              <span class="skill-cost">AP${sk.ap} · MP${sk.mp}</span>
            </div>
            <div class="muted" style="margin: 3px 0 7px;">${sk.desc}</div>
            <div class="row-gap" style="flex-wrap: wrap;">
              ${[0, 1, 2, 3]
                .map(
                  (idx) =>
                    `<button type="button" class="btn btn-sm" data-action="quick-equip-skill" data-slot-index="${idx}" data-skill-id="${sk.id}">${idx + 1}번 슬롯</button>`
                )
                .join('')}
            </div>
          </div>
        `
          )
          .join('');

  return `
    <section class="card">
      <div class="card-head"><span>장착 중인 전투 술식 (${snap.equipped.length}/${snap.maxSlots})</span></div>
      ${equippedHtml}
    </section>

    <section class="card">
      <div class="card-head"><span>보유 예비 술식 (${snap.reserve.length}종)</span></div>
      ${reserveHtml}
    </section>
  `;
}

function renderDecodeSection(snap, state, data) {
  const ownedBooksHtml =
    snap.skillBooks.length === 0
      ? ''
      : `
    <section class="card">
      <div class="card-head"><span>📘 보유 스킬북 (${snap.skillBooks.length}권)</span><span class="muted">해독 시 소모</span></div>
      <div class="status-row">${snap.skillBooks
        .map((sk) => `<span class="badge b-overclock">📘 ${sk.name}</span>`)
        .join('')}</div>
    </section>
  `;

  const lockedHtml =
    snap.locked.length === 0
      ? '<div class="muted">도서관의 모든 마도서를 해독했어♡</div>'
      : snap.locked
          .map((sk) => {
            const elig = getSkillLearnEligibility(state, data, sk.id);
            const lvBadge = `<span class="badge ${elig.lvOk ? 'b-good' : 'b-danger'} mono">Lv.${elig.reqLv}</span>`;
            const bookBadge = elig.requiresSkillBook
              ? elig.hasBook
                ? '<span class="badge b-overclock">📘 스킬북 보유</span>'
                : '<span class="badge b-curse">📕 스킬북 필요</span>'
              : '';
            const btnLabel =
              elig.blockReason === 'level_too_low'
                ? `Lv.${elig.reqLv} 필요`
                : elig.blockReason === 'missing_skill_book'
                  ? '📕 스킬북 필요'
                  : `◆ ${sk.learnCostShards} 해독`;
            return `
          <div class="item-row row-between">
            <div style="flex: 1; min-width: 170px;">
              <strong>📖 ${sk.name}</strong> <span class="badge">${KIND_LABELS[sk.kind] || sk.kind}</span> ${lvBadge} ${bookBadge}
              <div class="muted">AP${sk.ap} · MP${sk.mp} — ${sk.desc}</div>
            </div>
            <button type="button" class="btn btn-sm btn-primary" data-action="learn-skill" data-skill-id="${sk.id}" ${elig.canLearn ? '' : 'disabled'}>
              ${btnLabel}
            </button>
          </div>
        `;
          })
          .join('');

  return `
    ${ownedBooksHtml}
    <section class="card">
      <div class="card-head"><span>미해독 고대 술식 서적 (${snap.locked.length}종)</span></div>
      ${lockedHtml}
    </section>
  `;
}
