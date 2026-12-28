import { describeEngraving } from '../../engine/engravingEffects.js';
import { getEnhanceLevel, getGearInfo } from '../../engine/gear.js';
import { getDetailedStatsBreakdown, getSkillMastery, getStatInspectionData } from '../../engine/stage10.js';
import {
  getAllEquippedEngravings,
  getAllEquippedGear,
  getSealedCurseTarget,
  hasGear,
  isActiveCurse,
  isCursePenaltyActive,
} from '../../engine/state.js';
import { icon } from '../../ui/icons.js';
import { heroName, heroView, selectedHero } from '../api/heroes.js';
import { itemRow, renderKeepingScroll, subTabs } from '../components/markup.js';
import { engravingRarity, engravingStatus, rarityClass } from '../components/rarity.js';
import { SLOT_META, heroTabs } from '../components/slots.js';
const signedStat = value => (value > 0 ? `+${value}` : value < 0 ? `${value}` : '0');
const roundedStat = value => Number(value.toFixed(2));
export const statPercent = ratio => `${Number((ratio * 100).toFixed(2))}%`;

const PRIMARY_STATS = Object.freeze([
  {
    key: 'maxHp',
    label: '최대 HP',
    flat: 'maxHpFlat',
    pct: 'maxHpPct',
  },
  {
    key: 'maxMp',
    label: '최대 MP',
    flat: 'maxMpFlat',
  },
  {
    key: 'ap',
    label: '행동력(AP)',
  },
  {
    key: 'atk',
    label: '마력 출력',
    flat: 'atkFlat',
    pct: 'atkPct',
  },
  {
    key: 'calc',
    label: '연산력',
    flat: 'calcFlat',
  },
  {
    key: 'agi',
    label: '민첩',
    flat: 'agiFlat',
  },
  {
    key: 'def',
    label: '내구(DEF)',
    flat: 'defFlat',
  },
]);

const DERIVED_LABELS = Object.freeze({
  crit: '치명타율 / 배율',
  overclock_dodge: '오버클럭 / 회피율',
  incoming_ratio: '최종 피격 배율',
  resist: '내성 & 면역',
});

function traceButton(action, attributes, label) {
  return `<button type="button" class="trace-jump" data-action="${action}" ${attributes}>${label} →</button>`;
}

function skillImpacts(stat, inspection) {
  const skills = inspection.impacts.filter(impact => impact.kind === 'skill');
  const impactRows = inspection.impacts
    .filter(impact => impact.kind !== 'skill')
    .map(
      impact => `
        <li class="trace-row">
          <span class="trace-main">${impact.text}</span>
          ${impact.kind === 'derived' ? traceButton('inspect-derived', `data-derived="${impact.group}"`, DERIVED_LABELS[impact.group]) : ''}
        </li>
      `
    )
    .join('');
  const skillRows = skills
    .map(
      impact =>
        `<li class="trace-row"><span class="slot-num">${impact.slotIndex + 1}</span><span class="trace-main">${impact.text}</span></li>`
    )
    .join('');
  return `
    <div class="trace-card">
      <div class="trace-head"><strong>${stat.label} ${inspection.value}</strong><span>${inspection.role}에 영향</span></div>
      ${impactRows ? `<ul class="trace-list">${impactRows}</ul>` : ''}
      ${skillRows ? `<div class="trace-label">장착 술식</div><ul class="trace-list">${skillRows}</ul>` : ''}
    </div>
  `;
}

function primaryBreakdown({ base, growth, gearBonus, engBonus, final }, selectedKey, detail) {
  return `
    <table class="stat-table stat-inspect">
      <thead>
        <tr><th>스탯</th><th>기본</th><th>성장</th><th>장비</th><th>각인</th><th>최종</th></tr>
      </thead>
      <tbody>${PRIMARY_STATS.map(stat => {
        const open = selectedKey === stat.key;
        const flat = stat.flat ? engBonus[stat.flat] : 0;
        const multiplier = stat.pct ? engBonus[stat.pct] : 1;
        const bonusText = [flat ? signedStat(flat) : '', multiplier < 1 ? `×${multiplier.toFixed(2)}` : '']
          .filter(Boolean)
          .join(' ');
        const isAp = stat.key === 'ap';
        return `
      <tr class="stat-row ${open ? 'is-open' : ''}" data-action="inspect-stat" data-stat="${stat.key}">
        <td><button type="button" class="stat-btn" aria-expanded="${open}">${stat.label}</button></td>
        <td class="mono">${base[stat.key]}</td>
        <td class="mono">${isAp ? '—' : signedStat(growth[stat.key])}</td>
        <td class="mono">${isAp ? '—' : signedStat(gearBonus[stat.key])}</td>
        <td class="mono">${bonusText || '—'}</td>
        <td class="val-final">${final[stat.key]}</td>
      </tr>
      ${open ? `<tr class="trace-tr"><td colspan="6">${detail}</td></tr>` : ''}
    `;
      }).join('')}</tbody>
    </table>
  `;
}

