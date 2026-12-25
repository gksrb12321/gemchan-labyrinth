/**
 * Game data loader supporting both browser (fetch) and Node.js (fs/promises) environments.
 * Loads Stage 1~4 full Master Catalog: B1F~B8F, 36 gears, 32 engravings (24+8), 16 skills, 25 events, 5 ambushes.
 */

import { validateAppraiserPools } from './appraiser.js';

const DATA_FILES = {
  statsConfig: 'stats_config.json',
  skills: 'skills.json',
  gears: 'gears.json',
  engravings: 'engravings.json',
  shop: 'shop.json',
  events: 'events.json',
  dialogues: 'dialogues.json',
  ambushMobs: 'ambush_mobs.json',
  b1f: 'floors/b1f.json',
  b2f: 'floors/b2f.json',
  b3f: 'floors/b3f.json',
  b4f: 'floors/b4f.json',
  b5f: 'floors/b5f.json',
  b6f: 'floors/b6f.json',
  b7f: 'floors/b7f.json',
  b8f: 'floors/b8f.json',
  b9f: 'floors/b9f.json',
  b10f: 'floors/b10f.json',
  ex: 'floors/ex.json',
};

function indexById(list = []) {
  return Object.fromEntries(list.map((item) => [item.id, item]));
}

async function readJsonFile(baseUrl, relativePath) {
  const isNode = typeof process !== 'undefined' && process.versions?.node && typeof window === 'undefined';
  if (isNode) {
    const [{ readFile }, { fileURLToPath }] = await Promise.all([
      import('node:fs/promises'),
      import('node:url'),
    ]);
    const fileUrl = new URL(relativePath, baseUrl);
    const content = await readFile(fileURLToPath(fileUrl), 'utf8');
    return JSON.parse(content);
  }

  const url = new URL(relativePath, baseUrl);
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`데이터 로드 실패: ${relativePath} (HTTP ${res.status})`);
  }
  return res.json();
}

export async function loadGameData(baseUrl) {
  const resolvedBase =
    baseUrl ||
    (typeof window !== 'undefined'
      ? new URL('./data/', window.location.href)
      : new URL('../../data/', import.meta.url));

  const entries = await Promise.all(
    Object.entries(DATA_FILES).map(async ([key, relPath]) => [
      key,
      await readJsonFile(resolvedBase, relPath),
    ])
  );
  const raw = Object.fromEntries(entries);

  const floorRawList = [
    ['B1F', raw.b1f, 13, 11, 'ruins'],
    ['B2F', raw.b2f, 15, 13, 'greenhouse'],
    ['B3F', raw.b3f, 15, 13, 'reactor'],
    ['B4F', raw.b4f, 15, 13, 'cryo'],
    ['B5F', raw.b5f, 15, 13, 'gravity'],
    ['B6F', raw.b6f, 15, 13, 'reservoir'],
    ['B7F', raw.b7f, 15, 13, 'furnace'],
    ['B8F', raw.b8f, 15, 13, 'silence'],
    ['B9F', raw.b9f, 15, 13, 'tribunal'],
    ['B10F', raw.b10f, 15, 13, 'core'],
    ['EX', raw.ex, 15, 13, 'eternal'],
  ];

  const ambushMonsters = (raw.ambushMobs.ambushMonsters || []).map((m) => ({
    ...m,
    codexFloor: '특수 난입',
  }));
  const allMonsters = [];
  const floors = {};

  for (const [fId, fRaw, defW, defH, defTheme] of floorRawList) {
    const fMobs = (fRaw.monsters || []).map((m) => ({
      ...m,
      codexFloor: fId,
    }));
    allMonsters.push(...fMobs);
    floors[fId] = {
      ...fRaw,
      monsters: fMobs,
      width: fRaw.width || defW,
      height: fRaw.height || defH,
      theme: fRaw.theme || defTheme,
      monstersById: indexById([...fMobs, ...ambushMonsters]),
    };
  }
  allMonsters.push(...ambushMonsters);

  const data = {
    statsConfig: raw.statsConfig,
    skills: raw.skills.skills,
    skillsById: indexById(raw.skills.skills),
    defaultEquippedSkills: raw.skills.defaultEquipped,
    maxEquippedSkills: raw.skills.maxEquippedSlots || 4,
    gears: raw.gears.gears,
    gearsById: indexById(raw.gears.gears),
    engravings: raw.engravings.engravings,
    engravingsById: indexById(raw.engravings.engravings),
    mutationRecipes: raw.engravings.mutationRecipes,
    shopItems: raw.shop.shopItems,
    shopById: indexById(raw.shop.shopItems),
    events: raw.events.events,
    eventsById: indexById(raw.events.events),
    dialogues: raw.dialogues || {},
    ambushMonsters,
    allMonsters,
    monstersById: indexById(allMonsters),
    floors,
    floorOrder: ['B1F', 'B2F', 'B3F', 'B4F', 'B5F', 'B6F', 'B7F', 'B8F', 'B9F', 'B10F', 'EX'],
  };
  validateAppraiserPools(data);
  return data;
}

export function pickDialogue(data, key, { rng = Math.random, fallback = '' } = {}) {
  const list = data?.dialogues?.[key];
  if (!Array.isArray(list) || list.length === 0) return fallback;
  const idx = Math.min(list.length - 1, Math.floor(Math.max(0, rng()) * list.length));
  return list[idx];
}
