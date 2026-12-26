import { EQUIP_SLOT_ORDER, nextUid, validId } from './state.js';
import { rankOf, isForbidden, forbiddenCount, MAX_FORBIDDEN } from './engravingEffects.js';
import { workshopPrice, alchemyXp, awardAlchemyXp, catalystRefund } from './town.js';

export function engravingPrice(state, cost) {
  return { ...workshopPrice(state,cost.gold,cost.shards,'engraving'), catalysts:cost.catalysts };
}

export function usableEngravings(state) {
  // An assigned engraving is in a socket, even on spare equipment. A corrupt
  // save with a repeated UID must never make that copy available for crafting.
  const seen = new Set(), blocked = new Set();
  for (const gear of state.inventoryGear) for (const e of gear.engravings || []) blocked.add(e?.uid);
  for (const preset of state.presets || []) {
    for (const uid of Object.values(preset?.equipped || {})) blocked.add(uid);
    for (const uid of preset?.engravingUids || []) blocked.add(uid);
  }
  for (const e of state.engravingsBag) {
    if (seen.has(e?.uid)) blocked.add(e?.uid);
    seen.add(e?.uid);
  }
  return state.engravingsBag.filter(e => validId(e?.uid) && !blocked.has(e.uid) && !e.locked && !e.inPreset && !e.equipped && !isForbidden(e));
}

export function promotionStep(data, e) {
  if (!e || isForbidden(e)) return null;
  const db = data.engravingsById[e.id];
  const step = data.engravingPromotions.steps.find(r => r.fromRank === rankOf(e));
  const cost = step?.costByTier[db?.mutated ? 'mutated' : db?.tier];
  return cost ? { ...step,cost } : null;
}

function failure(reason, text) {
  return {ok:false,reason,gem:{mood:'annoyed',text}};
}

export function quoteEngravingCraft(state,data,{type,recipeId,uids}={}) {
  if (state.inDungeon) return failure('in_dungeon','귀환한 뒤에 각인을 합성해 줘.');
  if (!Array.isArray(uids) || uids.length < 2 || uids.length > 3 || uids.length !== new Set(uids).size || !uids.every(validId))
    return failure('invalid_uids','서로 다른 각인을 직접 골라 줘.');
  const bag = usableEngravings(state);
  const pieces = uids.map(uid => bag.find(e => e.uid === uid));
  if (pieces.some(e => !e)) return failure('protected',data.engravingPromotions.gemDialogues.blockedEquippedOrLocked);

  let resultId, rank, cost, xp;
  if (type === 'promote') {
    const [base,...rest] = pieces;
    const step = promotionStep(data,base);
    if (!step) return failure('not_promotable','이 각인은 더 승급할 수 없어.');
    const req = step.materialRequirement;
    if (![req, req.altMaterial].some(r => r && r.count === rest.length &&
        rest.every(e => e.id === base.id && rankOf(e) >= r.minRank)))
      return failure('invalid_materials','본체와 같은 각인으로 단계와 수량을 맞춰 줘.');
    rank = step.toRank;
    resultId = base.id;
    cost = engravingPrice(state,step.cost);
    xp = step.alchemyProficiencyXp;
  } else if (type === 'forbidden') {
    const recipe = data.forbiddenFusions.recipes.find(r => r.id === recipeId);
    if (!recipe || pieces.length !== 2 || !recipe.ingredients.every(id => pieces.some(e => e.id === id)))
      return failure('invalid_recipe','금기 융합식에 맞는 두 각인을 골라 줘.');
    rank = 1;
    resultId = recipe.id;
    cost = engravingPrice(state,recipe.cost);
    xp = 10;
  } else return failure('invalid_recipe','제작 방식을 다시 골라 줘.');
  const canPay = Object.entries(cost).every(([k,n]) => Number.isSafeInteger(state[k] ?? 0) && (state[k] ?? 0) >= n);
  return {ok:true,type,recipeId,uids:[...uids],resultId,rank,cost,baseXp:xp,xp:alchemyXp(state,xp),canPay,
    signature:JSON.stringify([pieces,cost,rank,resultId,alchemyXp(state,xp)])};
}

