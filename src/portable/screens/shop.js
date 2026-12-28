import { gearStats, isFloorUnlocked } from '../../engine/stage10.js';
import { icon } from '../../ui/icons.js';
import { statText } from '../components/costs.js';
import { facilityHeading, itemRow, renderKeepingScroll, subTabs } from '../components/markup.js';
import { ITEM_RARITIES } from '../components/rarity.js';
import { SLOT_META, partyStockPill } from '../components/slots.js';

const SUPPLY_KEYS = {
  potion: 'potions',
  antidote: 'antidotes',
  mana_potion: 'manaPotions',
  ether_ampoule: 'etherAmpoules',
  unstable_mana_drink: 'unstableManaDrinks',
  chant_elixir: 'chantElixirs',
};

const WORKSHOP_KEYS = {
  stabilizer: 'stabilizers',
  suppressant: 'suppressants',
};

function stockPill(item, state) {
  const counter = SUPPLY_KEYS[item.kind] || WORKSHOP_KEYS[item.kind];
  return counter
    ? `<span class="s-pill mono">보유 ${state[counter] || 0}</span>`
    : item.kind === 'mana_capsule' && state.carryCalcGauge > 0
      ? `<span class="s-pill info mono">충전 ${state.carryCalcGauge}</span>`
      : item.kind === 'ward_charm' && state.carryShield > 0
        ? `<span class="s-pill info mono">예약 보호막 ${state.carryShield}</span>`
        : '';
}

function shopButton(item, state) {
  const usesShards = item.currency === 'shards';
  const affordable = (usesShards ? state.shards : state.gold) >= item.cost;
  return itemRow({
    rarity: ITEM_RARITIES[item.kind] || '고급',
    name: item.name,
    pills: stockPill(item, state),
    sub: item.desc,
    side: `<button type="button" class="pill-btn accent mono" data-action="buy-shop" data-shop-id="${item.id}" ${affordable ? '' : 'disabled'}>${usesShards ? `◆${item.cost}` : `${item.cost}G`}</button>`,
  });
}

export function renderShop(root, state, data) {
  const supplies = data.shopItems.filter(item => !['gear', 'engraving'].includes(item.kind));
  const stock = {
    potions: supplies.filter(item => SUPPLY_KEYS[item.kind]),
    tools: supplies.filter(item => !SUPPLY_KEYS[item.kind]),
    gear: data.shopItems.filter(item => item.kind === 'gear'),
  };
  const tab = Object.hasOwn(stock, state.shopSubView) ? state.shopSubView : 'potions';
  const tabs = [
    ['potions', '물약'],
    ['tools', '부적·재료'],
    ['gear', '장비'],
  ].map(([key, label]) => [key, label, stock[key].length]);
  const rows = stock[tab].map(item => {
    if (tab !== 'gear') {
      return shopButton(item, state);
    }
    const gear = data.gearsById[item.targetId];
    const unlocked = isFloorUnlocked(state, item.unlockFloor);
    const stats = gearStats(gear, {
      itemLv: 1,
      quality: 100,
      enhance: 0,
    });
    return itemRow({
      rarity: gear.rarity,
      name: gear.name,
      pills: partyStockPill(state, gear.id),
      sub: `${SLOT_META[gear.slot].label} · ${statText(stats)}${gear.passive ? ' · ' + gear.passive : ''}`,
      extra: unlocked ? '' : `<span class="item-sub">${item.unlockFloor} 개방 후 구매</span>`,
      side: `<button type="button" class="pill-btn accent mono" data-action="buy-shop" data-shop-id="${item.id}"
        ${unlocked && !state.inDungeon && state.gold >= item.cost ? '' : 'disabled'}>${item.cost}G</button>`,
    });
  });
  renderKeepingScroll(
    root,
    `<div class="page shop-screen">
    ${facilityHeading(`${icon('shop')} 원정 보급상점`)}
    ${subTabs(tabs, tab, {
      action: 'facility-sub',
      key: 'sub',
      label: '상점 품목',
    })}
    ${tab === 'gear' ? `<div class="notice"><span>전열 장비 · 두 사람 모두 착용 가능<br>판매품은 장비 Lv.1, 품질 100으로 고정돼.</span></div>` : ''}
    <div class="list-col">${rows.join('')}</div>
    <section class="card" id="shop-farming-notice">
      <b class="card-title">장비와 각인 수집</b>
      <p class="card-text">전투 후 얻은 유물을 감정하거나 보물상자를 열어 봐. 장비 레벨과 품질, 수식어가 달라져.</p>
      <div class="cta-row">
        <button type="button" class="pill-btn" data-action="town-facility" data-facility="appraiser">${icon('appraiser')} 감정소로</button>
        <button type="button" class="pill-btn" data-action="town-facility" data-facility="codex">${icon('codex')} 도감 보상</button>
      </div>
    </section>
  </div>`
  );
}
