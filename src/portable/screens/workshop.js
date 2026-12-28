import { BUCKET_TO_RARITY, getTargetedGearWeights } from '../../engine/appraiser.js';
import { promotionStep } from '../../engine/engravingCraft.js';
import { describeEngraving } from '../../engine/engravingEffects.js';
import { getEnhanceLevel, getGearInfo } from '../../engine/gear.js';
import { isFloorUnlocked } from '../../engine/stage10.js';
import { getProficiencyLevel, isActiveCurse } from '../../engine/state.js';
import { workshopPrice } from '../../engine/town.js';
import { CRAFT_COST, getEnhanceQuote } from '../../engine/workshop.js';
import { icon } from '../../ui/icons.js';
import { heroName, heroView } from '../api/heroes.js';
import { MATERIAL_NAMES, costRows, repairButton, slotCount, statText } from '../components/costs.js';
import { itemRow, renderKeepingScroll, subTabs } from '../components/markup.js';
import { FLOOR_MATERIALS, engravingLook, rarityClass, rarityTag, socketDots } from '../components/rarity.js';
import {
  EQUIPMENT_SLOTS,
  SLOT_META,
  equippedSlot,
  heroTabs,
  otherOwner,
  partyStockPill,
  slotCounts,
  slotFilters,
  slotStrip,
} from '../components/slots.js';
import { discountText } from './appraiser.js';
import { fusionHome } from './fusion.js';
import { engravingDetails, upgradeChange } from './gear.js';
import { setForge } from './sets.js';

function workshopSelection(state, data) {
  const all = state.inventoryGear.filter(item => !!data.gearsById[item.id]);
  const { equipped } = heroView(state);
  const worn = EQUIPMENT_SLOTS.map(slot => all.find(item => item.uid === equipped[slot.eqKey])).filter(
    Boolean
  );
  const selected = all.find(item => item.uid === state.selectedWorkshopGearUid) || worn[0] || all[0] || null;
  return {
    all,
    gear: selected,
  };
}

function workshopItem(item, state, data) {
  const gear = data.gearsById[item.id];
  const enhance = getEnhanceLevel(item);
  const worn = equippedSlot(state, item.uid);
  const owner = otherOwner(state, item.uid);
  const view = heroView(state);
  const equipControl = worn
    ? '<span class="s-pill">장착중</span>'
    : owner
      ? `<span class="s-pill">${heroName(owner.hero)} 착용</span>`
      : `<button type="button" class="pill-btn" data-action="equip-gear" data-gear-uid="${item.uid}" ${view.lv < item.reqLv ? 'disabled' : ''}>장착</button>`;
  return `
    <div class="section-head">
      <div class="item-title">${rarityTag(gear.rarity)}<span>${gear.name}</span><b class="mono num-amber">+${enhance}</b></div>
      ${equipControl}
    </div>
    <div class="row-between"><span class="muted">${SLOT_META[gear.slot].label} · ${getGearInfo(item, data)}</span>${item.fractured ? '<span class="s-pill bad">과부하 균열</span>' : ''}</div>`;
}

function workshopList(state, data, { all, gear }) {
  const slotFilter = state.workshopSlotFilter || 'all';
  const slotOf = item => data.gearsById[item.id].slot;
  const others = all.filter(item => item !== gear && !equippedSlot(state, item.uid));
  const rows = others
    .filter(item => slotFilter === 'all' || slotOf(item) === slotFilter)
    .map(item => {
      const definition = data.gearsById[item.id];
      const capacity = slotCount(item, definition);
      const owner = otherOwner(state, item.uid);
      return itemRow({
        rarity: definition.rarity,
        name: definition.name,
        plus: getEnhanceLevel(item) > 0 ? `+${getEnhanceLevel(item)}` : '',
        pills: `${owner ? `<span class="s-pill">${heroName(owner.hero)} 착용</span>` : ''}${item.fractured ? '<span class="s-pill bad">균열</span>' : ''}`,
        sub: `${SLOT_META[definition.slot].label} · ${getGearInfo(item, data)}${capacity ? ` · ${socketDots(item.engravings.length, capacity)}` : ''}`,
        side: `<button type="button" class="pill-btn" data-action="select-workshop-gear" data-gear-uid="${item.uid}" data-jump="1">선택</button>`,
      });
    });
  return `
    <div class="section-head"><span class="section-title">다른 장비</span><span class="muted mono">${others.length}개</span></div>
    ${slotFilters(slotFilter, 'workshop-slot-filter', slotCounts(others, slotOf))}
    <div class="list-col">${rows.join('') || '<div class="empty-row">이 부위의 여분 장비가 없어.</div>'}</div>`;
}

