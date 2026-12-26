/**
 * Standalone reward popup / toast and level-up banner.
 * No game-state access: callers pass what was gained, this file only displays it.
 * Styles live in styles/main.css under "Reward Popup & Level-up"; rarity colours are in styles/components.css.
 *
 * - Cards and level-up overlays share one queue, so they never overlap.
 * - Toasts stack at the top and never block input.
 * - Every call returns a Promise that resolves once that popup has closed.
 */

import { icon } from './icons.js';

const REWARD_TYPES = {
  gold: { icon: icon('gold'), label: '골드', tone: 'gold' },
  shards: { icon: icon('shard'), label: '마력 파편', tone: 'curse' },
  catalysts: { icon: icon('catalyst'), label: '심연의 촉매', tone: 'teal' },
  exp: { icon: icon('sparkle'), label: '경험치', tone: 'emerald' },
  skillbook: { icon: icon('skillbook'), label: '스킬북' },
  gear: { icon: icon('sword'), label: '장비' },
  engraving: { icon: icon('engrave'), label: '각인' },
  relic: { label: '미감정 유물' }, // Shown as a "?" tile tinted by its pre-rolled rarity
  item: { icon: icon('potion'), label: '소모품' },
};

const RARITIES = {
  common: '일반',
  uncommon: '고급',
  rare: '희귀',
  epic: '영웅',
  legendary: '전설',
  mythic: '신화',
};

const SOURCES = {
  combat: { icon: icon('sword'), title: '전투 승리!' },
  event: { icon: icon('sparkle'), title: '이벤트 보상' },
  appraisal: { icon: icon('appraiser'), title: '감정 완료' },
  chest: { icon: icon('gift'), title: '상자 개봉' },
  codex: { icon: icon('codex'), title: '도감 보상' },
};

const STAT_LABELS = {
  hp: 'HP',
  maxHp: 'HP',
  mp: 'MP',
  maxMp: 'MP',
  atk: '출력',
  calc: '연산',
  def: '내구',
  agi: '민첩',
  ap: 'AP',
  crit: '치명타율',
  dodge: '회피율',
};

const LEVEL_UP_LINES = [
  '후훗, 천재가 한 단계 더 천재가 됐네♡',
  '봤지? 이게 바로 젬쨩님의 성장 속도야!',
  '이 정도 레벨업은 당연한 결과거든?',
];

const TOAST_MS = 2600;
const MAX_TOASTS = 3;
const CLOSE_MS = 180;
// Ignores taps right after opening, so mashing the attack button cannot skip the popup.
const TAP_GUARD_MS = 350;

const queue = [];
let isShowing = false;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/** An element that starts with an icon. The text is added as a text node, never as markup. */
function iconEl(tag, className, svg, text = '') {
  const node = el(tag, className);
  node.innerHTML = svg;
  if (text) node.append(` ${text}`);
  return node;
}

function rarityKey(rarity) {
  if (Object.hasOwn(RARITIES, rarity)) return rarity;
  return Object.keys(RARITIES).find((key) => RARITIES[key] === rarity) || null;
}

function formatDelta(value) {
  return typeof value === 'number' && value >= 0 ? `+${value.toLocaleString()}` : String(value);
}

function visibleItems(items) {
  return items.filter((item) => item && (item.amount === undefined || item.amount > 0));
}

function buildRewardRow(item) {
  const type = REWARD_TYPES[item.type] || REWARD_TYPES.item;
  const rarity = rarityKey(item.rarity);
  const row = el('li', `reward-row${rarity ? ` rarity-${rarity}` : ''}`);
  if (type.tone) row.classList.add(`tone-${type.tone}`);

  const ico = type.icon ? iconEl('span', 'reward-ico', type.icon) : el('span', 'reward-ico is-relic', '?');
  ico.setAttribute('aria-hidden', 'true');

  const text = el('div', 'reward-text');
  const name = el('span', 'reward-name', item.name || type.label);
  if (rarity) name.appendChild(el('span', `badge rarity-${rarity}`, RARITIES[rarity]));
  text.appendChild(name);
  const sub = [item.name && type.label, item.desc].filter(Boolean);
  if (sub.length) text.appendChild(el('span', 'reward-sub', sub.join(' · ')));

  row.append(ico, text);
  if (item.amount !== undefined) {
    const isNamed = Boolean(item.name);
    const amount = isNamed ? `×${item.amount}` : formatDelta(item.amount);
    row.appendChild(el('span', 'reward-amount', amount));
  }
  return row;
}

