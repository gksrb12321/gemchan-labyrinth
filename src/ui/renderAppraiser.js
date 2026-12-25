/**
 * Dedicated Appraiser & Slot-Grouped Gear Dismantle screen inside Town (감정소 & 분해소).
 */

import { APPRAISAL_COSTS, DISMANTLE_REWARDS } from '../engine/appraiser.js';
import { getRarityBadgeClass, groupItemsBySlot } from './gearSlots.js';

export function renderAppraiserView(container, state, data) {
  const relics = state.unidentifiedRelics || [];
  const equippedSet = new Set(Object.values(state.equipped || {}));
  const spareGear = state.inventoryGear.filter((g) => !equippedSet.has(g.uid) && data.gearsById[g.id]);

  const relicsHtml =
    relics.length === 0
      ? '<div class="muted">감정할 미감정 유물이 없어. 던전 유물 진열장, 보라 상자, B2F~B8F 몬스터·미믹을 털어 와~</div>'
      : relics
          .map((r) => {
            const cost = APPRAISAL_COSTS[r.kind] ?? 25;
            const kindLabel =
              r.kind === 'gear' ? '장비 유물' : r.kind === 'engraving' ? '각인 결정' : '유물 보따리';
            return `
              <div class="item-row row-between">
                <div style="flex: 1; min-width: 150px;">
                  <strong>❓ ${r.label}</strong>
                  <div class="muted">${r.floorId} · ${kindLabel}</div>
                </div>
                <button type="button" class="btn btn-sm btn-gold" data-action="appraise-relic" data-relic-uid="${r.uid}" ${state.gold < cost ? 'disabled' : ''}>
                  🔍 감정 (${cost}G)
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
                      <strong>${db.name}</strong> <span class="badge ${rCls}">${db.rarity}</span>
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
