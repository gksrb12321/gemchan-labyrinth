/**
 * Dedicated Inventory Screen (가방) with 4 clean sub-tabs:
 * 1) Gear — 4-slot Equipped Paperdoll + Body-Slot Filter (Weapon / Armor / Acc) + Slot-Grouped Cards
 * 2) Engravings — bag + curse/overcome progress
 * 3) Unidentified Relics — jump straight to Appraiser
 * 4) Consumables & B2F~B8F Floor Materials
 */

import { isCommonEngraving } from '../engine/state.js';
import { getAppraisalCost, isValidRarity } from '../engine/appraiser.js';
import {
  SLOT_META_BY_KEY,
  countItemsBySlot,
  formatGearTitleHtml,
  getEquippedSlotLabel,
  getRarityBadgeClass,
  groupItemsBySlot,
  renderEquippedPaperdollHtml,
  renderSlotFilterBarHtml,
  renderSocketDotsHtml,
} from './gearSlots.js';

function formatStatBadges(stats = {}) {
  const map = [
    ['atk', '출력'],
    ['calc', '연산'],
    ['agi', '민첩'],
    ['def', '내구'],
    ['maxHp', 'HP'],
    ['maxMp', 'MP'],
  ];
  return map
    .filter(([k]) => stats[k])
    .map(([k, label]) => `<span class="badge">${label} +${stats[k]}</span>`)
    .join('');
}

