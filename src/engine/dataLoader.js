/** Shared catalogue for the browser, portable build and Node tests. */
import { configureTown } from './town.js';
import { withGearGrowth } from './gear.js';
import { installChasers } from './chasers.js';
import { installEngravings } from './engravingEffects.js';
import { baseSkillMastery } from './skillMastery.js';
import { validateBookCatalog } from './books.js';
import { installEventPacks } from './eventPack.js';
import { integrateTactics } from './tactics.js';
import { validateAppraiserPools } from './appraiser.js';

import { validateEvents } from './nodeEvents.js';

export const DATA_FILES = {
  party: 'stage10/party.json', signatures: 'stage10/skills.json',
  enemyRules: 'stage10/enemies.json', nodeEvents: 'stage10/events.json',
  stage9Pack: 'stage9-expansion-pack.json',
  expansion: 'gemchan-new-140.json',
  dialoguePack: 'dialogues.addon.json',
  roomPack: 'events.room.json',
  tilePack: 'events.tile.json',
  monsters35: 'monsters_35.json',
  patternAdditions: 'pattern_additions.json',
  tacticalRules: 'tactical_rules.json',
  statsConfig: 'stats_config.json',
  skills: 'skills.json',
  glossary: 'glossary.json',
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
  const index = Object.fromEntries(list.map((item) => [item.id, item]));
  if (list.length !== Object.keys(index).length || list.some(x => !x.id)) throw Error('게임 데이터 ID 누락 또는 중복');
  return index;
}

async function readJsonFile(baseUrl, relativePath) {
  if (globalThis.GEMCHAN_DATA) return structuredClone(globalThis.GEMCHAN_DATA[relativePath]);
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

  const { gears, skills, affixes } = raw.expansion;
  const affixesById = indexById(affixes);
  for (const gear of gears) {
    const mods = gear.affixIds.map(id => affixesById[id]);
    if (mods.some(mod => !mod?.slots.includes(gear.slot)) ||
        new Set(mods.map(mod => mod.type)).size !== mods.length ||
        Object.keys(gear.stats).some(k =>
          gear.stats[k] !== gear.baseStats[k] + mods.reduce((v, mod) => v + (mod.stats[k] || 0), 0))) {
      throw Error('장비 수식어 불일치 · ' + gear.id);
    }
  }
  for (const sk of raw.skills.skills) sk.mastery ??= baseSkillMastery(sk);
  for (const term of ['집중 보호', '집중 끊김', '집중 유지', '자세', '보류']) {
    if (!raw.glossary[term]?.trim()) throw Error('전투 용어 누락 · ' + term);
  }
  raw.gears.gears.push(...gears);
  raw.skills.skills.push(...skills);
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
    stage9Pack: raw.stage9Pack,
    statsConfig: raw.statsConfig,
    glossary: raw.glossary,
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
    dialogues: { ...raw.dialogues, ...raw.dialoguePack },
    expansionGears: gears, affixes, affixesById,
    ambushMonsters,
    allMonsters,
    monstersById: indexById(allMonsters),
    floors,
    floorOrder: ['B1F', 'B2F', 'B3F', 'B4F', 'B5F', 'B6F', 'B7F', 'B8F', 'B9F', 'B10F', 'EX'],
  };
  configureTown(data.stage9Pack);
  installChasers(data);
  installEventPacks(data, raw.roomPack, raw.tilePack);
  integrateTactics(data, raw.monsters35, raw.patternAdditions, raw.tacticalRules);
  installEngravings(data);
  // Keep the original catalogues intact for legacy imports and drop tables.
  const legacy = { ...data,
    engravings:data.engravings.filter(e=>!e.partyOnly),
    engravingsById:indexById(Object.values(data.engravingsById).filter(e=>!e.partyOnly)),
    engravingPromotions:data.stage9Pack.engravingPromotions,
    mutationRecipes:data.mutationRecipes.filter(r=>!r.partyOnly)
  };
  const signatures = indexById(raw.signatures);
  const { heroes } = raw.party;
  for (const [owner, hero] of Object.entries(heroes)) {
    if (hero.deck.length !== 4 || hero.deck.some(id => signatures[id]?.owner !== owner ||
        signatures[id].effectId !== id || ![1,2].includes(signatures[id].ap))) throw Error('invalid_party');
  }
  const extendedSkills = data.skills.map(s => ({...s, owner:'gemchan', ...signatures[s.id]}))
    .concat(raw.signatures.filter(s => !data.skillsById[s.id])
      .map(s => s.requiresSkillBook ? {...s, mastery:s.mastery ?? baseSkillMastery(s)} : s));
  const {expeditionSets=[],expeditionGears=[]}=raw.gears;
  const extendedGear = [...data.gears,...raw.gears.partyGears,...expeditionGears,
    ...raw.party.gears.map(g => ({...g,slots:0,reqLv:1,partyOnly:true}))].map(withGearGrowth);
  const shopItems=[...data.shopItems,...raw.shop.partyShopItems];
  const catalog = { ...data, legacy, heroes, signatures, enemyRules:raw.enemyRules,
    expeditionSets, expeditionSetsById:indexById(expeditionSets),
    shopItems, shopById:indexById(shopItems),
    statsConfig:{...data.statsConfig,saveVersion:10},
    skills:extendedSkills, skillsById:indexById(extendedSkills),
    gears:extendedGear, gearsById:indexById(extendedGear) };
  validateBookCatalog(catalog);
  validateAppraiserPools(catalog);
  catalog.nodeEvents=validateEvents(raw.nodeEvents, data.floorOrder, catalog);
  return catalog;
}

export async function loadLegacyData(baseUrl) {
  return (await loadGameData(baseUrl)).legacy;
}

const rotations = new WeakMap();
export function pickDialogue(data, key, { rng = Math.random, fallback = '' } = {}) {
  const list = data?.dialogues?.[key];
  if (!Array.isArray(list) || list.length === 0) return fallback;
  // A separate bag per key. One draw per line keeps seeded combat RNG stable.
  let bag = rotations.get(list);
  if (!bag?.remaining.length) {
    bag = { remaining: [...list], last: bag?.last };
    rotations.set(list, bag);
  }
  const items = bag.remaining;
  let idx = Math.min(items.length - 1, Math.floor(Math.max(0, rng()) * items.length));
  if (items.length === list.length && items[idx] === bag.last) idx = (idx + 1) % items.length;
  [bag.last] = items.splice(idx, 1);
  return bag.last;
}
