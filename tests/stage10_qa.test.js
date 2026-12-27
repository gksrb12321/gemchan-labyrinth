import test from 'node:test';
import assert from 'node:assert/strict';
import {loadGameData, scaleEnemy, commandFor, applyAction} from '../src/engine/stage10.js';
import {selectIntent} from '../src/engine/partyEnemy.js';
import {fixture, floors, fight, start, choose, tiers} from '../scripts/party-bots.mjs';
import {swarmRow} from '../ui-stage10/patch-ui.mjs';

const d=await loadGameData();
const original={...d,enemyRules:{...d.enemyRules,encounters:{}}};

test('QA01 · Lv1/4/7 benchmark parties match §9.1 without duplicate equipment stats',()=>{
  const before=structuredClone(d.heroes);
  const stats=floors.map(floor=>{
    const {s,party}=fixture(d,floor);
    assert.deepEqual([s.potions,s.antidotes,s.manaPotions],[2,1,1]);
    return s.party.map(m=>{
      assert.ok(Object.values(m.equipped).every(slot=>slot===null));
      const a=party[m.id];
      assert.deepEqual([m.hp,m.mp],[a.maxHp,a.maxMp]);
      return [m.lv,m.hp,m.mp,a.atk,a.calc,a.agi,a.def,a.spd];
    });
  });
  assert.deepEqual(stats,[
    [[1,80,55,22,20,12,12,38],[1,116,36,20,10,9,18,33]],
    [[4,113,71,36,30,16,16,44],[4,158,48,33,14,12,25,38]],
    [[7,146,87,50,40,20,20,50],[7,200,60,46,18,15,32,42]]
  ]);
  assert.deepEqual(d.heroes,before);
});

test('QA02 · encounter changes are local, grant no extra loot, and do not mutate catalogues',()=>{
  const before=structuredClone(d.monstersById);
  let changed=0;
  for(const floor of d.floorOrder){
    for(const m of d.floors[floor].monsters){
      const scaled=scaleEnemy(d,m.id,floor),old=scaleEnemy(original,m.id,floor);
      if(!floors.includes(floor)) assert.deepEqual(scaled,old);
      else {
        changed++;
        const group=d.enemyRules.encounters[floor][tiers[m.tier]];
        const rule={...group,...group.variants?.[m.id]};
        assert.equal(scaled.flatSPD,rule.spd);
        assert.equal(scaled.threshold,old.threshold+rule.poise);
        assert.ok(Math.abs(scaled.atkFactor/old.atkFactor-rule.atkBP/10000)<1e-10);
        assert.equal(scaled.maxHp,Math.round(m.maxHp*(rule.hpBP/10000)*d.enemyRules.tiers[scaled.tier].hp/10000));
        for(const k of ['gold','exp','shards']) assert.equal(scaled[k],old[k]);
      }
    }
    const chaser=d.chasersByFloor[floor];
    if(chaser) assert.deepEqual(scaleEnemy(d,chaser.id,floor,{kind:'pursuer'}),
      scaleEnemy(original,chaser.id,floor,{kind:'pursuer'}));
  }
  assert.equal(changed,24);
  assert.deepEqual(d.monstersById,before);
});

test('QA03 · ordinary moves and repeated-attack reactions discharge without awarding a free victory',()=>{
  const f=fixture(d,'B3F');
  for(const id of ['fuse_lantern','overvolt_drone']){
    const s=start(f,id,78),b=s.run.battle;
    assert.equal(b.enemy.pattern[2].type,'heavy');
    assert.ok(!b.enemy.pattern.some(m=>m.label.includes('자폭')));
    b.legacy.repeat=2;
    selectIntent(s,f.d,b,2);
    assert.equal(b.intent.source,'reaction');
    assert.equal(b.intent.snapshot.type,'heavy');
    assert.equal(b.intent.answer,'defense');
    assert.ok(b.intent.snapshot.dmg>0);
  }
  assert.equal(d.monstersById.fuse_lantern.reactions[0].intent.type,'self_destruct');
});

test('QA04 · decision replay uses legal inputs and different random streams do not change the first decision',()=>{
  const f=fixture(d,'B1F');
  const before=structuredClone(f.s);
  for(const mode of ['greedy','tactical']){
    const s=start(f,'rust_sentinel',135);
    const t=start(f,'rust_sentinel',222);
    assert.deepEqual(choose(s,f.d,mode).cmd,choose(t,f.d,mode).cmd);
    const result=fight(f,'rust_sentinel',135,mode,true);
    let last;
    for(const [round,actor,kind,id,target,chant] of result.trace){
      const b=s.run.battle;
      assert.equal(b.round,round);
      assert.equal(b.actor,actor);
      if(mode==='greedy') {
        assert.ok(kind==='end'||kind==='cast'&&['physical','magic'].includes(d.skillsById[id].kind));
        assert.equal(chant,false);
      }
      last=applyAction(s,f.d,commandFor(s,kind,id,target,chant));
      assert.ok(last.ok);
    }
    assert.equal(last.outcome,result.outcome);
    assert.deepEqual(fight(f,'rust_sentinel',135,mode,true),result);
  }
  assert.deepEqual(f.s,before);
});

test('QA05 · the three visible units partition the real swarm HP pool exactly at breakpoints',()=>{
  const f=fixture(d,'B1F'),s=start(f,'rust_sentinel',65),e=s.run.battle.enemy;
  const cuts=e.wave.config.mechanics.unitDropHpThresholdsPct;
  for(let hp=e.maxHp;hp>0;hp--){
    e.hp=hp;
    e.wave.units=cuts.filter(p=>hp*100>e.maxHp*p).length;
    const row=swarmRow(e,Math.max(0,hp-42));
    const cells=[...row.matchAll(/data-active="(true|false)" data-hp="(\d+)" data-max="(\d+)"/g)];
    assert.equal(cells.length,3);
    assert.equal(cells.filter(m=>m[1]==='true').length,e.wave.units);
    assert.equal(cells.reduce((n,m)=>n+Number(m[2]),0),hp);
    assert.equal(cells.reduce((n,m)=>n+Number(m[3]),0),e.maxHp);
    for(const m of cells) assert.equal(m[1]==='true',Number(m[2])>0);
  }
});
