/**
 * Seeded node-link dungeon map generator (Stage 5.5).
 *
 * A floor is a 6x6 (B1F) or 7x7 (B2F~EX) grid of ROOMS joined by straight LINKS.
 * One map character = one room, so `layout.map[y][x]`, `spawnPos`, `eventMap`, `zoneTiles`
 * and `mistTiles` keep the exact shape the old tile maps had:
 *   '#' = no room, 'W' = entrance, 'B' boss, 'E' elite, 'P' purple chest, 'L' lever,
 *   'H' spring, '?'/N/C/D/A/T = events, lowercase = monsters, '.' or the zone char = plain room.
 * New field: `layout.links = [{ a: 'x,y', b: 'x,y', gate?: true }]`.
 *
 * Guarantees for every generated floor:
 * - every room is reachable from W with the shortcut gate closed,
 * - the boss is a dead end, and the purple chest is a dead end behind the elite,
 *   so neither ever blocks the way to the lever, spring, events or monsters,
 * - exactly one gated shortcut link, opened by the lever.
 */

export const NODE_LAYOUT_VERSION = 2;

export function createSeededRng(seed) {
  let s = (Number(seed) >>> 0) || 1;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randInt(rng, min, max) {
  return min + Math.floor(rng() * (max - min + 1));
}

function shuffle(rng, list) {
  const arr = [...list];
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

const EVENT_ICONS_B1F = Object.freeze({
  evt_spark_notice: 'N',
  evt_cracked_capsule: 'C',
  evt_dispenser: 'D',
  evt_senior_adventurer: 'A',
  evt_rune_plate: 'T',
});

/**
 * Floor architecture. In `shape`, 'o' = room, 'z' = themed zone room, '#' = solid rock.
 * Rooms are then randomly removed down to `rooms: [min, max]` and the result is mirrored by seed.
 */
const FLOOR_SPECS = Object.freeze({
  // Ruined Stone Corridors
  B1F: {
    shape: ['oooooo', 'oooooo', 'oooooo', 'oooooo', 'oooooo', 'oooooo'],
    rooms: [22, 25],
    zoneChar: null,
    mobs: ['m', 'm', 's'],
    guaranteedEvents: ['evt_cracked_capsule', 'evt_senior_adventurer'],
    eventPool: [
      'evt_spark_notice',
      'evt_dispenser',
      'evt_rune_plate',
      'evt_blood_altar',
      'evt_mana_converter',
      'evt_twin_chests',
      'evt_purify_pool',
      'evt_relic_case',
      'evt_whisper_statue',
      'evt_goblin_merchant',
      'evt_warm_spring',
      'evt_plagiarized_paper',
      'evt_field_anvil',
      'evt_academy_rival',
      'evt_exam_trap',
      'evt_overcharge_circle',
      'evt_tithe_altar',
    ],
    eventCount: 5,
    eventIcons: EVENT_ICONS_B1F,
    label: '회랑 섹터',
  },
  // Corroded Alchemy Greenhouse: central toxic bio-dome + corner pods
  B2F: {
    shape: ['ooo#ooo', 'ooooooo', 'oozzzoo', '#ozzzo#', 'oozzzoo', 'ooooooo', 'ooo#ooo'],
    rooms: [28, 32],
    zoneChar: '~',
    mobs: ['v', 'v', 'h', 'h'],
    guaranteedEvents: ['evt_reagent_shelf', 'evt_relic_case', 'evt_twin_chests'],
    eventPool: [
      'evt_blood_altar',
      'evt_mana_converter',
      'evt_purify_pool',
      'evt_whisper_statue',
      'evt_goblin_merchant',
      'evt_warm_spring',
      'evt_plagiarized_paper',
      'evt_cracked_capsule',
      'evt_dispenser',
      'evt_rune_plate',
      'evt_field_anvil',
      'evt_engraving_broker',
      'evt_copycat_senior',
      'evt_alarm_bell',
      'evt_toxic_valve',
    ],
    eventCount: 6,
    label: '온실 구획',
  },
  // Twin-Reactor Powerhouse: two halls joined by conduit bridges
  B3F: {
    shape: ['ooo#ooo', 'ooozooo', 'ooo#ooo', 'oozzzoo', 'ooo#ooo', 'ooozooo', 'ooo#ooo'],
    rooms: [27, 31],
    zoneChar: '^',
    mobs: ['l', 'l', 'd', 'd'],
    eventPool: [
      'evt_mana_converter',
      'evt_blood_altar',
      'evt_twin_chests',
      'evt_relic_case',
      'evt_whisper_statue',
      'evt_goblin_merchant',
      'evt_purify_pool',
      'evt_plagiarized_paper',
      'evt_dispenser',
      'evt_rune_plate',
      'evt_field_anvil',
      'evt_academy_rival',
      'evt_overcharge_circle',
      'evt_wandering_peddler',
      'evt_ghost_librarian',
      'evt_blood_vault',
    ],
    eventCount: 5,
    label: '기관 섹터',
  },
  // Frozen Chant Archive: long aisles around a frost sanctum
  B4F: {
    shape: ['ooooooo', 'o#o#o#o', 'o#zzz#o', 'oozzzoo', 'o#zzz#o', 'o#o#o#o', 'ooooooo'],
    rooms: [27, 31],
    zoneChar: '*',
    mobs: ['f', 'f', 'f'],
    eventPool: [
      'evt_plagiarized_paper',
      'evt_whisper_statue',
      'evt_relic_case',
      'evt_twin_chests',
      'evt_warm_spring',
      'evt_blood_altar',
      'evt_purify_pool',
      'evt_goblin_merchant',
      'evt_mana_converter',
      'evt_engraving_broker',
      'evt_exam_trap',
      'evt_toxic_valve',
      'evt_ghost_librarian',
      'evt_tithe_altar',
      'evt_relic_roulette',
    ],
    eventCount: 5,
    label: '동토 서고',
  },
  // Distorted Gravity Observatory: concentric orbits
  B5F: {
    shape: ['#ooooo#', 'ooo#ooo', 'oozzzoo', 'o#z#z#o', 'oozzzoo', 'ooo#ooo', '#ooooo#'],
    rooms: [28, 32],
    zoneChar: '@',
    mobs: ['g', 'g', 'r', 'r'],
    eventPool: [
      'evt_collapsing_vault',
      'evt_ancient_smith',
      'evt_inverted_clock',
      'evt_cursed_knight',
      'evt_ghost_researcher',
      'evt_space_rift',
      'evt_rune_plate',
      'evt_mana_converter',
      'evt_relic_case',
      'evt_field_anvil',
      'evt_academy_rival',
      'evt_alarm_bell',
      'evt_wandering_peddler',
      'evt_blood_vault',
      'evt_cursed_reliquary',
    ],
    eventCount: 5,
    label: '관측 궤도',
  },
  // Flooded Memory Reservoir: cistern islands linked by canals
  B6F: {
    shape: ['oo#z#oo', 'oozzzoo', '#z###z#', 'zzooozz', '#z###z#', 'oozzzoo', 'oo#z#oo'],
    rooms: [27, 30],
    zoneChar: '=',
    mobs: ['w', 'w', 'i', 'i'],
    eventPool: [
      'evt_mage_mirror',
      'evt_cursed_knight',
      'evt_mutation_forge',
      'evt_lost_junior',
      'evt_blood_altar',
      'evt_purify_pool',
      'evt_warm_spring',
      'evt_golden_puddle',
      'evt_twin_chests',
      'evt_engraving_broker',
      'evt_copycat_senior',
      'evt_overcharge_circle',
      'evt_ghost_librarian',
      'evt_tithe_altar',
      'evt_relic_roulette',
    ],
    eventCount: 5,
    label: '기억 수조',
  },
  // Incinerator Scrapyard: magma crucible ringed by catwalks
  B7F: {
    shape: ['ooooooo', 'ooozooo', 'o#zzz#o', 'oozzzoo', 'o#zzz#o', 'ooozooo', 'ooooooo'],
    rooms: [28, 32],
    zoneChar: '%',
    mobs: ['p', 'p', 'p'],
    eventPool: [
      'evt_collapsing_vault',
      'evt_ancient_smith',
      'evt_mutation_forge',
      'evt_ghost_researcher',
      'evt_space_rift',
      'evt_mage_mirror',
      'evt_reagent_shelf',
      'evt_goblin_merchant',
      'evt_relic_case',
      'evt_heat_press',
      'evt_exam_trap',
      'evt_alarm_bell',
      'evt_toxic_valve',
      'evt_blood_vault',
      'evt_cursed_reliquary',
    ],
    eventCount: 5,
    label: '소각 주조구',
  },
  // Silent Barrier Cloister: central nave + transept halls
  B8F: {
    shape: ['oo#z#oo', 'ooozooo', 'oo#z#oo', 'ooozooo', 'oo#z#oo', 'ooozooo', 'oo#z#oo'],
    rooms: [28, 32],
    zoneChar: '!',
    mobs: ['k', 'k', 'q', 'q'],
    eventPool: [
      'evt_ancient_smith',
      'evt_mutation_forge',
      'evt_inverted_clock',
      'evt_cursed_knight',
      'evt_ghost_researcher',
      'evt_mage_mirror',
      'evt_whisper_statue',
      'evt_golden_puddle',
      'evt_purify_pool',
      'evt_heat_press',
      'evt_engraving_broker',
      'evt_copycat_senior',
      'evt_wandering_peddler',
      'evt_ghost_librarian',
      'evt_relic_roulette',
    ],
    eventCount: 5,
    label: '무음 회랑',
  },
  // Golden Ratio Tribunal: courtroom between two balance wings
  B9F: {
    shape: ['o#zzz#o', 'oozzzoo', 'o#z#z#o', 'ooz#zoo', 'o#zzz#o', 'ooo#ooo', '#ooooo#'],
    rooms: [28, 32],
    zoneChar: '$',
    mobs: ['n', 'n', 'n'],
    eventPool: [
      'evt_ancient_smith',
      'evt_mutation_forge',
      'evt_collapsing_vault',
      'evt_cursed_knight',
      'evt_ghost_researcher',
      'evt_mage_mirror',
      'evt_golden_puddle',
      'evt_whisper_statue',
      'evt_inverted_clock',
      'evt_heat_press',
      'evt_academy_rival',
      'evt_overcharge_circle',
      'evt_alarm_bell',
      'evt_tithe_altar',
      'evt_cursed_reliquary',
    ],
    eventCount: 5,
    label: '심판 회랑',
  },
  // Debug Zero Core: circuit-board matrix
  B10F: {
    shape: ['ooooooo', 'o#ozo#o', 'oozzzoo', 'ozz#zzo', 'oozzzoo', 'o#ozo#o', 'ooooooo'],
    rooms: [29, 33],
    zoneChar: '&',
    mobs: ['b', 'b', 'b', 'b'],
    eventPool: [
      'evt_mutation_forge',
      'evt_ancient_smith',
      'evt_mage_mirror',
      'evt_space_rift',
      'evt_cursed_knight',
      'evt_golden_puddle',
      'evt_purify_pool',
      'evt_warm_spring',
      'evt_plagiarized_paper',
      'evt_heat_press',
      'evt_exam_trap',
      'evt_copycat_senior',
      'evt_wandering_peddler',
      'evt_blood_vault',
      'evt_relic_roulette',
    ],
    eventCount: 5,
    label: '코어 섹터',
  },
  // Eternal Corridor Rift: fractured islands around a shifting nexus
  EX: {
    shape: ['zzo#ozz', 'zzooozz', 'oo#z#oo', '#ozzzo#', 'oo#z#oo', 'zzooozz', 'zzo#ozz'],
    rooms: [28, 32],
    zoneChar: '+',
    mobs: ['x', 'x', 'n', 'b'],
    eventPool: [
      'evt_space_rift',
      'evt_golden_puddle',
      'evt_mage_mirror',
      'evt_mutation_forge',
      'evt_ancient_smith',
      'evt_collapsing_vault',
      'evt_twin_chests',
      'evt_relic_case',
      'evt_warm_spring',
      'evt_heat_press',
      'evt_engraving_broker',
      'evt_overcharge_circle',
      'evt_alarm_bell',
      'evt_cursed_reliquary',
      'evt_relic_roulette',
    ],
    eventCount: 5,
    label: '영원 균열',
  },
});

const DIRS = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];

const keyOf = (x, y) => `${x},${y}`;
const posOf = (key) => {
  const [x, y] = key.split(',').map(Number);
  return { x, y };
};

function gridNeighbors(key, roomSet) {
  const { x, y } = posOf(key);
  return DIRS.map(([dx, dy]) => keyOf(x + dx, y + dy)).filter((k) => roomSet.has(k));
}

/** BFS over any neighbour function; returns Map(roomKey -> distance). */
function distancesFrom(start, neighborsOf) {
  const dist = new Map([[start, 0]]);
  const queue = [start];
  for (let i = 0; i < queue.length; i += 1) {
    const cur = queue[i];
    for (const next of neighborsOf(cur)) {
      if (dist.has(next)) continue;
      dist.set(next, dist.get(cur) + 1);
      queue.push(next);
    }
  }
  return dist;
}

function isConnected(roomSet) {
  if (roomSet.size === 0) return false;
  const [first] = roomSet;
  return distancesFrom(first, (k) => gridNeighbors(k, roomSet)).size === roomSet.size;
}

function without(roomSet, ...keys) {
  const next = new Set(roomSet);
  for (const k of keys) next.delete(k);
  return next;
}

/** Boss = far dead end; chest = far dead end whose only door is the elite room. */
function pickLandmarks(rng, rooms, spawn) {
  const dist = distancesFrom(spawn, (k) => gridNeighbors(k, rooms));
  const farFirst = (list) => shuffle(rng, list).sort((a, b) => dist.get(b) - dist.get(a));

  const bosses = farFirst([...rooms].filter((k) => dist.get(k) >= 5)).slice(0, 5);
  for (const boss of shuffle(rng, bosses)) {
    const afterBoss = without(rooms, boss);
    if (!isConnected(afterBoss)) continue;

    for (const chest of farFirst([...afterBoss].filter((k) => dist.get(k) >= 4))) {
      for (const elite of shuffle(rng, gridNeighbors(chest, afterBoss))) {
        if (elite === spawn || dist.get(elite) < 3) continue;
        const core = without(afterBoss, chest, elite);
        if (!isConnected(core)) continue;
        const bossDoors = gridNeighbors(boss, core).filter((k) => k !== spawn);
        const eliteDoors = gridNeighbors(elite, core).filter((k) => k !== spawn);
        if (bossDoors.length === 0 || eliteDoors.length === 0) continue;
        return {
          boss,
          chest,
          elite,
          core,
          bossDoor: bossDoors[Math.floor(rng() * bossDoors.length)],
          eliteDoor: eliteDoors[Math.floor(rng() * eliteDoors.length)],
        };
      }
    }
  }
  return null;
}

/** Random spanning tree over the core rooms, plus some extra links so routes can loop. */
function buildCoreLinks(rng, core) {
  const candidates = [];
  for (const key of core) {
    const { x, y } = posOf(key);
    for (const other of [keyOf(x + 1, y), keyOf(x, y + 1)]) {
      if (core.has(other)) candidates.push({ a: key, b: other });
    }
  }
  const parent = new Map([...core].map((k) => [k, k]));
  const find = (k) => {
    let root = k;
    while (parent.get(root) !== root) root = parent.get(root);
    return root;
  };
  const links = [];
  const unused = [];
  for (const link of shuffle(rng, candidates)) {
    const ra = find(link.a);
    const rb = find(link.b);
    if (ra !== rb) {
      parent.set(ra, rb);
      links.push(link);
    } else if (rng() < 0.4) {
      links.push(link);
    } else {
      unused.push(link);
    }
  }
  return { links, unused };
}

function buildFloorOnce(floorId, spec, seed) {
  const rng = createSeededRng(seed);

  // 1. Mirror the floor shape
  let shape = spec.shape.map((row) => [...row]);
  if (rng() > 0.5) shape = shape.map((row) => row.reverse());
  if (rng() > 0.5) shape = shape.reverse();
  const h = shape.length;
  const w = shape[0].length;

  // 2. Knock out random rooms while the floor stays in one piece
  let rooms = new Set();
  const zone = new Set();
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      if (shape[y][x] === '#') continue;
      rooms.add(keyOf(x, y));
      if (shape[y][x] === 'z') zone.add(keyOf(x, y));
    }
  }
  const target = randInt(rng, spec.rooms[0], spec.rooms[1]);
  const minZone = Math.min(6, zone.size);
  while (rooms.size > target) {
    // Of a few random removable rooms, drop the least connected one: that keeps loops alive.
    const removable = [];
    for (const k of shuffle(rng, [...rooms])) {
      if (removable.length === 4) break;
      if (zone.has(k) && zone.size <= minZone) continue;
      if (isConnected(without(rooms, k))) removable.push(k);
    }
    removable.sort((p, q) => gridNeighbors(p, rooms).length - gridNeighbors(q, rooms).length);
    if (removable.length === 0) break;
    rooms = without(rooms, removable[0]);
    zone.delete(removable[0]);
  }
  if (rooms.size > spec.rooms[1]) return null;

  // 3. Entrance on the two southern rows
  const spawnPool = [...rooms].filter((k) => posOf(k).y >= h - 2 && !zone.has(k));
  if (spawnPool.length === 0) return null;
  const spawn = spawnPool[Math.floor(rng() * spawnPool.length)];

  // 4. Landmarks and links
  const marks = pickLandmarks(rng, rooms, spawn);
  if (!marks) return null;
  const { links, unused } = buildCoreLinks(rng, marks.core);
  links.push({ a: marks.bossDoor, b: marks.boss });
  links.push({ a: marks.eliteDoor, b: marks.elite });
  links.push({ a: marks.elite, b: marks.chest });

  const adjacency = new Map([...rooms].map((k) => [k, []]));
  for (const { a, b } of links) {
    adjacency.get(a).push(b);
    adjacency.get(b).push(a);
  }
  const neighborsOf = (k) => adjacency.get(k);
  const dist = distancesFrom(spawn, neighborsOf);
  if (dist.size !== rooms.size || dist.get(marks.boss) < 5) return null;

  // 5. Gated shortcut: the missing link that saves the most walking
  let gate = null;
  let bestGain = 2;
  for (const link of unused) {
    const gain = distancesFrom(link.a, neighborsOf).get(link.b) - 1;
    if (gain > bestGain) {
      bestGain = gain;
      gate = link;
    }
  }
  if (!gate) return null;
  links.push({ ...gate, gate: true });

  // 6. Room contents
  const content = new Map([
    [spawn, 'W'],
    [marks.boss, 'B'],
    [marks.elite, 'E'],
    [marks.chest, 'P'],
  ]);
  const place = (ch, minDist) => {
    const pool = [...marks.core].filter((k) => !content.has(k) && dist.get(k) >= minDist);
    if (pool.length === 0) return null;
    const chosen = pool[Math.floor(rng() * pool.length)];
    content.set(chosen, ch);
    return chosen;
  };

  if (!place('L', 3) || !place('H', 3)) return null;
  for (const mob of spec.mobs) {
    if (!place(mob, 2)) return null;
  }

  const guaranteed = spec.guaranteedEvents || [];
  const eventIds = [
    ...guaranteed,
    ...shuffle(rng, spec.eventPool).slice(0, spec.eventCount - guaranteed.length),
  ];
  const eventMap = {};
  for (const evtId of eventIds) {
    const key = place(spec.eventIcons?.[evtId] || '?', 1);
    if (!key) return null;
    eventMap[key] = evtId;
  }

  const zoneTiles = {};
  for (const key of zone) zoneTiles[key] = true;

  const map = [];
  for (let y = 0; y < h; y += 1) {
    let row = '';
    for (let x = 0; x < w; x += 1) {
      const key = keyOf(x, y);
      if (!rooms.has(key)) row += '#';
      else row += content.get(key) || (zone.has(key) ? spec.zoneChar : '.');
    }
    map.push(row);
  }

  return {
    floorId,
    seed,
    layoutVersion: NODE_LAYOUT_VERSION,
    width: w,
    height: h,
    spawnPos: posOf(spawn),
    map,
    links,
    mistTiles: floorId === 'B2F' ? zoneTiles : {},
    zoneTiles,
    eventMap,
    layoutLabel: `${spec.label} #${String(seed % 1000).padStart(3, '0')}`,
  };
}

export function generateFloorLayout(floorId, baseSeed = Date.now() % 100000) {
  const id = FLOOR_SPECS[floorId] ? floorId : 'B1F';
  for (let offset = 0; offset < 300; offset += 1) {
    const result = buildFloorOnce(id, FLOOR_SPECS[id], (Number(baseSeed) || 101) + offset * 37);
    if (result) return result;
  }
  throw new Error(`맵 생성 실패 (${floorId}, seed=${baseSeed})`);
}

/** New optional events must leave the floor's guaranteed tutorials and landmarks intact. */
export function isGuaranteedFloorEvent(floorId, eventId) {
  return FLOOR_SPECS[floorId]?.guaranteedEvents?.includes(eventId) || false;
}
