import { createGear, canWear } from './gear.js';
import { createLegacyState, nextUid, EQUIP_SLOT_ORDER, validPresetName } from './state.js';
import { getEffectiveStats } from './stats.js';
import { isForbidden } from './engravingEffects.js';
import { presetCount } from './town.js';

export const HEROES = ['gemchan','gptchan'];
const personal = ['lv','exp','hp','mp','equipped','equippedSkills','unlockedSkills',
  'skillMastery','carryShield','carryCalcGauge'];
export const member = (s,id) => s.party[HEROES.indexOf(id)];
export const partyLevel = s => s.party ? Math.min(...s.party.map(m=>m.lv)) : s.partyLevel ?? s.lv;
export const isPersonal = k => personal.includes(k);
export const fail = reason => ({ok:false,reason});
export const changed = (state, result = {}) => ({ok:true,revision:++state.revision,...result});
export const canEdit = s => !s.run || ['chooseNode','floorClear'].includes(s.run.phase);

// A short-lived view for shared v9 calculations. Writes go to the actual owner.
// Never store this view in a save, a combat snapshot or a preset.
export function memberView(state, id) {
  const m = member(state,id);
  if (!m) throw Error('invalid_hero');
  return new Proxy(state, {
    get(s,k) {
      if (k === 'memberId') return id;
      if (k === 'partyLevel') return partyLevel(s);
      if (k === 'party') return undefined;
      return personal.includes(k) ? m[k] : s[k];
    },
    set(s,k,v) { (personal.includes(k) ? m : s)[k] = v; return true; },
  });
}

export function uiField(k) {
  return /^(view|tab|inventoryTab|inspectTab|statsTab|codexTab|townFacility|librarySkillDetail|workshopRecipeIdx|craftSlot|craftFloorId|sortieFloorId|sortieContracts|showLegend|floorStates|combatUi)$/.test(k)
    || /^selected|SubView$|Filter$/.test(k);
}

export function scanUids(s, requireAll = false) {
  const all = new Set();
  let max = Math.max(20, Number.isSafeInteger(s.uidSeq) ? s.uidSeq : 0);
  const gear = s.inventoryGear ?? [];
  for (const entry of [...gear,...gear.flatMap(g=>Array.isArray(g?.engravings) ? g.engravings : []),
    ...s.engravingsBag ?? [],...s.unidentifiedRelics ?? []]) {
    if (!entry?.uid && !requireAll) continue;
    if (typeof entry?.uid !== 'string' || !entry.uid.trim()) throw Error('invalid_save');
    if (all.has(entry.uid)) throw Error('duplicate_uid');
    all.add(entry.uid);
    max = Math.max(max,Number(entry.uid.match(/\d+$/)?.[0] ?? 0));
  }
  if (!Number.isSafeInteger(max+2)) throw Error('invalid_save');
  return max;
}

const loadout = m => structuredClone({equipped:m.equipped,equippedSkills:m.equippedSkills});
export function assembleParty(base,data,migratedFrom=null,quarantine=[]) {
  const defaults = migratedFrom ? createLegacyState(data.legacy,{},false) : base;
  const state = {};
  for (const key of Object.keys(defaults)) {
    if (!personal.includes(key) && !uiField(key)) state[key] = base[key];
  }
  state.uidSeq = scanUids(base);
  const gem = {id:'gemchan',...Object.fromEntries(personal.map(k=>[k,base[k]]))};
  gem.equipped = Object.fromEntries(EQUIP_SLOT_ORDER.map(k=>[k,k==='core'?null:base.equipped[k]??null]));
  const defaultsDeck = data.heroes.gemchan.deck;
  gem.unlockedSkills = [...new Set([...gem.unlockedSkills,...defaultsDeck])];
  gem.equippedSkills = [...new Set([...gem.equippedSkills,...defaultsDeck])].slice(0,4);
  gem.hp = Math.max(1,gem.hp);
  gem.life = 'up';
  const [ram,plate] = ['gp_training_ram','gp_training_plate'].map(id=>createGear(nextUid(state,'g'),id));
  state.inventoryGear.push(ram,plate);
  const gpt = {id:'gptchan',lv:gem.lv,exp:gem.exp,hp:0,mp:0,life:'up',carryShield:0,carryCalcGauge:0,
    equipped:{weapon:ram.uid,armor:plate.uid,acc1:null,acc2:null,core:null},
    skillMastery:{},equippedSkills:[...data.heroes.gptchan.deck],unlockedSkills:[...data.heroes.gptchan.deck]};
  Object.assign(state,{saveVersion:10,rulesRevision:'P1',revision:0,runSeq:0,run:null,party:[gem,gpt],
    inDungeon:false,expedition:null,migratedFrom,quarantine});
  Object.assign(state.codex,{nodeBest:{},nodeTotals:{},nodeTasks:{}});
  const stats = getEffectiveStats(state,data,'gptchan');
  gpt.hp = stats.maxHp;
  gpt.mp = stats.maxMp;
  state.presets = base.presets.map(p=>p && ({name:p.name,members:{
    gemchan:{equipped:{...p.equipped,core:null},equippedSkills:[...p.equippedSkills]}, gptchan:loadout(gpt)}}));
  return state;
}