export function renderInventoryView(container, state, data) {
  const tab = state.inventoryTab || 'gear';
  const relicCount = (state.unidentifiedRelics || []).length;

  const tabsHtml = `
    <div class="sub-tabs" style="--tabs: 4;" role="tablist">
      <button type="button" class="sub-tab-btn ${tab === 'gear' ? 'active' : ''}" id="inv-tab-gear" data-action="inv-tab" data-inv-tab="gear">⚔️ 장비</button>
      <button type="button" class="sub-tab-btn ${tab === 'engravings' ? 'active' : ''}" id="inv-tab-engravings" data-action="inv-tab" data-inv-tab="engravings">💜 각인</button>
      <button type="button" class="sub-tab-btn ${tab === 'relics' ? 'active' : ''}" id="inv-tab-relics" data-action="inv-tab" data-inv-tab="relics">❓ 유물${relicCount > 0 ? `(${relicCount})` : ''}</button>
      <button type="button" class="sub-tab-btn ${tab === 'consumables' ? 'active' : ''}" id="inv-tab-consumables" data-action="inv-tab" data-inv-tab="consumables">🧪 소모품</button>
    </div>
  `;

  if (tab === 'gear') {
    const activeSlot = state.gearSlotFilter || 'all';
    const validGear = state.inventoryGear.filter((g) => Boolean(data.gearsById[g.id]));
    const slotCounts = countItemsBySlot(validGear, (g) => data.gearsById[g.id].slot);
    const groups = groupItemsBySlot(validGear, (g) => data.gearsById[g.id].slot, activeSlot);

    const groupsHtml = groups
      .map(({ meta, items }) => {
        const cardsHtml =
          items.length === 0
            ? `<div class="muted" style="padding: 6px 2px 10px;">보유 중인 ${meta.label} 장비가 없어. 던전 파밍·감정소·도감 보상으로 구해 봐~</div>`
            : items
                .map((gear) => {
                  const db = data.gearsById[gear.id];
                  const eqLabel = getEquippedSlotLabel(state, gear.uid);
                  const isEq = Boolean(eqLabel);
                  const maxSlots = db.slots + (gear.extraSlots || 0);
                  const rCls = getRarityBadgeClass(db.rarity);
                  const engNames = (gear.engravings || [])
                    .map((e) => data.engravingsById[e.id]?.name || e.id)
                    .join(', ');
                  return `
                    <div class="item-row ${isEq ? 'equipped-row' : ''}">
                      <div class="row-between" style="flex-wrap: nowrap; align-items: flex-start;">
                        <div style="min-width: 0; flex: 1;">
                          ${formatGearTitleHtml(db, gear)}
                          <span class="badge ${rCls}">${db.rarity}</span>
                          ${renderSocketDotsHtml((gear.engravings || []).length, maxSlots)}
                        </div>
                        <button type="button" class="btn btn-sm ${isEq ? 'btn-gold' : ''}" data-action="equip-gear" data-gear-uid="${gear.uid}">
                          ${eqLabel || '장착'}
                        </button>
                      </div>
                      <div class="status-row">${formatStatBadges(db.stats)}</div>
                      <div class="muted" style="margin-top: 4px;">${db.passive}</div>
                      ${engNames ? `<div class="muted" style="margin-top: 3px; color: var(--curse);">장착 각인: ${engNames}</div>` : ''}
                    </div>
                  `;
                })
                .join('');

        return `
          <div class="slot-group" data-slot-group="${meta.key}">
            <div class="slot-group-head">
              <span>${meta.icon} ${meta.label}</span>
              <span class="muted mono">${items.length}개 보유</span>
            </div>
            ${cardsHtml}
          </div>
        `;
      })
      .join('');

    container.innerHTML = `
      ${tabsHtml}
      <section class="card">
        <div class="card-head">
          <span>🧙‍♀️ 장착 중인 장비 슬롯 (4부위)</span>
          <button type="button" class="btn btn-sm btn-primary" data-action="open-facility" data-facility="workshop">공방 전승 →</button>
        </div>
        ${renderEquippedPaperdollHtml(state, data, { filterAction: 'gear-slot-filter', activeFilter: activeSlot })}
      </section>

      <section class="card">
        <div class="card-head">
          <span>⚔️ 부위별 보유 장비 (${validGear.length}개)</span>
          <span class="muted">${activeSlot === 'all' ? '전체 부위' : `${SLOT_META_BY_KEY[activeSlot]?.icon} ${SLOT_META_BY_KEY[activeSlot]?.label}만 보기`}</span>
        </div>
        ${renderSlotFilterBarHtml(activeSlot, 'gear-slot-filter', slotCounts)}
        ${groupsHtml}
      </section>
    `;
    return;
  }

  if (tab === 'engravings') {
    const bagHtml =
      state.engravingsBag.length === 0
        ? '<div class="muted">보관함에 대기 중인 각인이 없어.</div>'
        : state.engravingsBag
            .map((e) => {
              const db = data.engravingsById[e.id];
              const isCommon = isCommonEngraving(db);
              const badge = db.mutated
                ? '<span class="badge b-overclock">★변이</span>'
                : isCommon
                  ? '<span class="badge b-good">✨기초</span>'
                  : e.state === 'overcome'
                    ? '<span class="badge b-overclock">🌟해저주</span>'
                    : e.state === 'purified'
                      ? '<span class="badge b-shield">💧정화(50%)</span>'
                      : `<span class="badge b-curse">💜저주(${e.progress || 0}/${db.target})</span>`;
              const subText =
                !isCommon && !db.mutated && e.state === 'active'
                  ? `저주: ${db.curseDesc} · 극복: ${db.overcomeDesc}`
                  : '저주 페널티 없음';
              return `
                <div class="eng-slot-card state-${e.state}">
                  <div class="row-between"><strong>${db.name}</strong>${badge}</div>
                  <div class="muted" style="margin-top: 2px;">강화: ${db.optDesc}</div>
                  <div class="muted">${subText}</div>
                </div>
              `;
            })
            .join('');

    container.innerHTML = `
      ${tabsHtml}
      <section class="card">
        <div class="card-head">
          <span>💜 각인 보관함 (${state.engravingsBag.length}개)</span>
          <button type="button" class="btn btn-sm btn-primary" data-action="open-facility" data-facility="workshop">전승·변이 →</button>
        </div>
        ${bagHtml}
      </section>
    `;
    return;
  }

  if (tab === 'relics') {
    const relics = state.unidentifiedRelics || [];
    const listHtml =
      relics.length === 0
        ? '<div class="muted">미감정 유물이 없어. B1F~B10F·EX 몬스터, 한 칸 탐색, 보라 상자, 도감 보상에서 파밍해 봐~</div>'
        : relics
            .map((r) => {
              const valid = isValidRarity(r.rolledRarity);
              const cost = getAppraisalCost(r);
              const rCls = valid ? getRarityBadgeClass(r.rolledRarity) : 'b-danger';
              const rarityBadge = valid
                ? `<span class="badge ${rCls}">${r.rolledRarity}</span>`
                : `<span class="badge b-danger">손상</span>`;
              const costText = valid && cost !== null ? `감정료 ${cost}G` : '손상/감정불가';
              return `
            <div class="item-row row-between">
              <div>
                <strong>❓ ${r.label}</strong> ${rarityBadge}
                <div class="muted">${r.floorId} 출토 · 종류: ${r.kind === 'gear' ? '장비' : r.kind === 'engraving' ? '각인 결정' : '유물 보따리'} · ${costText}</div>
              </div>
              <button type="button" class="btn btn-sm btn-gold" data-action="open-facility" data-facility="appraiser">감정소로 →</button>
            </div>
          `;
            })
            .join('');

    container.innerHTML = `
      ${tabsHtml}
      <section class="card">
        <div class="card-head">
          <span>❓ 미감정 유물 (${relics.length}개)</span>
          <button type="button" class="btn btn-sm btn-primary" data-action="open-facility" data-facility="appraiser">🔍 감정소 열기</button>
        </div>
        ${listHtml}
      </section>
    `;
    return;
  }

  // Consumables & B2F~EX Floor Materials
  const floorMats = [
    { key: 'spore_core', icon: '🌿', name: 'B2F 부식 포자핵', badge: 'b-good' },
    { key: 'power_coil', icon: '⚡', name: 'B3F 폭주 동력 코일', badge: 'b-reflect' },
    { key: 'frost_prism', icon: '❄️', name: 'B4F 영구동토 프리즘', badge: 'b-shield' },
    { key: 'gravity_lens', icon: '🪐', name: 'B5F 뒤틀린 중력 렌즈', badge: 'b-curse' },
    { key: 'memory_drop', icon: '💧', name: 'B6F 침수 기억의 물방울', badge: 'b-shield' },
    { key: 'ash_ember', icon: '🔥', name: 'B7F 소각로 잔불핵', badge: 'b-danger' },
    { key: 'silent_chime', icon: '🔕', name: 'B8F 무음의 결계 종편', badge: 'b-overclock' },
    { key: 'golden_scale', icon: '⚖️', name: 'B9F 황금 심판 천칭', badge: 'b-overclock' },
    { key: 'debug_fragment', icon: '🧬', name: 'B10F 디버그 코어 조각', badge: 'b-curse' },
    { key: 'eternal_shard', icon: '🌌', name: 'EX 영원 균열 파편', badge: 'b-shield' },
  ];

  const matsHtml = floorMats
    .map(
      (m) => `
    <div class="item-row row-between">
      <div><strong>${m.icon} ${m.name}</strong></div>
      <span class="badge ${m.badge} mono">${state.materials?.[m.key] || 0}개</span>
    </div>
  `
    )
    .join('');

  const ownedBooks = (state.skillBooks || [])
    .map((id) => data.skillsById?.[id])
    .filter(Boolean);
  const booksHtml =
    ownedBooks.length === 0
      ? '<div class="muted">보유 중인 스킬북이 없어. 정예·보스나 보라 상자에서 획득해 봐!</div>'
      : ownedBooks
          .map(
            (sk) => `
      <div class="item-row row-between">
        <div><strong>📘 [${sk.name}] 스킬북</strong><div class="muted">마법 도서관 해독 재료 (요구 Lv.${sk.reqLv || 1})</div></div>
        <span class="badge b-overclock mono">보유</span>
      </div>
    `
          )
          .join('');

  container.innerHTML = `
    ${tabsHtml}
    <section class="card">
      <div class="card-head"><span>🧪 소모품</span><span class="muted">탐사 중 즉시 사용</span></div>
      <div class="item-row row-between">
        <div>
          <strong>회복 포션</strong> <span class="badge mono">${state.potions}개</span>
          <div class="muted">HP +35 회복 (전투 중 AP 1 / 플라스크 장착 시 AP 0)</div>
        </div>
        <button type="button" class="btn btn-sm btn-primary" data-action="use-field-potion" ${state.potions < 1 ? 'disabled' : ''}>사용</button>
      </div>
      <div class="item-row row-between">
        <div>
          <strong>연금 해독제</strong> <span class="badge mono">${state.antidotes || 0}개</span>
          <div class="muted">전투 중 본인 독 전체 해제 + HP +12</div>
        </div>
        <span class="muted">전투 전용</span>
      </div>
      <div class="item-row row-between">
        <div>
          <strong>초급 마력 회복 포션</strong> <span class="badge mono">${state.manaPotions || 0}개</span>
          <div class="muted">즉시 MP +20 회복 (전투 중 AP 1 / 플라스크 장착 시 AP 0)</div>
        </div>
        <button type="button" class="btn btn-sm btn-primary" data-action="use-field-mana" data-mana-kind="mana_potion" ${(state.manaPotions || 0) < 1 ? 'disabled' : ''}>사용</button>
      </div>
      <div class="item-row row-between">
        <div>
          <strong>고농축 에테르 앰플</strong> <span class="badge mono">${state.etherAmpoules || 0}개</span>
          <div class="muted">즉시 MP +38 회복 (전투 중 AP 1 / 플라스크 장착 시 AP 0)</div>
        </div>
        <button type="button" class="btn btn-sm btn-primary" data-action="use-field-mana" data-mana-kind="ether_ampoule" ${(state.etherAmpoules || 0) < 1 ? 'disabled' : ''}>사용</button>
      </div>
      <div class="item-row row-between">
        <div>
          <strong>불안정 마력 드링크</strong> <span class="badge mono">${state.unstableManaDrinks || 0}개</span>
          <div class="muted">즉시 MP +30, 연산 게이지 +20, HP -6 (self_curse) (AP 0)</div>
        </div>
        <span class="muted">전투 전용</span>
      </div>
      <div class="item-row row-between">
        <div>
          <strong>영창 가속 엘릭서</strong> <span class="badge mono">${state.chantElixirs || 0}개</span>
          <div class="muted">3턴간 매 턴 시작 시 MP 자연 회복 +6 추가 (전투 중 AP 1)</div>
        </div>
        <span class="muted">전투 전용</span>
      </div>
      <div class="item-row row-between">
        <div>
          <strong>강화 안정제</strong> <span class="badge b-shield mono">${state.stabilizers || 0}개</span>
          <div class="muted">+7~+10 술식 조율 시 하락 방지 (결과 무관 1개 소모)</div>
        </div>
        <button type="button" class="btn btn-sm" data-action="open-facility" data-facility="workshop">공방 →</button>
      </div>
      <div class="item-row row-between">
        <div>
          <strong>과부하 억제제</strong> <span class="badge b-danger mono">${state.suppressants || 0}개</span>
          <div class="muted">균열 장비 1개에 사용해 즉시 수리 (DEF -3 해제)</div>
        </div>
        <button type="button" class="btn btn-sm" data-action="open-facility" data-facility="workshop">공방 →</button>
      </div>
    </section>

    <section class="card">
      <div class="card-head"><span>📘 보유 스킬북 (${ownedBooks.length}권)</span><span class="muted">도서관 해독용</span></div>
      ${booksHtml}
    </section>

    <section class="card">
      <div class="card-head"><span>📦 심연의 촉매 & 층별 핵심 소재</span></div>
      <div class="item-row row-between">
        <div><strong>❖ 심연의 촉매</strong><div class="muted">공방에서 장비 각인 슬롯 +1 확장</div></div>
        <span class="badge b-shield mono">${state.catalysts}개</span>
      </div>
      ${matsHtml}
    </section>
  `;
}
