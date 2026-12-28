import { FLOOR_MATERIAL_KEYS, isFloorUnlocked, nextUid } from './state.js';
import { DROP_LEVELS, createGear, canInscribe } from './gear.js';
import { partyLevel, fail, changed } from './party.js';
import { materialName } from './expeditionJobs.js';

// Same recipes for both characters. Craft at party level up to the local drop
// level, keeping ordinary quality, upgrade and prefix inheritance rules.
const recipes = {
  고급:[1,1,18], 희귀:[1,2,45], 영웅:[2,3,90], 전설:[2,5,160], 신화:[3,8,280]
};
export const forgePrefixes=Object.freeze(['sharp','sturdy','swift','lucid']);

export function quoteSetGear(s,d,id,prefix) {
  const db=d.gearsById[id], set=d.expeditionSetsById[db?.setId];
  if (db?.id!==id || !set || db.unlockFloor!==set.unlockFloor || !recipes[db.rarity] ||
      !forgePrefixes.includes(prefix) || !canInscribe(d,db,prefix)) return fail('invalid_recipe');
  const floor=db.unlockFloor, key=FLOOR_MATERIAL_KEYS[floor];
  const [material,metal,shards]=recipes[db.rarity];
  const itemLv=Math.min(DROP_LEVELS[d.floorOrder.indexOf(floor)],partyLevel(s));
  const lock=!isFloorUnlocked(s,floor)?floor+' 개방 필요':
    floor==='B10F' && !s.b10fCleared?'B10F 최종 보스 격파 필요':
    floor==='EX' && !(s.exMaxDepth>=3)?'EX 심도 3 도달 필요':null;
  const affordable=(s.materials?.[key]??0)>=material && s.metal>=metal && s.shards>=shards;
  return {ok:true,id,prefix,revision:s.revision,itemLv,floor,key,cost:{material,metal,shards},
    materialName:materialName(floor),lock,affordable,canCraft:!lock && !s.inDungeon && affordable};
}

export function craftSetGear(s,d,id,prefix,revision) {
  if (revision!==s.revision) return fail('stale_action');
  if (s.inDungeon) return fail('in_dungeon');
  const q=quoteSetGear(s,d,id,prefix);
  if (!q.ok) return q;
  if (q.lock) return fail('floor_locked');
  if (!q.affordable) return fail('insufficient_material');
  const item=createGear(nextUid(s,'g'),id,{itemLv:q.itemLv,affixId:prefix,quality:100});
  s.materials[q.key]-=q.cost.material;
  s.metal-=q.cost.metal;
  s.shards-=q.cost.shards;
  s.inventoryGear.push(item);
  return changed(s,{uid:item.uid,id});
}

// Collection counts distinct catalogue pieces currently owned by either hero,
// including equipped pieces. A claimed collection stays claimed after fusion.
export function setCollection(s,d,setId) {
  const set=d.expeditionSetsById[setId];
  if (!set || set.id!==setId) return fail('invalid_set');
  const pieces=d.gears.filter(g=>g.setId===setId);
  const owned=pieces.filter(g=>s.inventoryGear.some(item=>item.id===g.id)).map(g=>g.id);
  const claimed=s.codex.setClaims?.includes(setId)??false;
  return {ok:true,pieces,owned,claimed,canClaim:!s.inDungeon && !claimed && owned.length===3};
}
export function claimCollection(s,d,setId,revision) {
  if (revision!==s.revision) return fail('stale_action');
  const status=setCollection(s,d,setId);
  if (!status.canClaim) return fail('unavailable');
  if (!Number.isSafeInteger(s.catalysts+1) || !Number.isSafeInteger(s.bookmarks+2)) return fail('invalid_reward');
  (s.codex.setClaims??=[]).push(setId);
  s.catalysts++;
  s.bookmarks+=2;
  return changed(s,{setId});
}
