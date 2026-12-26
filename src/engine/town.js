/** Persistent town investments. Every level adds effects, repeated keys replace earlier totals. */
import {isFloorUnlocked,addProficiencyXp} from './state.js';

let facilities = {};
const ids = ['inn','workshop','library','appraiser'];
const nat = n => Number.isSafeInteger(n) && n > 0 ? n : 0;
const empty = Object.freeze({});
export const TOWN_RESOURCES = ['affixDust','bookmarks','slotVouchers','poisonVouchers','upgradeVouchers'];

export function configureTown(pack) {
  if (pack.meta.targetSaveVersion !== 9 || pack.townUpgrades.maxLevel !== 5) throw Error('도시 투자 데이터 버전 오류');
  const catalog = pack.townUpgrades.facilities;
  const levels = {};
  for (const id of ids) {
    const rows = catalog[id]?.levels;
    if (rows?.length !== 5 || rows.some((r,i)=>r.lv!==i+1 || !nat(r.cost.gold) || !nat(r.cost.shards))) {
      throw Error('도시 투자 단계 오류 · '+id);
    }
    levels[id] = [empty];
    for (const row of rows) levels[id].push(Object.freeze({...levels[id].at(-1),...row.effects}));
  }
  facilities = levels;
}

export function initialTown() {
  return {
    townUpgrades: Object.fromEntries(ids.map(id=>[id,0])),
    ...Object.fromEntries(TOWN_RESOURCES.map(id=>[id,0])),
    extraBooking:null, extraBlessing:null, postRestShield:false, bossWelcomeUsed:false,
    storedPotions:0, extractedAffixes:[], appraisalCredit:0,alchemyCredit:0,bookCredit:0,
  };
}
export function townLevel(state,id) {
  return Math.min(5,nat(state?.townUpgrades?.[id]));
}
export function townEffects(state,id) {
  return facilities[id]?.[townLevel(state,id)] || empty;
}
export function presetCount(state) {
  return 3+(townEffects(state,'library').presetSlotsAdd || 0);
}
export function normalizeTown(state) {
  const from = state.townUpgrades;
  state.townUpgrades = Object.fromEntries(ids.map(id=>[id,Math.min(5,nat(from?.[id]))]));
  for (const key of TOWN_RESOURCES) state[key] = nat(state[key]);
  state.alchemyCredit=nat(state.alchemyCredit)%100;
  state.appraisalCredit=nat(state.appraisalCredit)%100;
  state.storedPotions = state.inDungeon ? nat(state.storedPotions) : 0;
  state.postRestShield = state.postRestShield === true && townLevel(state,'inn')>=2;
  state.bossWelcomeUsed = !!state.inDungeon && state.bossWelcomeUsed === true;
}

export function investmentQuote(state,data,id) {
  if (!ids.includes(id)) return {ok:false,reason:'invalid'};
  const lv = townLevel(state,id);
  const facility = data.stage9Pack.townUpgrades.facilities[id];
  const row = facility.levels[lv];
  const reason = state.inDungeon ? 'in_dungeon' : !row ? 'max' :
    !isFloorUnlocked(state,row.unlockFloor) ? 'floor' :
    !(state.gold>=row.cost.gold && state.shards>=row.cost.shards) ? 'funds' : null;
  return {ok:!reason,reason,lv,row,facility};
}

export function investTown(state,data,id,expectedLevel) {
  const q = investmentQuote(state,data,id);
  if (!q.ok) return q;
  if (expectedLevel != null && q.lv!==expectedLevel) return {ok:false,reason:'changed'};
  state.gold -= q.row.cost.gold;
  state.shards -= q.row.cost.shards;
  state.townUpgrades[id] = q.row.lv;
  if (id==='library') while(state.presets.length < presetCount(state)) state.presets.push(null);
  return {ok:true,level:q.row.lv,gem:{mood:'happy',text:q.row.gemDialogue}};
}
export const discounted = (price,pct=0) => price ? Math.max(1,Math.round(price*(100-pct)/100)) : 0;
export function workshopPrice(state,gold,shards,kind) {
  const e=townEffects(state,'workshop');
  const discount=kind==='quality' ? e.qualityPolishShardDiscountPct :
    kind==='engraving' ? e.engravingCraftShardDiscountPct : 0;
  return {gold:discounted(gold,e.workshopGoldDiscountPct),shards:discounted(shards,discount)};
}
function alchemyHundredths(state,n) {
  return n*(100+(townEffects(state,'workshop').alchemyXpBonusPct || 0))+(state.alchemyCredit || 0);
}
export function alchemyXp(state,n) {
  return Math.floor(alchemyHundredths(state,n)/100);
}
export function awardAlchemyXp(state,n) {
  const xp=alchemyHundredths(state,n);
  state.alchemyCredit=xp%100;
  return addProficiencyXp(state,'alchemy',Math.floor(xp/100));
}
export function catalystRefund(state,paidShards,rng=Math.random) {
  const e=townEffects(state,'workshop');
  if (!nat(paidShards) || !e.catalystJobShardRefundChancePct || rng()*100>=e.catalystJobShardRefundChancePct) return 0;
  const refund=Math.floor(paidShards*e.catalystJobShardRefundRatio);
  state.shards+=refund;
  return refund;
}

// Crystal dust polishes equipment. One bookmark advances a binding by one eligible win.
export function grantExtras(state,rewards={}) {
  const crystal=rewards.affixCrystal;
  const totalDust=nat(rewards.affixDust)+nat(crystal?.rank)*nat(crystal?.count)*3;
  const items=[
    ['affixDust','수식어 가루',totalDust],
    ['bookmarks','책갈피',nat(rewards.bookmarks)+nat(rewards.skillBookShards)],
    ['slotVouchers','상자 부위 지정권',Number(rewards.chestTargetVoucher==='slot_pick')],
    ['poisonVouchers','맹독 스킬북 지정권',Number(rewards.chestTargetVoucher==='book_poison')],
    ['upgradeVouchers','상자 승급권',nat(rewards.chestUpgradeVoucher?.steps)],
  ];
  const notes=[];
  for(const [key,name,n] of items) if(n) {
    state[key]=nat(state[key])+n;
    notes.push(name+' +'+n);
  }
  return notes;
}

// One-way, fixed-rate sink. No payout in the other direction and no expedition access.
export function exchangeShards(state,n) {
  if(state.inDungeon || ![10,50,250,1000].includes(n) || !(state.gold>=2*n) || !Number.isSafeInteger(state.shards+n)) return false;
  state.gold-=2*n;
  state.shards+=n;
  return true;
}
