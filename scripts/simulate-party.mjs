import { loadGameData } from '../src/engine/stage10.js';
import { fixture, fight, floors, tiers } from './party-bots.mjs';
import { writeFileSync } from 'node:fs';
import { Worker, isMainThread, workerData, parentPort } from 'node:worker_threads';
import { parseArgs } from 'node:util';
const {values}=parseArgs({options:{
  // Match the documented Stage 10 QA sample per enemy and policy.
  count:{type:'string',default:'120'},seed:{type:'string',default:'10001'}, workers:{type:'string',default:'3'},
  out:{type:'string'},filter:{type:'string'}, trace:{type:'boolean'}, baseline:{type:'boolean'},strict:{type:'boolean'}
}});
const count=Number(values.count),seed=Number(values.seed),workers=Number(values.workers);
if(![count,seed,workers].every(n=>Number.isSafeInteger(n)&&n>0)) throw Error('Use positive integers');
if(!Number.isSafeInteger(seed+count-1)) throw Error('Invalid seed range');
function wilson(wins,n) {
  const p=wins/n,z=1.96,mid=p+z*z/(2*n);
  const spread=z*Math.sqrt(p*(1-p)/n+z*z/(4*n*n));
  return [mid-spread,mid+spread].map(v=>Math.max(0,Math.min(100,v*100/(1+z*z/n))));
}
const data=await loadGameData();
if(values.baseline) delete data.enemyRules.encounters;
const filtered=x=>!values.filter||new RegExp(values.filter).test(x);
if(!isMainThread) {
  const runs=[];
  for(const {floor,id,tier,policy} of workerData) {
    const f=fixture(data,floor);
    const records=[];
    for(let i=0;i<count;i++) records.push(fight(f,id,seed+i,policy,values.trace));
    const wins=records.filter(r=>r.outcome==='win');
    const mean=wins.length?wins.reduce((sum,r)=>sum+r.round,0)/wins.length:null;
    runs.push({floor,id,tier,policy,party:f.party,wins:wins.length,count,pct:wins.length*100/count,mean,records});
  }
  parentPort.postMessage(runs);
} else {
  const jobs=[];
  for(const floor of floors) for(const m of data.floors[floor].monsters) {
    if(!filtered(m.id)) continue;
    const tier=tiers[m.tier];
    for(const policy of ['greedy','tactical']) jobs.push({floor,tier,id:m.id,policy});
  }
  jobs.sort((a,b)=>a.policy.localeCompare(b.policy));
  if(!jobs.length) throw Error('No matches');
  const rows=(await Promise.all(Array.from({length:Math.min(jobs.length,workers)},(_,k)=>new Promise((resolve,reject)=>{
    const w=new Worker(new URL(import.meta.url),{argv:process.argv.slice(2),workerData:jobs.filter((_,i)=>i%workers===k)});
    w.on('message',resolve);
    w.on('error',reject);
    w.on('exit',status=>{if(status)reject(Error('worker exit '+status));});
  })))).flat().sort((a,b)=>(a.floor+a.tier+a.id+a.policy).localeCompare(b.floor+b.tier+b.id+b.policy));
  if(rows.length!==jobs.length) throw Error('Incomplete simulation');
  for(const row of rows) {
    if(row.records.length!==count || row.records.some((r,i)=>r.seed!==seed+i||!['win','loss'].includes(r.outcome))) {
      throw Error('Incomplete or mismatched seeds for '+row.id);
    }
    console.error(row.floor,row.tier,row.id,row.policy,row.wins+'/'+count,
      row.pct.toFixed(2)+'%',row.mean===null?'-':row.mean.toFixed(2)+'R');
  }
  const groups=[];
  for(const floor of floors)for(const tier of Object.values(tiers))for(const policy of ['greedy','tactical']){
    const records=rows.filter(r=>r.floor===floor&&r.tier===tier&&r.policy===policy).flatMap(r=>r.records);
    if(!records.length) continue;
    const n=records.length, wins=records.filter(r=>r.outcome==='win');
    const pct=wins.length*100/n,mean=wins.length?wins.reduce((v,r)=>v+r.round,0)/wins.length:null;
    const pass=policy==='greedy'?pct<=20:pct>=65&&pct<=80;
    groups.push({floor,tier,policy,n,wins:wins.length,pct,mean,pass,interval95: wilson(wins.length,n)});
  }
  console.table(groups.map(({interval95,...row})=>({...row,mean:row.mean?.toFixed(2),ci95:interval95.map(v=>v.toFixed(1)).join('–')})));
  if(values.out) writeFileSync(values.out,JSON.stringify({version:1,seed,count,baseline:!!values.baseline,encounters:data.enemyRules.encounters??{},groups,rows})+'\n');
  if(values.strict && groups.some(g=>!g.pass)) process.exitCode=1;
}
