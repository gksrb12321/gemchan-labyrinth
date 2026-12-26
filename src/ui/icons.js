/**
 * Arcane-terminal icon set: one stroke path per icon on a 24x24 grid.
 * Colour comes from the surrounding text (`currentColor`), so an icon takes its button, badge or rarity colour.
 * Size and alignment come from `.ui-ico` in styles/polish.css. The 1em attributes keep it small without that CSS.
 *
 *   `${icon('lock')} 잠금`                         in a template string that goes into innerHTML
 *   <span class="nav-ico" data-icon="bag"></span>   in static HTML, filled by mountIcons()
 *
 * The result is markup: never put it into textContent, title="" or aria-label="".
 */

const PATHS = Object.freeze({
  // Currency
  gold: 'M12 2.5l8.2 4.75v9.5L12 21.5l-8.2-4.75v-9.5zM12 8l3.2 4-3.2 4-3.2-4z',
  shard: 'M12 2l5.5 7L12 22 6.5 9zM6.5 9l5.5 2.5L17.5 9M12 11.5V22',
  catalyst: 'M12 2l10 10-10 10L2 12zM7 7l3 3M17 7l-3 3M7 17l3-3M17 17l-3-3M12 12h.01',

  // Bottom navigation
  dungeon: 'M3 3h6.5v6.5H3zM14.5 3H21v6.5h-6.5zM17.75 13.5L22 17.75 17.75 22l-4.25-4.25zM9.5 6.25h5M17.75 9.5v4M13.5 17.75H6.25V9.5',
  bag: 'M5.5 11a6.5 6.5 0 0 1 13 0v8.5a2 2 0 0 1-2 2h-9a2 2 0 0 1-2-2zM9.5 5V3.5a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1V5M9 10.5h6M9 21.5V16h6v5.5',
  stats: 'M12 2.5l9.5 6.9-3.6 11.1H6.1L2.5 9.4zM12 6.5l5 4-2.7 4.5-5.3 1.5-2.5-5z',
  town: 'M4 21V5.5h3.2V8h3.2V5.5h3.2V8h3.2V5.5H20V21M2.5 21h19M9 21v-4.5a3 3 0 0 1 6 0V21M12 5.5V2.5',
  system: 'M12 5.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 1 0 0-13M12 9.6a2.4 2.4 0 1 0 0 4.8 2.4 2.4 0 1 0 0-4.8M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M5.3 18.7l2.1-2.1M16.6 7.4l2.1-2.1',

  // Gear slots and gear state
  weapon: 'M17 2.5L21.5 7 17 11.5 12.5 7zM14.7 9.3L3 21M11.5 3.5L9 7l3 5 5 3 3.5-2.5',
  armor: 'M8.5 2.5L3 5.5l1.7 5.3 2.6-.9L4.8 21.5h14.4L16.7 9.9l2.6.9L21 5.5l-5.5-3a3.5 3.5 0 0 1-7 0zM12 6v15.5M8.5 14.5h7',
  acc: 'M12 8.7a6.4 6.4 0 1 0 0 12.8 6.4 6.4 0 1 0 0-12.8M9 2h6l2 2.7-5 4-5-4z',
  lock: 'M5 11h14v10H5zM8 11V7a4 4 0 0 1 8 0v4M12 15v2.5',
  unlock: 'M5 11h14v10H5zM8 11V6.5a4 4 0 0 1 7.8-1.3M12 15v2.5',
  fracture: 'M10.5 3L4 6.8v10.4l5.5 3.3M14.5 3.7L20 6.8v10.4L13 21.3M13 2.5l-3 6.5 4.5 3-4 3.5 1.5 6',

  // Town facilities
  inn: 'M3 9.5V21M3 17.5h18M21 21v-3.5a3.5 3.5 0 0 0-3.5-3.5H3M15 2a4.8 4.8 0 1 0 6.5 6.3A5 5 0 0 1 15 2z',
  shop: 'M9 2.5h6M10.3 2.5v6.3L4.6 18.5a2 2 0 0 0 1.7 3h11.4a2 2 0 0 0 1.7-3L13.7 8.8V2.5M7.3 14h9.4M10.5 17.8h.01M14 17.5h.01',
  library: 'M12 6.5C10 4.8 6.5 4.2 2.5 4.5v14c4-.3 7.5.3 9.5 2 2-1.7 5.5-2.3 9.5-2v-14c-4-.3-7.5.3-9.5 2zM12 6.5v14M17 8.7l1.6 2.3-1.6 2.3-1.6-2.3zM5.7 9.3l3 .5M5.7 13l3 .5',
  workshop: 'M7 9h14.5c-.4 3-2.7 4.6-6.3 4.8v3l2.8 4.7H8l2.8-4.7v-3C6 13.6 3 12.6 2.5 9.8H7zM14 2.5v3M10 3.5l1 2.3M18 3.5l-1 2.3',
  appraiser: 'M10.2 2.7a7.5 7.5 0 1 0 0 15 7.5 7.5 0 1 0 0-15M15.6 15.6l5.9 5.9M10.2 6.8l2.8 3.4-2.8 3.4-2.8-3.4z',
  codex: 'M5 4.5A2.5 2.5 0 0 1 7.5 2H19v20H7.5A2.5 2.5 0 0 1 5 19.5zM5 19.5A2.5 2.5 0 0 1 7.5 17H19M10.5 2v8l2.5-2.2 2.5 2.2V2',

  // Combat
  sword: 'M21 3l-1.2 4.7L9.4 18 6 14.6 16.3 4.2zM4 13l7 7M7.3 16.7L3 21',
  shield: 'M12 2.5l8 3v6c0 5-3.2 8.3-8 10-4.8-1.7-8-5-8-10v-6zM12 7.8l3 3.7-3 3.7-3-3.7z',
  spark: 'M13.5 2L5 13.5h6L9.8 22 19 10h-6.5z',
  crit: 'M12 5a7 7 0 1 0 0 14 7 7 0 1 0 0-14M12 2v5.5M12 16.5V22M2 12h5.5M16.5 12H22M12 12h.01',
  poison: 'M12 2c-2.4 3.2-8 5-8 10.2 0 2.4 1.2 4 3 5V20a1.5 1.5 0 0 0 1.5 1.5h7A1.5 1.5 0 0 0 17 20v-2.8c1.8-1 3-2.6 3-5C20 7 14.4 5.2 12 2zM9 10.7a1.4 1.4 0 1 0 0 2.8 1.4 1.4 0 1 0 0-2.8M15 10.7a1.4 1.4 0 1 0 0 2.8 1.4 1.4 0 1 0 0-2.8M10.4 21.5v-2.8M13.6 21.5v-2.8',
  burn: 'M12 22c4.2 0 7-2.8 7-6.8 0-4.7-3.7-6.4-4.7-12.2-2.6 1.5-4 4-3.8 7-1.3-.6-2-1.7-2.1-3.2C6.3 9 5 11.8 5 15.2 5 19.2 7.8 22 12 22zM12 22c1.9 0 3-1.2 3-2.9 0-1.9-1.6-2.7-3-4.6-1.4 1.9-3 2.7-3 4.6C9 20.8 10.1 22 12 22z',
  chill: 'M12 2v20M3.3 7l17.4 10M20.7 7L3.3 17M9.2 3.8L12 6.5l2.8-2.7M9.2 20.2l2.8-2.7 2.8 2.7M3.5 10.3l3.8-1.1-1-3.8M20.5 13.7l-3.8 1.1 1 3.8M20.5 10.3l-3.8-1.1 1-3.8M3.5 13.7l3.8 1.1-1 3.8',
  potion: 'M9 2.5h6M10.3 2.5v5.3a7 7 0 1 0 3.4 0V2.5M5.2 14c2.2-1.6 4.6 1.4 6.8 0s4.6-1.6 6.8 0',
  turn: 'M4 5l7 7-7 7M11.5 5l7 7-7 7M21.5 5v14',
  flee: 'M11 3H4.5v18H11M9.5 12H21M16.5 7.5L21 12l-4.5 4.5',

  // Combat: results, defences, field rules
  heart: 'M12 20.5C6 16.6 2.5 13 2.5 8.9A5 5 0 0 1 12 7a5 5 0 0 1 9.5 1.9c0 4.1-3.5 7.7-9.5 11.6z',
  hit: 'M12 2.5l2.2 5 5-2.3-2 5.1 4.8 1.9-4.9 2.2 1.9 5.2-4.9-2.2L12 21.8l-2.1-4.4-5 2.2 1.9-5.2L2 12.2l4.8-1.9-2-5.1 5 2.3z',
  dodge: 'M3 9h10.5a3 3 0 1 0-2.8-4M3 13h15.5a2.75 2.75 0 1 1-2.6 3.7M3 17h8a2.25 2.25 0 1 1-2.1 3',
  victory: 'M7 3h10v6.5a5 5 0 0 1-10 0zM7 5.5H3.5c0 3 1.3 4.8 3.9 5.2M17 5.5h3.5c0 3-1.3 4.8-3.9 5.2M12 14.5V21M8 21h8',
  warn: 'M12 3.5L22 20.5H2zM12 10v4.5M12 17.5h.01',
  silence: 'M6 16.5V11a6 6 0 0 1 9.3-5M18 11v2.5M4.5 16.5H15M10 20a2.2 2.2 0 0 0 4 0M3.5 3.5l17 17M12 5V3',
  reflect: 'M19.5 3v18M4 6l12 6-12 6M8.5 18.5L4 18l2-4',
  clone: 'M9 5l6 7-6 7-6-7zM13 7.5L15 5l6 7-6 7-2-2.5',
  timer: 'M6 2.5h12M6 21.5h12M7.5 2.5V6c0 3 4.5 4 4.5 6s-4.5 3-4.5 6v3.5M16.5 2.5V6c0 3-4.5 4-4.5 6s4.5 3 4.5 6v3.5',
  mist: 'M3 7c3-2.5 6 2.5 9 0s6-2.5 9 0M3 12.5c3-2.5 6 2.5 9 0s6-2.5 9 0M3 18c3-2.5 6 2.5 9 0s6-2.5 9 0',
  scale: 'M12 2.5V21M7.5 21h9M4.5 6h15M5 6l-3 7.5a3.1 3.1 0 0 0 6 0zM19 6l-3 7.5a3.1 3.1 0 0 0 6 0z',
  gene: 'M7 2.5c0 7 10 12 10 19M17 2.5c0 7-10 12-10 19M8 6h8M8 18h8',
  gravity: 'M12 6.5a5.5 5.5 0 1 0 0 11 5.5 5.5 0 1 0 0-11M6.8 13.9C3.8 16.5 2.1 18.8 2.7 19.7c.9 1.3 5.8-1.1 11-5.2s8.5-8.5 7.6-9.7c-.6-.8-3 0-5.9 1.9',
  rift: 'M12 2c3.8 5 3.8 15 0 20-3.8-5-3.8-15 0-20zM5 7c-1.7 3-1.7 7 0 10M19 7c1.7 3 1.7 7 0 10',

  // Items, engravings, services
  antidote: 'M20.5 3.5C11 3.5 5 7.5 5 14.5c0 1.5.3 2.8.9 4 8.6 1 14.6-4 14.6-15zM3 21.5c2-4.5 5.3-8 10-10.5',
  mana: 'M12 2.5C9 6.5 5.5 10 5.5 14.7a6.5 6.5 0 0 0 13 0C18.5 10 15 6.5 12 2.5zM9 15a3 3 0 0 0 3 3',
  ether: 'M12 2v3M9 5h6M9.5 5v3L8 10.5V19a2.5 2.5 0 0 0 2.5 2.5h3A2.5 2.5 0 0 0 16 19v-8.5L14.5 8V5M8 14h8',
  sparkle: 'M11 4c.8 5 3.5 7.7 8.5 8.5-5 .8-7.7 3.5-8.5 8.5-.8-5-3.5-7.7-8.5-8.5 5-.8 7.7-3.5 8.5-8.5zM19 2.5v4M17 4.5h4',
  engrave: 'M12 2.5a9.5 9.5 0 1 0 0 19 9.5 9.5 0 1 0 0-19M12 17.5L6.8 8.5h10.4z',
  overcome: 'M12 2.5l2.9 6.1 6.6.9-4.8 4.6 1.2 6.7L12 17.6l-5.9 3.2 1.2-6.7L2.5 9.5l6.6-.9z',
  repair: 'M20.8 6.3a5.3 5.3 0 0 1-7.1 6.4L6.2 20.2a1.7 1.7 0 0 1-2.4-2.4l7.5-7.5a5.3 5.3 0 0 1 6.4-7.1L14.5 6.4l.7 2.4 2.4.7z',
  explore: 'M12 2.5a9.5 9.5 0 1 0 0 19 9.5 9.5 0 1 0 0-19M16.5 7.5l-2.7 6.3-6.3 2.7 2.7-6.3zM12 12h.01',
  stabilizer: 'M4 3h4.5v9a3.5 3.5 0 0 0 7 0V3H20v9a8 8 0 0 1-16 0zM4 7.5h4.5M15.5 7.5H20',
  suppressant: 'M7.5 21.5V11a3.5 3.5 0 0 1 7 0v10.5zM11 7.5V4M11 4h4.5M11 4C8 4 5 5 3.5 8M18.5 2.5v3M7.5 15h7',
  enhance: 'M14 2.5l7.5 7.5-4 4L10 6.5zM13.7 10.3L3 21',
  dismantle: 'M20 10.5A8.2 8.2 0 0 0 5.5 7L3 9.5M3 4v5.5h5.5M4 13.5A8.2 8.2 0 0 0 18.5 17l2.5-2.5M21 20v-5.5h-5.5',
  relic: 'M12 2.5l8.2 4.75v9.5L12 21.5l-8.2-4.75v-9.5zM9.4 9.7a2.6 2.6 0 1 1 3.9 2.3c-.9.5-1.3 1-1.3 1.9M12 16.8h.01',
  skillbook: 'M5 4.5A2.5 2.5 0 0 1 7.5 2H19v20H7.5A2.5 2.5 0 0 1 5 19.5zM5 19.5A2.5 2.5 0 0 1 7.5 17H19M12.3 5.8l2.5 3.7-2.5 3.7-2.5-3.7z',
  gift: 'M3 7h18v4.5H3zM4.5 11.5V21h15v-9.5M12 7v14M12 7C9 7 7 5.9 7.4 4.1s3.6-1.1 4.6 2.9c1-4 4.2-4.7 4.6-2.9S15 7 12 7z',
  meal: 'M2.5 12h19a9.5 9.5 0 0 1-5.5 8.5H8A9.5 9.5 0 0 1 2.5 12zM9.5 8.5c-1.3-2 1.3-3 0-5M14.5 8.5c-1.3-2 1.3-3 0-5',
});

export const ICON_NAMES = Object.freeze(Object.keys(PATHS));

/** SVG markup for one icon. An unknown name gives '' so that the label beside it still renders. */
export function icon(name) {
  const d = PATHS[name];
  if (!d) return '';
  return `<svg class="ui-ico ico-${name}" viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
}

/** Fills the empty `<span data-icon="name"></span>` placeholders of static HTML such as index.html. */
export function mountIcons(root) {
  for (const el of root.querySelectorAll('[data-icon]:empty')) el.innerHTML = icon(el.dataset.icon);
}
