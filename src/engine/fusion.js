/** A quote is a snapshot. Recompute from the two UIDs before consuming any resources. */
import { validId, FLOOR_IDS, isFloorUnlocked } from './state.js';
import { getAppraisalPoolForBucket, RARITY_ORDER, engravingCollisions } from './appraiser.js';
import { getGearInfo, normalizeGearTraits, canInscribe, canWear, DROP_LEVELS, modifier, affixLabel, affixSlots, hasReserve } from './gear.js';
import { townEffects, workshopPrice } from './town.js';
import { clampVitals } from './stats.js';

import { ownerOf, inPreset, partyLevel } from './party.js';
export function protectedMaterial(state, gear) {
  if (state.party) return !!(gear.locked || gear.fractured || ownerOf(state,gear.uid) || inPreset(state,gear.uid));
  return gear.locked || gear.fractured || Object.values(state.equipped).includes(gear.uid)
    || state.presets.some(p => p && Object.values(p.equipped).includes(gear.uid));
}

function unique(state, uid) {
  if (!validId(uid)) return null;
  const found = state.inventoryGear.filter(g => g.uid === uid);
  return found.length === 1 ? found[0] : null;
}

export function fusionQuotes(state, data, kept, used) {
  const main = unique(state, kept);
  const donor = unique(state, used);
  if (state.inDungeon || !main || !donor || main === donor || main.fractured || protectedMaterial(state, donor)) return [];
  const a = data.gearsById[main.id], b = data.gearsById[donor.id];
  if (a?.partyOnly || b?.partyOnly || (state.party && protectedMaterial(state,main))) return [];
  if (!a || !b || a.slot !== b.slot || !Array.isArray(donor.engravings)) return [];
  if (!Array.isArray(main.engravings)) return [];
  if (donor.engravings.length || main.engravings.length) {
    const collisions = engravingCollisions(state);
    if ([...donor.engravings,...main.engravings].some(e => !validId(e?.uid) || collisions.has(e.uid))) return [];
  }
  const quotes = [];
  const signature = JSON.stringify([main, donor]);
  function add(op, title, gold, shards, patch, metal = 0) {
    if (![gold, shards].every(Number.isSafeInteger)) return;
    ({gold,shards}=workshopPrice(state,gold,shards,op));
    const result = {...main,...patch};
    if (!state.party && Object.values(state.equipped).includes(kept) && !canWear(state,result)) return;
    quotes.push({ op, title, gold, shards, metal, kept, used, signature, patch,
      description: getGearInfo({ ...main, ...patch }, data) + ' · 강화 +' + (patch.enhance ?? main.enhance),
      affordable: (state.metal || 0) >= metal && state.gold >= gold && state.shards >= shards });
  }
  const target = normalizeGearTraits(main), from = normalizeGearTraits(donor);
  if (target.quality < 120 && RARITY_ORDER.indexOf(b.rarity) >= RARITY_ORDER.indexOf(a.rarity) - 1) {
    const gain = from.quality > target.quality ? Math.min(6, from.quality - target.quality) : 2;
    const quality = Math.min(120, target.quality + gain);
    add('quality', '본체 합성 · 품질 ' + target.quality + ' → ' + quality, 90, 75, {quality});
  }
  const level = Math.min(target.level + 4 + (townEffects(state,'workshop').reforgeMaxLevelStepAdd || 0), from.level, partyLevel(state));
  if (level > target.level) {
    const n = level - target.level;
    add('level', '재단조 · 장비 Lv.' + target.level + ' → ' + level, n * 55, n * 40, {level,itemLv:level,reqLv:Math.max(1,level-2)});
  }
  const inherit = donor.enhance > main.enhance;
  const cost = [80 + 20 * donor.enhance, 50 + 15 * donor.enhance];
  if (inherit) add('enhance', '강화 계승 · +' + main.enhance + ' → +' + donor.enhance, ...cost, {enhance: donor.enhance});
  const own = affixSlots(main,data);
  for (const entry of Object.values(affixSlots(donor,data))) {
    const {id,tier} = entry;
    if (!canInscribe(data,main,id)) continue;
    const key = modifier(data,id).type;
    const current = own[key];
    const same = current?.id === id;
    const merge = same && current.tier === tier && tier < 3;
    const next = {id, tier: merge ? tier+1 : tier};
    const label = affixLabel(next,data);
    if (hasReserve(a) && !same && own.reserve?.id !== id) {
      add('reserve-'+id,'예비 보관 · '+label,75,90,{affixes:{...own,reserve:entry}});
    }
    if (same && current.tier >= next.tier) continue;
    const affixes = {...own,[key]:next};
    if (affixes.reserve?.id === id) delete affixes.reserve;
    const change = {affixes, affixId:null, inscription:id};
    const price = merge ? (tier === 1 ? [95,140] : [240,360]) : [75,90];
    const replace = current ? affixLabel(current,data)+' → ' : '';
    add('move-' + id, (merge?'수식어 승급 · ':'이식 · ')+replace+label,...price,change);
    if (inherit) add('both-' + id, '강화 +' + donor.enhance + ' 계승 및 이식 · ' + replace + label,
      cost[0] + price[0], cost[1] + price[1], {...change,enhance:donor.enhance});
  }

  const rank = RARITY_ORDER.indexOf(a.rarity);
  if (a.rarity === b.rarity && rank >= 0 && rank < 3) {
    const floor = FLOOR_IDS.filter(f=>isFloorUnlocked(state,f)).at(-1);
    const bucket = ['uncommonGear','rareGear','epicGear'][rank];
    const options = [...new Set(getAppraisalPoolForBucket(bucket,floor,data))]
      .filter(id=>data.gearsById[id].slot === a.slot);
    const price = [[140,90],[320,240],[680,520]][rank];
    // Always two distinct, already unlocked designs. The player sees both before paying.
    if (options.length >= 2) {
      const start = (Object.keys(data.gearsById).indexOf(a.id) + Object.keys(data.gearsById).indexOf(b.id)) % options.length;
      for (const id of [options[start],options[(start+1)%options.length]]) {
        const db = data.gearsById[id];
        const level = Math.max(target.level,from.level);
        const quality = Math.floor((target.quality+from.quality)/2);
        const patch = {id,level,itemLv:level,reqLv:Math.max(1,level-2),quality,affixId:null,inscription:null,affixes:undefined};
        add('promote-'+id, '승급 · ['+db.rarity+'] '+db.name,...price,patch,4);
      }
    }
  }
  return quotes;
}

