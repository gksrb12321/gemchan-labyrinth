/** One additional chest per new expedition. The original purple chest is independent. */
import { getAppraisalPoolForBucket, RARITY_ORDER } from './appraiser.js';
import { createGear, rollGearTraits } from './gear.js';
import { bookInfo, missingBook, takeBook } from './books.js';
import { createSeededRng } from './mapGenerator.js';
import { FLOOR_IDS, nextUid } from './state.js';

// Columns correspond to B1–3, B4–6, B7–9, B10+ in the six-colour design.
const CHESTS = [
  { weights: [600, 400, 250, 150], mimic: 5,  mp: 0,  shards: 4,  gear: 0 },
  { weights: [300, 350, 330, 280], mimic: 6,  mp: 0,  shards: 9,  gear: 35 },
  { weights: [90, 190, 280, 320],  mimic: 8,  mp: 8,  shards: 16, gear: 70, book: 10 },
  { weights: [10, 55, 110, 180],   mimic: 10, mp: 12, shards: 22, gear: 100, book: 20 },
  { weights: [0, 5, 28, 60],       mimic: 12, hp: 12, shards: 28, gear: 100 },
  { weights: [0, 0, 2, 10],        mimic: 0,  hp: 20, shards: 40, gear: 100 },
];
const BUCKETS = ['commonGear', 'uncommonGear', 'rareGear', 'epicGear', 'legendaryGear', 'mythicGear'];

export function rollChestId(floorId, rng) {
  const column = Math.min(3, Math.floor(FLOOR_IDS.indexOf(floorId) / 3));
  let roll = Math.floor(rng() * 1000);
  const grade = CHESTS.findIndex((row) => (roll -= row.weights[column]) < 0);
  return 'chest_' + grade;
}

export function chestRarity(id) {
  return /^chest_[0-5]$/.test(id) ? RARITY_ORDER[Number(id.at(-1))] : null;
}

function availableBooks(state, data, floorId) {
  const idx = FLOOR_IDS.indexOf(floorId);
  return data.skills.filter((skill) => skill.rarity !== '신화' && missingBook(state, skill) &&
    FLOOR_IDS.indexOf(bookInfo(skill).floor) <= idx);
}

export function resolveGradedChest({ state, data, floorState, tileKey, id, pending, finish, report, inToxicMist }) {
  const { floorId, layout } = floorState;
  const grade = Number(id.at(-1));
  const row = CHESTS[grade];
  const title = chestRarity(id) + ' 등급 상자';
  const mythic = floorId === 'B10F' || (floorId === 'EX' && state.exDepth >= 3);
  const guards = data.floors[floorId].monsters;
  const guardian = grade >= 4 ? guards.find((mob) => mob.tier === '정예') || guards[0] : null;
  const chanceBook = row.book && availableBooks(state, data, floorId).length ? row.book : 0;
  const cost = row.hp ? `HP −${row.hp}` : row.mp ? `MP −${row.mp}` : '비용 없음';
  const limit = () => row.hp ? state.hp <= row.hp : state.mp < row.mp;
  const prize = [
    '골드 16 · 회복 포션 1개',
    '고급 장비 35%',
    '희귀 장비 70%',
    '희귀 장비 1개 확정',
    '장비 1개 확정 · 영웅 40%, 희귀 60%',
    mythic ? '장비 1개 확정 · 신화 1%, 전설 25%, 영웅 74%' : '장비 1개 확정 · 전설 25%, 영웅 75%',
  ][grade];
  const risk = [
    row.mimic && `미믹 ${row.mimic}%`,
    guardian && `${guardian.name} ${100 - row.mimic}%`,
  ].filter(Boolean).join(' · ');
  const body = [
    `${cost} · ${risk}`,
    `파편 ${row.shards}개 · ${prize}`,
    chanceBook && `미습득 스킬북 추가 확률 ${chanceBook}%`,
    '전투가 시작되면 승리해야 내용물을 받는다. 도주하거나 전투 중 게임을 종료하면 상자는 사라진다.',
  ].filter(Boolean).join('\n');

  function open() {
    if (!pending() || limit()) return { type: 'none' };
    // A reload cannot turn a mimic into a safe opening. The seed is independent
    // of the position/grade draw and of RNG consumed by the battle.
    const rng = createSeededRng(layout.seed ^ 0x63686573);
    const mobId = rng() * 100 < row.mimic ? 'mimic_greed' : guardian?.id;
    if (row.hp) state.hp -= row.hp;
    if (row.mp) state.mp -= row.mp;
    finish();
    let paid = false;
    function award() {
      if (paid || state.floorStates[floorId] !== floorState || !state.inDungeon ||
          layout.packedMap[tileKey] !== id || !floorState.flags.clearedTiles[tileKey]) return;
      paid = true;
      const notes = [`파편 +${row.shards}`];
      state.shards += row.shards;
      if (grade === 0) {
        state.gold += 16;
        state.potions += 1;
        notes.push('골드 +16', '포션 +1');
      }
      if (rng() * 100 < row.gear) {
        let rank = Math.min(grade, 2);
        const roll = rng() * 100;
        if (grade === 4 && roll < 40) rank = 3;
        if (grade === 5) rank = roll < 25 ? 4 : mythic && roll < 26 ? 5 : 3;
        const pool = getAppraisalPoolForBucket(BUCKETS[rank], floorId, data);
        const gearId = pool[Math.floor(rng() * pool.length)];
        const traits = rollGearTraits(FLOOR_IDS.indexOf(floorId) + 1, rng());
        const gear = createGear(nextUid(state, 'g'), gearId, traits);
        state.inventoryGear.push(gear);
        notes.push(`[${RARITY_ORDER[rank]}] ${data.gearsById[gear.id].name}`);
      }
      // A guardian can itself drop a book. Do not award a second copy.
      if (chanceBook && rng() * 100 < chanceBook) {
        const books = availableBooks(state, data, floorId);
        const skill = books[Math.floor(rng() * books.length)];
        if (skill && takeBook(state, skill)) notes.push('스킬북 ' + skill.name);
      }
      report(title + ' · ' + notes.join(' · '));
    }
    if (mobId) {
      return {
        type: 'combat', floorId, mobId, inToxicMist, onWin: award,
        gem: { mood: 'panic', text: `${data.monstersById[mobId].name} 등장! 이겨야 상자를 챙길 수 있어!` },
      };
    }
    award();
    return { type: 'message', gem: { mood: 'happy', text: `${title} 개봉 성공! 안에 든 건 다 챙겼어♡` } };
  }

  return {
    type: 'modal', title, body,
    choices: [
      { label: `개봉한다 · ${cost}`, cls: 'btn-gold', disabled: limit(), action: open },
      { label: '지나간다', action: () => {
        if (pending()) { finish(); report(title + ' · 지나감'); }
        return { type: 'none' };
      } },
    ],
  };
}
