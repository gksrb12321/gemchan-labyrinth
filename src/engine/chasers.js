import { nextUid } from './state.js';
import { getAppraisalPoolForBucket } from './appraiser.js';
import { bookInfo, missingBook, takeBook } from './books.js';
import { grantExtras } from './town.js';
import { ELEMENT_NAMES } from './elements.js';

/** Chasers have their own single-enemy records, separate from regular room rolls. */
let chasers = {};

export function installChasers(data) {
  const { floorChasers } = data.stage9Pack.chasers;
  if (floorChasers.length !== 10) throw Error('층별 추격자 10종이 필요합니다.');
  const byFloor = {};
  const byId = {};
  for (const mob of floorChasers) {
    if (byFloor[mob.floorId] || byId[mob.id] || !/^B([1-9]|10)F$/.test(mob.floorId) ||
        data.monstersById?.[mob.id] || !mob.pattern?.length || !mob.holdCounter?.enemyPoiseDmg ||
        !mob.weaknesses?.length || !mob.poise || mob.highRiskLoot?.rareFloorMaterial ||
        Object.values(mob.highRiskLoot?.guaranteedRelic?.rarityWeights || {}).reduce((a,b)=>a+b,0) !== 100) {
      throw Error('추격자 설정 오류 · ' + mob.id);
    }
    byFloor[mob.floorId] = byId[mob.id] = mob;
  }
  data.chasersById = byId;
  data.chasersByFloor = chasers = byFloor;
}

export const floorChaser = id => chasers[id];

export function createChaser(mob) {
  return {
    counter: mob.holdCounter, weaknesses: mob.weaknesses,
    streak: 0, strikes: 0, lastPower: 0, copyPower: 0, quiet: false,
    cycleDelay: 0, totals: { physical: 0, magic: 0 }, resist: null,
  };
}

const effects = {
  B1F: '다음 강타 −30% · 연속 공격 초기화',
  B2F: '이번 독 부여·독안개 차단',
  B3F: '이번 MP 증발·강탈 및 과전류 차단',
  B4F: '슬롯 동결 무효 · 냉기 −1',
  B5F: '관통률 절반 · 다음 턴 회피 −25%p',
  B6F: '이번 모방 취소',
  B7F: '필드 화상 차단 · 다음 턴 적 방어 −10',
  B8F: '연산 20 → 보호막 20 · 절단 회피',
  B9F: '적 감쇠 해제',
  B10F: '근원 순환 1턴 유예',
};

export function chaserHold(c) {
  const { counter: h } = c.chaser;
  if (h.convertCalcToShield && c.calcGauge < h.convertCalcToShield) {
    return { id: 'focus', name: '집중 보호', effect: '전환하려면 연산 20 필요 · 집중 끊김 1회 방지' };
  }
  const id = { B2F:'vent', B3F:'ground', B4F:'thaw', B5F:'deflect', B7F:'exhaust', B8F:'convert' }[c.floorId] || 'chase';
  return { id, name: h.label.replace('보류 · ', ''), effect: effects[c.floorId] + ' · 자세 +' + h.enemyPoiseDmg };
}

export function holdOffChaser(c, action) {
  if (!action || action.id === 'focus') return;
  const s = c.chaser, h = s.counter;
  s.held = true;
  c.tactics.posture = Math.min(c.tactics.threshold, c.tactics.posture + h.enemyPoiseDmg);
  if (h.nextEnemyDmgReducePct) s.quiet = true;
  if (h.enemyDodgeReducePct || h.enemyDefDebuff) s.debuffTurn = c.turn + 1;
  if (h.stripEnemyMitigation) s.mitigation = false;
  // Skip this field now and repeat the same phase on the next turn.
  if (h.deferCoreCycleThisTurn) s.cycleDelay++;
}

export function beginChaserTurn(c) {
  const s = c.chaser;
  s.held = false;
  s.copyPower = s.lastPower;
  s.lastPower = 0;
  if (s.counter.stripEnemyMitigation && c.turn === 1) s.mitigation = true;
  if (s.counter.deferCoreCycleThisTurn) {
    if (c.tactics.exposed) s.resist = null;
    else if (c.turn % 2 === 0) {
      const { magic, physical } = s.totals;
      s.resist = physical + magic ? (magic > physical ? 'magic' : 'physical') : null;
    }
    s.totals = { physical: 0, magic: 0 };
  }
  if (s.counter.nextEnemyDmgReducePct) {
    s.streak = s.strikes > 0 && s.strikes === c.skillsCastThisTurn && !c.heldAction ? s.streak + 1 : 0;
    s.strikes = 0;
  }
}

export function chaserDefense(c) {
  let def = c.enemy.def;
  const s = c.chaser;
  if (s?.counter.cleanseSelfChill) def += c.playerChill * 4;
  if (s && s.debuffTurn === c.turn) def -= s.counter.enemyDefDebuff || 0;
  return Math.max(0, def);
}