export function promotionModifiers(state,data,quote) {
  if (!quote?.metal) return [];
  const entries = new Map();
  for (const uid of [quote.kept,quote.used]) {
    const gear = unique(state,uid);
    if (!gear) return [];
    for (const entry of Object.values(affixSlots(gear,data))) {
      if (canInscribe(data,quote.patch,entry.id) && (entries.get(entry.id)?.tier || 0)<entry.tier) entries.set(entry.id,entry);
    }
  }
  return [...entries.values()];
}

export function singleGearAction(state,data,uid,op) {
  const gear = unique(state,uid);
  if (!gear || state.inDungeon || gear.fractured) return {ok:false};
  if (data.gearsById[gear.id]?.partyOnly || (state.party && protectedMaterial(state,gear))) return {ok:false};
  const slots = affixSlots(gear,data);
  if (op === 'free' && gear.freeReforge) {
    const highest = FLOOR_IDS.findLastIndex(id=>isFloorUnlocked(state,id));
    const limit = highest === 10 ? 36+2*((state.exMaxDepth || 1)-1) : DROP_LEVELS[highest];
    const itemLv = Math.min(partyLevel(state),limit);
    if (itemLv <= gear.itemLv) return {ok:false};
    Object.assign(gear,normalizeGearTraits({...gear,itemLv}),{freeReforge:false});
  } else if (op === 'swap' && slots.reserve) {
    const key = modifier(data,slots.reserve.id).type;
    const before = slots[key];
    slots[key] = slots.reserve;
    if (before) slots.reserve=before;
    else delete slots.reserve;
    gear.affixes = slots;
    gear.inscription = slots[key].id;
  } else return {ok:false};
  clampVitals(state,data);
  return {ok:true,returned:0,description:getGearInfo(gear,data)};
}

