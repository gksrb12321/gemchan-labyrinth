import assert from 'node:assert/strict';
import {exchangeShards,investTown} from '../src/engine/town.js';
import {returnToTown} from '../src/engine/dungeon.js';
import {dismantleBatch} from '../src/engine/appraiser.js';
import {getEnhanceQuote,enhanceGear,clearFracture,buyShopItem} from '../src/engine/workshop.js';
import {applyEngravingCraft,usableEngravings,quoteEngravingCraft} from '../src/engine/engravingCraft.js';
import {getSkillTrainingQuote,trainSkill} from '../src/engine/skillMastery.js';

// Continue a real completed campaign, without injecting cash, materials or gear.
// Money earned is net of normal travel expenses (rest, supplies, appraisals).
export function measureEconomy({state,data,seed,rng,sortie,count}) {
  const useExchange=!process.argv.includes('--without-exchange');
  const ledger={seed,useExchange,gold:state.gold,shards:state.shards,startWins:count.wins,rounds:0,completed:null};
  function record(key,op) {
    const {gold,shards}=state;
    const result=op();
    if (result.ok) {
      const row=ledger[key]??={n:0,g:0,s:0};
      row.n++; row.g+=gold-state.gold; row.s+=shards-state.shards;
    }
    return result.ok;
  }
  const facilities=['inn','library','workshop','appraiser'];
  const blockers={};
  for(let i=1;i<=120;i++) {
    ledger.rounds=i;
    const gear=state.inventoryGear.find(g=>g.uid===state.equipped.weapon);
    const quote=getEnhanceQuote(state,data,gear.uid);
    const needs=quote.missingMaterials?.[0];
    const floors=['B1F','B2F','B3F','B4F','B5F','B6F','B7F','B8F','B9F','B10F','EX'];
    const floor=needs ? floors[Object.keys(state.materials).indexOf(needs)] : ['B8F','B9F','B10F'][i%3];
    sortie(floor || 'B10F',true);
    if(state.inDungeon) returnToTown(state);
    dismantleBatch(state,data,{maxRarity:'영웅'});
    // Save towards the next level. Only change surplus gold beyond that budget.
    const target=Math.min(...facilities.map(id=>data.stage9Pack.townUpgrades.facilities[id].levels[state.townUpgrades[id]]?.cost.gold || 1e6));
    const reserve=Math.min(target,ledger.completed?2400:3400)+150;
    for(const n of [1000,250,50,10]) while(useExchange && state.gold>=reserve+n*2 && state.shards<3000) {
      assert.ok(exchangeShards(state,n));
      ledger.exchanged=(ledger.exchanged||0)+n;
    }
    for(const id of facilities.toSorted((a,b)=>state.townUpgrades[a]-state.townUpgrades[b])) {
      if(state.gold>=100+(data.stage9Pack.townUpgrades.facilities[id].levels[state.townUpgrades[id]]?.cost.gold ?? Infinity))
        record('invest',()=>investTown(state,data,id));
    }
    if(ledger.invest?.n===20) ledger.completed??=i;
    const saving=(!ledger.completed && i%3!==0);
    const bag=saving?[]:usableEngravings(state);
    for(const base of bag) {
      const others=bag.filter(m=>m!==base && m.id===base.id).sort((a,b)=>(b.rank||1)-(a.rank||1));
      if (!others.length) continue;
      const n=base.rank===2 && (others[0].rank||1)<2?2:1;
      const q=quoteEngravingCraft(state,data,{type:'promote',uids:[base,...others.slice(0,n)].map(m=>m.uid)});
      if(q.canPay && state.gold>=q.cost.gold+100 && record('promote',()=>applyEngravingCraft(state,data,q,rng))) break;
    }
    if(!saving && i%2===0) for(const id of state.unlockedSkills) {
      const q=getSkillTrainingQuote(state,data.skillsById[id]);
      if(q?.canPay && record('mastery',()=>trainSkill(state,data,id,q.xp))) break;
    }
    const weapon=state.inventoryGear.find(g=>g.uid===state.equipped.weapon);
    for(let j=0;!saving && j<3;j++) {
      if(weapon.fractured) {
        if(!state.suppressants) buyShopItem(state,data,'shop_suppressant');
        clearFracture(state,data,weapon.uid);
      }
      const q=getEnhanceQuote(state,data,weapon.uid);
      if(!q.canEnhance || state.gold<q.cost.gold+100) {
        const block=q.reason || 'reserve';
        blockers[block]=(blockers[block]||0)+1;
        break;
      }
      assert.ok(record('enhance',()=>enhanceGear(state,data,weapon.uid,{},rng)));
    }
    for(const k of ['gold','shards','stones','catalysts']) assert.ok(Number.isSafeInteger(state[k]) && state[k]>=0,k);
    if(i%15===0) console.log('Economy',seed,i,state.gold,state.shards,weapon.enhance,state.townUpgrades);
  }
  if(useExchange) assert.equal(ledger.invest?.n,20);
  assert.ok(ledger.enhance?.n && ledger.promote?.n && ledger.mastery?.n);
  if(ledger.completed) assert.deepEqual([ledger.invest.g,ledger.invest.s],[24250,12770]);
  console.log('ECONOMY',JSON.stringify({...ledger,endGold:state.gold,endShards:state.shards,
    wins:count.wins-ledger.startWins,blockers,weaponLevel:state.inventoryGear.find(g=>g.uid===state.equipped.weapon).enhance}));
}
