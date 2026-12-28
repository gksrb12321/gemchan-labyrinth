/** Per-instance properties. Never write rolled stats back to the shared gear catalogue. */
const AFFIXES = Object.freeze({
  sharp: { name: '날카로운', key: 'atk', label: '출력', value: 2 },
  lucid: { name: '명석한', key: 'calc', label: '연산', value: 2 },
  swift: { name: '날렵한', key: 'agi', label: '민첩', value: 2 },
  sturdy: { name: '견고한', key: 'def', label: '내구', value: 2 },
});
const AFFIX_IDS = Object.keys(AFFIXES);

function nonNegativeInt(raw) {
  const n = typeof raw === 'string' ? Number(raw) : raw;
  return Number.isFinite(n) && n > 0 && n <= Number.MAX_SAFE_INTEGER ? Math.trunc(n) : 0;
}

export function getEnhanceLevel(gearOrLevel) {
  return nonNegativeInt(typeof gearOrLevel === 'object' ? gearOrLevel?.enhance : gearOrLevel);
}

export function normalizeGearTraits(gear) {
  const itemLv = Math.max(1, nonNegativeInt(gear?.itemLv ?? gear?.level));
  const quality = Number.isFinite(gear?.quality) ? Math.trunc(gear.quality) : 100;
  return {
    itemLv, level: itemLv, reqLv: Math.max(1, itemLv - 2),
    quality: Math.max(85, Math.min(120, quality)),
    affixId: typeof gear?.affixId === 'string' && Object.hasOwn(AFFIXES, gear.affixId) ? gear.affixId : null,
    stability: Math.min(100, nonNegativeInt(gear?.stability)),
  };
}

export function createGear(uid, id, traits) {
  return {
    uid, id, ...normalizeGearTraits(traits),
    freeReforge:false, extraSlots: 0, enhance: 0, fractured: false, locked: false, engravings: [],
  };
}

export function canWear(state, gear) {
  return state.lv >= normalizeGearTraits(gear).reqLv;
}

// Use the residual probability in the item's interval, keeping the loot RNG stream intact.
export const DROP_LEVELS = [2,6,9,12,15,18,22,26,30,34,36];
export function rollGearTraits(floor, fraction, playerLv = 1, depth = 1) {
  const buckets = AFFIX_IDS.length * 2;
  const n = Number.isFinite(fraction) ? Math.max(0, Math.min(1, fraction)) : 0;
  const index = Math.min(36 * buckets * 5 - 1, Math.floor(n * 36 * buckets * 5));
  const affixBucket = index % buckets;
  const center = floor === 11 ? 36 + 2 * Math.max(0, nonNegativeInt(depth) - 1) : DROP_LEVELS[floor-1] || 1;
  return normalizeGearTraits({
    itemLv: Math.min(Math.max(1, nonNegativeInt(playerLv)) + 3, Math.max(1, center + Math.floor(index / buckets) % 5 - 2)),
    quality: 85 + Math.floor(index / (5 * buckets)),
    affixId: affixBucket < AFFIX_IDS.length ? null : AFFIX_IDS[affixBucket - AFFIX_IDS.length],
  });
}

export function modifier(data, id) {
  if (typeof id !== 'string') return null;
  if (Object.hasOwn(AFFIXES, id)) {
    const a = AFFIXES[id];
    return { id, name:a.name, type:'prefix', slots:['weapon','armor','acc'], stats:{[a.key]:a.value}, desc:a.label+' +'+a.value };
  }
  return data?.affixesById?.[id]?.id === id ? data.affixesById[id] : null;
}
export function canInscribe(data, gear, id) {
  const db = data?.gearsById?.[gear.id];
  const mod = modifier(data,id);
  return !!db && ['prefix','suffix'].includes(mod?.type) && mod.slots.includes(db.slot);
}
export function hasReserve(db) {
  return ['전설','신화'].includes(db?.rarity);
}

// Explicit slots supersede the catalogue after an inscription. A reserve is never active.
export function affixSlots(gear,data) {
  const db = data?.gearsById?.[gear.id];
  const slots = {};
  function put(id,tier,slot) {
    if (!canInscribe(data, gear, id)) return;
    const type = modifier(data,id).type;
    if (slot && slot !== type && !(slot === 'reserve' && hasReserve(db))) return;
    if (slot === 'reserve' && slots[type]?.id === id) return;
    slots[slot || type] = {id, tier: Math.max(1,Math.min(3, nonNegativeInt(tier)))};
  }
  if (gear.affixes && typeof gear.affixes === 'object') {
    for (const key of ['prefix','suffix','reserve']) put(gear.affixes[key]?.id, gear.affixes[key]?.tier, key);
  } else {
    put(gear.affixId);
    for (const id of db?.affixIds || []) put(id);
    put(gear.inscription);
  }
  return slots;
}
export function activeAffixes(gear,data) {
  const {prefix,suffix} = affixSlots(gear,data);
  return [prefix,suffix].filter(Boolean);
}
export function affixLabel(entry,data) {
  const mod = modifier(data,entry.id);
  return mod.name + ' ' + ['','I','II','III'][entry.tier];
}
function tierScale(tier) {
  return 1 + (tier-1)*0.25;
}
export function affixEffect(entry,data) {
  const labels = {atk:'출력',calc:'연산',agi:'민첩',def:'내구',maxHp:'HP',maxMp:'MP'};
  const mod = modifier(data,entry.id);
  return Object.entries(mod.stats).filter(([,v])=>v).map(([k,v])=>{
    const value = Math.round(v*tierScale(entry.tier));
    return labels[k] + (value>=0?' +':' ') + value;
  }).join(' · ');
}
export function getGearInfo(gear, data) {
  const {itemLv,reqLv,quality} = normalizeGearTraits(gear);
  const info = ['Lv.'+itemLv, '요구 Lv.'+reqLv, '품질 '+quality];
  for (const [key,entry] of Object.entries(affixSlots(gear,data))) {
    info.push(({prefix:'접두 ',suffix:'접미 ',reserve:'예비 '})[key]+affixLabel(entry,data));
  }
  if (!data && gear.inscription) info.push('수식어 이식');
  if (gear.freeReforge) info.push('무상 재단조 1회');
  return info.join(' · ');
}

