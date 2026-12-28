import { HEROES, uiField } from '../../engine/party.js';
import { createLegacyState } from '../../engine/state.js';

const UI_KEY = 'gemchan_labyrinth_ui_v10';

export function persistPanels(state) {
  const settings = Object.fromEntries(
    Object.getOwnPropertyNames(state)
      .filter(key => uiField(key) && key !== 'floorStates')
      .map(key => [key, state[key]])
  );
  try {
    globalThis.localStorage?.setItem(UI_KEY, JSON.stringify(settings));
  } catch {
    // Preferences are optional when browser storage is unavailable.
  }
}

// Navigation fields and the primary hero's aliases must stay out of game saves.
export function restorePanels(state, data, restore = false) {
  let saved;
  if (restore) {
    try {
      saved = JSON.parse(globalThis.localStorage?.getItem(UI_KEY) ?? 'null');
    } catch {
      // Fall back to panel defaults if a previous preference record was damaged.
    }
  }
  for (const [key, initial] of Object.entries(createLegacyState(data.legacy, {}, false))) {
    if (uiField(key) && key !== 'floorStates') {
      Object.defineProperty(state, key, {
        configurable: true,
        enumerable: false,
        writable: true,
        value: saved?.[key] ?? initial,
      });
    }
  }
  Object.defineProperty(state, 'selectedHero', {
    configurable: true,
    enumerable: false,
    writable: true,
    value: HEROES.includes(saved?.selectedHero) ? saved.selectedHero : HEROES[0],
  });
  for (const field of Object.keys(state.party[0])) {
    if (field !== 'id' && field !== 'life') {
      Object.defineProperty(state, field, {
        configurable: true,
        enumerable: false,
        get() {
          return state.party[0][field];
        },
        set(value) {
          state.party[0][field] = value;
        },
      });
    }
  }
  if (state.run) {
    state.view = state.tab = 'dungeon';
  } else if (state.view === 'dungeon') {
    state.view = state.tab = 'town';
  }
  return state;
}
