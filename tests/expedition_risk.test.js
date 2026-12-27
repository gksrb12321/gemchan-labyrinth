import assert from 'node:assert/strict';
import test from 'node:test';
import { loadGameData } from '../src/engine/dataLoader.js';
import { createLegacyState, FLOOR_IDS, FLOOR_MATERIAL_KEYS, getFloorState } from '../src/engine/state.js';
import { backpack, protectRelic, rollFloorMaterial, makeNoise, pursuer } from '../src/engine/expeditionRisk.js';
import { createCombatSession, fleeCombat, checkCombatEnd } from '../src/engine/combat.js';
import { advanceExDepth, pursuitEncounter, resolveFloorTileEvent, returnToTown, stepOneTile, switchFloor } from '../src/engine/dungeon.js';
import { resolveDungeonEvent } from '../src/engine/events.js';
import { grantUnidentifiedRelic, getRelicCandidates } from '../src/engine/appraiser.js';
import { decodeSaveCode, encodeSaveCode } from '../src/engine/legacySave.js';
import { startRun } from '../src/engine/nodeRun.js';
import { renderDungeonView } from '../src/ui/renderDungeon.js';
import { renderInventoryView } from '../src/ui/renderInventory.js';
import { buttonOf } from './fakeDom.js';
import { createTownParty } from './partyFixture.js';

const data = await loadGameData();
const base = createLegacyState(data, { seedB1F: 14 });
const noRoll = () => assert.fail('guarantees should not consume RNG');
const reload = state => decodeSaveCode(encodeSaveCode(state),data);
function enter(id = 'B1F', first = false) {
  const state = structuredClone(base);
  for (const f of FLOOR_IDS.slice(0,-1)) state[f.toLowerCase() + 'Cleared'] = !first || f !== id;
  assert.ok(switchFloor(state,id,{data}).ok);
  return state;
}
function battle(state, encounter, roll = 0.99) {
  return createCombatSession({ state, data, mobId: 'goblin_raider', ...encounter, rng: () => roll });
}
function settle(fight, won) {
  if (won) fight.combat.enemy.hp = 0;
  else fight.state.hp = 0;
  checkCombatEnd(fight);
  checkCombatEnd(fight);
}
function relic(state, label) {
  return grantUnidentifiedRelic(state, {floorId:state.currentFloor, source:'normal', kind:'gear',label}, () => 0, data);
}
function view(render, state) {
  const container = {innerHTML:'',querySelector:()=>null};
  render(container,state,data);
  return container.innerHTML;
}

test('R1 floor material rates have exact integer cutoffs and independent pity for all eleven floors', () => {
  const state = structuredClone(base);
  for (const floor of FLOOR_IDS) {
    const key = FLOOR_MATERIAL_KEYS[floor];
    assert.ok(key);
    const roll = (tier, rng) => rollFloorMaterial(state, floor, tier, rng);
    assert.equal(roll('일반', noRoll), null);
    assert.equal(roll('특수 난입', noRoll), null);
    assert.equal(roll('정예', () => 0.079999), key);
    const tier = floor === 'B10F' ? '최종 보스' : '수문장';
    assert.equal(roll(tier, noRoll), key);
    assert.equal(roll(tier, () => 0.199999), key);
    for (let i=0; i<11; i++) assert.equal(roll('정예', () => 0.08),null);
    for (let i=0; i<4; i++) assert.equal(roll(tier, () => 0.2),null);
    assert.equal(roll(tier, noRoll), key);
    assert.equal(roll('정예', noRoll), key);
    assert.equal(state.materials[key], 5);
    assert.deepEqual(state.materialPity[floor], {elite:0,boss:0,first:true});
  }
});

test('A first boss from each floor protects its material immediately and awards exactly one stone', () => {
  for (const floorId of FLOOR_IDS) {
    let state = enter(floorId,true);
    const mob = data.floors[floorId].monsters.find(m => ['수문장','최종 보스'].includes(m.tier));
    let receipt;
    settle(battle(state,{mobId:mob.id,onWin: info => { receipt=info; }}),true);
    const key=FLOOR_MATERIAL_KEYS[floorId];
    assert.equal(receipt.materialGained,key,floorId);
    assert.equal(receipt.stonesGained,1);
    assert.equal(state.stones,1);
    assert.equal(state.materials[key],1);
    state = reload(state);
    settle(battle(state,{mobId:mob.id}),true);
    assert.equal(state.materials[key],1,'no repeated guarantee ' + floorId);
    assert.equal(state.materialPity[floorId].boss,1);
    settle(battle(state),false);
    assert.equal(state.materials[key],1);
    assert.equal(state.stones,2);
    assert.equal(state.materialPity[floorId].boss,1);
  }
});

