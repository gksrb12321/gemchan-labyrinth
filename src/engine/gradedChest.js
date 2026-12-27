/** One additional chest per new expedition. The original purple chest is independent. */
import { getAppraisalPoolForBucket, RARITY_ORDER } from './appraiser.js';
import { createGear, rollGearTraits } from './gear.js';
import { partyLevel } from './party.js';
import { bookInfo, missingBook, takeBook } from './books.js';
import { createSeededRng } from './mapGenerator.js';
import { grantExtras } from './town.js';
import { skillElement } from './elements.js';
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

const SLOTS = { weapon:'무기', armor:'방어구', acc:'장신구' };

export function resolveGradedChest(args) {
  const { state, id, pending } = args;
  const grade = Number(id.at(-1));
  const options = [];
  const back = () => pending() ? resolveGradedChest(args) : { type:'none' };
  if (state.slotVouchers > 0) {
    options.push({ label:'부위 지정권 사용 · 장비 1개 확정', action:() => !pending() ? {type:'none'} : ({
      type:'modal', title:'보상 부위 선택',
      body:'부위를 고르면 최종 비용과 전투 위험을 확인할 수 있다. 해당 등급의 장비가 없으면 가장 가까운 낮은 등급으로 지급된다.',
      choices:[...Object.entries(SLOTS).map(([slot,label]) => ({
        label, action:() => chestPlan(args, { ticket:'slotVouchers', slot }),
      })), { label:'취소', action:back }],
    }) });
  }
  if (state.poisonVouchers > 0) {
    options.push({ label:'맹독 스킬북 지정권 사용', action:() => chestPlan(args, { ticket:'poisonVouchers' }) });
  }
  if (state.upgradeVouchers > 0) {
    options.push({
      label:grade < 4 ? '상자 승급권 사용 · ' + RARITY_ORDER[grade + 1] + ' 등급' : '승급권은 전설 등급까지만 사용 가능',
      disabled:grade >= 4,
      action:() => grade >= 4 ? { type:'none' } : chestPlan(args, { ticket:'upgradeVouchers' }),
    });
  }
  const chest = chestPlan(args);
  if (chest.choices) chest.choices.push(...options);
  return chest;
}

function chestPlan(args, { ticket, slot } = {}) {
  const { state, data, floorState, tileKey, id, pending, finish, report, inToxicMist } = args;
  const canPay = () => !ticket || state[ticket] > 0;
  if (!pending() || !canPay()) return { type:'none' };
  const { floorId, layout } = floorState;
  const grade = Number(id.at(-1)) + Number(ticket === 'upgradeVouchers');
  const row = CHESTS[grade];
  const title = RARITY_ORDER[grade] + ' 등급 상자';
  const poison = ticket === 'poisonVouchers';
  const poisonPool = () => availableBooks(state, data, floorId).filter(sk => skillElement(sk) === 'poison');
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
    floorId === 'B1F' ? '희귀 장비 1개 확정' : '장비 1개 확정 · 영웅 40%, 희귀 60%',
    mythic ? '장비 1개 확정 · 신화 1%, 전설 25%, 영웅 74%' : '장비 1개 확정 · 전설 25%, 영웅 75%',
  ][grade];
  const risk = [
    row.mimic && `미믹 ${row.mimic}%`,
    guardian && `${guardian.name} ${100 - row.mimic}%`,
  ].filter(Boolean).join(' · ');
  const voucher = slot ? '부위 지정권' : poison ? '맹독 스킬북 지정권' : '상자 승급권';
  const body = [
    ticket && ('개봉을 확정하면 ' + voucher + ' 1장을 사용한다. 전투에서 도주해도 사용한 지정권·승급권은 돌아오지 않는다.'),
    slot && (SLOTS[slot] + ' 장비 1개 확정 · 아래 장비 확률 대신 적용'),
    poison && (poisonPool().length ? '미습득 맹독 스킬북 1권 추가 · 받을 책이 없으면 책갈피 3개' : '이 층에 받을 맹독 책이 없어 책갈피 3개 추가'),
    `${cost} · ${risk}`,
    `파편 ${row.shards}개 · ${prize}`,
    chanceBook && `미습득 스킬북 추가 확률 ${chanceBook}%`,
    '전투가 시작되면 승리해야 내용물을 받는다. 도주하거나 전투 중 게임을 종료하면 상자는 사라진다.',
  ].filter(Boolean).join('\n');

  function open() {
    if (!pending() || limit() || !canPay()) return { type: 'none' };
    // A reload cannot turn a mimic into a safe opening. The seed is independent
    // of the position/grade draw and of RNG consumed by the battle.
    const rng = createSeededRng(layout.seed ^ 0x63686573);
    const mobId = rng() * 100 < row.mimic ? 'mimic_greed' : guardian?.id;
    if (ticket) state[ticket]--;
    if (row.hp) state.hp -= row.hp;
    if (row.mp) state.mp -= row.mp;
    finish();
    let paid = false;
    function award() {
      if (paid || state.floorStates[floorId] !== floorState || !state.inDungeon ||
          layout.packedMap[tileKey] !== id || !floorState.flags.clearedTiles[tileKey]) return;
      paid = true;
      const notes = awardChest(state,data,floorId,{grade,slot,poison,chanceBook},rng);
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
      { label: (ticket ? voucher + ' 1장 사용 확정' : '개봉한다') + ' · ' + cost, cls: 'btn-gold', disabled: limit(), action: open },
      ticket ? { label:'취소 · 원래 상자로', action:() => resolveGradedChest(args) } :
      { label: '지나간다', action: () => {
        if (pending()) { finish(); report(title + ' · 지나감'); }
        return { type: 'none' };
      } },
    ],
  };
}

