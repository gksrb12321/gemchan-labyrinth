import {parseArgs} from 'node:util';
import {Worker, isMainThread, workerData, parentPort} from 'node:worker_threads';
import {writeFileSync} from 'node:fs';
import {loadGameData} from '../src/engine/stage10.js';
import {arena, kits, pool, corridor} from './depth-kits.mjs';
import {fight} from './party-bots.mjs';

const {values}=parseArgs({options:{
  count:{type:'string',default:'50'},seed:{type:'string',default:'12001'},workers:{type:'string',default:'4'},
  out:{type:'string'},filter:{type:'string'},baseline:{type:'boolean'},greedy:{type:'boolean'},route:{type:'boolean'}
}});
const count=Number(values.count), seed=Number(values.seed), workers=Number(values.workers);
if(![count,seed,workers].every(n=>Number.isSafeInteger(n)&&n>0)||seed+count-1>0xffffffff) throw Error('invalid parameters');
const d=await loadGameData();
if(values.baseline) for(const f of d.floorOrder.slice(3)) delete d.enemyRules.encounters[f];
const policy=values.greedy?'greedy':'tactical';
function summarize(rows) {
  const sum=k=>rows.reduce((v,r)=>v+r[k],0);
  const wins=sum('wins'), n=sum('n');
  return {n,wins,pct:wins*100/n,mean:wins?sum('rounds')/wins:null,hp:wins?sum('hpSum')*100/wins:null};
}
if(!isMainThread) {
  for(const job of workerData) {
    const {index,floor,depth,kind,id}=job;
    const f=arena(d,index,floor,kind,depth);
    let wins=0, rounds=0, hpSum=0, battles=0;
    for(let j=0;j<count;j++) {
      const r=values.route?corridor(f,seed+j,policy):fight(f,id,seed+j,policy);
      battles+=r.battles??1;
      if(r.outcome==='win') { wins++; rounds+=r.round; hpSum+=r.hp; }
      else if(r.outcome!=='loss') throw Error('incomplete fight');
    }
    parentPort.postMessage({...job,n:count,wins,rounds,hpSum,battles,stats:f.stats});
  }
} else {
  const jobs=[];
  const filter=new RegExp(values.filter??'');
  function add(index,zone,floor,depth,kinds) {
    if(values.route) {
      if(zone==='entry'&&filter.test(floor)) jobs.push({index,zone,floor,depth,kind:'route',id:'corridor'});
      return;
    }
    for(const kind of kinds) for(const id of pool(d,floor,kind)) {
      const label=[kits[index][0],zone,floor,depth,kind,id].join('/');
      if(filter.test(label)) jobs.push({index,zone,floor,depth,kind,id});
    }
  }
  const full=['battle','elite','pursuer','boss'];
  for(const [index,[floor]] of kits.entries()) {
    if(values.baseline) {
      if(index<8) add(index,'entry',floor,1,full);
    } else if(index===8) {
      for(const depth of [3,5]) add(index,'deep',floor,depth,full);
    } else {
      add(index,'entry',floor,1,full);
      add(index,'return',d.floorOrder[index+2],1,['battle','elite','boss']);
      if(floor==='EX') for(const depth of [2,3]) add(index,'climb',floor,depth,full);
    }
  }
  if(!jobs.length) throw Error('no matches');
  const rows=[];
  const order=['boss','pursuer','elite','battle'];
  const queue=jobs.slice().sort((a,b)=>order.indexOf(a.kind)-order.indexOf(b.kind));
  await Promise.all(Array.from({length:Math.min(jobs.length,workers)},(_,k)=>new Promise((resolve,reject)=>{
    const w=new Worker(new URL(import.meta.url),{argv:process.argv.slice(2),workerData:queue.filter((_,i)=>i%workers===k)});
    w.on('error',reject);
    w.on('message',row=>{
      rows.push(row);
      const {index,zone,floor,depth,kind,id,wins}=row;
      const {mean,hp}=summarize([row]);
      console.error(index,zone,floor,depth,kind,id,wins+'/'+count,mean?.toFixed(2),hp?.toFixed(0));
    });
    w.on('exit',status=>status?reject(Error('worker exit '+status)):resolve());
  })));
  if(rows.length!==jobs.length) throw Error('incomplete simulation');
  const key=({index,zone,floor,depth,kind})=>[index,zone,floor,depth,kind].join('/');
  rows.sort((a,b)=>(key(a)+a.id).localeCompare(key(b)+b.id));
  const groups=Object.entries(Object.groupBy(rows,key)).map(([label,list])=>({label,...summarize(list)}));
  for(const g of groups) console.log(g.label,g.n,g.pct.toFixed(1),g.mean?.toFixed(2),g.hp?.toFixed(1));
  if(values.out) writeFileSync(values.out,JSON.stringify({seed,count,policy,baseline:!!values.baseline,kits,groups,rows},null,2)+'\n');
}
