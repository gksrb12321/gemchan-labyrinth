import { createInitialState, member, getEffectiveStats, commandFor, quoteAction,
  preview, nextOrder, targetsOf, incoming, applyAction } from '../src/engine/stage10.js';
import { createPartyBattle } from '../src/engine/partyCombat.js';

export const floors = ['B1F','B2F','B3F'];
export const tiers = {일반:'normal',정예:'elite',수문장:'boss'};
const stats = ['maxHp','maxMp','atk','calc','agi','def'];
const perIndex = [[12,4,8,4,1,1],[15,3,7,1,0,1]];

// Spec 9.1. Fold the starting equipment and q into each hero's base only once.
// No drops, XP, mastery gains, curses, blessings or caller state cross fights.
export function fixture(data, floor) {
  const q=floors.indexOf(floor);
  if(q<0) throw Error('unknown test floor');
  const d={...data,heroes:structuredClone(data.heroes)};
  const s=createInitialState(d,{});
  const party={};
  for (const [i,m] of s.party.entries()) {
    const base=d.heroes[m.id].baseStatsLv1;
    const lv1=getEffectiveStats(s,d,m.id);
    stats.forEach((k,j)=>{base[k]=lv1[k]+q*perIndex[i][j];});
    for(const key of Object.keys(m.equipped)) m.equipped[key]=null;
    m.lv=1+3*q;
    const st=getEffectiveStats(s,d,m.id);
    m.hp=st.maxHp;
    m.mp=st.maxMp;
    party[m.id]=Object.fromEntries(stats.concat('spd','dodgeBP').map(k=>[k,st[k]]));
  }
  Object.assign(s,{currentFloor:floor,inDungeon:true,potions:2,antidotes:1,manaPotions:1,
    etherAmpoules:0,chantElixirs:0,unstableManaDrinks:0,inventoryGear:[],expedition:{noise:0},
    run:{current:'arena',graph:{depth:1,nodes:{arena:{denseMist:false}}}}});
  return {d,s,party};
}

export function start(f,mobId,seed) {
  const s=structuredClone(f.s);
  const after={receiptId:'arena/'+mobId,nodeId:'arena',choiceId:'fight',win:[],winText:''};
  createPartyBattle(s,f.d,{mobId,kind:f.kind,seed,after,practice:true});
  return s;
}

function options(s,d,policy) {
  const b=s.run.battle,hero=member(s,b.actor);
  const actions=[];
  function add(kind,id,target,chant) {
    const cmd=commandFor(s,kind,id,target,chant);
    const q=quoteAction(s,d,cmd);
    if(q.ok && !q.confirmationRequired) actions.push(cmd);
  }
  for(const id of hero.equippedSkills) {
    const sk=d.skillsById[id];
    if(['magic','physical'].includes(sk.kind)) {
      add('cast',id);
      if(policy==='tactical' && hero.id==='gemchan' && !b.unit.gemchan.chantUsed) add('cast',id,'enemy',true);
    } else if(policy==='tactical') {
      if(sk.target==='ally') for(const m of s.party) add('cast',id,m.id);
      else add('cast',id);
    }
  }
  if(policy==='tactical') {
    for(const m of s.party) {
      if(!m.hp) add('rescue',null,m.id);
      else {
        const st=getEffectiveStats(s,d,m.id);
        if(m.hp+24<=st.maxHp) add('item','potion',m.id);
        if(m.mp<10) add('item','mana_potion',m.id);
        if(b.unit[m.id].fx.poison>=3) add('item','antidote',m.id);
      }
    }
    add('hold');
  }
  return actions;
}