test('An elite room with a non-elite base still uses the 12th-win guarantee after town and save', () => {
  for (const floorId of ['B5F','B6F','B8F']) {
    let state = enter(floorId);
    for (let i = 0; i < 11; i++) rollFloorMaterial(state, floorId, '정예', () => 1);
    returnToTown(state);
    state = reload(state);
    assert.ok(switchFloor(state,floorId,{data}).ok);
    const {map} = getFloorState(state).layout;
    const y = map.findIndex(row=>row.includes('E'));
    const x = map[y].indexOf('E');
    const outcome = resolveFloorTileEvent({state,data,tile:'E',x,y}).choices[0].action();
    assert.equal(outcome.eliteRoom,true);
    settle(battle(state,outcome),true);
    assert.equal(state.materials[FLOOR_MATERIAL_KEYS[floorId]],1);
    assert.equal(state.materialPity[floorId].elite,0);
    assert.ok(getFloorState(state).flags.eliteDead);
  }
});

test('B1F is exempt until cleared. Safe return banks every reward and older relics never become vulnerable', () => {
  const state = enter('B1F',true);
  state.gold += 101;
  state.shards += 33;
  const old = relic(state,'입문').uid;
  settle(battle(state),false);
  assert.deepEqual([state.gold,state.shards], [161,58]);
  assert.equal(state.unidentifiedRelics[0].uid,old);
  state.b1fCleared=true;
  switchFloor(state,'B1F',{data});
  state.gold += 100;
  state.shards += 20;
  relic(state,'귀환');
  returnToTown(state);
  switchFloor(state,'B1F',{data});
  assert.equal(backpack(state).lost.relic,null);
  settle(battle(state),false);
  assert.deepEqual([state.gold,state.shards,state.unidentifiedRelics.length],[261,78,2]);
  assert.ok(state.unidentifiedRelics.every(r=>!r.risky));
});

test('Only 30% of remaining trip earnings and the newest unprotected risky relic are lost, once', () => {
  let state=enter();
  const first = relic(state,'첫째');
  const second = relic(state,'둘째');
  const third = relic(state,'셋째');
  assert.equal(protectRelic(state, 'invalid'),false);
  assert.equal(protectRelic(state, first.uid),true);
  assert.equal(protectRelic(state, third.uid),true);
  state.skillBooks.push('spark_tap');
  state.catalysts=4;
  state.materials.outer_rivet=5;
  state.gold += 91;
  state.shards += 29;
  const buy = resolveDungeonEvent({state,data,floorState:getFloorState(state),tileKey:'market',eventId:'evt_goblin_merchant'});
  buy.choices[1].action(); // 35G
  state = reload(state);
  const bag = backpack(state);
  assert.equal(bag.protectedRelic.uid,third.uid);
  assert.equal(bag.risky.length,2);
  assert.deepEqual([bag.gold,bag.shards,bag.lost.gold,bag.lost.shards,bag.lost.relic.uid],[56,29,16,8,second.uid]);
  state.inventoryTab='relics';
  const button=uid=>buttonOf(view(renderInventoryView,state),'data-action="protect-relic"',`data-relic-uid="${uid}"`);
  assert.match(button(third.uid),/aria-pressed="true"[\s\S]*보호 중/);
  assert.match(button(first.uid),/aria-pressed="false"[\s\S]*보호</);
  settle(battle(state),false);
  assert.deepEqual([state.gold,state.shards,state.catalysts,state.materials.outer_rivet],[100,46,4,5]);
  assert.deepEqual(state.skillBooks,['spark_tap']);
  assert.deepEqual(state.unidentifiedRelics.map(r=>r.uid), [first.uid,third.uid]);
  assert.equal(state.expedition,null);
});

test('The explore screen says what a defeat would cost right now, and nothing before the first guardian falls', () => {
  const state = createTownParty(data);
  assert.ok(startRun(state,data,'B1F',{seed:3}).ok);
  assert.match(view(renderDungeonView,state),/쓰러져도 잃는 건 없어/);
  state.b1fCleared=true;
  state.gold+=56;
  state.shards+=29;
  const safe=view(renderDungeonView,state);
  assert.match(safe,/쓰러지면 −16G · 파편 −8</);
  relic(state,'첫째');
  assert.match(view(renderDungeonView,state),/쓰러지면 −16G · 파편 −8 · 최근 위험 유물 −1/);
  assert.match(view(renderDungeonView,state),/위험 유물 1</);
});

