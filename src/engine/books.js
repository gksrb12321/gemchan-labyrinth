/** One guaranteed lesson from each guardian, plus a persistent target for every book. */
import { townEffects } from './town.js';
import { grantSkillBook, hasSkillBook, isFloorUnlocked } from './state.js';

export const FIRST_GUARDIAN_BOOK = Object.freeze({
  B1F: 'purge_veil', B2F: 'spark_tap', B3F: 'cryo_reserve', B4F: 'triple_dart',
  B5F: 'phase_drain', B6F: 'shatter_lance', B7F: 'flare_nova', B8F: 'sk_briar_hammer',
  B9F: 'disrupt_ray', B10F: 'sk_storm_verdict',
});

// [first eligible floor, bindings needed]. Save the win count so a partially
// filled binding survives returns and switching targets, including old saves.
const grades = { 일반: [1,2], 고급: [2,2], 희귀: [3,3], 영웅: [5,4], 전설: [7,6], 신화: [10,8] };
export const WINS_PER_BINDING = 3;
export const BOOK_ODDS = Object.freeze({ 일반: 0.08, 정예: 0.20, 수문장: 0.35, '최종 보스': 0.35 });

export function bookInfo(skill) {
  if (!Object.hasOwn(grades, skill?.rarity) || skill.unlockedByDefault) return null;
  const [level, bindings] = grades[skill.rarity];
  const guaranteed = Object.keys(FIRST_GUARDIAN_BOOK).find(f => FIRST_GUARDIAN_BOOK[f] === skill.id);
  return { floor: 'B' + level + 'F', guaranteed, bindings, wins: bindings * WINS_PER_BINDING };
}

export function canBuyLesson(sk) {
  return sk?.rarity === '일반' && sk.requiresSkillBook === false && !sk.unlockedByDefault &&
    Number.isSafeInteger(sk.learnCostShards) && sk.learnCostShards > 0;
}

export function validateBookCatalog(data) {
  const paid = data.skills.filter(canBuyLesson);
  if (paid.length > 4) throw new Error('일반 유료 강의는 4종까지 등록할 수 있어요.');
  for (const sk of data.skills) {
    if (!sk.unlockedByDefault && (!bookInfo(sk) ||
        (!canBuyLesson(sk) && (!sk.requiresSkillBook || sk.learnCostShards !== 0)))) {
      throw new Error('스킬북 또는 수강료 오류 · ' + sk.id);
    }
    if (sk.owner==='gptchan' && sk.unlockedByDefault && !sk.mastery) continue;
    const { levels, branchLevel, branches } = sk.mastery;
    if (levels.length !== 10 || branchLevel !== 5 || branches.map(b => b.id).join('') !== 'AB' ||
        !levels.every((step, i) => step.level === i + 1 && (i ? step.xp > levels[i - 1].xp : step.xp === 0)
        && (step.level < branchLevel || (step.branches?.A && step.branches?.B)))) {
      throw new Error('숙련 단계 오류 · ' + sk.id);
    }
  }
  for (const id of Object.values(FIRST_GUARDIAN_BOOK)) {
    if (!bookInfo(data.skillsById[id])) throw new Error('수문장 스킬북 누락 · ' + id);
  }
}

export function getBindingProgress(state, skill) {
  const info = bookInfo(skill);
  if (!info) return null;
  const raw = state.bookWins?.[skill.id];
  const e=townEffects(state,'library');
  const step=skill.rarity==='신화' ? WINS_PER_BINDING :
    Math.max(e.skillBookPityMinKills || 2,WINS_PER_BINDING-(e.skillBookPityKillsReduce || 0));
  // Persist equivalent R1 wins. Normal/elite wins can contribute 3/2 units.
  const wins = (typeof raw==='number' && Number.isSafeInteger(raw*2)) ? Math.max(0, Math.min(raw, info.wins)) : 0;
  return {
    ...info, earned: Math.floor(wins / WINS_PER_BINDING), partialWins: Math.floor((wins % WINS_PER_BINDING)*step/WINS_PER_BINDING),
    won: wins, remaining: Math.ceil((info.wins-wins)*step/WINS_PER_BINDING), step,
  };
}

export function missingBook(state, skill) {
  if (!bookInfo(skill) || hasSkillBook(state, skill.id)) return false;
  const owner=skill.owner ?? 'gemchan';
  const reader=state.party ? state.party.find(m=>m.id===owner) : state;
  if (reader?.memberId && reader.memberId!==owner) return false;
  return !!reader && !reader.unlockedSkills.includes(skill.id);
}