export function ownerOf(s,uid) {
  if (!uid) return null;
  for (const m of s.party) {
    const slot = EQUIP_SLOT_ORDER.find(k=>m.equipped[k]===uid);
    if (slot) return {hero:m.id,slot};
  }
  return null;
}
export const inPreset = (s,uid) => s.presets?.some(p=>p && Object.values(p.members ?? {gemchan:p})
  .some(m=>Object.values(m.equipped ?? {}).includes(uid)));

export function checkLoadouts(state,data,pair,repair=false) {
  const used = new Set();
  let forbidden = 0;
  for (const m of pair) {
    if (!m.equipped || !Array.isArray(m.equippedSkills) || m.equippedSkills.length!==4 ||
        new Set(m.equippedSkills).size!==4 || !m.equippedSkills.every(id=>m.unlockedSkills.includes(id)
          && data.skillsById[id]?.owner===m.id)) return 'invalid_loadout';
    for (const k of EQUIP_SLOT_ORDER) {
      const uid=m.equipped[k];
      if (uid===null) continue;
      const g=uid && state.inventoryGear.find(g=>g.uid===uid);
      const db=g && data.gearsById[g.id];
      const reason=!db?'missing_gear':used.has(uid)?'already_worn':
        db.slot!==(k.startsWith('acc')?'acc':k)?'wrong_slot':!canWear(m,g)?'level_required':null;
      if (reason) {
        if (!repair) return reason;
        state.quarantine.push({source:m.id+'.'+k,reason,raw:uid});
        m.equipped[k]=null;
        continue;
      }
      used.add(uid);
      forbidden+=g.engravings.filter(isForbidden).length;
    }
  }
  return forbidden>2?'forbidden_limit':null;
}
export function clampParty(state,data) {
  for (const m of state.party) {
    const st=getEffectiveStats(state,data,m.id);
    m.hp=Math.max(0,Math.min(m.hp,st.maxHp));
    m.mp=Math.max(0,Math.min(m.mp,st.maxMp));
    m.life=m.hp?'up':'down';
  }
}
function edit(state,data,revision,fn) {
  if (state.revision!==revision) return fail('stale_action');
  if (!canEdit(state)) return fail('busy');
  const pair=structuredClone(state.party);
  const reason=fn(pair) || checkLoadouts(state,data,pair);
  if (reason) return fail(reason);
  state.party=pair;
  clampParty(state,data);
  return changed(state);
}
export function equip(s,data,hero,slot,uid,revision=s.revision) {
  return edit(s,data,revision,pair=>{
    const m=pair.find(m=>m.id===hero);
    if (!m || !EQUIP_SLOT_ORDER.includes(slot)) return 'invalid_slot';
    if (ownerOf(s,uid)) return 'already_worn';
    m.equipped[slot]=uid;
  });
}
export function transfer(s,data,from,to,uid,revision) {
  if (s.inDungeon) return fail('in_dungeon');
  return edit(s,data,revision,pair=>{
    const owner=ownerOf(s,uid);
    if (!owner || owner.hero!==from?.hero || owner.slot!==from?.slot ||
        !HEROES.includes(to?.hero) || !EQUIP_SLOT_ORDER.includes(to.slot)) return 'invalid_slot';
    const a=pair.find(m=>m.id===from.hero), b=pair.find(m=>m.id===to.hero);
    a.equipped[from.slot]=b.equipped[to.slot];
    b.equipped[to.slot]=uid;
  });
}
export function equipSkill(s,data,hero,index,id,revision=s.revision) {
  return edit(s,data,revision,pair=>{
    const m=pair.find(x=>x.id===hero);
    if (!m || ![0,1,2,3].includes(index) || !m.unlockedSkills.includes(id)) return 'invalid_skill';
    const deck=m.equippedSkills, other=deck.indexOf(id);
    if (other>=0) deck[other]=deck[index];
    deck[index]=id;
  });
}
export function savePartyPreset(s,index,name) {
  if (s.inDungeon || !validPresetName(name) || !Number.isInteger(index) || index<0 || index>=presetCount(s)) return fail('invalid_preset');
  s.presets[index]={name:name.trim(),members:Object.fromEntries(s.party.map(m=>[m.id,loadout(m)]))};
  return changed(s);
}
export function applyPartyPreset(s,data,index,revision=s.revision) {
  if (s.inDungeon || !s.presets[index]?.members) return fail('invalid_preset');
  return edit(s,data,revision,pair=>{
    for (const m of pair) Object.assign(m,loadout(s.presets[index].members[m.id]));
  });
}
export function craftCore(s,data,id,revision=s.revision) {
  if (revision!==s.revision) return fail('stale_action');
  if (s.inDungeon || data.gearsById[id]?.slot!=='core') return fail('invalid_core');
  const {metal,shards}=data.gearsById[id].craftCost ?? {metal:2,shards:30};
  if (s.metal<metal || s.shards<shards) return fail('insufficient_material');
  s.metal-=metal; s.shards-=shards;
  const gear=createGear(nextUid(s,'g'),id);
  s.inventoryGear.push(gear);
  return changed(s,{uid:gear.uid});
}
