import { describeEngraving } from '../engine/engravingEffects.js';
/**
 * Detailed Character Stats Screen (스탯): one screen with two sub-tabs.
 * 1) 능력치 — 7 stat rows (tap = where this stat is used) and 4 derived cards (tap = what adds up to it).
 *    Both inspectors read getStatInspectionData() and link to each other.
 * 2) 장착 세팅 — equipped gear in rarity colours, battle skills and engravings.
 *
 * UI state: state.statsTab ("numbers" | "loadout"), and state.selectedStatKey or state.selectedDerivedKey.
 * src/main.js opens one of the two at a time.
 */

import {
  getAllEquippedEngravings,
  getAllEquippedGear,
  getSealedCurseTarget,
  hasGear,
  isCursePenaltyActive,
  isActiveCurse,
} from '../engine/state.js';
import { getDetailedStatsBreakdown, getStatInspectionData } from '../engine/stats.js';
import {
  SLOT_META_BY_KEY,
  getEngravingStateClass,
  getRarityBadgeClass,
  renderEngravingStateBadgeHtml,
} from './gearSlots.js';
import { getEnhanceLevel, getGearInfo } from '../engine/gear.js';
import { getSkillMastery } from '../engine/skillMastery.js';
import { icon } from './icons.js';

const fmtSigned = (n) => (n > 0 ? `+${n}` : n < 0 ? `${n}` : '0');
const round = (n) => Number(n.toFixed(2));
const percent = (ratio) => `${Number((ratio * 100).toFixed(1))}%`;

/* ---------- Stat rows: value → where it is used ---------- */

const STAT_ROWS = Object.freeze([
  { key: 'maxHp', label: '최대 HP', flat: 'maxHpFlat', pct: 'maxHpPct' },
  { key: 'maxMp', label: '최대 MP', flat: 'maxMpFlat' },
  { key: 'ap', label: '행동력(AP)' },
  { key: 'atk', label: '마력 출력', flat: 'atkFlat', pct: 'atkPct' },
  { key: 'calc', label: '연산력', flat: 'calcFlat' },
  { key: 'agi', label: '민첩', flat: 'agiFlat' },
  { key: 'def', label: '내구(DEF)', flat: 'defFlat' },
]);

const DERIVED_LABEL = Object.freeze({
  crit: '치명타율 / 배율',
  overclock_dodge: '오버클럭 / 회피율',
  incoming_ratio: '최종 피격 배율',
  resist: '내성 & 면역',
});

/** Link between the two inspectors. `target` is the data attribute that names the other row or card. */
function renderJumpHtml(action, target, label) {
  return `<button type="button" class="trace-jump" data-action="${action}" ${target}>${label} →</button>`;
}

function renderStatTraceHtml(row, info) {
  const skills = info.impacts.filter((im) => im.kind === 'skill');
  const others = info.impacts.filter((im) => im.kind !== 'skill');

  const othersHtml = others
    .map(
      (im) => `
        <li class="trace-row">
          <span class="trace-main">${im.text}</span>
          ${im.kind === 'derived' ? renderJumpHtml('inspect-derived', `data-derived="${im.group}"`, DERIVED_LABEL[im.group]) : ''}
        </li>
      `
    )
    .join('');
  const skillsHtml = skills
    .map(
      (im) => `<li class="trace-row"><span class="slot-num">${im.slotIndex + 1}</span><span class="trace-main">${im.text}</span></li>`
    )
    .join('');

  return `
    <div class="trace-card">
      <div class="trace-head"><strong>${row.label} ${info.value}</strong><span>${info.role}에 영향</span></div>
      ${othersHtml ? `<ul class="trace-list">${othersHtml}</ul>` : ''}
      ${skillsHtml ? `<div class="trace-label">장착 술식</div><ul class="trace-list">${skillsHtml}</ul>` : ''}
    </div>
  `;
}

