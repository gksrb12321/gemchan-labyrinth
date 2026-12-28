import { isCommonEngraving } from '../../engine/state.js';
import { icon } from '../../ui/icons.js';

export const RARITIES = Object.freeze({
  일반: {
    key: 'common',
    cls: 'r-common',
  },
  고급: {
    key: 'uncommon',
    cls: 'r-uncommon',
  },
  희귀: {
    key: 'rare',
    cls: 'r-rare',
  },
  영웅: {
    key: 'epic',
    cls: 'r-epic',
  },
  전설: {
    key: 'legend',
    cls: 'r-legend',
  },
  신화: {
    key: 'mythic',
    cls: 'r-mythic',
  },
});

const RARITY_CLASSES = Object.freeze(
  Object.fromEntries(Object.entries(RARITIES).map(([rarity, { cls }]) => [rarity, cls]))
);

export function rarityClass(rarity) {
  return RARITY_CLASSES[rarity] || '';
}

export function rarityTag(rarity) {
  const meta = RARITIES[rarity];
  return meta ? `<span class="r-tag ${meta.key}">${rarity}</span>` : '';
}

export const ITEM_RARITIES = Object.freeze({
  potion: '일반',
  antidote: '일반',
  mana_potion: '일반',
  stones: '일반',
  metal: '일반',
  mana_capsule: '고급',
  ward_charm: '고급',
  ether_ampoule: '고급',
  unstable_mana_drink: '고급',
  suppressant: '고급',
  affixDust: '고급',
  bookmarks: '고급',
  chant_elixir: '희귀',
  stabilizer: '희귀',
  slotVouchers: '희귀',
  poisonVouchers: '희귀',
  catalyst: '영웅',
  upgradeVouchers: '영웅',
});

export const FLOOR_MATERIALS = Object.freeze([
  {
    floorId: 'B1F',
    key: 'outer_rivet',
    icon: icon('shield'),
    name: 'B1F 외곽 회랑의 황동 리벳',
    short: '황동 리벳',
    rarity: '고급',
  },
  {
    floorId: 'B2F',
    key: 'spore_core',
    icon: icon('antidote'),
    name: 'B2F 부식 포자핵',
    short: '부식 포자핵',
    rarity: '고급',
  },
  {
    floorId: 'B3F',
    key: 'power_coil',
    icon: icon('spark'),
    name: 'B3F 폭주 동력 코일',
    short: '동력 코일',
    rarity: '고급',
  },
  {
    floorId: 'B4F',
    key: 'frost_prism',
    icon: icon('chill'),
    name: 'B4F 영구동토 프리즘',
    short: '동토 프리즘',
    rarity: '희귀',
  },
  {
    floorId: 'B5F',
    key: 'gravity_lens',
    icon: icon('gravity'),
    name: 'B5F 뒤틀린 중력 렌즈',
    short: '중력 렌즈',
    rarity: '희귀',
  },
  {
    floorId: 'B6F',
    key: 'memory_drop',
    icon: icon('mana'),
    name: 'B6F 침수 기억의 물방울',
    short: '기억의 물방울',
    rarity: '희귀',
  },
  {
    floorId: 'B7F',
    key: 'ash_ember',
    icon: icon('burn'),
    name: 'B7F 소각로 잔불핵',
    short: '잔불핵',
    rarity: '영웅',
  },
  {
    floorId: 'B8F',
    key: 'silent_chime',
    icon: icon('silence'),
    name: 'B8F 무음의 결계 종편',
    short: '결계 종편',
    rarity: '영웅',
  },
  {
    floorId: 'B9F',
    key: 'golden_scale',
    icon: icon('scale'),
    name: 'B9F 황금 심판 천칭',
    short: '심판 천칭',
    rarity: '영웅',
  },
  {
    floorId: 'B10F',
    key: 'debug_fragment',
    icon: icon('gene'),
    name: 'B10F 디버그 코어 조각',
    short: '코어 조각',
    rarity: '전설',
  },
  {
    floorId: 'EX',
    key: 'eternal_shard',
    icon: icon('rift'),
    name: 'EX 영원 균열 파편',
    short: '균열 파편',
    rarity: '신화',
  },
]);

export function socketDots(filled, capacity) {
  const used = Math.min(filled, capacity);
  const empty = Math.max(0, capacity - used);
  return `<span class="socket-dots" title="각인 슬롯 ${filled}/${capacity}">${'<span class="dot-on">●</span>'.repeat(used)}${'<span class="dot-off">○</span>'.repeat(empty)}</span>`;
}

export function shortName(label = '', maxLength = 12) {
  const quoted = label.match(/['‘]([^'’]+)['’]/)?.[1];
  if (quoted) {
    return quoted;
  }
  let words = label.replace(/^★\s*/, '').split(' ');
  if (words.length > 2 && words.at(-1) === '각인') {
    words = words.slice(0, -1);
  }
  while (words.length > 1 && words.join(' ').length > maxLength) {
    words = words.slice(1);
  }
  return words.join(' ');
}

export function engravingRarity(definition) {
  return definition.forbidden
    ? '신화'
    : definition.mutated
      ? '전설'
      : isCommonEngraving(definition)
        ? '고급'
        : '희귀';
}

export function engravingLook(engraving, definition) {
  const rarity = engravingRarity(definition);
  const describe = (tone, status) => ({
    rarity,
    tone,
    status,
    cls: rarityClass(rarity),
  });
  return definition.forbidden
    ? describe('bad', '금기 · 저주 2')
    : definition.mutated
      ? describe('warn', '변이 완성')
      : isCommonEngraving(definition)
        ? describe('good', '기초')
        : engraving.state === 'overcome'
          ? describe('warn', '극복')
          : engraving.state === 'purified'
            ? describe('info', '정화')
            : describe('curse', `저주 ${engraving.progress || 0}/${definition.target}`);
}

export function engravingStatus(engraving, definition, { sealed = false } = {}) {
  if (sealed) {
    return `<span class="s-pill info">${icon('lock')}저주 봉인됨</span>`;
  }
  const info = engravingLook(engraving, definition);
  const label =
    {
      극복: '극복(100%)',
      정화: '정화(50%)',
    }[info.status] || info.status;
  return `<span class="s-pill ${info.tone}">${label}</span>`;
}