function selectedGear(state, data, renderDetail, afterCard = '') {
  const selection = workshopSelection(state, data);
  const { gear } = selection;
  if (!gear) {
    return '<div class="empty-row">작업할 장비가 없어. 던전에서 구해 와~</div>' + afterCard;
  }
  const definition = data.gearsById[gear.id];
  return `
    <section class="card work-card ${rarityClass(definition.rarity)}" id="work-card">
      ${workshopItem(gear, state, data)}${definition.slot === 'core' ? `<div class="inspect-text">${statText(definition.stats)}${definition.passive ? ' · ' + definition.passive : ''}</div>` : ''}
      ${definition.slot === 'core' ? '<div class="notice"><span>코어는 강화·각인·확장을 할 수 없어.</span></div>' : renderDetail(gear, definition)}
    </section>${afterCard}
    ${workshopList(state, data, selection)}`;
}

export function enhancePanel(item, state, data, useStabilizer) {
  if (item.fractured) {
    return `
      <div class="notice bad"><span>${icon('fracture')} 장착 시 DEF −3 · 수리해야 다시 조율할 수 있어</span></div>
      <div class="inspect-actions">${repairButton(item, state)}</div>`;
  }
  const quote = getEnhanceQuote(state, data, item.uid, {
    useStabilizer,
  });
  if (quote.reason === 'invalid_level') {
    return '<p class="card-text">강화 단계를 숫자로 정확히 표시할 수 없어.</p>';
  }
  if (!quote.ok || !quote.cost) {
    return '';
  }
  const { cost, rates } = quote;
  const costs = [
    cost.stones && [`강화석 ${cost.stones} / 보유 ${state.stones}`, state.stones >= cost.stones],
    cost.gold && [`${cost.gold}G`, (state.gold || 0) >= cost.gold],
    cost.shards && [`◆${cost.shards}`, (state.shards || 0) >= cost.shards],
    cost.catalysts > 0 && [`촉매 ${cost.catalysts}`, (state.catalysts || 0) >= cost.catalysts],
    ...cost.materials.map(materialId => [
      MATERIAL_NAMES[materialId] || materialId,
      (state.materials?.[materialId] || 0) >= 1,
    ]),
  ].filter(Boolean);
  const notes = [
    quote.stability > 0 && `안정도 +${quote.stability}%p 반영`,
    rates.protected > 0 && `균열 방지 ${rates.protected}%`,
    rates.fracture > 0 && `균열 ${rates.fracture}%`,
  ].filter(Boolean);
  const toggle = quote.canUseStabilizer
    ? `<label class="stab-toggle" for="stab-${item.uid}">
        <input type="checkbox" id="stab-${item.uid}" data-action="toggle-stabilizer" data-gear-uid="${item.uid}" ${useStabilizer ? 'checked' : ''} />
        <span>안정제로 균열 1회 방지 · 막을 때만 소모 (보유 ${state.stabilizers || 0})</span>
      </label>`
    : '';
  return `
    ${upgradeChange(item, state, data, quote)}
    <div class="bar-group">
      <div class="bar-meta"><span class="bar-label">강화 성공 확률</span><span class="bar-num mono num-cyan">${rates.success}%</span></div>
      <div class="bar-track lg"><div class="bar-fill fill-mp" style="width:${rates.success}%"></div></div>
    </div>
    ${notes.length ? `<p class="card-text">${notes.join(' · ')}</p>` : ''}
    ${costRows(costs)}
    ${toggle}
    ${quote.targetLevel >= 6 ? `<p class="muted">실패 시 단계 유지 · 안정도 +${quote.failGain}%p · 실패 중 ${quote.crackPct}% 균열. 성공 시 안정도 초기화.</p>` : ''}
    ${cost.materials.length ? '<p class="muted">층 소재는 돌파 성공 시에만 각 1개 소모해.</p>' : ''}
    <button type="button" class="cta-btn" data-action="enhance-gear" data-gear-uid="${item.uid}" data-expected-level="${quote.currentLevel}" ${quote.canEnhance ? '' : 'disabled'}>강화 실행 (+${quote.targetLevel})</button>`;
}