function renderStatTableHtml({ base, growth, gearBonus, engBonus, final }, openStat, traceHtml) {
  const rowsHtml = STAT_ROWS.map((row) => {
    const isOpen = openStat === row.key;
    const flat = row.flat ? engBonus[row.flat] : 0;
    const pct = row.pct ? engBonus[row.pct] : 1;
    const engText = [flat ? fmtSigned(flat) : '', pct < 1 ? `×${pct.toFixed(2)}` : ''].filter(Boolean).join(' ');
    const isAp = row.key === 'ap';
    return `
      <tr class="stat-row ${isOpen ? 'is-open' : ''}" data-action="inspect-stat" data-stat="${row.key}">
        <td><button type="button" class="stat-btn" aria-expanded="${isOpen}">${row.label}</button></td>
        <td class="mono">${base[row.key]}</td>
        <td class="mono">${isAp ? '—' : fmtSigned(growth[row.key])}</td>
        <td class="mono">${isAp ? '—' : fmtSigned(gearBonus[row.key])}</td>
        <td class="mono">${engText || '—'}</td>
        <td class="val-final">${final[row.key]}</td>
      </tr>
      ${isOpen ? `<tr class="trace-tr"><td colspan="6">${traceHtml}</td></tr>` : ''}
    `;
  }).join('');

  return `
    <table class="stat-table stat-inspect">
      <thead>
        <tr><th>스탯</th><th>기본</th><th>성장</th><th>장비</th><th>각인</th><th>최종</th></tr>
      </thead>
      <tbody>${rowsHtml}</tbody>
    </table>
  `;
}

/* ---------- Derived cards: value → what adds up to it ---------- */

