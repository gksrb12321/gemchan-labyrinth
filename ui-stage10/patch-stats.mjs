import { readFileSync } from 'node:fs';

// These renderers run inside the original single-file module. C returns the
// selected hero's effective stats, cl projects a slot change, and Nu breaks
// down an item's contribution with that slot empty as the baseline.
function gearDelta({stats}, {format = Ih} = {}) {
  const rows = stats.filter(row => row.total !== 0).map(({label, total}) =>
    `<span class="${total > 0 ? 'delta-up' : 'delta-down'}">${label} ${format(total)}</span>`);
  return `<span class="delta-line">${rows.join('') || '<span class="delta-none">기본 능력치 동일</span>'}</span>`;
}

function gearOutcomes(before, after, worn) {
  // Use final values, including engravings, the active hero's passives, speed
  // rounding and caps. No separate extrapolation of the gain from AGI or CALC.
  const rows = [
    ['critChance', '치명타율', 'calc', Ul],
    ['spd', '속도', 'agi', String],
    ['dodgeChance', '회피율', 'agi', Ul]
  ].filter(([key, , stat]) => after[key] != null &&
    (before[stat] !== after[stat] || before[key] !== after[key]));
  if (!rows.length) return '';
  const relations = [];
  if (before.calc !== after.calc) relations.push('연산 → 치명타율');
  if (before.agi !== after.agi) relations.push('민첩 → 속도·회피율');
  return `<section class="gear-outcomes">
    <div class="gear-result-heading"><b>전투 수치</b><span>${worn ? '해제 시 → 착용 중' : '현재 → 장착 후'}</span></div>
    ${rows.map(([key, label, , format]) => {
      const oldValue = format(before[key]), newValue = format(after[key]);
      return `<div class="gear-outcome"><span>${label}</span><span class="mono">${oldValue === newValue
        ? `${oldValue} 유지`
        : `${oldValue} → <b>${newValue}</b>`}</span></div>`;
    }).join('')}
    <small>${[...relations, '각인·패시브 반영'].join(' / ')}</small>
  </section>`;
}

function gearDetail(state, data, item, definition, slot) {
  const hero = ye(state);
  const worn = hero.equipped[slot.eqKey] === item.uid;
  const {stats, empty, equipped} = Nu(hero, data, slot.eqKey, item, definition);
  const affixes = Hr(item, data);
  const direct = stats.map(({label, total, text, parts}) =>
    `<div class="inspect-stat">
      <span>${label}</span><strong class="mono ${total < 0 ? 'is-minus' : ''}">${text}</strong>
      ${parts.length ? `<small>${parts.join(' · ')}</small>` : ''}
    </div>`).join('');
  return `${direct ? `<div class="inspect-label">장비 효과 · 빈 슬롯 기준</div><div class="inspect-stats">${direct}</div>`
    : '<div class="muted">기본 능력치 변화 없음</div>'}
    ${gearOutcomes(worn ? empty : C(hero, data), equipped, worn)}
    ${affixes.length ? `<details class="gear-affixes">
      <summary>수식어별 효과</summary>
      ${affixes.map(a => `<div>${tn(a, data)} · ${Do(a, data)}</div>`).join('')}
      <small>같은 수식어는 장착 장비 중 최고 단계만 적용돼. 적용된 값은 위 장비 효과에 포함돼.</small>
    </details>` : ''}`;
}

export function patchStats(html) {
  function replace(start, replacement, until) {
    const anchor = str => {
      const at = html.indexOf(str);
      if (at < 0 || at !== html.lastIndexOf(str)) throw Error('Unexpected Stage 10 gear template: ' + str);
      return at;
    };
    const from = anchor(start), to = until ? anchor(until) : from + start.length;
    if (to <= from) throw Error('Unexpected Stage 10 gear template order');
    html = html.slice(0, from) + replacement + html.slice(to);
  }
  const css = readFileSync(new URL('./stats.css', import.meta.url), 'utf8');
  replace('</head>', '<style>\n' + css + '\n</style>\n</head>');
  // Only primary stats belong in the compact inventory row and summary.
  replace(',Ph=Object.freeze([', ';', 'function cl(e,n,t,o)');
  replace('var us=e=>', gearOutcomes.toString() + '\n', 'function Nu(e,n,t,o,r)');
  replace('rates:qu(n,s,i)', 'empty:s,equipped:i');
  replace('return r.spd!==void 0&&s.push(', 'return {stats:s}}', 'var Ih=e=>');
  replace('function ps(', 'const ps=' + gearDelta.toString() + ';', 'function fl(e,n,t)');
  replace('i?"이 장비로 오르는 능력치":`지금 낀 ${a?ms(a.db.name):"빈 슬롯"}에서 바꾸면`',
    'i?"장비 효과 · 빈 슬롯 기준":a?`${ms(a.db.name)}에서 교체 시`:"빈 슬롯에 장착 시"');
  replace('{format:ve,withRates:!0}', '{format:ve}');
  replace('t.uid),{withRates:!0}', 't.uid)');
  replace('${Hr(t,n).map(c=>`<div class="inspect-passive">', '', '${o.passive?`<div class="inspect-passive">');
  replace('function Th(', 'const Th=' + gearDetail.toString() + ';', 'function Oh(e,n,t,o)');
  // Keep fractional percentages consistent between the bag and character page.
  replace('Ul=e=>`${Number((e*100).toFixed(1))}%`', 'Ul=e=>`${Number((e*100).toFixed(2))}%`');
  replace('${Math.round(e.critChance*100)}%', '${Ul(e.critChance)}');
  replace('${Math.round(e.dodgeChance*100)}%', '${Ul(e.dodgeChance)}');
  replace('agi:l("agi","회피율")', 'agi:l("agi","속도·회피율")');
  replace('c.agi.impacts.push(', 'c.agi.impacts.push(d(`민첩 ${i.agi} → 기본 속도 ${i.spd}`),');
  return html;
}
