import { getAppraisalCost, identifyRelic, isValidRarity } from '../../engine/appraiser.js';
import { describeEngraving, recoveryRate } from '../../engine/engravingEffects.js';
import { getEnhanceLevel, getGearInfo } from '../../engine/gear.js';
import { normalizeInventoryLists } from '../../engine/inventory.js';
import { healingMultiplier } from '../../engine/state.js';
import { ENHANCE_TABLE } from '../../engine/workshop.js';
import { icon } from '../../ui/icons.js';
import { comparisonSlot } from '../api/gear.js';
import { heroName, heroView } from '../api/heroes.js';
import { applyListControls, listControls } from '../components/inventoryFilters.js';
import { inspectPanel, itemRow, renderKeepingScroll, subTabs } from '../components/markup.js';
import {
  FLOOR_MATERIALS,
  ITEM_RARITIES,
  engravingLook,
  rarityClass,
  rarityTag,
  socketDots,
} from '../components/rarity.js';
import {
  SLOT_META,
  equippedSlot,
  heroTabs,
  otherOwner,
  slotCounts,
  slotFilters,
  slotStrip,
} from '../components/slots.js';
import { codexBody } from './codex.js';
import { engravingDetails, equipButton, gearRowDelta, inspectEquipped, inspectGear } from './gear.js';

const COMBAT_ONLY = '<span class="s-pill">전투 중 사용</span>';

function consumableActions(state, action, manaKind = '') {
  return (
    state.party || [
      {
        id: 'gemchan',
        hp: 1,
      },
    ]
  )
    .map(
      hero =>
        `<button type="button" class="pill-btn accent" data-action="${action}" data-hero="${hero.id}" ${manaKind ? `data-mana-kind="${manaKind}"` : ''} ${hero.hp > 0 ? '' : 'disabled'}>${heroName(hero.id)}</button>`
    )
    .join('');
}

function facilityLink(label, facility, subview = '') {
  return `<button type="button" class="pill-btn" data-action="open-facility" data-facility="${facility}" data-sub="${subview}">${label}</button>`;
}

const ENHANCE_LINK = facilityLink('강화 ›', 'workshop', 'enhance');
const inspectAttributes = key => `data-action="inspect-item" data-inspect-key="${key}"`;

function inventoryGearRow(state, data, item, open) {
  const gear = data.gearsById[item.id];
  const enhance = getEnhanceLevel(item);
  const capacity = gear.slots + (item.extraSlots || 0);
  const equipped = otherOwner(state, item.uid);
  const badges = [
    equipped ? `<span class="s-pill">${heroName(equipped.hero)} 착용</span>` : '',
    item.locked ? `<span class="s-pill" aria-label="잠김">${icon('lock')}</span>` : '',
    item.fractured ? '<span class="s-pill bad">균열</span>' : '',
  ].join('');
  const selectedSlot = state.selectedEquippedSlot;
  return (
    itemRow({
      rarity: gear.rarity,
      name: gear.name,
      plus: enhance > 0 ? `+${enhance}` : '',
      pills: badges,
      sub: `${SLOT_META[gear.slot].label} · ${getGearInfo(item, data)}${capacity > 0 ? ` · ${socketDots((item.engravings || []).length, capacity)}` : ''}`,
      extra:
        (gear.coreEffect ? `<span class="item-sub">${gear.passive}</span>` : '') +
        gearRowDelta(state, data, item, selectedSlot),
      target: inspectAttributes(`gear:${item.uid}`),
      label: `${gear.rarity} ${gear.name} +${enhance} ${getGearInfo(item, data)}${item.fractured ? ' 균열' : ''}${item.locked ? ' 잠김' : ''}`,
      side: equipButton(state, data, item, selectedSlot),
      open,
    }) + (open ? inspectGear(state, data, item, selectedSlot) : '')
  );
}