const METRIC_LABELS = Object.freeze({
  critChance: '치명타율',
  critMultiplier: '치명타 배율',
  overclockMultiplier: '오버클럭 배율',
  dodgeChance: '회피율',
  defIncomingRatio: '방어 적용 피격률',
  dmgTakenMult: '받는 피해 배율',
  effectiveIncomingRatio: '최종 피격 배율',
  dotResistPct: '지속 피해 저항',
  cryoImmune: '냉기 면역',
  silenceImmune: '침묵 면역',
  plagueFixedDot: '독 피해 1 고정',
});

const SOURCE_LABELS = Object.freeze({
  set: '세트',
  rarity: '등급',
  base: '기본',
  growth: '성장',
  gear: '장비',
  level: '장비 레벨',
  quality: '품질',
  affix: '수식어',
  enhance: '강화',
  fracture: '균열',
  passive: '패시브',
  engraving: '각인',
  stat: '스탯',
  metric: '계산',
  limit: '한도',
});

function metricValue(value, unit) {
  return typeof value === 'boolean'
    ? value
      ? '적용'
      : '미적용'
    : unit === 'ratio'
      ? statPercent(value)
      : unit === 'multiplier'
        ? `×${roundedStat(value)}`
        : unit === 'percent'
          ? `${value}%`
          : String(roundedStat(value));
}

function impactLabel(source, unit) {
  if (source.kind === 'metric') {
    return source.id === 'dmgTakenMult' ? `×${roundedStat(source.value)}` : statPercent(source.value);
  }
  if (source.id === 'def' || source.id === 'minEffectiveDef') {
    return String(roundedStat(source.value));
  }
  if (source.op !== 'add' || (source.kind === 'base' && unit !== 'stat')) {
    return metricValue(source.value, unit);
  }
  const amount =
    unit === 'ratio' ? `${statPercent(Math.abs(source.value))}p` : roundedStat(Math.abs(source.value));
  return `${source.value < 0 ? '−' : '+'}${amount}`;
}

function sourceLabel(source, data) {
  const rarity = source.kind === 'engraving' ? null : data.gearsById[source.id]?.rarity;
  return rarity
    ? `<span class="rarity-name ${rarityClass(rarity)}">${source.label}</span>`
    : source.kind === 'base'
      ? source.label.replace(/^기본 /, '')
      : source.label;
}

function traceSource(source, unit, data) {
  const parts = source.parts
    .filter(part => part.value !== 0 && part.kind !== 'limit')
    .map(
      part =>
        `<span class="trace-chip ${part.active ? '' : 'is-off'}">${SOURCE_LABELS[part.kind]} ${part.kind === 'base' || part.kind === 'growth' ? '' : sourceLabel(part, data)} <b>${impactLabel(part, 'stat')}</b></span>`
    )
    .join('');
  return `
    <li class="trace-row ${source.active ? '' : 'is-off'} kind-${source.kind}">
      <span class="trace-tag">${SOURCE_LABELS[source.kind]}</span>
      <span class="trace-main">
        ${source.kind === 'stat' ? traceButton('inspect-stat', `data-stat="${source.id}"`, source.label) : sourceLabel(source, data)}
        ${source.note ? `<small>${source.note}</small>` : ''}
      </span>
      <b class="trace-val">${impactLabel(source, unit)}</b>
      ${parts ? `<span class="trace-parts">${parts}</span>` : ''}
    </li>
  `;
}