export function applyFusion(state, data, quote, keepMod = null) {
  const now = fusionQuotes(state, data, quote.kept, quote.used).find(q => q.op === quote.op);
  if (!now || now.signature !== quote.signature || now.gold !== quote.gold ||
      now.metal !== quote.metal || now.shards !== quote.shards || now.description !== quote.description) return {ok: false, reason: 'changed'};
  if (!now.affordable) return {ok: false, reason: 'funds'};
  const main = unique(state, now.kept), donor = unique(state, now.used);
  if (keepMod) {
    const mod = promotionModifiers(state,data,now).find(entry=>entry.id===keepMod);
    if (!mod) return {ok:false,reason:'invalid_modifier'};
    const slots = affixSlots(now.patch,data);
    slots[modifier(data,mod.id).type] = mod;
    now.patch.affixes = slots;
    now.patch.inscription = mod.id;
  }
  if (now.metal) state.metal -= now.metal;
  state.gold -= now.gold;
  state.shards -= now.shards;
  state.engravingsBag.push(...donor.engravings);
  state.inventoryGear.splice(state.inventoryGear.indexOf(donor), 1);
  Object.assign(main, now.patch);
  const capacity = data.gearsById[main.id].slots + main.extraSlots;
  const overflow = now.metal ? main.engravings.splice(capacity) : [];
  state.engravingsBag.push(...overflow);
  if (!main.affixes) delete main.affixes;
  if (!main.inscription) delete main.inscription;
  if (state.selectedInvItem === 'gear:' + now.used) state.selectedInvItem = null;
  state.selectedWorkshopGearUid = main.uid;
  clampVitals(state, data);
  return {ok: true, returned: donor.engravings.length+overflow.length};
}

// Engraving fusion uses distinct bag UIDs, independently of equipment transfer.
export { fuseForbidden, applyEngravingCraft, quoteEngravingCraft } from './engravingCraft.js';

// Separate from deterministic two-item inheritance. The workshop stores only a
// modifier, never a copy of the donor equipment, engraving or enhancement.
export function benchQuotes(state,data,uid) {
  const gear=unique(state,uid);
  if(!gear || state.inDungeon || gear.fractured || !data.gearsById[gear.id]) return [];
  if (data.gearsById[gear.id].partyOnly || (state.party && protectedMaterial(state,gear))) return [];
  const rows=[], slots=affixSlots(gear,data), bank=state.extractedAffixes || [];
  const signature=JSON.stringify([gear,bank,state.townUpgrades?.workshop]);
  const preserve=70+(townEffects(state,'workshop').affixExtractPreserveRankPct || 0);
  function add(action,label,index,price,dust=0) {
    rows.push({uid,action,label,index,...price,dust,signature,preserve,
      affordable:state.gold>=price.gold && state.shards>=price.shards && (state.affixDust||0)>=dust});
  }
  const quality=normalizeGearTraits(gear).quality;
  if(quality<120) add('polish','세공 · 품질 '+quality+' → '+(quality+1)+'% · 가루 1개',null,workshopPrice(state,14,12,'quality'),1);
  if (!protectedMaterial(state,gear)) for (const [key,entry] of Object.entries(slots)) {
    add('extract',affixLabel(entry,data)+' 추출 · '+(entry.tier===1?'I 유지':preserve+'% 단계 유지, 그 외 한 단계 낮게 추출'),key,workshopPrice(state,40,55));
  }
  bank.forEach((entry,i)=>{
    if(!canInscribe(data,gear,entry.id) || Object.values(slots).some(s=>s.id===entry.id)) return;
    const old=slots[modifier(data,entry.id).type];
    add('insert',affixLabel(entry,data)+' 부여'+(old?' · '+affixLabel(old,data)+' 소멸':''),i,workshopPrice(state,55,55));
  });
  return rows;
}

export function applyBench(state,data,quote,rng=Math.random) {
  const live=benchQuotes(state,data,quote?.uid).find(q=>q.action===quote.action && q.index===quote.index &&
    q.signature===quote.signature && q.gold===quote.gold && q.shards===quote.shards);
  if (!live?.affordable) return {ok:false};
  const gear=unique(state,live.uid);
  const slots=affixSlots(gear,data);
  let description=live.label;
  if(live.action==='polish') {
    gear.quality=normalizeGearTraits(gear).quality+1;
    state.affixDust-=live.dust;
  } else {
    state.extractedAffixes ??= [];
    if(live.action==='extract') {
      const entry=slots[live.index];
      if(entry.tier>1 && rng()*100>=live.preserve) entry.tier--;
      state.extractedAffixes.push(entry);
      delete slots[live.index];
      description=affixLabel(entry,data)+' 추출 완료';
    } else {
      const [entry]=state.extractedAffixes.splice(live.index,1);
      slots[modifier(data,entry.id).type]=entry;
    }
    gear.affixes=slots;
    gear.affixId=null;
    delete gear.inscription;
  }
  state.gold-=live.gold;
  state.shards-=live.shards;
  clampVitals(state,data);
  return {ok:true,description,returned:0};
}
