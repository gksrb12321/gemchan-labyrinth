import assert from 'node:assert/strict';
import test from 'node:test';
import { loadGameData } from '../src/engine/dataLoader.js';
import { createInitialState, getFloorState } from '../src/engine/state.js';
import { switchFloor } from '../src/engine/dungeon.js';
import { resolvePackedEvent } from '../src/engine/eventPack.js';
import { grantExtras } from '../src/engine/town.js';

const data=await loadGameData();
const template=createInitialState(data,{seedB1F:14});
function chest(grade=0, floorId='B1F') {
  const state=structuredClone(template);
  for(const id of data.floorOrder.slice(0,10))state[id.toLowerCase()+'Cleared']=true;
  assert.ok(switchFloor(state,floorId,{data}).ok);
  const floorState=getFloorState(state), map=floorState.layout.packedMap;
  const tileKey=Object.keys(map).find(k=>map[k].startsWith('chest_'));
  map[tileKey]='chest_'+grade;
  const [x,y]=tileKey.split(',').map(Number);
  floorState.playerPos={x,y};
  grantExtras(state,{chestTargetVoucher:'slot_pick',chestUpgradeVoucher:{steps:1}});
  grantExtras(state,{chestTargetVoucher:'book_poison'});
  return {state,menu:()=>resolvePackedEvent({state,data,floorState,tileKey})};
}
function pick(modal,prefix) {
  const choice=modal.choices.find(row=>row.label.startsWith(prefix));
  assert.ok(choice,prefix);
  assert.ok(!choice.disabled);
  return choice.action();
}

test('Slot vouchers guarantee one item in the selected slot, including ordinary chests. Confirm and pay once',()=>{
  for (const [label,slot] of [['무기','weapon'],['방어구','armor'],['장신구','acc']]){
    const {state,menu}=chest();
    const before=state.inventoryGear.length;
    const select=pick(menu(),'부위 지정권');
    const confirm=pick(select,label);
    const returned=pick(confirm,'취소');
    assert.equal(state.slotVouchers,1);
    assert.match(returned.title,/일반/);
    const chosen=pick(pick(returned,'부위 지정권'),label);
    const outcome=pick(chosen,'부위 지정권');
    assert.equal(state.slotVouchers,0);
    assert.equal(menu().type,'none');
    assert.equal(pick(chosen,'부위 지정권').type,'none');
    outcome.onWin?.();
    outcome.onWin?.();
    assert.equal(state.inventoryGear.length,before+1);
    assert.equal(data.gearsById[state.inventoryGear.at(-1).id].slot,slot);
    assert.equal(state.poisonVouchers,1);
    assert.equal(state.upgradeVouchers,1);
  }
});

test('A poison voucher targets an unowned eligible book or pays three bookmarks in place of a duplicate',()=>{
  for(const learned of [false,true]){
    const {state,menu}=chest();
    if(learned)state.unlockedSkills.push('sk_moss_spore');
    const confirm=pick(menu(),'맹독 스킬북');
    assert.equal(state.poisonVouchers,1);
    if(learned)assert.match(confirm.body,/책갈피 3개/);
    const outcome=pick(confirm,'맹독 스킬북');
    outcome.onWin?.();
    assert.equal(state.poisonVouchers,0);
    assert.deepEqual(state.skillBooks,learned?[]:['sk_moss_spore']);
    assert.equal(state.bookmarks,learned?3:0);
  }
});

test('Upgraded costs and guardians are shown before payment, legendary and mythic chests are capped',()=>{
  for (const floor of ['B1F','B10F']) {
    const {state,menu}=chest(3,floor);
    const hp=state.hp;
    const confirm=pick(menu(),'상자 승급권');
    assert.match(confirm.title,/전설/);
    assert.match(confirm.body,/HP −12/);
    assert.equal(state.upgradeVouchers,1);
    state.hp=12;
    assert.equal(pick(confirm,'상자 승급권').type,'none');
    assert.equal(state.upgradeVouchers,1);
    state.hp=hp;
    const fight=pick(confirm,'상자 승급권');
    assert.equal(fight.type,'combat');
    assert.equal(state.hp,hp-12);
    assert.equal(state.upgradeVouchers,0);
    const shards=state.shards;
    fight.onWin();
    fight.onWin();
    assert.equal(state.shards,shards+28);
    assert.ok(data.gearsById[state.inventoryGear.at(-1).id]);
  }
  for(const grade of [4,5]) {
    const {state,menu}=chest(grade,'B10F');
    const capped=menu().choices.find(c=>c.label.startsWith('승급권'));
    assert.ok(capped.disabled);
    assert.equal(capped.action().type,'none');
    assert.equal(state.upgradeVouchers,1);
  }
});