function derivedBreakdown(group, metrics, data) {
  const rows = Object.entries(metrics)
    .map(([id, metric]) => {
      const sources =
        metric.sources.length === 1 && metric.sources[0].kind === 'base'
          ? ''
          : metric.sources
              .filter(source => source.value !== 0)
              .map(source => traceSource(source, metric.unit, data))
              .join('');
      return `
        <div class="trace-metric">
          <div class="trace-head"><strong>${METRIC_LABELS[id]}</strong><b>${metricValue(metric.value, metric.unit)}</b></div>
          ${sources ? `<ul class="trace-list">${sources}</ul>` : ''}
          <div class="trace-formula">${metric.formula}</div>
        </div>
      `;
    })
    .join('');
  return `<div class="trace-card" aria-label="${DERIVED_LABELS[group]} 출처">${rows}</div>`;
}

export function statPage({ final, derived }, selectedKey, detail) {
  const resistances = [
    final.plagueFixedDot ? '독 1고정' : `DoT ${final.dotResistPct}%`,
    final.cryoImmune ? '냉기면역' : null,
    final.silenceImmune ? '침묵면역' : null,
  ]
    .filter(Boolean)
    .join(' · ');
  const values = {
    crit: `${statPercent(final.critChance)} <span class="muted">×${final.critMultiplier.toFixed(1)}</span>`,
    overclock_dodge: `×${final.overclockMultiplier.toFixed(1)} <span class="muted">/ ${statPercent(final.dodgeChance)}</span>`,
    incoming_ratio: `${(derived.effectiveIncomingRatio * 100).toFixed(1)}%`,
    resist: `<span class="derived-tags">${resistances}</span>`,
  };
  const keys = Object.keys(DERIVED_LABELS);
  const buttons = keys.map(key => {
    const open = selectedKey === key;
    return `
      <button type="button" class="derived-box ${open ? 'is-open' : ''}" data-action="inspect-derived" data-derived="${key}" aria-expanded="${open}">
        <span class="derived-label">${DERIVED_LABELS[key]}</span>
        <span class="derived-val">${values[key]}</span>
      </button>
    `;
  });
  const selectedIndex = keys.indexOf(selectedKey);
  if (selectedIndex !== -1) {
    buttons.splice(selectedIndex < 2 ? 2 : 4, 0, detail);
  }
  return `<div class="derived-grid">${buttons.join('')}</div>`;
}

function equippedRow(item, data) {
  const gear = data.gearsById[item.id];
  const enhance = getEnhanceLevel(item);
  return itemRow({
    rarity: gear?.rarity,
    name: gear?.name || item.id,
    plus: enhance > 0 ? `+${enhance}` : '',
    pills: item.fractured ? '<span class="s-pill bad">균열</span>' : '',
    sub: `${SLOT_META[gear?.slot]?.label || ''} · ${getGearInfo(item, data)}`,
  });
}

function sealNote(view, data, activeCurses) {
  if (!hasGear(view, 'ring_abyss_seal')) {
    return '';
  }
  const target = getSealedCurseTarget(view, data);
  if (!target) {
    return `<div class="notice warn" id="ui-ring-seal-info"><span><b>심연의 인장 반지</b> · 봉인 대상 활성 저주 없음 (활성 저주 수 <b>${activeCurses}개</b>)</span></div>`;
  }
  const gear = data.gearsById[target.gear.id];
  return `<div class="notice warn" id="ui-ring-seal-info"><span><b>심연의 인장 반지 봉인 대상</b> · ${SLOT_META[gear?.slot]?.label || target.slotKey} [${gear?.name || target.gear.id}] ${target.engIndex + 1}번 슬롯 · <b>${target.db.name}</b> (페널티 무효 · 활성 저주 수 <b>${activeCurses}개</b> 유지)</span></div>`;
}