function enhancement(state, data, stabilizerChoices) {
  const { gear } = workshopSelection(state, data);
  const repairRows = state.inventoryGear
    .filter(item => item.fractured && item !== gear && data.gearsById[item.id])
    .map(item =>
      itemRow({
        rarity: data.gearsById[item.id].rarity,
        name: data.gearsById[item.id].name,
        pills: '<span class="s-pill bad">균열</span>',
        side: repairButton(item, state),
      })
    )
    .join('');
  return `
    ${repairRows ? `<div class="list-col repair-alert">${repairRows}</div>` : ''}
    ${selectedGear(state, data, item => enhancePanel(item, state, data, !!stabilizerChoices[item.uid]))}`;
}

function socketedEngraving(item, gear, state, data, open) {
  const engraving = describeEngraving(data, item);
  if (!engraving) {
    return '';
  }
  const badge = engravingLook(item, engraving);
  const row = itemRow({
    rarity: badge.rarity,
    name: engraving.name,
    pills: `<span class="s-pill ${badge.tone}">${badge.status}</span>`,
    sub: open ? '' : engraving.optDesc,
    target: `data-action="select-workshop-eng" data-eng-uid="${item.uid}"`,
    label: `${engraving.name} ${badge.status}`,
    side: `<button type="button" class="pill-btn" data-action="unsocket-eng" data-gear-uid="${gear.uid}" data-eng-uid="${item.uid}">해제</button>`,
    open,
  });
  if (!open) {
    return row;
  }
  const canPurify = !engraving.forbidden && isActiveCurse(item, data);
  const price = workshopPrice(state, 20, 10, 'purify');
  const affordable = (state.gold || 0) >= price.gold && (state.shards || 0) >= price.shards;
  return `${row}
    <div class="socket-detail card">
      ${engravingDetails(state, data, item)}
      ${canPurify ? `<button type="button" class="pill-btn danger" data-action="purify-eng" data-eng-uid="${item.uid}" ${affordable ? '' : 'disabled'}>강제정화 (${price.gold}G+◆${price.shards})</button>` : ''}
    </div>`;
}

function availableEngraving(item, gear, state, data, open) {
  const engraving = describeEngraving(data, item);
  const badge = engravingLook(item, engraving);
  const definition = gear && data.gearsById[gear.id];
  const full = !gear || gear.engravings.length >= slotCount(gear, definition);
  return (
    itemRow({
      rarity: badge.rarity,
      name: engraving.name,
      pills: `<span class="s-pill ${badge.tone}">${badge.status}</span>${item.locked ? `<span class="s-pill" aria-label="잠김">${icon('lock')}</span>` : ''}`,
      sub: open ? '' : engraving.optDesc,
      target: `data-action="select-workshop-eng" data-eng-uid="${item.uid}"`,
      label: `${engraving.name} ${badge.status}`,
      side: `<button type="button" class="pill-btn accent" data-action="socket-eng" data-gear-uid="${gear?.uid || ''}" data-eng-uid="${item.uid}" ${full ? 'disabled' : ''}>${full ? '슬롯 없음' : '전승'}</button>`,
      open,
    }) +
    (open
      ? `<div class="socket-detail card" id="engrave-preview">
        ${engravingDetails(state, data, item)}
        <div class="inspect-actions">
          ${engraving.forbidden ? '' : `<button type="button" class="pill-btn" data-action="lock-eng" data-eng-uid="${item.uid}">${item.locked ? '잠금 해제' : '재료 잠금'}</button>`}
          ${!item.locked && promotionStep(data, item) ? `<button type="button" class="pill-btn" data-action="promote-eng" data-eng-uid="${item.uid}">승급</button>` : ''}
        </div>
      </div>`
      : '')
  );
}

function engravingPanel(state, data) {
  const { gear } = workshopSelection(state, data);
  const stored = state.engravingsBag.filter(item => !!data.engravingsById[item.id]);
  const selectedUid = state.selectedWorkshopEngUid;
  const bag = `
    <div class="section-head"><span class="section-title">각인 보관함</span><span class="muted mono">${stored.length}개</span></div>
    <div class="list-col">${stored.map(item => availableEngraving(item, gear, state, data, item.uid === selectedUid)).join('') || '<div class="empty-row">보관함이 비어서 전승할 각인이 없어. 던전에서 파밍해 봐~</div>'}</div>`;
  return selectedGear(state, data, (item, definition) => {
    const capacity = slotCount(item, definition);
    const free = Math.max(0, capacity - item.engravings.length);
    const rows = item.engravings
      .map(engraving => socketedEngraving(engraving, item, state, data, engraving.uid === selectedUid))
      .join('');
    return `
      <div class="section-head"><span class="section-title">각인 슬롯 ${item.engravings.length}/${capacity}</span>${free === 0 ? '<button type="button" class="pill-btn" data-action="facility-sub" data-sub="expand">슬롯 확장 ›</button>' : ''}</div>
      <div class="list-col">${rows}${free > 0 ? `<div class="empty-row">${capacity === 0 ? '각인 슬롯이 없는 장비야.' : `빈 슬롯 ${free}칸 · 아래 보관함에서 전승해 봐~`}</div>` : ''}</div>`;
  }, bag);
}