const METRIC_LABEL = Object.freeze({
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

const SOURCE_KIND = Object.freeze({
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

function formatValue(value, unit) {
  if (typeof value === 'boolean') return value ? '적용' : '미적용';
  if (unit === 'ratio') return percent(value);
  if (unit === 'multiplier') return `×${round(value)}`;
  if (unit === 'percent') return `${value}%`;
  return String(round(value));
}

/** One source value. Added terms carry a sign; set, multiplied and limit terms show the plain value. */
function formatSourceValue(src, unit) {
  if (src.kind === 'metric') return src.id === 'dmgTakenMult' ? `×${round(src.value)}` : percent(src.value);
  // Defense enters its formula as a plain stat, not as a ratio
  if (src.id === 'def' || src.id === 'minEffectiveDef') return String(round(src.value));
  if (src.op !== 'add' || (src.kind === 'base' && unit !== 'stat')) return formatValue(src.value, unit);
  const amount = unit === 'ratio' ? `${percent(Math.abs(src.value))}p` : round(Math.abs(src.value));
  return `${src.value < 0 ? '−' : '+'}${amount}`;
}

/** Item names take the rarity colour of the gear they come from. */
function renderSourceName(src, data) {
  const rarity = src.kind === 'engraving' ? null : data.gearsById[src.id]?.rarity;
  return rarity
    ? `<span class="rarity-name ${getRarityBadgeClass(rarity)}">${src.label}</span>`
    : src.kind === 'base' ? src.label.replace(/^기본 /, '') : src.label;
}

function renderSourceHtml(src, unit, data) {
  const parts = src.parts.filter((p) => p.value !== 0 && p.kind !== 'limit');
  const partsHtml = parts
    .map(
      (p) => `<span class="trace-chip ${p.active ? '' : 'is-off'}">${SOURCE_KIND[p.kind]} ${p.kind === 'base' || p.kind === 'growth' ? '' : renderSourceName(p, data)} <b>${formatSourceValue(p, 'stat')}</b></span>`
    )
    .join('');
  return `
    <li class="trace-row ${src.active ? '' : 'is-off'} kind-${src.kind}">
      <span class="trace-tag">${SOURCE_KIND[src.kind]}</span>
      <span class="trace-main">
        ${src.kind === 'stat' ? renderJumpHtml('inspect-stat', `data-stat="${src.id}"`, src.label) : renderSourceName(src, data)}
        ${src.note ? `<small>${src.note}</small>` : ''}
      </span>
      <b class="trace-val">${formatSourceValue(src, unit)}</b>
      ${partsHtml ? `<span class="trace-parts">${partsHtml}</span>` : ''}
    </li>
  `;
}

function renderDerivedTraceHtml(group, metrics, data) {
  const metricsHtml = Object.entries(metrics)
    .map(([key, metric]) => {
      // A lone default row would only repeat the formula line
      const isDefault = metric.sources.length === 1 && metric.sources[0].kind === 'base';
      const rows = isDefault
        ? ''
        : metric.sources
            .filter((src) => src.value !== 0)
            .map((src) => renderSourceHtml(src, metric.unit, data))
            .join('');
      return `
        <div class="trace-metric">
          <div class="trace-head"><strong>${METRIC_LABEL[key]}</strong><b>${formatValue(metric.value, metric.unit)}</b></div>
          ${rows ? `<ul class="trace-list">${rows}</ul>` : ''}
          <div class="trace-formula">${metric.formula}</div>
        </div>
      `;
    })
    .join('');
  return `<div class="trace-card" aria-label="${DERIVED_LABEL[group]} 출처">${metricsHtml}</div>`;
}

function renderDerivedGridHtml({ final: f, derived }, openGroup, traceHtml) {
  const resistText = [
    f.plagueFixedDot ? '독 1고정' : `DoT ${f.dotResistPct}%`,
    f.cryoImmune ? '냉기면역' : null,
    f.silenceImmune ? '침묵면역' : null,
  ]
    .filter(Boolean)
    .join(' · ');
  const values = {
    crit: `${Math.round(f.critChance * 100)}% <span class="muted">×${f.critMultiplier.toFixed(1)}</span>`,
    overclock_dodge: `×${f.overclockMultiplier.toFixed(1)} <span class="muted">/ ${Math.round(f.dodgeChance * 100)}%</span>`,
    incoming_ratio: `${(derived.effectiveIncomingRatio * 100).toFixed(1)}%`,
    resist: `<span class="derived-tags">${resistText}</span>`,
  };

  const groups = Object.keys(DERIVED_LABEL);
  const boxes = groups.map((group) => {
    const isOpen = openGroup === group;
    return `
      <button type="button" class="derived-box ${isOpen ? 'is-open' : ''}" data-action="inspect-derived" data-derived="${group}" aria-expanded="${isOpen}">
        <span class="derived-label">${DERIVED_LABEL[group]}</span>
        <span class="derived-val">${values[group]}</span>
      </button>
    `;
  });
  // The open card spans the full width right under the pair of boxes it belongs to
  const openIndex = groups.indexOf(openGroup);
  if (openIndex !== -1) boxes.splice(openIndex < 2 ? 2 : 4, 0, traceHtml);
  return `<div class="derived-grid">${boxes.join('')}</div>`;
}

/* ---------- Loadout tab ---------- */

function renderGearBadgeHtml(gear, data) {
  const gdb = data.gearsById[gear.id];
  const rCls = getRarityBadgeClass(gdb?.rarity);
  const enh = getEnhanceLevel(gear);
  return `
    <span class="badge gear-badge ${rCls}">
      <span aria-hidden="true">${SLOT_META_BY_KEY[gdb?.slot]?.icon || icon('sword')}</span>
      <span class="rarity-name ${rCls}">${gdb?.name || gear.id}</span>
      <small>${getGearInfo(gear, data)}</small>
      ${enh > 0 ? `<b class="mono">+${enh}</b>` : ''}
      ${gear.fractured ? `<b class="c-red">${icon('fracture')} 균열</b>` : ''}
    </span>
  `;
}

function renderRingSealHtml(state, data, activeCurses) {
  if (!hasGear(state, 'ring_abyss_seal')) return '';
  const target = getSealedCurseTarget(state, data);
  if (!target) {
    return `<div class="gimmick-banner theme-tribunal" id="ui-ring-seal-info">${icon('acc')} <strong>심연의 인장 반지</strong>: 봉인 대상 활성 저주 없음 (활성 저주 수 <strong>${activeCurses}개</strong>)</div>`;
  }
  const gdb = data.gearsById[target.gear.id];
  const slotLabel = SLOT_META_BY_KEY[gdb?.slot]?.label || target.slotKey;
  return `<div class="gimmick-banner theme-tribunal" id="ui-ring-seal-info">${icon('acc')} <strong>심연의 인장 반지 봉인 대상</strong>: ${slotLabel} [${gdb?.name || target.gear.id}] ${target.engIndex + 1}번 슬롯 · <strong>${target.db.name}</strong> (페널티 무효 · 활성 저주 수 <strong>${activeCurses}개</strong> 유지)</div>`;
}

function renderLoadoutHtml(state, data, activeCurses) {
  const gearHtml = getAllEquippedGear(state)
    .map((gear) => renderGearBadgeHtml(gear, data))
    .join('');
  const skillHtml = state.equippedSkills
    .map((id) => {
      const skill = data.skillsById[id];
      const progress = getSkillMastery(state, skill);
      const level = progress ? ` · Lv.${progress.current.level}${progress.branch ? ' ' + progress.branch.name : ''}` : '';
      return `<span class="badge b-shield">${skill?.name || id}${level}</span>`;
    })
    .join('');
  const engravings = getAllEquippedEngravings(state).filter((e) => data.engravingsById[e.id]);
  const engHtml = engravings
    .map((eng) => {
      const db = describeEngraving(data,eng);
      const sealed = isActiveCurse(eng, data) && !isCursePenaltyActive(state, data, eng);
      return `
        <div class="eng-slot-card ${getEngravingStateClass(eng, data)}">
          <strong>${db.name}</strong> ${renderEngravingStateBadgeHtml(eng, db, { sealed })}
          <div class="muted">${db.optDesc}${eng.state === 'purified' ? ' (정화 · 수치 효과 50%)' : ''}</div>
          ${db.forbidden ? `<div class="muted">${db.curseDesc}</div>` : ''}
        </div>
      `;
    })
    .join('');

  return `
    ${renderRingSealHtml(state, data, activeCurses)}
    <section class="card">
      <div class="card-head"><span>${icon('sword')} 장착 장비</span></div>
      <div class="gear-badges">${gearHtml || '<span class="muted">장착한 장비가 없어.</span>'}</div>
    </section>
    <section class="card">
      <div class="card-head"><span>${icon('library')} 전투 술식</span></div>
      <div class="status-row">${skillHtml}</div>
    </section>
    <section class="card">
      <div class="card-head"><span>${icon('engrave')} 장착 각인 (${engravings.length}개)</span></div>
      ${engHtml ? `<div class="eng-grid">${engHtml}</div>` : '<div class="muted">장비에 전승된 각인이 없어. 공방에서 각인을 끼워 봐!</div>'}
    </section>
  `;
}

/* ---------- Screen ---------- */

export function renderStatsView(container, state, data) {
  const breakdown = getDetailedStatsBreakdown(state, data);
  const { final: f, derived } = breakdown;
  const expPct = Math.min(100, Math.round((state.exp / derived.nextLevelExp) * 100));
  const tab = state.statsTab === 'loadout' ? 'loadout' : 'numbers';

  let bodyHtml;
  if (tab === 'loadout') {
    bodyHtml = renderLoadoutHtml(state, data, f.activeCurses);
  } else {
    const { byStat, byDerived } = getStatInspectionData(state, data);
    const openRow = STAT_ROWS.find((row) => row.key === state.selectedStatKey);
    const openGroup = Object.hasOwn(DERIVED_LABEL, state.selectedDerivedKey) ? state.selectedDerivedKey : null;
    bodyHtml = `
      <section class="card stat-card">
        ${renderStatTableHtml(breakdown, openRow?.key, openRow ? renderStatTraceHtml(openRow, byStat[openRow.key]) : '')}
      </section>
      <section class="card stat-card">
        ${renderDerivedGridHtml(breakdown, openGroup, openGroup ? renderDerivedTraceHtml(openGroup, byDerived[openGroup], data) : '')}
      </section>
      <p class="muted stat-hint">능력치를 누르면 쓰이는 곳이, 아래 카드를 누르면 계산 출처가 열려~</p>
    `;
  }

  container.innerHTML = `
    <div class="one-screen stats-screen" data-tab="${tab}">
      <section class="card level-card">
        <div class="card-head">
          <span>${icon('mage')} 아카데미 수석 '젬쨩'</span>
          <span class="row-gap">
            ${state.endingCleared ? `<span class="badge b-overclock">${icon('victory')} 엔딩 클리어</span>` : ''}
            <span class="badge b-overclock mono">Lv.${state.lv}</span>
          </span>
        </div>
        <div class="level-exp">
          <span>EXP</span>
          <div class="bar-track"><div class="bar-fill fill-exp" style="width: ${expPct}%"></div></div>
          <span class="bar-val">${state.exp}/${derived.nextLevelExp} (${expPct}%)</span>
        </div>
      </section>
      <div class="sub-tabs" role="tablist">
        <button type="button" class="sub-tab-btn ${tab === 'numbers' ? 'active' : ''}" id="stats-tab-numbers" data-action="stats-tab" data-stats-tab="numbers">${icon('stats')} 능력치</button>
        <button type="button" class="sub-tab-btn ${tab === 'loadout' ? 'active' : ''}" id="stats-tab-loadout" data-action="stats-tab" data-stats-tab="loadout">${icon('armor')} 장착 세팅</button>
      </div>
      <div class="stats-body">${bodyHtml}</div>
    </div>
  `;

  container.querySelector?.('.trace-card')?.scrollIntoView?.({ block: 'nearest' });
}
