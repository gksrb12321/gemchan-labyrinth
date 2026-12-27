/** Shared head of every city facility: the way back to the city, the name, and the facility's own tabs. */

/** `side` is one short button or count at the right edge. */
export function renderFacilityBarHtml(title, side = '') {
  return `
    <div class="section-head facility-bar">
      <button type="button" class="pill-btn" data-action="town-facility" data-facility="hub">← 도시</button>
      <b class="card-title">${title}</b>
      <span class="facility-side">${side}</span>
    </div>`;
}

/** Segmented tabs. `tabs` is [value, label, count]; the value goes to the button as `data-<key>`. */
export function renderSegTabsHtml(tabs, active, { action, key, label = '' }) {
  return `
    <div class="seg-tabs" role="tablist" aria-label="${label}">
      ${tabs.map(([value, text, count]) => `<button type="button" class="seg-tab ${value === active ? 'active' : ''}" role="tab" aria-selected="${value === active}" data-action="${action}" data-${key}="${value}">${text}${count === undefined ? '' : `<span class="count mono">${count}</span>`}</button>`).join('')}
    </div>`;
}
