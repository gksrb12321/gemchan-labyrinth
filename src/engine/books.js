/** Dungeon alternatives to the library's shard recipes. */
import { grantSkillBook, hasSkillBook } from './state.js';

const firstBoss = { B1F: 'purge_veil', B2F: 'spark_tap', B3F: 'cryo_reserve', B4F: 'triple_dart', B7F: 'flare_nova' };
const grades = { 일반: [1,6], 고급: [2,6], 희귀: [3,9], 영웅: [5,12], 전설: [7,18], 신화: [10,24] };

export function bookInfo(skill) {
  if (!grades[skill?.rarity] || skill.unlockedByDefault) return null;
  const [level, wins] = grades[skill.rarity];
  const guaranteed = Object.keys(firstBoss).find(f => firstBoss[f] === skill.id);
  return { floor: 'B' + level + 'F', guaranteed, wins };
}

export function missingBook(state, skill) {
  return !!bookInfo(skill) && !state.unlockedSkills.includes(skill.id) && !hasSkillBook(state, skill.id);
}

export function normalizeBooks(state, data) {
  const progress = {};
  for (const sk of data?.skills || []) {
    if (!missingBook(state, sk)) continue;
    const n = state.bookWins?.[sk.id];
    if (Number.isSafeInteger(n) && n > 0) progress[sk.id] = Math.min(n, bookInfo(sk).wins);
  }
  state.bookWins = progress;
  if (!missingBook(state, data?.skillsById?.[state.trackedBook])) state.trackedBook = null;
}

export function takeBook(state, skill) {
  if (!skill || !grantSkillBook(state, skill.id).added) return null;
  if (state.trackedBook === skill.id) state.trackedBook = null;
  if (state.bookWins) delete state.bookWins[skill.id];
  return skill;
}

export function huntBook(state, data, {floorId, tier, source, rng, guaranteed}) {
  if (source !== 'combat' || !state.inDungeon || state.currentFloor !== floorId) return null;
  const boss = ['수문장', '최종 보스'].includes(tier);
  const first = boss && !state[floorId.toLowerCase() + 'Cleared'];
  const assured = guaranteed || (first && data.skillsById[firstBoss[floorId]]);
  const skill = data.skillsById[state.trackedBook];
  const info = bookInfo(skill);
  if (missingBook(state, skill) &&
      data.floorOrder.indexOf(floorId) >= data.floorOrder.indexOf(info.floor) &&
      (skill.rarity !== '신화' || (boss && (floorId !== 'EX' || state.exDepth >= 3)))) {
    const wins = state.bookWins[skill.id] = Math.min(info.wins, (state.bookWins[skill.id] || 0) + 1);
    if (missingBook(state, assured)) return takeBook(state, assured);
    if (wins >= info.wins || rng() < (boss ? 0.35 : tier === '정예' ? 0.2 : 0.08)) return takeBook(state, skill);
    return false; // attempted this encounter's roll
  }
  return missingBook(state, assured) ? takeBook(state, assured) : null;
}
