import { icon } from '../../ui/icons.js';
import { RARITIES } from './rarity.js';

const REWARD_TYPES = {
  gold: {
    icon: icon('gold'),
    label: '골드',
    tone: 'amber',
  },
  shards: {
    icon: icon('shard'),
    label: '마력 파편',
    tone: 'cyan',
  },
  catalysts: {
    icon: icon('catalyst'),
    label: '심연의 촉매',
    tone: 'violet',
  },
  exp: {
    icon: icon('sparkle'),
    label: '경험치',
    tone: 'emerald',
  },
  skillbook: {
    icon: icon('skillbook'),
    label: '스킬북',
  },
  gear: {
    icon: icon('sword'),
    label: '장비',
  },
  engraving: {
    icon: icon('engrave'),
    label: '각인',
  },
  relic: {
    label: '미감정 유물',
  },
  item: {
    icon: icon('potion'),
    label: '소모품',
  },
};

const GRADE_LABELS = {
  common: '일반',
  uncommon: '고급',
  rare: '희귀',
  epic: '영웅',
  legendary: '전설',
  mythic: '신화',
};

const REWARD_SOURCES = {
  combat: {
    icon: icon('sword'),
    title: '전투 승리!',
  },
  event: {
    icon: icon('sparkle'),
    title: '이벤트 보상',
  },
  appraisal: {
    icon: icon('appraiser'),
    title: '감정 완료',
  },
  chest: {
    icon: icon('gift'),
    title: '상자 개봉',
  },
  codex: {
    icon: icon('codex'),
    title: '도감 보상',
  },
};

const LEVEL_STATS = {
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

const LEVEL_LINES = [
  '후훗, 천재가 한 단계 더 천재가 됐네♡',
  '봤지? 이게 바로 젬쨩님의 성장 속도야!',
  '이 정도 레벨업은 당연한 결과거든?',
];

const TOAST_DURATION = 2600;

const TOAST_LIMIT = 3;

const TOAST_EXIT_MS = 180;

const DISMISS_DELAY_MS = 350;
const popupQueue = [];
let showingPopup = false;

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) {
    node.className = className;
  }
  if (text !== undefined) {
    node.textContent = text;
  }
  return node;
}

function withIcon(tag, className, markup, text = '') {
  const node = element(tag, className);
  node.innerHTML = markup;
  if (text) {
    node.append(` ${text}`);
  }
  return node;
}

function rewardRarity(rarity) {
  return Object.hasOwn(GRADE_LABELS, rarity)
    ? GRADE_LABELS[rarity]
    : Object.hasOwn(RARITIES, rarity)
      ? rarity
      : null;
}

function rewardAmount(amount) {
  return typeof amount === 'number' && amount >= 0 ? `+${amount.toLocaleString()}` : String(amount);
}

function visibleRewards(items) {
  return items.filter(item => item && (item.amount === undefined || item.amount > 0));
}

function rewardRow(reward) {
  const meta = REWARD_TYPES[reward.type] || REWARD_TYPES.item;
  const rarity = rewardRarity(reward.rarity);
  const row = element('li', `reward-row${rarity ? ` ${RARITIES[rarity].cls}` : ''}`);
  if (meta.tone && !rarity) {
    row.classList.add(`tone-${meta.tone}`);
  }
  const iconElement = meta.icon
    ? withIcon('span', 'reward-ico', meta.icon)
    : element('span', 'reward-ico is-relic', '?');
  iconElement.setAttribute('aria-hidden', 'true');
  const text = element('div', 'reward-text');
  const label = element('span', 'reward-name', reward.name || meta.label);
  if (rarity) {
    label.prepend(element('span', `r-tag ${RARITIES[rarity].key}`, rarity), ' ');
  }
  text.appendChild(label);
  const subtext = [reward.name && meta.label, reward.desc].filter(Boolean);
  if (subtext.length) {
    text.appendChild(element('span', 'reward-sub', subtext.join(' · ')));
  }
  row.append(iconElement, text);
  if (reward.amount !== undefined) {
    const amount = !!reward.name ? `×${reward.amount}` : rewardAmount(reward.amount);
    row.appendChild(element('span', 'reward-amount', amount));
  }
  return row;
}

function rewardList(items) {
  const list = element('ul', 'reward-list');
  items.forEach((item, index) => {
    const row = rewardRow(item);
    row.style.setProperty('--i', index);
    list.appendChild(row);
  });
  return list;
}