function expandPanel(state, data) {
  const catalysts = state.catalysts || 0;
  return selectedGear(state, data, (item, gear) => {
    const capacity = slotCount(item, gear);
    return `
      <div class="item-row work-main"><span>각인 슬롯</span><span class="mono">${capacity}칸 → <b class="num-emerald">${capacity + 1}칸</b></span></div>
      ${costRows([[`심연의 촉매 1 / 보유 ${catalysts}`, catalysts >= 1]])}
      <button type="button" class="cta-btn" data-action="expand-slot" data-gear-uid="${item.uid}" ${catalysts < 1 ? 'disabled' : ''}>각인 슬롯 +1</button>`;
  });
}

const CRAFT_SLOTS = ['weapon', 'armor', 'acc'];

function relicCraft(state, data) {
  const floors = FLOOR_MATERIALS.filter(floor => isFloorUnlocked(state, floor.floorId));
  if (floors.length === 0) {
    return '<div class="empty-row">B1F 수문장을 잡고 B2F를 열면 연성할 수 있어~</div>';
  }
  const price = workshopPrice(state, CRAFT_COST.gold, CRAFT_COST.shards, 'craft');
  const slot = CRAFT_SLOTS.includes(state.craftSlot) ? state.craftSlot : CRAFT_SLOTS[0];
  const { label } = SLOT_META[slot];
  const selected = floors.find(floor => floor.floorId === state.craftFloorId) || floors.at(-1);
  const distribution = getTargetedGearWeights(data, slot, selected.floorId);
  const odds = Object.entries(distribution || {})
    .filter(([, chance]) => chance > 0)
    .map(([bucket, chance]) => {
      const rarity = BUCKET_TO_RARITY[bucket];
      return `<div class="item-row ${rarityClass(rarity)}">${rarityTag(rarity)}<b class="mono">${chance / 100}%</b></div>`;
    })
    .join('');
  const costs = [
    [`분해금속 ${CRAFT_COST.metal} / 보유 ${state.metal}`, state.metal >= CRAFT_COST.metal],
    [`◆${CRAFT_COST.shards}`, (state.shards || 0) >= CRAFT_COST.shards],
    [`${price.gold}G`, (state.gold || 0) >= price.gold],
  ];
  const canCraft = !!distribution && costs.every(([, enough]) => enough);
  return `
    ${subTabs(
      CRAFT_SLOTS.map(key => [key, SLOT_META[key].label]),
      slot,
      {
        action: 'select-craft-slot',
        key: 'slot',
        label: '연성할 부위',
      }
    )}
    <div class="section-head"><span class="section-title">유물 출처</span><span class="muted">깊은 층일수록 좋은 장비가 섞여~</span></div>
    <div class="floor-pills" role="group" aria-label="유물의 층 선택">${floors.map(floor => `<button type="button" class="floor-pill ${floor === selected ? 'active' : ''}" data-action="select-craft-floor" data-floor="${floor.floorId}" aria-pressed="${floor === selected}">${floor.floorId}</button>`).join('')}</div>
    <section class="card work-card">
      <div class="section-head"><b class="card-title">${selected.floorId} ${label} 유물</b><span class="muted">감정료는 따로 들어</span></div>
      <div class="craft-odds">${odds}</div>
      ${costRows(costs)}
      <button type="button" class="cta-btn" data-action="craft-targeted-relic" data-slot="${slot}" data-floor="${selected.floorId}" ${canCraft ? '' : 'disabled'}>${label} 유물 연성</button>
      <button type="button" class="pill-btn" data-action="open-facility" data-facility="appraiser" data-sub="appraise">${icon('appraiser')} 감정소 (${(state.unidentifiedRelics || []).length}) ›</button>
    </section>`;
}

const CORE_COST = Object.freeze({
  metal: 2,
  shards: 30,
});

