// Compare a single item in full B1F fights. Keep both characters' actual
// loadouts, unlike the fixed-stat reference used in --strict.
import assert from 'node:assert/strict';
import {fight} from './party-bots.mjs';
import {loadGameData,createInitialState,equip,member,getEffectiveStats,startRun} from '../src/engine/stage10.js';
import {createGear} from '../src/engine/gear.js';
import {nextUid} from '../src/engine/state.js';

const d=await loadGameData();
const seed=10001, count=120, floor='B1F', policy=process.argv[2]??'tactical';
assert.ok(['greedy','tactical'].includes(policy),'Specify greedy or tactical');
const ids=d.floors[floor].monsters.filter(m=>m.tier==='일반').map(m=>m.id).sort();
assert.equal(ids.length,4);
const groups=[];
for (const [hero,id,levels] of [
  ['gemchan','staff_novice',[0,5]],
  ['gemchan','exp_sentry_weapon',[0,5]],
  ['gptchan','gp_rivets',[0,5]],
]) {
  for (const enhance of levels) {
    const s=createInitialState(d,{});
    const {slot}=d.gearsById[id];
    const item=createGear(nextUid(s,'g'),id,{itemLv:1,quality:100});
    item.enhance=enhance;
    s.inventoryGear.push(item);
    assert.ok(equip(s,d,hero,slot,item.uid,s.revision).ok);
    member(s,hero).hp=getEffectiveStats(s,d,hero).maxHp;
    assert.ok(startRun(s,d,floor,{seed}).ok);
    const arena={s,d};
    const rows=ids.map(enemy=>{
      const records=Array.from({length:count},(_,i)=>fight(arena,enemy,seed+i,policy));
      assert.ok(records.every(x=>['win','loss'].includes(x.outcome)));
      const wins=records.filter(x=>x.outcome==='win');
      return {enemy,wins:wins.length,rounds:wins.reduce((sum,x)=>sum+x.round,0)};
    });
    const wins=rows.reduce((sum,x)=>sum+x.wins,0),total=count*rows.length;
    const rounds=rows.reduce((sum,x)=>sum+x.rounds,0);
    groups.push({hero,id,enhance,wins,total,pct:wins*100/total,mean:wins?rounds/wins:null,rows});
    console.error(id,'+'+enhance,wins+'/'+total,(rounds/wins).toFixed(2)+'R');
  }
}
console.log(JSON.stringify({floor,policy,seed,count,groups},null,2));
