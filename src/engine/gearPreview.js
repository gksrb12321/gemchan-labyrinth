import { getEffectiveStats, getSkillBasePower } from './stats.js';
import { getEnhanceLevel } from './gear.js';
import { memberView, ownerOf } from './party.js';
import { resolveSkill } from './skillMastery.js';
import { gainFromShields } from './engravingCombat.js';
import { shield } from './partyEffects.js';
import { mitigate } from './partyEnemy.js';

// A non-mutating, local loadout projection, including the other equipped
// items. In particular keep prefix winners, sets and shield caps in sync.
function wearing(view,slot,item) {
  const equipped={...view.equipped,[slot]:item?.uid??null};
  const inventoryGear=item?view.inventoryGear.map(g=>g.uid===item.uid?item:g):view.inventoryGear;
  return new Proxy(view,{get:(s,k)=>k==='equipped'?equipped:k==='inventoryGear'?inventoryGear:s[k]});
}

function reference(view,data) {
  const stats=getEffectiveStats(view,data);
  const output={};
  for (const id of view.equippedSkills) {
    const skill=resolveSkill(view,data.skillsById[id],null,data);
    if (skill.kind==='utility') continue;
    const power=Math.round(getSkillBasePower(skill,stats));
    output[id]=skill.kind==='defense'
      ? shield({shield:0},stats,gainFromShields(view,data,power))
      : power*(skill.hits||1);
  }
  return {output,hit:mitigate(100*stats.dmgTakenMult,stats.def)};
}

// Bag comparison uses the selected hero, an upgrade follows the actual
// wearer. For spare items both sides of the upgrade assume the same slot.
// Values are base powers, before enemy armour, crit, gauge and other triggers.
export function gearCombatPreview(state,data,hero,slot,item,upgrade=false) {
  const owner=ownerOf(state,item.uid);
  if (owner && (upgrade || owner.hero===hero)) ({hero,slot}=owner);
  const view=memberView(state,hero);
  const worn=view.equipped[slot]===item.uid;
  const before=reference(upgrade?wearing(view,slot,item):worn?wearing(view,slot,null):view,data);
  const after=reference(wearing(view,slot,upgrade?{...item,enhance:getEnhanceLevel(item)+1}:item),data);
  const rows=[];
  for (const id of view.equippedSkills) {
    const skill=data.skillsById[id];
    const kind=skill.kind==='defense'?'shield':'attack';
    if (before.output[id]===after.output[id] || rows.some(r=>r.kind===kind)) continue;
    rows.push({id,kind,label:skill.name,before:before.output[id],after:after.output[id]});
  }
  if (before.hit!==after.hit) rows.push({kind:'loss',label:'위력 100 피격',before:before.hit,after:after.hit});
  return {hero,slot,worn,rows};
}