// Pure policy. Never use seeds, RNG state or a future roll. The same command
// and projected damage are available to a player tapping the skill in the UI.
export function choose(s,d,policy) {
  const b=s.run.battle, e=b.enemy, i=b.intent;
  const order=nextOrder(s,d);
  const enemyPos=order.findIndex(x=>x.id==='enemy');
  const nextEnemy=b.order.find(x=>x.id==='enemy');
  const before=nextEnemy.index>b.cursor ? b.order.slice(b.cursor+1,nextEnemy.index) :
    [...b.order.slice(b.cursor+1),...order.slice(0,enemyPos)];
  const last=!before.some(x=>x.status==='waiting' && x.id!=='enemy' && !b.unit[x.id].fx.stun);
  const risk=targetsOf(s,b);
  const exposed=m=>risk.includes(m.id) && !i.cancelled ? incoming(s,d,b,m.id).maxLoss : 0;
  const loss=s.party.reduce((v,m)=>v+exposed(m),0);
  const oldAux=e.wave?.aux||0;
  let top=-Infinity;
  let chosen=commandFor(s,'end'), projection=null;
  for(const cmd of options(s,d,policy)) {
    const p=preview(s,d,cmd);
    if(!p.valid) throw Error(p.reason);
    const dmg=Math.max(0,e.hp-p.enemyHpAfter)+Math.max(0,oldAux-(p.auxHpAfter||0));
    const ap=Math.max(1,p.cost.ap);
    let score=dmg/ap;
    if(policy==='tactical') {
      // Protect endangered allies, cancel attacks, line up arcane/breach marks
      // and reward a slow that moves an ally in front of the next enemy slot.
      const hits=Object.values(p.incoming);
      const after=hits.reduce((v,h)=>v+h.maxLoss,0);
      const deaths=s.party.filter(m=>m.hp && p.incoming[m.id].hpAfterHit===0).length;
      const saved=loss-after;
      const posture=p.postureAfter-b.posture;
      const actsFirst=p.nextOrder.findIndex(x=>x.id==='enemy')-enemyPos;
      const finish=p.enemyHpAfter===0;
      const nextAp=b.unit[b.actor].ap-ap;
      const imminent=last && (cmd.kind==='hold'||nextAp<=0);
      const ratio=Math.max(e.maxHp/420,0.7);
      const link=cmd.id==='bolt' && !b.mark && s.party[1].hp ? 8 :
        cmd.id==='gp_bash' && b.mark?.kind==='arcane' ? 9 :
        cmd.id==='burst' && b.mark?.kind==='breach' ? 12 : 0;
      score=(dmg + ratio*(.48*posture+link+10*actsFirst+(p.responds?12:0)) -
        p.cost.hp*.55 + saved*(imminent?1.2:.65))/ap;
      if(deaths) score-=imminent?900:45;
      if(finish) score+=2000;
      if(!i.cancelled && p.cancels) score+=40;
      if(cmd.kind==='rescue') score+=180;
      if(cmd.kind==='item') {
        const patient=member(s,cmd.target);
        if(cmd.id==='potion' && patient.hp<40) score+=35;
        if(cmd.id==='mana_potion' && patient.mp<5) score+=35;
        if(cmd.id==='antidote') score+=20;
      }
    }
    if(score>top) {top=score;chosen=cmd;projection=p;}
  }
  return {cmd:chosen,projection};
}

// Policy decisions are deterministic for identical visible positions, independently
// of the random stream. Cache only this choice, never the outcome of a command.
function decide(f,s,policy) {
  const b=s.run.battle;
  const {seed,randomIndex,log,...position}=b;
  const key=JSON.stringify([policy,position,s.party,s.potions,s.antidotes,s.manaPotions]);
  f.cache??=new Map();
  if(f.cache.has(key)) return f.cache.get(key);
  if(f.cache.size>1000) f.cache.clear();
  const decision=choose(s,f.d,policy);
  f.cache.set(key,decision);
  return decision;
}

export function fight(f,mobId,seed,policy,trace=false) {
  const s=start(f,mobId,seed);
  let b=s.run.battle;
  const record={seed,round:b.round,outcome:b.outcome,commands:0,breaks:0,wards:0,links:0,slow:0,rescues:0};
  if(trace) record.trace=[];
  while(!record.outcome) {
    const {cmd,projection:p}=decide(f,s,policy);
    const mark=b.mark?.kind,seq=b.intent.seq;
    const enemySpd=nextOrder(s,f.d).find(o=>o.id==='enemy').spd;
    if(trace) record.trace.push([b.round,b.actor,cmd.kind,cmd.id,cmd.target,cmd.chant,b.enemy.hp,b.posture,
      ...s.party.map(m=>m.hp),b.intent.snapshot.displayName]);
    if(p?.cancels && !b.intent.cancelled) record.breaks++;
    if(['gp_call','shield','gp_wall'].includes(cmd.id)) record.wards++;
    if(cmd.kind==='rescue') record.rescues++;
    if(mark==='arcane' && ['gp_finish','gp_bash'].includes(cmd.id) || mark==='breach' && cmd.id==='burst') record.links++;
    if(p && p.nextOrder.find(o=>o.id==='enemy').spd<enemySpd) record.slow++;
    record.round=b.round;
    record.commands++;
    const result=applyAction(s,f.d,cmd);
    if(!result.ok || record.commands>500) throw Error(JSON.stringify({seed,mobId,policy,cmd,result,seq}));
    record.outcome=result.outcome;
    b=s.run?.battle;
  }
  if (f.measure) f.measure(s,record);
  return record;
}