function equipmentSummary(view, data, activeCurses) {
  const gearRows = getAllEquippedGear(view)
    .map(item => equippedRow(item, data))
    .join('');
  const skillRows = view.equippedSkills
    .map((skillId, index) => {
      const skill = data.skillsById[skillId];
      const mastery = getSkillMastery(view, skill);
      const badge = mastery
        ? `<span class="s-pill info">숙련 ${mastery.current.level}${mastery.branch ? ` · ${mastery.branch.name}` : ''}</span>`
        : '';
      return itemRow({
        rarity: skill?.rarity,
        name: `${index + 1}. ${skill?.name || skillId}`,
        pills: badge,
        sub: skill ? `AP ${skill.ap} · MP ${skill.mp}` : '',
      });
    })
    .join('');
  const engravings = getAllEquippedEngravings(view).filter(item => data.engravingsById[item.id]);
  const engravingRows = engravings
    .map(item => {
      const engraving = describeEngraving(data, item);
      const sealed = isActiveCurse(item, data) && !isCursePenaltyActive(view, data, item);
      return itemRow({
        rarity: engravingRarity(engraving),
        name: engraving.name,
        pills: engravingStatus(item, engraving, {
          sealed,
        }),
        sub: `${engraving.optDesc}${item.state === 'purified' ? ' (정화 · 수치 효과 50%)' : ''}${engraving.forbidden ? `<br>${engraving.curseDesc}` : ''}`,
      });
    })
    .join('');
  const section = (title, rows, emptyText) => `
    <div class="section-head"><span class="section-title">${title}</span></div>
    <div class="list-col">${rows || `<div class="empty-row">${emptyText}</div>`}</div>`;
  return `
    ${sealNote(view, data, activeCurses)}
    ${section('장착 장비', gearRows, '장착한 장비가 없어.')}
    ${section('전투 술식', skillRows, '장착한 술식이 없어.')}
    ${section(`장착 각인 ${engravings.length}개`, engravingRows, '장비에 전승된 각인이 없어. 공방에서 각인을 끼워 봐!')}`;
}

export function renderStats(root, state, data) {
  const heroId = selectedHero(state);
  const view = heroView(state, heroId);
  const breakdown = getDetailedStatsBreakdown(view, data);
  const { final, derived } = breakdown;
  const expPct = Math.min(100, Math.round((view.exp / derived.nextLevelExp) * 100));
  const tab = state.statsTab === 'loadout' ? 'loadout' : 'numbers';
  let content;
  if (tab === 'loadout') {
    content = equipmentSummary(view, data, final.activeCurses);
  } else {
    const { byStat, byDerived } = getStatInspectionData(view, data);
    const stat = PRIMARY_STATS.find(row => row.key === state.selectedStatKey);
    const derivedKey = Object.hasOwn(DERIVED_LABELS, state.selectedDerivedKey)
      ? state.selectedDerivedKey
      : null;
    content = `
      <section class="card stat-card">
        ${primaryBreakdown(breakdown, stat?.key, stat ? skillImpacts(stat, byStat[stat.key]) : '')}
      </section>
      <section class="card stat-card">
        ${statPage(breakdown, derivedKey, derivedKey ? derivedBreakdown(derivedKey, byDerived[derivedKey], data) : '')}
      </section>
      <p class="muted stat-hint">능력치를 누르면 쓰이는 곳이, 아래 카드를 누르면 계산 출처가 열려~</p>`;
  }
  renderKeepingScroll(
    root,
    `
    <div class="page stats-screen" data-tab="${tab}">
      ${heroTabs(state, data)}
      <section class="card level-card">
        <div class="section-head">
          <b class="card-title">${heroName(heroId)}</b>
          <span class="row-wrap">
            ${state.endingCleared ? `<span class="s-pill warn">${icon('victory')} 엔딩 클리어</span>` : ''}
            ${final.spd === undefined ? '' : `<span class="s-pill info mono">속도 ${final.spd}</span>`}
            <span class="s-pill mono">Lv.${view.lv}</span>
          </span>
        </div>
        <div class="bar-group">
          <div class="bar-meta"><span class="bar-label">EXP</span><span class="bar-num mono">${view.exp}/${derived.nextLevelExp} (${expPct}%)</span></div>
          <div class="bar-track"><div class="bar-fill fill-exp" style="width:${expPct}%"></div></div>
        </div>
      </section>
      ${subTabs(
        [
          ['numbers', '능력치'],
          ['loadout', '장착 세팅'],
        ],
        tab,
        {
          action: 'stats-tab',
          key: 'stats-tab',
          label: '능력치 분류',
        }
      )}
      ${content}
    </div>`
  );
  root.querySelector?.('.trace-card')?.scrollIntoView?.({
    block: 'nearest',
  });
}