function gearList(state, data, selectedKey, listOptions) {
  const slotFilter = state.gearSlotFilter || 'all';
  const spares = state.inventoryGear
    .filter(item => item?.uid && SLOT_META[data.gearsById[item.id]?.slot])
    .filter(item => !equippedSlot(state, item.uid));
  const sorted = applyListControls(spares, 'gear', listOptions, data);
  const slotOf = item => data.gearsById[item.id].slot;
  const filtered = slotFilter === 'all' ? sorted : sorted.filter(item => slotOf(item) === slotFilter);
  const selected = filtered.find(item => `gear:${item.uid}` === selectedKey);
  const selectedSlot = state.selectedEquippedSlot;
  return {
    top: `
      ${slotStrip(state, data, {
        activeSlot: selected ? null : selectedSlot,
        targetSlot: selected ? comparisonSlot(state, data, selected, selectedSlot) : null,
      })}
      ${selected ? '' : inspectEquipped(state, data, selectedSlot)}`,
    filters: slotFilters(slotFilter, 'gear-slot-filter', slotCounts(sorted, slotOf)),
    total: spares.length,
    rows: filtered.map(item => inventoryGearRow(state, data, item, item === selected)),
    emptyText: '보유품이 없어. 새로 얻거나 장착 해제한 장비가 여기에 보여.',
  };
}

function engravingList(state, data, selectedKey, listOptions) {
  const engravings = state.engravingsBag.filter(item => item && data.engravingsById[item.id]);
  const rows = applyListControls(engravings, 'engravings', listOptions, data).map(item => {
    const engraving = describeEngraving(data, item);
    const badge = engravingLook(item, engraving);
    const open = `eng:${item.uid}` === selectedKey;
    return (
      itemRow({
        rarity: badge.rarity,
        name: engraving.name,
        pills: `<span class="s-pill ${badge.tone}">${badge.status}</span>${item.locked ? `<span class="s-pill" aria-label="잠김">${icon('lock')}</span>` : ''}`,
        sub: engraving.optDesc,
        target: inspectAttributes(`eng:${item.uid}`),
        label: `${engraving.name} ${badge.status}`,
        side: facilityLink('각인 ›', 'workshop', 'engrave'),
        open,
      }) +
      (open
        ? inspectPanel({
            cls: badge.cls,
            title: '<strong>각인 상세</strong>',
            body: engravingDetails(state, data, item),
          })
        : '')
    );
  });
  return {
    total: engravings.length,
    rows,
    emptyText: '보관함에 대기 중인 각인이 없어.',
  };
}

const RELIC_TYPES = Object.freeze({
  gear: '장비',
  engraving: '각인 결정',
});

const RELIC_SLOTS = Object.freeze({
  weapon: '무기',
  armor: '방어구',
  acc: '장신구',
});

function riskLabel(state, relic) {
  return !relic.risky || !state.inDungeon
    ? ''
    : [state.expedition?.protectedUid, state.expedition?.protectedUid2].includes(relic.uid)
      ? '보호'
      : '위험';
}

function relicList(state, selectedKey, listOptions, data) {
  const relics = (state.unidentifiedRelics || []).filter(Boolean);
  const rows = applyListControls(relics, 'relics', listOptions).map(relic => {
    const rarity = isValidRarity(relic.rolledRarity) ? relic.rolledRarity : null;
    const kind = RELIC_TYPES[relic.kind] || '유물 보따리';
    const risk = riskLabel(state, relic);
    const slot = RELIC_SLOTS[identifyRelic(state, data, relic)?.slot];
    const price = getAppraisalCost(relic, state);
    const open = `relic:${relic.uid}` === selectedKey;
    const button = risk
      ? `<button type="button" class="pill-btn ${risk === '보호' ? 'accent' : ''}" data-action="protect-relic" data-relic-uid="${relic.uid}" aria-pressed="${risk === '보호'}">${icon('shield')} ${risk === '보호' ? '보호 중' : '보호'}</button>`
      : facilityLink('감정 ›', 'appraiser', 'appraise');
    return (
      itemRow({
        rarity: rarity || '일반',
        name: `${rarity ? '' : '손상된 '}${slot || kind}`,
        pills: risk ? `<span class="s-pill ${risk === '보호' ? 'info' : 'bad'}">${risk}</span>` : '',
        sub: `${relic.floorId} 출토 · ${price === null ? '손상되어 감정할 수 없어' : `감정료 ${price}G`}`,
        target: inspectAttributes(`relic:${relic.uid}`),
        label: `${risk} ${relic.label} ${rarity || '손상'} ${relic.floorId}`.trim(),
        side: button,
        open,
      }) +
      (open
        ? inspectPanel({
            cls: rarityClass(rarity || '일반'),
            title: `<strong>미감정 유물</strong>${rarity ? rarityTag(rarity) : ''}${risk ? `<span class="s-pill ${risk === '보호' ? 'info' : 'bad'}">${risk}</span>` : ''}`,
            body: `<p class="card-text">${relic.label}</p><p class="card-text">${rarity ? '등급은 이미 정해져 있어. 감정하면 이름과 옵션이 드러나.' : '손상된 유물이라 감정할 수 없어.'}${risk === '위험' ? ' 보호하지 않은 최근 유물은 쓰러지면 잃어.' : ''}</p>`,
          })
        : '')
    );
  });
  return {
    total: relics.length,
    rows,
    emptyText: '미감정 유물이 없어. 전투·보물상자·도감 보상에서 파밍해 봐~',
  };
}