export function normalizeBooks(state, data) {
  state.bookCredit=Number.isSafeInteger(state.bookCredit) && state.bookCredit>0 ? state.bookCredit%100 : 0;
  const progress = {};
  for (const sk of data?.skills || []) {
    if (!missingBook(state, sk)) continue;
    const { won } = getBindingProgress(state, sk);
    if (won) progress[sk.id] = won;
  }
  state.bookWins = progress;
  if (!missingBook(state, data?.skillsById?.[state.trackedBook])) state.trackedBook = null;
}

export function clearBookTracking(state, id) {
  if (state.trackedBook === id) state.trackedBook = null;
  if (state.bookWins) delete state.bookWins[id];
}

export function takeBook(state, skill) {
  if (!missingBook(state, skill) || !grantSkillBook(state, skill.id).added) return null;
  clearBookTracking(state, skill.id);
  return skill;
}

function duplicateBook(state) {
  const bonus=townEffects(state,'library').duplicateSkillBookYieldPct || 0;
  const credit=(state.bookCredit || 0)+100+bonus;
  state.bookCredit=credit%100;
  state.bookmarks=(state.bookmarks || 0)+Math.floor(credit/100);
  state.shards+=Math.round(4*(1+bonus/100));
}
export function bookChance(state,tier) {
  return BOOK_ODDS[tier]*(1+(townEffects(state,'library').unlearnedSkillBookWeightPct || 0)/100);
}
export function canBind(state,data) {
  const sk=data.skillsById[state.trackedBook];
  return !state.inDungeon && missingBook(state,sk) && sk.rarity!=='신화' && isFloorUnlocked(state,bookInfo(sk).floor);
}
export function useBookmark(state,data,target) {
  if(state.inDungeon || !(state.bookmarks>=1)) return false;
  if(target===null) {
    state.bookmarks--;
    state.shards+=4;
    return '책갈피를 파편 4개로 교환했어!';
  }
  if(!canBind(state,data) || target!==state.trackedBook) return false;
  const sk=data.skillsById[target];
  const progress=getBindingProgress(state,sk);
  state.bookmarks--;
  if(progress.remaining<=1) {
    takeBook(state,sk);
    return sk.name+' 제본 완료! 가방에서 읽어 봐.';
  }
  state.bookWins ??= {};
  state.bookWins[target]=progress.won+WINS_PER_BINDING/progress.step;
  return sk.name+' 제본 진도 +1승';
}

function eligibleBook(state, data, sk, floorId, tier) {
  if (!missingBook(state, sk)) return false;
  if (sk.rarity === '신화') {
    return (floorId === 'B10F' && tier === '최종 보스') ||
      (floorId === 'EX' && tier === '수문장' && state.exDepth >= 3);
  }
  return data.floorOrder.indexOf(floorId) >= data.floorOrder.indexOf(bookInfo(sk).floor);
}

export function huntBook(state, data, { floorId, tier, rng = Math.random, guaranteed }) {
  if (!state.inDungeon || state.currentFloor !== floorId || !data.floorOrder.includes(floorId) ||
      !Object.hasOwn(BOOK_ODDS, tier)) return null;
  const boss = ['수문장', '최종 보스'].includes(tier);
  const first = boss && !state[floorId.toLowerCase() + 'Cleared'];
  const fixed = guaranteed || (first && data.skillsById[FIRST_GUARDIAN_BOOK[floorId]]);
  const skill = data.skillsById[state.trackedBook];
  const chance = bookChance(state,tier);
  if (first && fixed && !missingBook(state,fixed)) duplicateBook(state);

  if (eligibleBook(state, data, skill, floorId, tier)) {
    const progress = getBindingProgress(state, skill);
    state.bookWins ??= {};
    const gain=boss ? 1 : WINS_PER_BINDING/progress.step;
    const complete=progress.won+gain>=progress.wins;
    state.bookWins[skill.id] = Math.min(progress.wins, progress.won + gain);
    if (missingBook(state, fixed)) {
      // The reward for binding is separate from a guaranteed drop. Neither
      // guarantee may be deferred when the last required win is a guardian.
      const drop = takeBook(state, fixed);
      if (fixed.id !== skill.id && complete) takeBook(state, skill);
      return drop;
    }
    if (complete || rng() < chance) return takeBook(state, skill);
    return null;
  }

  if (missingBook(state, fixed)) return takeBook(state, fixed);
  // A single draw both checks the drop and selects an unowned local book.
  // Adding more books to the pool must not inflate the chance per victory.
  const pool = data.skills.filter(sk => eligibleBook(state, data, sk, floorId, tier));
  if (!pool.length) {
    if (!fixed && townEffects(state,'library').duplicateSkillBookYieldPct && rng()<BOOK_ODDS[tier]) duplicateBook(state);
    return null;
  }
  const roll = rng();
  return roll < chance ? takeBook(state, pool[Math.floor(roll * pool.length / chance)]) : null;
}