function nextPopup() {
  if (showingPopup || popupQueue.length === 0) {
    return;
  }
  showingPopup = true;
  const { buildPanel, label, className, duration, resolve } = popupQueue.shift();
  const previousFocus = document.activeElement;
  const openedAt = performance.now();
  const overlay = element('div', `fx-bg ${className}`);
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-label', label);
  const panel = buildPanel();
  const confirmButton = element('button', 'cta-btn fx-ok', '확인');
  confirmButton.type = 'button';
  panel.appendChild(confirmButton);
  overlay.appendChild(panel);
  let closing = false;
  let timer = null;

  function close() {
    if (!closing) {
      closing = true;
      clearTimeout(timer);
      document.removeEventListener('keydown', onKeyDown, true);
      overlay.classList.add('is-closing');
      setTimeout(() => {
        overlay.remove();
        if (previousFocus?.isConnected) {
          previousFocus.focus({
            preventScroll: true,
          });
        }
        showingPopup = false;
        resolve();
        nextPopup();
      }, TOAST_EXIT_MS);
    }
  }

  function tryClose() {
    if (performance.now() - openedAt >= DISMISS_DELAY_MS) {
      close();
    }
  }

  function onKeyDown(event) {
    event.stopPropagation();
    if (['Escape', 'Enter', ' '].includes(event.key)) {
      event.preventDefault();
      if (!event.repeat) {
        tryClose();
      }
    } else if (event.key === 'Tab') {
      event.preventDefault();
    }
  }
  overlay.addEventListener('click', tryClose);
  document.addEventListener('keydown', onKeyDown, true);
  document.body.appendChild(overlay);
  confirmButton.focus({
    preventScroll: true,
  });
  if (duration > 0) {
    timer = setTimeout(close, duration);
  }
}

function enqueuePopup(options) {
  return new Promise(resolve => {
    popupQueue.push({
      ...options,
      resolve,
    });
    nextPopup();
  });
}

function showToast(title, iconMarkup, items, duration) {
  let stack = document.getElementById('reward-toasts');
  if (!stack) {
    stack = element('div', 'toast-stack');
    stack.id = 'reward-toasts';
    stack.setAttribute('role', 'status');
    document.body.appendChild(stack);
  }
  while (stack.children.length >= TOAST_LIMIT) {
    stack.firstElementChild.remove();
  }
  const toast = element('div', 'reward-toast');
  toast.appendChild(withIcon('div', 'toast-title', iconMarkup, title));
  toast.appendChild(rewardList(items));
  stack.appendChild(toast);
  return new Promise(resolve => {
    setTimeout(() => {
      toast.classList.add('is-closing');
      setTimeout(() => {
        toast.remove();
        resolve();
      }, TOAST_EXIT_MS);
    }, duration);
  });
}

export function showRewards({ source = 'event', title, items = [], gemLine, mode = 'card', duration } = {}) {
  const rewards = visibleRewards(items);
  if (rewards.length === 0) {
    return Promise.resolve();
  }
  const meta = REWARD_SOURCES[source] || REWARD_SOURCES.event;
  const heading = title || meta.title;
  return mode === 'toast'
    ? showToast(heading, meta.icon, rewards, duration ?? TOAST_DURATION)
    : enqueuePopup({
        label: heading,
        className: 'fx-reward',
        duration: duration ?? 0,
        buildPanel() {
          const panel = element('div', 'reward-panel');
          panel.appendChild(withIcon('h2', 'reward-title', meta.icon, heading));
          panel.appendChild(rewardList(rewards));
          if (gemLine) {
            panel.appendChild(element('p', 'fx-gem-line', gemLine));
          }
          return panel;
        },
      });
}

export function showLevelUp({
  name = '',
  toLv,
  fromLv = toLv - 1,
  stats = {},
  newSkills = [],
  gemLine,
  duration = 0,
} = {}) {
  return enqueuePopup({
    label: `${name} 레벨 업! Lv.${toLv}`.trim(),
    className: 'fx-levelup',
    duration,
    buildPanel() {
      const panel = element('div', 'levelup-panel');
      panel.appendChild(element('h2', 'levelup-title', name ? `${name} 레벨 업` : '레벨 업'));
      const levels = element('p', 'levelup-lv');
      levels.append(
        element('span', 'levelup-from', `Lv.${fromLv}`),
        ' → ',
        element('strong', '', `Lv.${toLv}`)
      );
      panel.appendChild(levels);
      const statList = element('ul', 'levelup-stats');
      for (const [key, value] of Object.entries(stats)) {
        const hasRange = value !== null && typeof value === 'object';
        const gain = hasRange ? value.to - value.from : value;
        if (!gain) {
          continue;
        }
        const row = element('li', 'levelup-stat');
        row.style.setProperty('--i', statList.children.length);
        row.appendChild(element('span', 'levelup-stat-name', LEVEL_STATS[key] || key));
        row.appendChild(element('span', 'levelup-stat-gain', rewardAmount(gain)));
        if (hasRange) {
          row.appendChild(element('span', 'levelup-stat-range', `${value.from} → ${value.to}`));
        }
        statList.appendChild(row);
      }
      if (statList.children.length) {
        panel.appendChild(statList);
      }
      if (newSkills.length) {
        const skills = element('div', 'levelup-skills');
        skills.appendChild(withIcon('strong', '', icon('library'), '도서관에서 새 마법 해독 가능'));
        skills.appendChild(element('span', '', newSkills.join(', ')));
        panel.appendChild(skills);
      }
      const line = gemLine || LEVEL_LINES[Math.floor(Math.random() * LEVEL_LINES.length)];
      panel.appendChild(element('p', 'fx-gem-line', line));
      return panel;
    },
  });
}