export function enhancePct(gear) {
  const n = getEnhanceLevel(gear);
  return (7*Math.min(10,n)+5*Math.max(0,n-10))/100;
}
export function scaledStat(base, gear, pct = enhancePct(gear)) {
  const {itemLv, quality} = normalizeGearTraits(gear);
  return Math.round(base * (1 + 0.04 * (itemLv - 1)) * (quality / 100 + pct));
}

// Flat points sit outside level/quality scaling. A high-level item keeps its
// rolled identity without multiplying the entire rarity ladder a second time.
// Columns are weapon ATK, armour DEF and accessory specialisation.
const GRADES = {
  일반:[0,0,0], 고급:[4,3,2], 희귀:[7,5,3],
  영웅:[10,7,4], 전설:[14,9,5], 신화:[18,11,6],
};
const POINTS = {atk:1,def:1,calc:1,agi:1,maxHp:3,maxMp:2};
const addStats = (to,from,count=1) => {
  for (const [k,v] of Object.entries(from)) to[k]=(to[k]||0)+v*count;
  return to;
};

// Build the party catalogue once. The raw and legacy definitions, inventory
// records and save format stay unchanged. stats is the Lv.1 shop total,
// baseStats is the part eligible for level, quality and percentage growth.
export function withGearGrowth(db) {
  if (db.slot==='core') return db;
  const baseStats=db.baseStats??db.stats;
  const [weapon,armor,accessory]=GRADES[db.rarity];
  let growth;
  if (db.slot==='weapon') {
    growth={rarity:{atk:weapon},step:{atk:1},milestone:{atk:2}};
  } else if (db.slot==='armor') {
    growth={rarity:{def:armor,maxHp:2*armor},step:{def:1},milestone:{maxHp:6}};
  } else {
    // Rank the item's own stats, ignoring transferable affixes. Ties use
    // POINTS order. Max HP and MP have more points per stat budget.
    const main=Object.keys(POINTS).reduce((a,b)=>
      (baseStats[b]||0)/POINTS[b]>(baseStats[a]||0)/POINTS[a]?b:a);
    growth={rarity:{[main]:accessory*POINTS[main]},step:{maxHp:2},milestone:{[main]:POINTS[main]}};
  }
  return {...db,baseStats,stats:addStats({...db.stats},growth.rarity),growth};
}

export function getEnhanceBonus(db, gear) {
  const bonus={maxHp:0,maxMp:0,atk:0,calc:0,agi:0,def:0};
  const n=getEnhanceLevel(gear);
  if (!n || db.slot==='core') return bonus;
  for (const [k,v] of Object.entries(db.baseStats||db.stats)) {
    if (v) bonus[k]=scaledStat(v,gear)-scaledStat(v,gear,0);
  }
  if (db.growth) {
    addStats(bonus,db.growth.step,n);
    addStats(bonus,db.growth.milestone,Math.min(4,Math.floor(n/5)));
  }
  return bonus;
}

// Item-only total. Socket, set, affix and fracture effects depend on the
// actual loadout and must not be baked into previews or save records.
export function gearStats(db,gear) {
  const total=getEnhanceBonus(db,gear);
  for (const [k,v] of Object.entries(db.baseStats||db.stats)) {
    if (v) total[k]+=scaledStat(v,gear,0);
  }
  return addStats(total,db.growth?.rarity??{});
}

// Differences of cumulative rounded totals make the breakdown sum to the single-round result.
export function getGearTraitBonuses(slot, gear, data, winners) {
  const db = data.gearsById[gear.id];
  const level = {}, quality = {}, affix = {};
  for (const [k,v] of Object.entries(db.baseStats || db.stats)) {
    level[k] = scaledStat(v,{...gear,quality:100},0) - v;
    quality[k] = scaledStat(v,gear,0) - v - level[k];
  }
  const add = (mod,scale) => {
    for (const [k,v] of Object.entries(mod.stats || {})) affix[k] = (affix[k] || 0) + Math.round(v*scale);
  };
  for (const id of db.affixIds || []) {
    const mod = modifier(data,id);
    if (mod?.type === 'unique') add(mod,1);
  }
  for (const {id,tier} of activeAffixes(gear,data)) {
    if (!winners || winners.get(id)?.gear === gear) add(modifier(data,id),tierScale(tier));
  }
  return {level,quality,rarity:db.growth?.rarity??{},affix};
}

export function bestAffixes(equipped,data) {
  const winners = new Map();
  for (const gear of equipped) for (const entry of activeAffixes(gear,data)) {
    if ((winners.get(entry.id)?.tier || 0) < entry.tier) winners.set(entry.id,{gear,...entry});
  }
  return winners;
}