function buildRewardList(items) {
  const list = el('ul', 'reward-list');
  items.forEach((item, i) => {
    const row = buildRewardRow(item);
    row.style.setProperty('--i', i);
    list.appendChild(row);
  });
  return list;
}

function showNext() {
  if (isShowing || queue.length === 0) return;
  isShowing = true;
  const { buildPanel, label, className, duration, resolve } = queue.shift();

  const previousFocus = document.activeElement;
  const openedAt = performance.now();
  const bg = el('div', `fx-bg ${className}`);
  bg.setAttribute('role', 'dialog');
  bg.setAttribute('aria-modal', 'true');
  bg.setAttribute('aria-label', label);

  const panel = buildPanel();
  const button = el('button', 'btn btn-gold fx-ok', '확인');
  button.type = 'button';
  panel.appendChild(button);
  bg.appendChild(panel);

  let isClosed = false;
  let timer = null;

  function close() {
    if (isClosed) return;
    isClosed = true;
    clearTimeout(timer);
    document.removeEventListener('keydown', onKeydown, true);
    bg.classList.add('is-closing');
    setTimeout(() => {
      bg.remove();
      if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
      isShowing = false;
      resolve();
      showNext();
    }, CLOSE_MS);
  }

  function requestClose() {
    if (performance.now() - openedAt >= TAP_GUARD_MS) close();
  }

  // Keeps keyboard input away from the game underneath while the popup is open.
  function onKeydown(event) {
    event.stopPropagation();
    if (['Escape', 'Enter', ' '].includes(event.key)) {
      event.preventDefault();
      if (!event.repeat) requestClose();
    } else if (event.key === 'Tab') {
      event.preventDefault();
    }
  }

  bg.addEventListener('click', requestClose);
  document.addEventListener('keydown', onKeydown, true);
  document.body.appendChild(bg);
  button.focus({ preventScroll: true });
  if (duration > 0) timer = setTimeout(close, duration);
}

function enqueue(entry) {
  return new Promise((resolve) => {
    queue.push({ ...entry, resolve });
    showNext();
  });
}

function showToast(title, svg, items, duration) {
  let stack = document.getElementById('reward-toasts');
  if (!stack) {
    stack = el('div', 'toast-stack');
    stack.id = 'reward-toasts';
    stack.setAttribute('role', 'status');
    document.body.appendChild(stack);
  }
  while (stack.children.length >= MAX_TOASTS) stack.firstElementChild.remove();

  const toast = el('div', 'reward-toast');
  toast.appendChild(iconEl('div', 'toast-title', svg, title));
  toast.appendChild(buildRewardList(items));
  stack.appendChild(toast);

  return new Promise((resolve) => {
    setTimeout(() => {
      toast.classList.add('is-closing');
      setTimeout(() => {
        toast.remove();
        resolve();
      }, CLOSE_MS);
    }, duration);
  });
}

/**
 * Shows what the player just obtained.
 *
 * @param {object} options
 * @param {'combat'|'event'|'appraisal'|'chest'|'codex'} [options.source] Picks the default title and icon.
 * @param {string} [options.title] Overrides the default title.
 * @param {Array<{type: string, amount?: number, name?: string, rarity?: string, desc?: string}>} options.items
 *   type: gold | shards | catalysts | exp | skillbook | gear | engraving | relic | item
 *   rarity: common | uncommon | rare | epic | legendary | mythic (or the Korean label)
 *   Entries whose amount is 0 or less are skipped. If nothing is left, no popup appears.
 * @param {string} [options.gemLine] Optional Gem-chan line under the list.
 * @param {'card'|'toast'} [options.mode] card = centered, waits for a tap. toast = small, auto-hides.
 * @param {number} [options.duration] Auto-close in ms. Cards default to 0 (wait for a tap).
 * @returns {Promise<void>} Resolves when the popup has closed.
 */
