/**
 * Dedicated Appraiser & Slot-Grouped Gear Dismantle screen inside Town (감정소 & 분해소).
 */

import {
  DISMANTLE_REWARDS,
  RELIC_KINDS,
  getAppraisalCost,
  getRelicCandidates,
  isValidRarity,
} from '../engine/appraiser.js';
import { formatGearTitleHtml, getRarityBadgeClass, groupItemsBySlot } from './gearSlots.js';

export function renderAppraiserView(container, state, data) {
  const relics = state.unidentifiedRelics || [];
  const equippedSet = new Set(Object.values(state.equipped || {}));
  const spareGear = state.inventoryGear.filter((g) => !equippedSet.has(g.uid) && data.gearsById[g.id]);

  const relicsHtml =
    relics.length === 0
      ? '<div class="muted">감정할 미감정 유물이 없어. 던전 유물 진열장, 보라 상자, B1F~EX 몬스터를 털어 와~</div>'
      : relics
          .map((r) => {
            const validKind = RELIC_KINDS.includes(r.kind);
            const validRarity = isValidRarity(r.rolledRarity);
            const hasPool = validKind && validRarity && getRelicCandidates(r, data).length > 0;
            const cost = getAppraisalCost(r);
            const kindLabel =
              r.kind === 'gear' ? '장비 유물' : r.kind === 'engraving' ? '각인 결정' : r.kind === 'relic_box' ? '유물 보따리' : '알 수 없음';
            const rarityBadge = validRarity
              ? `<span class="badge ${getRarityBadgeClass(r.rolledRarity)}">${r.rolledRarity}</span>`
              : '<span class="badge b-danger">손상됨</span>';
            const canAppraise = hasPool && cost !== null && (state.gold || 0) >= cost;
            const btnText = hasPool && cost !== null ? `🔍 감정 (${cost}G)` : '손상/감정불가';
            return `
              <div class="item-row row-between">
                <div style="flex: 1; min-width: 150px;">
                  <strong>❓ ${r.label}</strong> ${rarityBadge}
                  <div class="muted">${r.floorId} · ${kindLabel} · 미감정</div>
                </div>
                <button type="button" class="btn btn-sm btn-gold" data-action="appraise-relic" data-relic-uid="${r.uid}" ${canAppraise ? '' : 'disabled'}>
                  ${btnText}
                </button>
              </div>
            `;
          })
          .join('');

  const dismantleGroups = groupItemsBySlot(spareGear, (g) => data.gearsById[g.id].slot, 'all').filter(
    (grp) => grp.items.length > 0
  );

  const dismantleHtml =
    spareGear.length === 0
      ? '<div class="muted">분해할 여분 장비가 없어. (장착 중인 장비는 보호돼!)</div>'
      : dismantleGroups
          .map(
            ({ meta, items }) => `
          <div class="slot-group" data-slot-group="${meta.key}">
            <div class="slot-group-head">
              <span>${meta.icon} ${meta.label}</span>
              <span class="muted mono">${items.length}개</span>
            </div>
            ${items
              .map((g) => {
                const db = data.gearsById[g.id];
                const rew = DISMANTLE_REWARDS[db?.rarity] || DISMANTLE_REWARDS.일반;
                const rCls = getRarityBadgeClass(db.rarity);
                return `
                  <div class="item-row row-between">
                    <div style="flex: 1; min-width: 150px;">
                      ${formatGearTitleHtml(db, g)} <span class="badge ${rCls}">${db.rarity}</span>
                      <div class="muted">분해 시 골드 +${rew.gold}, 파편 +${rew.shards}${g.engravings.length > 0 ? ` (장착 각인 ${g.engravings.length}개 안전 회수)` : ''}</div>
                    </div>
                    <button type="button" class="btn btn-sm btn-danger" data-action="dismantle-gear" data-gear-uid="${g.uid}">
                      🔨 분해
                    </button>
                  </div>
                `;
              })
              .join('')}
          </div>
        `
          )
          .join('');

  container.innerHTML = `
    <div class="back-bar">
      <button type="button" class="btn btn-sm" data-action="town-facility" data-facility="hub">← 도시 광장</button>
      <strong style="color: var(--gold);">🔍 감정소 & 부위별 분해</strong>
    </div>

    <section class="card">
      <div class="card-head">
        <span>🔍 미감정 유물 감정</span>
        <span class="badge mono">${relics.length}개 대기</span>
      </div>
      ${relicsHtml}
    </section>

    <section class="card">
      <div class="card-head">
        <span>🔨 여분 장비 부위별 분해</span>
        <span class="muted">장착 각인 안전 반환</span>
      </div>
      ${dismantleHtml}
    </section>
  `;
}
