import { rarityClass, rarityTag } from './rarity.js';
export const signed = value => (value < 0 ? `−${Math.abs(value)}` : `+${value}`);

export function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, character => `&#${character.charCodeAt(0)};`);
}

export function renderKeepingScroll(root, html) {
  const scrollElements = () => [...(root.querySelectorAll?.('[data-scroll-key]') || [])];
  const positions = new Map(
    scrollElements().map(container => [
      container.dataset.scrollKey,
      [container.scrollLeft, container.scrollTop],
    ])
  );
  const scrollTop = root.scrollTop;
  root.innerHTML = html;
  if (scrollTop) {
    root.scrollTop = scrollTop;
  }
  for (const container of scrollElements()) {
    [container.scrollLeft, container.scrollTop] = positions.get(container.dataset.scrollKey) || [0, 0];
  }
}

export function itemRow({
  rarity,
  name,
  plus = '',
  pills = '',
  sub = '',
  extra = '',
  side = '',
  target = '',
  label = '',
  open = false,
  cls = '',
  id = '',
}) {
  const info = `
    <span class="item-title">${rarityTag(rarity)}<span>${name}</span>${plus ? `<b class="mono num-amber">${plus}</b>` : ''}${pills}</span>
    ${sub ? `<span class="item-sub">${sub}</span>` : ''}
    ${extra}`;
  return `
    <div class="item-row ${rarityClass(rarity)} ${cls} ${open ? 'is-open' : ''}" ${id ? `id="${id}"` : ''}>
      ${target ? `<button type="button" class="item-info" ${target} aria-expanded="${open}" ${label ? `aria-label="${label}"` : ''}>${info}</button>` : `<div class="item-info">${info}</div>`}
      ${side ? `<div class="item-side">${side}</div>` : ''}
    </div>`;
}

export function inspectPanel({ id = 'item-inspect', cls = '', title, body, actions = '' }) {
  return `
    <section class="card inspect-card ${cls}" id="${id}">
      <div class="row-between">
        <div class="item-title inspect-title">${title}</div>
        <button type="button" class="pill-btn" data-action="close-inspect" aria-label="상세 닫기">닫기</button>
      </div>
      <div class="inspect-body">${body}</div>
      ${actions ? `<div class="inspect-actions">${actions}</div>` : ''}
    </section>`;
}
export const pill = (label, tone = '') => `<span class="s-pill ${tone}">${label}</span>`;

export function facilityHeading(title, side = '') {
  return `
    <div class="section-head facility-bar">
      <button type="button" class="pill-btn" data-action="town-facility" data-facility="hub">← 도시</button>
      <b class="card-title">${title}</b>
      <span class="facility-side">${side}</span>
    </div>`;
}

export function subTabs(tabs, selected, { action, key, label = '' }) {
  return `
    <div class="seg-tabs" role="tablist" aria-label="${label}">
      ${tabs.map(([id, text, count]) => `<button type="button" class="seg-tab ${id === selected ? 'active' : ''}" role="tab" aria-selected="${id === selected}" data-action="${action}" data-${key}="${id}">${text}${count === undefined ? '' : `<span class="count mono">${count}</span>`}</button>`).join('')}
    </div>`;
}
