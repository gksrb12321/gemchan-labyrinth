// Temporary bridge for the existing town panels. Hero and navigation aliases
// are non-enumerable and absent from the JSON used for checkpoints and previews.
import { createLegacyState } from '../engine/state.js';
import { HEROES, uiField } from '../engine/party.js';

const key='gemchan_labyrinth_ui_v10';
export function persistPanels(s) {
  const ui=Object.fromEntries(Object.getOwnPropertyNames(s).filter(k=>uiField(k) && k!=='floorStates').map(k=>[k,s[k]]));
  try { globalThis.localStorage?.setItem(key,JSON.stringify(ui)); } catch { /* optional preferences */ }
}
export function townState(s,data,restore=false) {
  let ui;
  if (restore) try { ui=JSON.parse(globalThis.localStorage?.getItem(key)??'null'); } catch { /* ignore invalid preferences */ }
  for (const [k,v] of Object.entries(createLegacyState(data.legacy,{},false))) {
    if (!uiField(k) || k==='floorStates') continue;
    Object.defineProperty(s,k,{configurable:true,enumerable:false,writable:true,value:ui?.[k]??v});
  }
  // The legacy state never had this one: which member the bag, workshop and library show.
  Object.defineProperty(s,'selectedHero',{configurable:true,enumerable:false,writable:true,
    value:HEROES.includes(ui?.selectedHero)?ui.selectedHero:HEROES[0]});
  for (const k of Object.keys(s.party[0])) {
    if (k==='id' || k==='life') continue;
    Object.defineProperty(s,k,{configurable:true,enumerable:false,get(){return s.party[0][k];},
      set(value){s.party[0][k]=value;}});
  }
  if (s.run) s.view=s.tab='dungeon';
  else if (s.view==='dungeon') s.view=s.tab='town';
  return s;
}