function coreCraft(state, data) {
  const rows = data.gears
    .filter(gear => gear.slot === 'core')
    .map(core => {
      const { metal, shards } = core.craftCost ?? CORE_COST;
      const enough = state.metal >= metal && state.shards >= shards;
      const need = (name, cost, owned) =>
        `<span class="s-pill mono ${owned < cost ? 'bad' : ''}">${name} ${cost}</span>`;
      return itemRow({
        rarity: core.rarity,
        name: core.name,
        pills: partyStockPill(state, core.id),
        sub: statText(core.stats),
        extra: `${core.passive ? `<span class="item-sub">${core.passive}</span>` : ''}
        <span class="work-costs">${need('금속', metal, state.metal)}${need('파편', shards, state.shards)}</span>`,
        side: `<button type="button" class="pill-btn accent" data-action="craft-core"
        data-core="${core.id}" ${enough && !state.inDungeon ? '' : 'disabled'}>제작</button>`,
      });
    });
  return `<div class="notice"><span>두 사람 모두 코어를 하나씩 착용할 수 있어. 능력치는 고정이야.</span></div>
    <div class="section-head"><span class="section-title">보유 재료</span>
      <span class="mono">분해금속 ${state.metal} · 파편 ${state.shards}</span></div>
    <div class="list-col">${rows.join('')}</div>`;
}

const WORKSHOP_VIEWS = Object.freeze({
  enhance: {
    tab: 'enhance',
    render: enhancement,
  },
  engrave: {
    tab: 'engrave',
    render: engravingPanel,
  },
  expand: {
    tab: 'engrave',
    render: expandPanel,
  },
  mutate: {
    tab: 'mutate',
    render: fusionHome,
  },
  craft: {
    tab: 'mutate',
    render: relicCraft,
  },
  core: {
    tab: 'mutate',
    render: coreCraft,
  },
  sets: {
    tab: 'sets',
    render: setForge,
  },
});

const WORKSHOP_TABS = [
  ['enhance', '강화'],
  ['engrave', '각인'],
  ['mutate', '합성'],
  ['sets', '세트 제작'],
];

const WORKSHOP_SECTIONS = Object.freeze({
  engrave: [
    ['engrave', '전승·정화'],
    ['expand', '슬롯 확장'],
  ],
  mutate: [
    ['mutate', '장비·각인'],
    ['craft', '유물 연성'],
    ['core', '코어 제작'],
  ],
});

function workshopTabs(tab, selected) {
  if (!WORKSHOP_SECTIONS[tab]) {
    return '';
  }
  const buttons = WORKSHOP_SECTIONS[tab].map(
    ([key, label]) =>
      `<button type="button" class="chip-btn ${key === selected ? 'active' : ''}" data-action="facility-sub" data-sub="${key}" aria-pressed="${key === selected}">${label}</button>`
  );
  return `<div class="filter-chips">${buttons.join('')}</div>`;
}

function exploreProficiency(state) {
  const explorationLevel = getProficiencyLevel(state, 'explore');
  return `
    <div class="section-head"><span class="section-title">공방 재고·숙련</span></div>
    <div class="row-wrap stock-row">
      ${[
        ['촉매', state.catalysts],
        ['강화석', state.stones],
        ['분해금속', state.metal],
        ['안정제', state.stabilizers],
        ['억제제', state.suppressants],
      ]
        .map(([label, count]) => `<span class="s-pill mono">${label} ${count || 0}</span>`)
        .join('')}
      <span class="s-pill info">연금 Lv.${getProficiencyLevel(state, 'alchemy')}</span>
      <span class="s-pill info">감정 Lv.${getProficiencyLevel(state, 'appraisal')} · ${discountText(state, 'appraisal')}</span>
      <span class="s-pill info">탐사 Lv.${explorationLevel} · 판정 +${Math.min(3, Math.floor(explorationLevel / 2))}</span>
    </div>`;
}

export function renderWorkshop(root, state, data, { stabilizerChoices = {} } = {}) {
  const subview = Object.hasOwn(WORKSHOP_VIEWS, state.workshopSubView || '')
    ? state.workshopSubView
    : 'enhance';
  const { tab, render: renderTab } = WORKSHOP_VIEWS[subview];
  const showGear = tab !== 'mutate' && tab !== 'sets';
  const { gear } = workshopSelection(state, data);
  renderKeepingScroll(
    root,
    `
    <div class="page workshop-screen" data-sub="${subview}">
      ${heroTabs(state, data)}
      ${
        showGear
          ? slotStrip(state, data, {
              action: 'select-workshop-gear',
              activeUid: gear?.uid,
            })
          : ''
      }
      ${subTabs(WORKSHOP_TABS, tab, {
        action: 'facility-sub',
        key: 'sub',
        label: '공방 작업',
      })}
      ${workshopTabs(tab, subview)}
      ${renderTab(state, data, stabilizerChoices)}
      ${exploreProficiency(state)}
    </div>`
  );
}
