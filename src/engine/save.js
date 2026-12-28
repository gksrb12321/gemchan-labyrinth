import { validateJob } from './expeditionJobs.js';
/** P1 is the only writable format. The R1 reader always gets the original catalogue. */
import { normalizeInventoryLists } from './inventory.js';
import { CURRENT_SAVE_VERSION, FLOOR_IDS, validateContracts, EQUIP_SLOT_ORDER, validId, validPresetName } from './state.js';
import { SAVE_KEY as V9_KEY, LEGACY_SAVE_KEYS as OLDER, migrateSaveState as normalize,
  encodeSaveCode as encode } from './legacySave.js';
import { assembleParty, checkLoadouts, scanUids, clampParty, HEROES, uiField, isPersonal } from './party.js';
import { recordFloorExploration } from './exploration.js';
import { endExpedition } from './expeditionRisk.js';
import { validateGraph } from './nodeGraph.js';
import { validateEvent } from './nodeEvents.js';
import { getEffectiveStats } from './stats.js';

export const SAVE_KEY='gemchan_labyrinth_save_v10';
export const LEGACY_SAVE_KEYS=[V9_KEY,...OLDER];
const nat=n=>Number.isSafeInteger(n) && n>=0;
function requireThat(test,reason='invalid_save') { if (!test) throw Error(reason); }
export function normalizeThroughV9(raw,data) {
  const {party,run,memberId,...legacy}=raw;
  return normalize(legacy,data.legacy);
}
function validateRun(s,d) {
  const r=s.run;
  requireThat(s.inDungeon===(r!==null) && s.inDungeon===(s.expedition!==null));
  if (!r) return;
  const assert=x=>requireThat(x,'invalid_run');
  const {graph:g,pending:p,battle:b}=r;
  assert(g?.nodes && Array.isArray(r.path) && Array.isArray(r.resolved) && r.receipts &&
    Array.isArray(r.evidence?.events) && Array.isArray(r.evidence?.finds) && r.randomIndex);
  validateGraph(g,d);
  assert(r.id==='r'+s.runSeq && s.currentFloor===g.floorId && s.expedition && nat(s.expedition.noise) &&
    s.expedition.noise<=3 && nat(s.expedition.safeGold) && nat(s.expedition.safeShards));
  assert(['chooseNode','chooseOption','combat','floorClear'].includes(r.phase) &&
    r.path[0]===g.startId && r.resolved[0]===g.startId && r.current===r.path.at(-1) &&
    r.path.length===r.resolved.length+Number(!!p) && (r.phase==='combat')===!!b &&
    (r.phase==='combat'||r.phase==='chooseOption')===!!p &&
    (r.phase==='floorClear')===(r.resolved.at(-1)===g.bossId));
  assert(r.path.every((id,i)=>!i || g.nodes[r.path[i-1]].next.includes(id)));
  assert(Object.keys(r.receipts).length===r.resolved.length-1);
  for (const [i,id] of r.resolved.entries()) {
    const receipt=r.receipts[r.id+'/'+id];
    assert(id===r.path[i]);
    if (!i) continue;
    const node=g.nodes[id], action=receipt?.action;
    const event=d.nodeEvents.byId[node.eventId];
    if (receipt?.passedCheck!==undefined) {
      assert(r.job?.id==='survey' && node.kind==='event' && receipt.passedCheck===true &&
        event?.choices.some(c=>c.id===action && c.check));
    }
    assert(receipt?.nodeId===id && receipt.id===r.id+'/'+id && nat(receipt.revision) && receipt.revision<=s.revision &&
      ['win','success','failure','chest'].includes(receipt.outcome) &&
      (event?.choices.some(c=>c.id===action) || (node.kind==='battle' && d.nodeEvents.byId.node_pursuer.choices.some(c=>c.id===action))));
  }
  assert(validateJob(s));
  if (!p) return;
  const n=g.nodes[r.current];
  assert(p.receiptId===r.id+'/'+n.id && p.nodeId===n.id && !r.receipts[p.receiptId] &&
    p.stage===(b?'committed':'offered') && (p.event.id===n.eventId ||
      (n.kind==='battle' && p.event.id==='node_pursuer' && s.expedition.noise===3)));
  validateEvent(p.event,d);
  assert(JSON.stringify(p.event)===JSON.stringify(d.nodeEvents.byId[p.event.id]));
  if (!b) {
    assert([p.actor,p.roll,p.total,p.passed,p.choiceId].every(value=>value===null));
    return;
  }
  assert(!b.practice && typeof p.passed==='boolean');
  const choice=p.event.choices.find(c=>c.id===p.choiceId);
  assert(choice && HEROES.includes(p.actor) && b.id===p.receiptId+'/fight' && b.seed===n.seed &&
    (choice.check ? nat(p.roll) && p.roll>=1 && p.roll<=20 && nat(p.total) &&
      r.randomIndex[p.receiptId+'/check/'+choice.id]===1 : p.roll===null && p.total===null && p.passed) &&
    b.after.receiptId===p.receiptId && b.after.nodeId===n.id && b.after.choiceId===p.choiceId);
  const branch=p.passed?choice.success:choice.failure;
  assert(branch && JSON.stringify(b.after.win)===JSON.stringify(branch.fight?.win??[]));
  const plan=b.after.chestPlan;
  if (plan) assert(n.kind==='treasure' && plan.chestId===n.chestId && plan.guardMobId===b.enemy.mobId &&
    plan.grade===Number(n.chestId.at(-1))+Number(plan.ticket==='upgradeVouchers') && plan.grade<6 &&
    (!plan.slot || ['weapon','armor','acc'].includes(plan.slot)));
  else assert(branch.fight);
  assert(b.phase==='awaitInput' && !b.outcome && nat(b.actionSeq) && nat(b.round) && b.round>=1 && b.round<=30 &&
    b.order.length===3 && new Set(b.order.map(e=>e.id)).size===3 && b.order.every((e,i)=>e.index===i &&
      [...HEROES,'enemy'].includes(e.id) && nat(e.spd)) && b.order[b.cursor]?.id===b.actor &&
    b.order[b.cursor].status==='acting' && b.order.filter(e=>e.status==='acting').length===1 &&
    s.party.some(m=>m.id===b.actor && m.hp>0) && b.unit[b.actor].ap>0 &&
    nat(b.enemy.hp) && b.enemy.hp>0 && b.enemy.hp<=b.enemy.maxHp && (d.monstersById[b.enemy.mobId]??d.chasersById[b.enemy.mobId])?.id===b.enemy.mobId &&
    nat(b.intent.seq) && b.intent.seq>0 && nat(b.posture) && b.posture<=b.threshold &&
    Object.values(b.randomIndex).every(n=>nat(n) && n<=100000));
  for (const id of HEROES) {
    const u=b.unit[id];
    assert(nat(u.ap) && u.ap<=3 && nat(u.gauge) && u.gauge<=100 && nat(u.shield) && u.fx && u.readyAt);
  }
}
export function validateSave(s,d) {
  requireThat(s?.saveVersion===10 && s.rulesRevision==='P1' && nat(s.runSeq) && nat(s.revision)
    && Array.isArray(s.party) && s.party.length===2 && Array.isArray(s.presets) && Array.isArray(s.quarantine)
    && FLOOR_IDS.includes(s.currentFloor) && s.codex?.nodeTasks && s.codex.nodeBest && s.codex.nodeTotals
    && !validateContracts(s,s.currentFloor,s.activeContracts));
  const claims=s.codex.setClaims;
  if (claims!==undefined) requireThat(Array.isArray(claims) && new Set(claims).size===claims.length &&
    claims.every(id=>typeof id==='string' && d.expeditionSetsById[id]?.id===id));
  for (const preset of s.presets) {
    if (preset===null) continue;
    requireThat(validPresetName(preset?.name));
    for (const id of HEROES) {
      const loadout=preset.members?.[id];
      requireThat(loadout?.equipped && EQUIP_SLOT_ORDER.every(k=>loadout.equipped[k]===null || validId(loadout.equipped[k]))
        && Array.isArray(loadout.equippedSkills) && loadout.equippedSkills.length===4 && loadout.equippedSkills.every(validId));
    }
  }
  for (const k of ['gold','shards','catalysts','metal','stones','potions','manaPotions','antidotes','bookmarks','uidSeq','storedPotions'])
    requireThat(nat(s[k]));
  requireThat(Array.isArray(s.inventoryGear) && s.inventoryGear.every(g=>d.gearsById[g.id]?.id===g.id &&
    Array.isArray(g.engravings)) && s.uidSeq>=scanUids(s,true));
  for (const [i,m] of s.party.entries()) {
    requireThat(m.id===HEROES[i] && nat(m.lv) && m.lv>0 && nat(m.exp) && nat(m.hp) && nat(m.mp) &&
      m.life===(m.hp?'up':'down') && nat(m.carryShield) && nat(m.carryCalcGauge) && m.skillMastery &&
      Array.isArray(m.unlockedSkills) && m.unlockedSkills.every(id=>d.skillsById[id]?.owner===m.id) &&
      d.heroes[m.id].deck.every(id=>m.unlockedSkills.includes(id)));
    const st=getEffectiveStats(s,d,m.id);
    requireThat(m.hp<=st.maxHp && m.mp<=st.maxMp);
  }
  requireThat(s.party.some(m=>m.hp>0) && !checkLoadouts(s,d,s.party));
  try {
    validateRun(s,d);
  } catch {
    throw Error('invalid_run');
  }
  return s;
}
export function migrateSaveState(raw,data) {
  if (raw?.saveVersion>10) throw Error('future_version');
  requireThat(Number.isInteger(raw?.saveVersion) && raw.saveVersion>=1);
  if (raw.saveVersion===10) {
    const s=gameSnapshot(raw);
    s.inventoryLists=normalizeInventoryLists(s.inventoryLists);
    return validateSave(s,data);
  }
  const source=structuredClone(raw);
  source.uidSeq=scanUids(source);
  const quarantine=[];
  function known(items,db,source) {
    return items.filter(raw=>{
      if (raw && Object.hasOwn(db,raw.id)) return true;
      quarantine.push({source,reason:'unknown_item',raw});
      return false;
    });
  }
  const old=data.legacy;
  if (Array.isArray(source.inventoryGear)) {
    source.inventoryGear=known(source.inventoryGear,old.gearsById,'inventoryGear');
    for (const g of source.inventoryGear) if (Array.isArray(g.engravings))
      g.engravings=known(g.engravings,old.engravingsById,g.uid);
  }
  if (Array.isArray(source.engravingsBag)) source.engravingsBag=known(source.engravingsBag,old.engravingsById,'engravingsBag');
  const v9=normalizeThroughV9(source,data);
  const returnedFrom=v9.inDungeon?v9.currentFloor:null;
  if (returnedFrom) {
    recordFloorExploration(v9,returnedFrom);
    endExpedition(v9);
    v9.potions+=v9.storedPotions;
    v9.storedPotions=0;
    Object.assign(v9,{activeContracts:[],runBlessing:null,extraBlessing:null,carryShield:0,carryEnemyShield:0,
      carryCalcGauge:0,winStreak:0});
  }
  const s=assembleParty(v9,data,{version:source.saveVersion,returnedFrom},quarantine);
  const reason=checkLoadouts(s,data,s.party,true);
  requireThat(!reason,reason);
  clampParty(s,data);
  return validateSave(s,data);
}