// Node runs keep only a serializable payment plan until a guardian is defeated.
export function quoteNodeChest(state,data,node,payer,{ticket=null,slot=null}={}) {
  const grade=Number(node.chestId.at(-1))+Number(ticket==='upgradeVouchers');
  if (ticket!==null && (!['slotVouchers','upgradeVouchers','poisonVouchers'].includes(ticket) ||
      !(state[ticket]>0))) return {ok:false,reason:'missing_ticket'};
  if ((ticket==='slotVouchers' ? !Object.hasOwn(SLOTS,slot) : slot!==null) ||
      (ticket==='upgradeVouchers' && grade>4)) return {ok:false,reason:'invalid_ticket'};
  const m=state.party.find(m=>m.id===payer);
  const row=CHESTS[grade];
  const hp=row.hp||0,mp=row.mp||0;
  if (!m || m.hp<=hp || m.mp<mp) return {ok:false,reason:'chest_cost',hp,mp};
  return {ok:true,grade,ticket,slot,payer,hp,mp,mimicPct:row.mimic,guarded:grade>=4};
}

export function payNodeChest(s,d,node,q,lootSeed) {
  const {grade,ticket,slot,payer,hp,mp}=q;
  const m=s.party.find(m=>m.id===payer);
  m.hp-=hp; m.mp-=mp;
  if (ticket) s[ticket]--;
  const mobs=d.floors[s.currentFloor].monsters;
  const guard=grade>=4 ? mobs.find(mob=>mob.tier==='정예') || mobs[0] : null;
  const guardMobId=createSeededRng(lootSeed)()*100<CHESTS[grade].mimic?'mimic_greed':guard?.id??null;
  return {chestId:node.chestId,grade,ticket,slot,payer,guardMobId,lootSeed};
}

export function awardNodeChest(state,data,plan) {
  const rng=createSeededRng(plan.lootSeed);
  rng(); // Guard roll was already paid at confirmation.
  return awardChest(state,data,state.currentFloor,{...plan,poison:plan.ticket==='poisonVouchers',
    chanceBook:CHESTS[plan.grade].book},rng);
}

function awardChest(state,data,floorId,{grade,slot,poison,chanceBook},rng) {
  const row=CHESTS[grade];
  const mythic=floorId==='B10F' || (floorId==='EX' && state.exDepth>=3);
  const poisonPool=()=>availableBooks(state,data,floorId).filter(sk=>skillElement(sk)==='poison');
  const notes = [`파편 +${row.shards}`];
  state.shards += row.shards;
  if (grade === 0) {
    state.gold += 16;
    state.potions += 1;
    notes.push('골드 +16', '포션 +1');
  }
  if (rng() * 100 < row.gear || slot) {
    let rank = Math.min(grade, 2);
    const roll = rng() * 100;
    if (grade === 4 && roll < 40) rank = 3;
    if (grade === 5) rank = roll < 25 ? 4 : mythic && roll < 26 ? 5 : 3;
    const candidates = () => getAppraisalPoolForBucket(BUCKETS[rank], floorId, data)
      .filter(id => !slot || data.gearsById[id].slot === slot);
    while (rank > 0 && !candidates().length) rank--;
    const pool = candidates();
    const gearId = pool[Math.floor(rng() * pool.length)];
    const traits = rollGearTraits(FLOOR_IDS.indexOf(floorId) + 1, rng(), partyLevel(state), state.exDepth);
    const gear = createGear(nextUid(state, 'g'), gearId, traits);
    state.inventoryGear.push(gear);
    notes.push(`[${RARITY_ORDER[rank]}] ${data.gearsById[gear.id].name}`);
  }
  if (poison) {
    const pool = poisonPool();
    const skill = pool[Math.floor(rng() * pool.length)];
    if (skill && takeBook(state, skill)) notes.push('맹독 스킬북 ' + skill.name);
    else notes.push(...grantExtras(state, { bookmarks:3 }));
  }
  // A guardian can itself drop a book. Do not award a second copy.
  if (chanceBook && rng() * 100 < chanceBook) {
    const books = availableBooks(state, data, floorId);
    const skill = books[Math.floor(rng() * books.length)];
    if (skill && takeBook(state, skill)) notes.push('스킬북 ' + skill.name);
  }
  return notes;
}