function materialUse(materialId) {
  const milestone = Object.keys(ENHANCE_TABLE).find(level =>
    ENHANCE_TABLE[level].materials.includes(materialId)
  );
  return milestone ? `층별 핵심 소재 · 장비 +${milestone} 돌파 성공 시 1개 사용` : '층별 핵심 소재';
}

function consumableItems(state, data) {
  const healLabel = amount => {
    const values = (
      state.party || [
        {
          id: 'gemchan',
        },
      ]
    ).map(({ id: heroId }) => [
      heroName(heroId),
      Math.round(amount * healingMultiplier(state) * recoveryRate(heroView(state, heroId), data)),
    ]);
    return values.every(([, hp]) => hp === values[0][1])
      ? `HP +${values[0][1]}`
      : values.map(([name, hp]) => `${name} HP +${hp}`).join(' · ');
  };
  const items = [
    {
      id: 'potion',
      count: state.potions,
      name: '회복 포션',
      desc: `${healLabel(35)} 회복 (전투 중 AP 1 / 플라스크 장착 시 AP 0)`,
      action: consumableActions(state, 'use-field-potion'),
    },
    {
      id: 'antidote',
      count: state.antidotes,
      name: '연금 해독제',
      desc: '전투 중 한 명의 독·화상·냉기·기절·침묵 해제 (AP 1)',
      action: COMBAT_ONLY,
    },
    {
      id: 'mana_potion',
      count: state.manaPotions,
      name: '초급 마력 회복 포션',
      desc: '즉시 MP +20 회복 (전투 중 AP 1 / 플라스크 장착 시 AP 0)',
      action: consumableActions(state, 'use-field-mana', 'mana_potion'),
    },
    {
      id: 'ether_ampoule',
      count: state.etherAmpoules,
      name: '고농축 에테르 앰플',
      desc: '즉시 MP +38 회복 (전투 중 AP 1 / 플라스크 장착 시 AP 0)',
      action: consumableActions(state, 'use-field-mana', 'ether_ampoule'),
    },
    {
      id: 'unstable_mana_drink',
      count: state.unstableManaDrinks,
      name: '불안정 마력 드링크',
      desc: '즉시 MP +30, 연산 게이지 +20, HP -6 (AP 0)',
      action: COMBAT_ONLY,
    },
    {
      id: 'chant_elixir',
      count: state.chantElixirs,
      name: '영창 가속 엘릭서',
      desc: '3턴간 매 턴 시작 시 MP 자연 회복 +6 추가 (전투 중 AP 1)',
      action: COMBAT_ONLY,
    },
    {
      id: 'stones',
      count: state.stones,
      name: '강화석',
      desc: '+6~+9 조율 재료 · 승리와 장비 분해로 획득',
      action: ENHANCE_LINK,
    },
    {
      id: 'metal',
      count: state.metal,
      name: '분해금속',
      desc: '장비 2개와 금속 4개로 승급 · 유물 연성에 금속 1개 · 장비 분해로 획득',
      action: facilityLink('공방 ›', 'workshop'),
    },
    {
      id: 'stabilizer',
      count: state.stabilizers,
      name: '강화 안정제',
      desc: '+6부터 균열 1회 방지 · 방지할 때만 소모',
      action: ENHANCE_LINK,
    },
    {
      id: 'suppressant',
      count: state.suppressants,
      name: '과부하 억제제',
      desc: '균열 장비 1개에 사용해 즉시 수리 (DEF -3 해제)',
      action: ENHANCE_LINK,
    },
    {
      id: 'catalyst',
      count: state.catalysts,
      name: '심연의 촉매',
      desc: '장비 각인 슬롯 +1 확장',
      action: facilityLink('슬롯 확장 ›', 'workshop', 'expand'),
    },
    ...[
      ['affixDust', '수식어 가루', '결정도 가루로 환산돼. 공방 장비 가공에서 품질 세공에 사용해.'],
      ['bookmarks', '책갈피', '도서관 스킬북 추적에서 제본 진도를 1승 채워.'],
      ['slotVouchers', '상자 부위 지정권', '던전의 등급 상자에서 장비 부위를 선택해.'],
      ['poisonVouchers', '맹독 스킬북 지정권', '던전의 등급 상자에서 맹독 스킬북을 지정해.'],
      ['upgradeVouchers', '상자 승급권', '던전의 등급 상자를 한 단계 올려.'],
    ].map(([id, name, desc]) => ({
      id,
      name,
      desc,
      count: state[id],
      action: '',
    })),
    ...FLOOR_MATERIALS.map(material => ({
      ...material,
      id: material.key,
      count: state.materials?.[material.key],
      desc: materialUse(material.key),
      action: ENHANCE_LINK,
    })),
  ]
    .filter(item => (item.count || 0) > 0)
    .map(item => ({
      rarity: ITEM_RARITIES[item.id],
      ...item,
      key: `item:${item.id}`,
    }));
  const books = (state.skillBooks || [])
    .map(skillId => data.skillsById?.[skillId])
    .filter(Boolean)
    .map(skill => {
      const learned = heroView(state, skill.owner).unlockedSkills.includes(skill.id);
      const hint = learned
        ? '이미 익힌 술식이야.'
        : state.inDungeon
          ? '도시로 귀환하면 무료로 익힐 수 있어.'
          : '레벨·파편 제한 없이 무료로 익힐 수 있어.';
      return {
        key: `book:${skill.id}`,
        count: 1,
        name: `[${skill.name}] 스킬북`,
        rarity: skill.rarity,
        desc: [`${heroName(skill.owner)} 전용 · AP ${skill.ap} · MP ${skill.mp}`, skill.desc, hint]
          .filter(Boolean)
          .join('<br>'),
        action: `<button type="button" class="pill-btn accent" data-action="use-skill-book" data-skill-id="${skill.id}" ${state.inDungeon || learned ? 'disabled' : ''}>${learned ? '습득 완료' : '익히기 · 무료'}</button>`,
      };
    });
  return [...items, ...books];
}

