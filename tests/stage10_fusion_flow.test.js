import test from 'node:test';
import assert from 'node:assert/strict';
import { createInitialState, loadGameData } from '../src/engine/stage10.js';
import { fusionHome, openGearFusion, openEngravingFusion } from '../src/portable/screens/fusion.js';

const db = await loadGameData();
const piece = (uid, id='c_atk_1', rank=1) => ({uid,id,rank,state:'active',progress:0});

function scenario() {
  const state=createInitialState(db,{});
  Object.assign(state,{gold:10000,shards:10000,catalysts:10,metal:10,uidSeq:100});
  let result;
  const commit=value=>{ result=value; };
  const modal={
    open(title,body,choices,options) {
      assert.equal(options.closable,true);
      Object.assign(this,{title,body:body.html,choices});
    },
    choice(part) { return this.choices.find(c=>c.label.includes(part)); },
    choose(part) {
      const choice=this.choice(part);
      assert.ok(choice && !choice.disabled,`${this.title} / ${part}`);
      choice.onSelect();
    },
    gear() { openGearFusion(this,state,db,commit,()=>{}); },
    engrave(action,dataset={}) { openEngravingFusion(this,state,db,action,dataset,commit); },
    get result() { return result; }
  };
  return {state,modal};
}

test('Fusion only offers unprotected spares, cancellation preserves the party and confirmation consumes one donor',()=>{
  const {state,modal}=scenario();
  const base={...state.inventoryGear[0],uid:'g40'};
  const donor={...base,uid:'g41',enhance:3,engravings:[piece('e42')]};
  state.inventoryGear.push(base,donor,{...base,uid:'g43',locked:true},{...base,uid:'g44',fractured:true});
  const snapshot=JSON.stringify(state);
  assert.match(fusionHome(state,db),/본체 후보 2개/);
  modal.gear();
  for(const hero of state.party) assert.ok(!modal.choice('#'+hero.equipped.weapon));
  assert.ok(!modal.choice('#g43') && !modal.choice('#g44'));
  modal.choose('#g40');
  modal.choose('#g41');
  modal.choose('강화 계승');
  assert.match(modal.body,/출력<\/span><b>4 → 8<\/b>/);
  assert.match(modal.body,/반환.*각인 1개/s);
  assert.match(modal.body,/#g40.*소모.*#g41/s);
  modal.choose('이전 단계');
  assert.equal(JSON.stringify(state),snapshot);
  modal.choose('강화 계승');
  modal.choose('합성 확정');
  assert.equal(modal.result.ok,true);
  assert.equal(base.enhance,3);
  assert.ok(!state.inventoryGear.includes(donor));
  assert.equal(state.engravingsBag.at(-1).uid,'e42');
  assert.equal(JSON.stringify(state.party),JSON.stringify(JSON.parse(snapshot).party));
});

test('Set weapon inheritance previews rarity, the +5 milestone and the retained prefix exactly once',()=>{
  const {state,modal}=scenario();
  const base={...state.inventoryGear[0],id:'exp_sentry_weapon',uid:'g40',affixId:'sharp'};
  state.inventoryGear.push(base,{...base,uid:'g41',affixId:null,enhance:5});
  modal.gear();
  for(const label of ['#g40','#g41','강화 계승']) modal.choose(label);
  // Base 6, rarity 4 and prefix 2. At +5, add 2 rounded, 5 flat and 2 milestone.
  assert.match(modal.body,/출력<\/span><b>12 → 21<\/b>/);
  assert.match(modal.body,/민첩<\/span><b>2 → 3<\/b>/);
  assert.equal(base.enhance,0);
  modal.choose('합성 확정');
  assert.equal(modal.result.ok,true);
  assert.equal(base.enhance,5);
});

test('Insufficient funds still allow inspection, never consumption',()=>{
  const {state,modal}=scenario();
  state.gold=0;
  const base={...state.inventoryGear[0],uid:'g40'};
  state.inventoryGear.push(base,{...base,uid:'g41',enhance:2});
  const snapshot=JSON.stringify(state);
  modal.gear();
  for (const label of ['#g40','#g41','강화 계승']) modal.choose(label);
  assert.match(modal.body,/부족/);
  assert.equal(modal.choice('비용 부족').disabled,true);
  assert.equal(JSON.stringify(state),snapshot);
});

test('Rank III needs two lower pieces or a rank II donor. Locked pieces never count.',()=>{
  const {state,modal}=scenario();
  const base=piece('e40','c_atk_1',2);
  state.engravingsBag=[base,piece('e41'),{...piece('e42'),locked:true}];
  modal.engrave('promote-eng');
  assert.ok(modal.choice('#e40').disabled && !modal.choice('#e42'));
  state.engravingsBag.push(piece('e43'));
  const snapshot=JSON.stringify(state);
  modal.engrave('promote-eng');
  for (const label of ['#e40','#e41','#e43']) modal.choose(label);
  modal.choose('이전 단계');
  assert.equal(JSON.stringify(state),snapshot);
  modal.choose('#e43');
  modal.choose('승급 확정');
  assert.equal(modal.result.ok,true);
  assert.equal(base.rank,3);
  assert.equal(state.engravingsBag.length,2);
  assert.equal(state.engravingsBag[1].uid,'e42');
});

test('Mutation and forbidden recipes preview the exact UIDs, missing pieces and risks before a new engraving is created',()=>{
  for (const forbidden of [false,true]) {
    const {state,modal}=scenario();
    const action=forbidden?'fuse-forbidden':'synthesize-mut';
    const recipe=forbidden?db.forbiddenFusions.recipes[0]:db.mutationRecipes[0];
    const [a,b]=forbidden?recipe.ingredients:[recipe.a,recipe.b];
    const result=forbidden?recipe.id:recipe.result;
    const name=db.engravingsById[result].name;
    state.engravingsBag=[piece('e51',a,3),piece('e52',a)];
    modal.engrave(action);
    modal.choose(name);
    assert.match(modal.body,/필요/);
    assert.ok(!modal.choice('확정'));
    state.engravingsBag.push(piece('e53',b));
    const snapshot=JSON.stringify(state);
    modal.engrave(action);
    modal.choose(name);
    modal.choose('#e52');
    assert.match(modal.body,/#e52.*#e53/s);
    if (forbidden) assert.match(modal.body,/저주 2개/);
    assert.equal(JSON.stringify(state),snapshot);
    modal.choose('확정');
    assert.equal(modal.result.ok,true);
    assert.equal(state.engravingsBag[0].uid,'e51');
    assert.equal(state.engravingsBag[1].id,result);
    assert.equal(state.engravingsBag[1].rank,1);
  }
});

test('A stale gear preview is rejected and a one-piece polish waits for a separate confirmation',()=>{
  const {state,modal}=scenario();
  const base={...state.inventoryGear[0],uid:'g40'};
  const donor={...base,uid:'g41',enhance:2};
  state.inventoryGear.push(base,donor);
  state.affixDust=1;
  modal.gear();
  for(const label of ['#g40','#g41','강화 계승']) modal.choose(label);
  donor.locked=true;
  const snapshot=JSON.stringify(state);
  modal.choose('합성 확정');
  assert.equal(modal.result.ok,false);
  assert.equal(JSON.stringify(state),snapshot);
  modal.gear();
  for(const label of ['수식어 세공대','#g40','세공 · 품질']) modal.choose(label);
  assert.equal(JSON.stringify(state),snapshot);
  modal.choose('세공 확정');
  assert.equal(modal.result.ok,true);
  assert.equal(base.quality,101);
  assert.equal(state.affixDust,0);
  assert.ok(state.inventoryGear.includes(donor));
});