test('From noise 2 the explore screen names the hunter and its weak point', () => {
  const state = createTownParty(data);
  assert.ok(startRun(state,data,'B1F',{seed:3}).ok);
  const hunter = pursuer(state);
  state.expedition.noise = 1;
  assert.doesNotMatch(view(renderDungeonView,state),new RegExp(hunter.name));
  state.expedition.noise = 2;
  const near = view(renderDungeonView,state);
  assert.match(near,new RegExp(`${hunter.name}</b> 접근 중 [\\s\\S]*약점 ${hunter.weaknesses.join('·')}`));
  state.expedition.noise = 3;
  assert.match(view(renderDungeonView,state),/추격 중/);
  state.expedition.pursuerDefeated = true;
  assert.doesNotMatch(view(renderDungeonView,state),new RegExp(hunter.name));
});

test('Spending into existing savings does not hide subsequent trip gains. Old in-dungeon saves carry no debt', () => {
  const state = enter();
  const buy = resolveDungeonEvent({state,data,floorState:getFloorState(state),tileKey:'market',eventId:'evt_goblin_merchant'});
  buy.choices[1].action();
  assert.equal(backpack(state).gold,0);
  state.gold+=20;
  assert.equal(backpack(state).lost.gold,6);
  relic(state,'legacy');
  delete state.expedition;
  const legacy=reload(state);
  assert.equal(backpack(legacy).lost.gold,0);
  assert.equal(backpack(legacy).lost.relic,null);
  legacy.expedition.noise = 99;
  legacy.expedition.protectedUid = 'absent';
  legacy.materialPity = {bad: {},B1F:{boss:-3,elite:80}};
  const restored = reload(legacy);
  assert.deepEqual(restored.materialPity, {B1F:{boss:0,elite:11,first:false}});
  assert.equal(restored.expedition.noise,3);
  assert.equal(restored.expedition.protectedUid,null);
});

test('Noise comes only from labelled choices and successful flees. A resolved pursuit never repays', () => {
  let state=enter();
  const moved=stepOneTile(state,'B1F',{x:3,y:5});
  assert.equal(state.expedition.noise,0);
  const modal=resolveFloorTileEvent({state,data,...moved,rng:()=>0});
  assert.match(modal.choices[0].label,/소음 \+1/);
  modal.choices[0].action();
  modal.choices[0].action();
  assert.equal(state.expedition.noise,1);
  const old=resolveDungeonEvent({state,data,eventId:'evt_spark_notice',floorState:getFloorState(state),tileKey:'board'});
  assert.match(old.choices[1].label,/소음 \+1/);
  old.choices[1].action();
  assert.equal(state.expedition.noise,2);
  assert.equal(pursuitEncounter(state),null);
  const flee=battle(state);
  assert.ok(fleeCombat(flee).fled);
  assert.ok(!fleeCombat(flee).fled);
  state=reload(state);
  assert.equal(state.expedition.noise,3);
  const hunter=pursuitEncounter(state);
  assert.ok(hunter.pursuit);
  assert.ok(fleeCombat(battle(state,hunter)).fled);
  assert.equal(pursuitEncounter(state).mobId,hunter.mobId);
  assert.equal(state.stones,0);
  settle(battle(state,pursuitEncounter(state)),true);
  assert.equal(state.expedition.pursuerDefeated,true);
  assert.equal(state.stones,1);
  assert.equal(pursuitEncounter(reload(state)),null);
  const snapshot=structuredClone(state);
  assert.throws(() => battle(state,hunter), /추격자/);
  assert.deepEqual(state,snapshot);
  makeNoise(state);
  assert.equal(pursuitEncounter(state),null);
});

test('All 11 pursuers grant an appraisable gear relic and premium currency without consuming floor pity', () => {
  const names = new Set();
  for (const id of FLOOR_IDS) {
    const state=enter(id);
    for (let i=0;i<3;i++) makeNoise(state);
    const hunter=pursuer(state);
    names.add(hunter.name);
    const fight=battle(state,pursuitEncounter(state));
    assert.ok(fight.combat.enemy.name.includes(hunter.name));
    settle(fight,true);
    assert.ok(state.gold>=60+hunter.gold && state.shards>=25+hunter.shards);
    assert.equal(state.unidentifiedRelics.length,1);
    assert.ok(getRelicCandidates(state.unidentifiedRelics[0],data).length);
    assert.equal(state.unidentifiedRelics[0].risky,true);
    assert.deepEqual(state.materialPity,{});
    if (id === 'EX') {
      getFloorState(state).flags.bossDead=true;
      const bag = backpack(state);
      assert.ok(advanceExDepth(state,data).ok);
      assert.deepEqual(backpack(state),bag);
      assert.equal(state.expedition.noise,0);
      assert.equal(state.expedition.pursuerDefeated,false);
    }
  }
  assert.equal(names.size,11);
});
