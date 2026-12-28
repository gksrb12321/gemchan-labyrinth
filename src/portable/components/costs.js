import { icon } from '../../ui/icons.js';

export const MATERIAL_NAMES = Object.freeze({
  outer_rivet: '황동 리벳',
  spore_core: '포자핵',
  power_coil: '동력 코일',
  frost_prism: '동토 프리즘',
  gravity_lens: '중력 렌즈',
  memory_drop: '기억 물방울',
  ash_ember: '소각 잔불핵',
  silent_chime: '무음 종편',
  golden_scale: '황금 천칭',
  debug_fragment: '코어 조각',
  eternal_shard: '영원 파편',
});

export const STAT_NAMES = [
  ['atk', '출력'],
  ['calc', '연산'],
  ['agi', '민첩'],
  ['def', '내구'],
  ['maxHp', 'HP'],
  ['maxMp', 'MP'],
];

export function statText(stats) {
  if (!stats) {
    return '—';
  }
  const labels = STAT_NAMES.filter(([key]) => stats[key]).map(([key, label]) => `${label}+${stats[key]}`);
  return labels.length > 0 ? labels.join(' ') : '없음';
}
export const slotCount = (item, gear) => gear.slots + (item.extraSlots || 0);

export function costRows(costs) {
  return `<div class="row-wrap work-costs">${costs.map(([label, enough]) => `<span class="s-pill mono ${enough ? '' : 'bad is-short'}">${label}${enough ? '' : ' 부족'}</span>`).join('')}</div>`;
}

export function repairButton(item, state) {
  return `<button type="button" class="pill-btn danger" data-action="clear-fracture" data-gear-uid="${item.uid}" ${(state.suppressants || 0) < 1 ? 'disabled' : ''}>${icon('repair')} 균열 수리 (억제제 1)</button>`;
}