export function applyEngravingCraft(state,data,request,rng=Math.random) {
  const quote = quoteEngravingCraft(state,data,request);
  if (!quote.ok) return quote;
  if (request.signature !== undefined && request.signature !== quote.signature)
    return failure('stale_quote','재료나 비용이 바뀌었어. 다시 골라 줘.');
  if (!quote.canPay) return failure('insufficient_funds','골드와 파편, 촉매 보유량을 확인해 줘.');
  const {type,rank,cost,resultId,uids,xp} = quote;
  const bag = state.engravingsBag;
  let result, text;
  if (type === 'promote') {
    result = bag.find(e => e.uid === uids[0]);
    result.rank = rank;
    text = data.engravingPromotions.gemDialogues[rank === 2 ? 'promoteToII' : 'promoteToIII'];
  } else {
    const occupied = new Set([...bag, ...state.inventoryGear.flatMap(g=>g.engravings || [])].map(e=>e.uid));
    if (!Number.isSafeInteger(state.uidSeq) || state.uidSeq > Number.MAX_SAFE_INTEGER - occupied.size - 1) state.uidSeq = 20;
    let uid;
    do { uid = nextUid(state,'e'); } while (occupied.has(uid));
    result = {uid,id:resultId,rank,state:'active',progress:0};
    bag.push(result);
    text = data.engravingsById[resultId].gemDialogue.onCraft;
  }
  state.engravingsBag = bag.filter(e => e === result || !uids.includes(e.uid));
  state.gold -= cost.gold;
  state.shards -= cost.shards;
  if (cost.catalysts) state.catalysts -= cost.catalysts;
  const refunded = cost.catalysts ? catalystRefund(state,cost.shards,rng) : 0;
  awardAlchemyXp(state,quote.baseXp);
  if (refunded) text += ' 파편 '+refunded+'개 환급!';
  return {ok:true,result,resultId,cost,refunded,xp,gem:{mood:'overclock',text}};
}

export function promoteEngraving(state,data,baseUid,materialUids,rng) {
  const rest = Array.isArray(materialUids) ? materialUids : [materialUids];
  return applyEngravingCraft(state,data,{type:'promote',uids:[baseUid,...rest]},rng);
}

export function fuseForbidden(state,data,recipeId,uids,rng) {
  return applyEngravingCraft(state,data,{type:'forbidden',recipeId,uids},rng);
}

// Old rank-I instances have no rank key. Keep them verbatim on a round trip.
// An illegal third equipped fusion is returned to the bag, never destroyed.
export function normalizeEngravings(state,data) {
  if (!data?.engravingsById) return;
  const valid = e => validId(e?.id) && Object.hasOwn(data.engravingsById,e.id);
  state.engravingsBag = Array.isArray(state.engravingsBag) ? state.engravingsBag.filter(valid) : [];
  for (const g of state.inventoryGear) g.engravings = g.engravings.filter(valid);
  for (const e of [...state.engravingsBag,...state.inventoryGear.flatMap(g=>g.engravings)]) {
    if (isForbidden(e)) Object.assign(e,{state:'active',rank:1,progress:0});
    else if (e.rank !== undefined) e.rank = rankOf(e);
    if (e.locked !== undefined) e.locked = e.locked === true;
  }
  let worn = 0;
  const visited = new Set();
  for (const slot of EQUIP_SLOT_ORDER) {
    const gear = state.inventoryGear.find(g=>g.uid === state.equipped[slot]);
    if (!gear) continue;
    if (visited.has(gear.uid)) { state.equipped[slot] = null; continue; }
    visited.add(gear.uid);
    gear.engravings = gear.engravings.filter(e=>{
      if (!isForbidden(e) || ++worn <= MAX_FORBIDDEN) return true;
      state.engravingsBag.push(e);
      return false;
    });
  }
  for (const preset of state.presets) {
    if (!preset || forbiddenCount(state,preset.equipped) <= MAX_FORBIDDEN) continue;
    const kept = {};
    for (const slot of EQUIP_SLOT_ORDER) {
      kept[slot] = preset.equipped[slot];
      if (forbiddenCount(state,kept)>MAX_FORBIDDEN) kept[slot] = null;
    }
    preset.equipped = kept;
  }
}