export function chaserPower(c, opts, kind) {
  const s = c.chaser;
  if (!s) return 1;
  const weak = s.weaknesses.includes(ELEMENT_NAMES[opts.element || kind]);
  return (weak ? 1.2 : 1) * (s.resist === kind ? 0.65 : 1) * (s.mitigation ? 0.8 : 1);
}

export function chaserIntent(c, move) {
  const s = c.chaser;
  if (!s) return move;
  if (s.counter.pierceRatioReducePct) {
    // Both odd turns pierce. The two spear attacks alternate around a guard.
    return { ...move, pierceShield: c.turn % 2 === 1 };
  }
  if (move.type === 'freeze_slot') return { ...move, freezeSlot: true };
  if (move.type === 'silence_cast') return { ...move, silencePlayer: true };
  if (move.type === 'copy_counter' && s.held) return { type:'cancel', label:'수면 교란 · 모방 취소', dmg:0 };
  if (move.poison && s.held && s.counter.blockEnemyPoisonThisTurn) return { ...move, poison:0 };
  if (move.mpDrain && s.held && s.counter.blockMpDrainThisTurn) return { ...move, mpDrain:0 };
  return move;
}

export function chaserIncoming(state, c, intent, raw) {
  const s = c.chaser;
  if (s.counter.nextEnemyDmgReducePct && intent.type === 'heavy') {
    raw *= s.quiet ? 1 - s.counter.nextEnemyDmgReducePct / 100 : s.streak >= 2 ? 1.25 : 1;
  }
  if (s.counter.blockEnemyPoisonThisTurn) raw *= 1 + 0.08 * Math.min(5, c.playerPoison);
  if (intent.type === 'proto_beam' && state.mp >= 25) raw *= 1.25;
  if (intent.type === 'copy_counter') raw += s.copyPower * 0.55;
  if (intent.type === 'sever_calc' && !s.held && c.calcGauge >= 60) raw += c.calcGauge * 0.5;
  return Math.round(raw);
}

export function afterChaserIntent(ctx, intent) {
  const { combat:c, addLog } = ctx;
  const s = c.chaser;
  if (s.counter.nextEnemyDmgReducePct && intent.type === 'heavy') {
    s.quiet = false;
    s.streak = 0;
  }
  if (s.counter.convertCalcToShield && !s.held && c.calcGauge >= 60) {
    c.calcGauge -= 25;
    addLog(c, '무음 절단 · 연산 −25', 'c-red');
  }
  if (s.counter.stripEnemyMitigation && intent.type === 'axiom_judgment' && !s.held) s.mitigation = true;
  if (s.counter.deferCoreCycleThisTurn) c.enemy.calcGauge = Math.min(100, c.enemy.calcGauge + 25);
}

export function grantChaserRewards(ctx, hunter, relic) {
  const { state, data, rng } = ctx;
  const { highRiskLoot: loot, floorId } = hunter;
  const { rarityWeights, guaranteedAffixCount } = loot.guaranteedRelic;
  let roll = rng() * 100;
  for (const [grade, weight] of Object.entries(rarityWeights)) {
    roll -= weight;
    if (roll < 0) { relic.rolledRarity = grade; break; }
  }
  if (guaranteedAffixCount) relic.guaranteedAffixCount = guaranteedAffixCount;
  const notes = grantExtras(state, loot);
  if (loot.catalystChance && rng() < loot.catalystChance) {
    state.catalysts++;
    notes.push('촉매 +1');
  }
  if (loot.consumables?.suppressants) {
    state.suppressants += loot.consumables.suppressants;
    notes.push('억제제 +' + loot.consumables.suppressants);
  }
  if (loot.guaranteedCursedEngravingRelic || (loot.cursedEngravingRelicChance && rng() < loot.cursedEngravingRelicChance)) {
    const pool = getAppraisalPoolForBucket('cursedEng', floorId, data);
    const id = pool[Math.floor(rng() * pool.length)];
    state.engravingsBag.push({ uid:nextUid(state,'e'), id, state:'active', progress:0 });
    notes.push('저주 각인 · ' + data.engravingsById[id].name);
  }
  const chance = loot.skillBookChance;
  let book = null;
  if (chance && rng() < chance.chance) {
    const books = data.skills.filter(sk => missingBook(state, sk) && sk.rarity !== '신화' &&
      (!chance.minRarity || sk.rarity === chance.minRarity) &&
      data.floorOrder.indexOf(bookInfo(sk).floor) <= data.floorOrder.indexOf(chance.floorId));
    if (books.length) book = takeBook(state, books[Math.floor(rng() * books.length)]);
    else notes.push(...grantExtras(state, { bookmarks: chance.fallbackBookmarks }));
  }
  return { notes, book };
}