export function showRewardPopup({
  source = 'event',
  title,
  items = [],
  gemLine,
  mode = 'card',
  duration,
} = {}) {
  const shown = visibleItems(items);
  if (shown.length === 0) return Promise.resolve();

  const src = SOURCES[source] || SOURCES.event;
  const heading = title || src.title;
  if (mode === 'toast') return showToast(heading, src.icon, shown, duration ?? TOAST_MS);

  return enqueue({
    label: heading,
    className: 'fx-reward',
    duration: duration ?? 0,
    buildPanel() {
      const panel = el('div', 'reward-panel');
      panel.appendChild(iconEl('h2', 'reward-title', src.icon, heading));
      panel.appendChild(buildRewardList(shown));
      if (gemLine) panel.appendChild(el('p', 'fx-gem-line', gemLine));
      return panel;
    },
  });
}

/**
 * Shows the level-up celebration overlay.
 *
 * @param {object} options
 * @param {number} options.toLv New level.
 * @param {number} [options.fromLv] Previous level. Defaults to toLv - 1.
 * @param {Object<string, number|string|{from: number, to: number}>} [options.stats]
 *   Gains by stat, e.g. { hp: 7, atk: 2 }, or { hp: { from: 80, to: 87 } } to show both values.
 *   Unknown keys are displayed as written, so Korean stat names also work. Zero gains are skipped.
 * @param {string[]} [options.newSkills] Names of library skills that just became available.
 * @param {string} [options.gemLine] Gem-chan line. A random default is used when omitted.
 * @param {number} [options.duration] Auto-close in ms. Defaults to 0 (wait for a tap).
 * @returns {Promise<void>} Resolves when the overlay has closed.
 */
export function showLevelUpBanner({
  toLv,
  fromLv = toLv - 1,
  stats = {},
  newSkills = [],
  gemLine,
  duration = 0,
} = {}) {
  return enqueue({
    label: `레벨 업! Lv.${toLv}`,
    className: 'fx-levelup',
    duration,
    buildPanel() {
      const panel = el('div', 'levelup-panel');

      const burst = el('div', 'levelup-burst');
      burst.setAttribute('aria-hidden', 'true');
      for (let i = 0; i < 12; i += 1) {
        const spark = el('i', 'levelup-spark', '✦');
        spark.style.setProperty('--i', i);
        burst.appendChild(spark);
      }
      panel.appendChild(burst);

      panel.appendChild(el('h2', 'levelup-title', 'LEVEL UP!'));
      const lv = el('p', 'levelup-lv');
      lv.append(el('span', 'levelup-from', `Lv.${fromLv}`), ' → ', el('strong', '', `Lv.${toLv}`));
      panel.appendChild(lv);

      const grid = el('ul', 'levelup-stats');
      for (const [key, value] of Object.entries(stats)) {
        const isRange = value !== null && typeof value === 'object';
        const delta = isRange ? value.to - value.from : value;
        if (!delta) continue;
        const cell = el('li', 'levelup-stat');
        cell.style.setProperty('--i', grid.children.length);
        cell.appendChild(el('span', 'levelup-stat-name', STAT_LABELS[key] || key));
        cell.appendChild(el('span', 'levelup-stat-gain', formatDelta(delta)));
        if (isRange) cell.appendChild(el('span', 'levelup-stat-range', `${value.from} → ${value.to}`));
        grid.appendChild(cell);
      }
      if (grid.children.length) panel.appendChild(grid);

      if (newSkills.length) {
        const skills = el('div', 'levelup-skills');
        skills.appendChild(iconEl('strong', '', icon('library'), '도서관에서 새 마법 해독 가능'));
        skills.appendChild(el('span', '', newSkills.join(', ')));
        panel.appendChild(skills);
      }

      const line = gemLine || LEVEL_UP_LINES[Math.floor(Math.random() * LEVEL_UP_LINES.length)];
      panel.appendChild(el('p', 'fx-gem-line', line));
      return panel;
    },
  });
}
