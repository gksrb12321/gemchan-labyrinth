import { FLOOR_MATERIAL_KEYS } from './state.js';
import {changed, fail} from './party.js';

const names = {
  outer_rivet:'황동 리벳', spore_core:'포자핵', power_coil:'동력 코일', frost_prism:'동토 프리즘',
  gravity_lens:'중력 렌즈', memory_drop:'기억 물방울', ash_ember:'소각 잔불핵', silent_chime:'무음 종편',
  golden_scale:'황금 천칭', debug_fragment:'코어 조각', eternal_shard:'영원 파편'
};
export const materialName = floor=>names[FLOOR_MATERIAL_KEYS[floor]];

// A commission lasts exactly one floor. Resolve progress from the same
// receipts as the map, so replaying a command never adds another kill.

export const jobs=Object.freeze([
  {id:'survey',kind:'event',name:'현장 조사',goal:'사건 판정 1회 성공',metal:1},
  {id:'recover',kind:'treasure',name:'유물 회수',goal:'보물상자 1개 개봉',metal:2},
  {id:'hunt',kind:'elite',name:'위험종 토벌',goal:'정예 칸에서 1승',metal:3},
]);

function met(run,job) {
  return Object.values(run.receipts).some(receipt=>{
    const node=run.graph.nodes[receipt.nodeId];
    if (node.kind!==job.kind) return false;
    if (job.id==='survey') return ['success','win'].includes(receipt.outcome) && receipt.passedCheck===true;
    if (job.id==='recover') return ['ticket','open'].includes(receipt.action) && ['chest','win'].includes(receipt.outcome);
    return receipt.outcome==='win';
  });
}

export function jobStatus(s) {
  const r=s.run;
  if (!r) return null;
  const job=jobs.find(j=>j.id===r.job?.id);
  const floor=r.graph.floorId;
  if (!job) return r.phase==='chooseNode' && r.path.length===1 ? {phase:'open',jobs,floor} : null;
  const phase=r.job.phase==='active' && met(r,job)?'ready':r.job.phase;
  const units=['staked','double'].includes(phase)?2:1;
  return {...job,phase,floor,units,metal:units*job.metal,material:materialName(floor)};
}

export function validateJob(s) {
  const r=s.run;
  if (r.job===undefined) return true;
  const job=jobs.find(j=>j.id===r.job?.id);
  if (!job || !['active','banked','staked','double'].includes(r.job.phase)) return false;
  const clear=r.phase==='floorClear';
  if (r.job.phase==='double' && !clear || r.job.phase==='staked' && clear) return false;
  return r.job.phase==='active'?(!clear || !met(r,job)):met(r,job);
}

function pay(s,status) {
  const key=FLOOR_MATERIAL_KEYS[status.floor];
  const n=(s.materials?.[key]??0)+status.units, metal=s.metal+status.metal;
  if (!Number.isSafeInteger(n) || !Number.isSafeInteger(metal)) throw Error('invalid_reward');
  (s.materials??={})[key]=n;
  s.metal=metal;
  s.run.job.phase=status.units===2?'double':'banked';
}

// A safe voluntary return collects an ordinary ready reward. Once staked,
// retreat, escape or defeat forfeits it. Floor clearance pays before descent.
export function settleJob(s) {
  const status=jobStatus(s);
  if (status?.phase==='ready' || (status?.phase==='staked' && s.run.phase==='floorClear')) pay(s,status);
}

export function jobAction(s,action,revision) {
  if (revision!==s.revision || s.run?.phase!=='chooseNode') return fail('stale_action');
  const status=jobStatus(s);
  if (status?.phase==='open' && jobs.some(j=>j.id===action)) {
    s.run.job={id:action,phase:'active'};
  } else if (status?.phase==='ready' && action==='bank') pay(s,status);
  else if (status?.phase==='ready' && action==='stake') s.run.job.phase='staked';
  else return fail('invalid_job');
  return changed(s,{job:jobStatus(s)});
}