function consumables(state, data, selectedKey, listOptions) {
  const items = consumableItems(state, data);
  const rows = applyListControls(items, 'consumables', listOptions).map(item =>
    itemRow({
      rarity: item.rarity,
      name: item.name,
      pills: `<span class="s-pill mono">×${item.count}</span>`,
      sub: item.desc,
      side: item.action,
      id: `item-${item.key.replace(':', '-')}`,
    })
  );
  return {
    total: items.length,
    rows,
    emptyText: '가진 소모품이 없어. 상점에서 챙겨 가~',
  };
}

const BAG_TABS = Object.freeze([
  ['gear', '장비', gearList],
  ['engravings', '각인', engravingList],
  [
    'relics',
    '유물',
    (state, data, selectedKey, listOptions) => relicList(state, selectedKey, listOptions, data),
  ],
  ['consumables', '소모·재료', consumables],
]);

export function renderInventory(root, state, data) {
  const showCodex = state.inventoryTab === 'codex';
  const [tab, , renderList] = BAG_TABS.find(([id]) => id === state.inventoryTab) || BAG_TABS[0];
  const relicCount = (state.unidentifiedRelics || []).length;
  const tabs = [
    ...BAG_TABS.map(([id, label]) => [
      id,
      label,
      id === 'relics' && relicCount > 0 ? relicCount : undefined,
    ]),
    ['codex', '도감'],
  ];
  let content;
  if (showCodex) {
    content = codexBody(state, data);
  } else {
    const listOptions = normalizeInventoryLists(state.inventoryLists)[tab];
    const list = renderList(state, data, state.selectedInvItem || null, listOptions);
    const emptyText = list.total ? '조건에 맞는 항목이 없어. 필터를 바꿔 봐~' : list.emptyText;
    content = `
      ${list.top || ''}
      ${listControls(tab, listOptions, list.rows.length, list.total)}
      ${list.filters || ''}
      <div class="list-col">${list.rows.join('') || `<div class="empty-row">${emptyText}</div>`}</div>`;
  }
  renderKeepingScroll(
    root,
    `
    <div class="page bag-screen" data-tab="${showCodex ? 'codex' : tab}">
      ${heroTabs(state, data)}
      ${subTabs(tabs, showCodex ? 'codex' : tab, {
        action: 'inv-tab',
        key: 'inv-tab',
        label: '배낭 분류',
      })}
      ${content}
    </div>`
  );
}