// UI state and legacy accessors never enter backups or transactional copies.
export function gameSnapshot(s) {
  return structuredClone(Object.fromEntries(Object.entries(s).filter(([key])=>
    !uiField(key) && (!s.party || (!isPersonal(key) && key!=='player' && key!=='memberId')))));
}
export function encodeSaveCode(s) { return encode(gameSnapshot(s)); }
export function decodeSaveCode(code,data) {
  const text=code.trim();
  let raw;
  try {
    raw=JSON.parse(text.startsWith('{')?text:new TextDecoder().decode(Uint8Array.from(atob(text),c=>c.charCodeAt(0))));
  } catch {throw Error('invalid_save');}
  return migrateSaveState(raw,data);
}

function local() { try {return globalThis.localStorage;} catch {return null;} }
export function createSaveManager({storage=local(),key=SAVE_KEY,legacyKeys=LEGACY_SAVE_KEYS,data}={}) {
  const temp=key+'.tmp';
  let memoryBackup=null,lastError=null,blocked=false;
  function save(s) {
    let prior,writing=false;
    try {
      const state=gameSnapshot(s);
      memoryBackup=JSON.stringify(state);
      validateSave(state,data);
      if (blocked) throw Error('recovery_required');
      if (!storage) throw Error('storage_unavailable');
      prior=storage.getItem(key);
      storage.setItem(temp,memoryBackup);
      requireThat(storage.getItem(temp)===memoryBackup,'write_failed');
      validateSave(JSON.parse(storage.getItem(temp)),data);
      writing=true;
      storage.setItem(key,memoryBackup);
      requireThat(storage.getItem(key)===memoryBackup,'write_failed');
      validateSave(JSON.parse(storage.getItem(key)),data);
      writing=false;
      storage.removeItem(temp);
      lastError=null;
      return {ok:true};
    } catch (err) {
      if (writing) {
        try {if (prior===null) storage.removeItem(key); else storage.setItem(key,prior);} catch { /* keep memory backup */ }
      }
      lastError=err.message;
      return {ok:false,error:lastError,fallback:'memory'};
    }
  }
  function load() {
    let raw;
    try {
      if (!storage) return memoryBackup?{ok:true,state:decodeSaveCode(memoryBackup,data),source:'memory'}:
        {ok:false,state:null,source:'none'};
      let found;
      for (const k of [key,...legacyKeys]) {
        raw=storage.getItem(k);
        if (raw!=null) { found=k; break; }
      }
      if (!found) return {ok:false,state:null,source:'empty'};
      const state=decodeSaveCode(raw,data);
      blocked=false;
      const write=found!==key?save(state):null;
      return {ok:true,state,source:'storage',warning:write?.error};
    } catch (err) {
      blocked=true;
      lastError=err.message;
      return {ok:false,state:null,source:'error',error:lastError,backup:raw};
    }
  }
  function clear() {
    storage?.removeItem(key);
    storage?.removeItem(temp);
    memoryBackup=null; blocked=false; lastError=null;
  }
  return {save,load,clear,encode:encodeSaveCode,decode:code=>decodeSaveCode(code,data),
    getBackup:()=>memoryBackup,getStatus:()=>({saveVersion:CURRENT_SAVE_VERSION,storageAvailable:!!storage && !lastError,lastError})};
}
