import { createSeededRng } from './mapGenerator.js';
import { rollChestId } from './gradedChest.js';

const encoder = new TextEncoder();
export function derive(seed,...parts) {
  let hash=2166136261;
  for (const byte of encoder.encode([seed,...parts].join('|'))) hash=Math.imul(hash^byte,16777619)>>>0;
  return hash || 1;
}
export function stream(seed,...parts) {
  return createSeededRng(derive(seed,...parts));
}
const kinds={b:'battle',e:'event',x:'elite',s:'spring',t:'treasure'};
const prefix=['beb','ebx','sbt','beb'];
const base=['bbb','eeb','btx','sbt','eeb','bxe','sex','bst'];
const lanes=[0,1,2];

export function mobPool(data,floor,kind) {
  const mobs=data.floors[floor].monsters;
  if (kind==='boss') return mobs.filter(m=>['수문장','최종 보스'].includes(m.tier) && !m.baseId);
  if (floor==='EX') return [data.monstersById.ex_rift_stalker];
  const direct=mobs.filter(m=>m.tier===(kind==='elite'?'정예':'일반'));
  return direct.length?direct:mobs.filter(m=>m.tier==='일반' && !m.baseId);
}
export function pickMob(data,floor,kind,seed) {
  const pool=mobPool(data,floor,kind).map(m=>m.id).sort();
  return pool[Math.floor(stream(seed,'mob')()*pool.length)];
}
export function generateNodeGraph(data,floorId,seed,depth=1,recent=[]) {
  const i=data.floorOrder.indexOf(floorId);
  if (i<0 || (seed>>>0)!==seed || !seed || !Number.isSafeInteger(depth) || depth<1) throw Error('invalid_graph');
  if (floorId!=='EX') depth=1;
  const offset=i<3?0:i<6?2:4;
  const rows=[...prefix.slice(0,offset),...base];
  const layout=stream(seed,floorId,depth,'layout');
  const mirror=layout()>=.5;
  const idAt=(r,l)=>[floorId,depth,r,l].join('/');
  const nodes={};
  // Keep the introductory gate and archive in their B1F lanes. Draw every
  // other room without replacement and defer recently visited stories.
  const fixed=i===0?{2:'relay_gate',5:'fallen_archive'}:{};
  const pool=data.nodeEvents.pools[floorId].filter(id=>!Object.values(fixed).includes(id)).sort();
  const available=pool.filter(id=>!recent.includes(id));
  const deferred=pool.filter(id=>recent.includes(id));
  function add(row,lane,kind) {
    const id=idAt(row,lane), n=derive(seed,floorId,depth,'node',row,lane);
    const mobId=['battle','elite','boss'].includes(kind)?pickMob(data,floorId,kind,n):null;
    const variants=kind==='boss'?(data.tacticalVariants[mobId]??[]).map(m=>m.id).sort():[];
    let eventId='node_'+kind;
    if (kind==='event') {
      const logical=mirror?2-lane:lane;
      const bag=available.length?available:deferred;
      if (!bag.length) bag.push(...pool);
      eventId=(logical===0 && fixed[row]) || bag.splice(Math.floor(stream(n,'event')()*bag.length),1)[0];
    }
    nodes[id]={id,row,lane,kind,seed:n,next:[],eventId,mobId,variants,
      chestId:kind==='treasure'?rollChestId(floorId,stream(n,'chest')):null,
      denseMist:i===1 && ['battle','elite'].includes(kind) && stream(n,'mist')()<.25};
    return id;
  }
  const startId=add(0,1,'start'), bossId=add(rows.length+1,1,'boss');
  const grid=rows.map((row,j)=>lanes.map(l=>nodes[add(j+1,l,kinds[row[mirror?2-l:l]])]));
  nodes[startId].next=grid[0].map(n=>n.id);
  for (let j=0;j<grid.length-1;j++) {
    let dir=(j%2?-1:1)*(mirror?-1:1)*(layout()<.35?-1:1);
    const clash=d=>lanes.some(l=>grid[j][l].kind==='elite' && grid[j+1][l+d]?.kind==='elite');
    if (clash(dir)) dir=-dir;
    if (clash(0) || clash(dir)) throw Error('adjacent_elites');
    for (const l of lanes) grid[j][l].next=grid[j+1].filter(n=>n.lane===l || n.lane===l+dir).map(n=>n.id);
  }
  for (const n of grid.at(-1)) n.next=[bossId];
  return {version:3,floorId,depth,seed,rows:rows.length+2,startId,bossId,nodes};
}

export function validateGraph(g,data) {
  const invalid=()=>{throw Error('invalid_run');};
  const i=data.floorOrder.indexOf(g?.floorId);
  if (g?.version!==3 || i<0 || g.rows!==(i<3?10:i<6?12:14) || !g.seed || g.seed!==(g.seed>>>0) ||
      !Number.isSafeInteger(g.depth) || g.depth<1 || (i!==10 && g.depth!==1)) invalid();
  const all=Object.values(g.nodes);
  if (all.length!==3*(g.rows-2)+2 || g.nodes[g.startId]?.kind!=='start' || g.nodes[g.bossId]?.kind!=='boss') invalid();
  const reached=new Set([g.startId]);
  const direction=new Map();
  if (g.nodes[g.startId].row!==0 || g.nodes[g.startId].lane!==1 || g.nodes[g.bossId].lane!==1) invalid();
  for (const n of all.sort((a,b)=>a.row-b.row)) {
    if (!reached.has(n.id) || n.id!==[g.floorId,g.depth,n.row,n.lane].join('/') || g.nodes[n.id]!==n ||
        !lanes.includes(n.lane) || n.seed!==derive(g.seed,g.floorId,g.depth,'node',n.row,n.lane) ||
        !Array.isArray(n.next) || new Set(n.next).size!==n.next.length ||
        (n.id===g.bossId ? n.next.length || n.row!==g.rows-1 : !n.next.length)) invalid();
    if ((n.kind==='start')!==(n.id===g.startId) || (n.kind==='boss')!==(n.id===g.bossId)) invalid();
    if (n.kind==='event' ? !data.nodeEvents.pools[g.floorId].includes(n.eventId) :
        n.eventId!=='node_'+n.kind || !['start','boss',...Object.values(kinds)].includes(n.kind)) invalid();
    if (['battle','elite','boss'].includes(n.kind) && !mobPool(data,g.floorId,n.kind).some(m=>m.id===n.mobId)) invalid();
    if (!Array.isArray(n.variants) || n.variants.some(id=>data.monstersById[id]?.baseId!==n.mobId)) invalid();
    if (n.kind==='treasure' && !/^chest_[0-5]$/.test(n.chestId)) invalid();
    let priorLane=-1;
    for (const id of n.next) {
      const to=g.nodes[id];
      if (to?.row!==n.row+1 || Math.abs(to.lane-n.lane)>1 || (to.kind==='elite' && n.kind==='elite')) invalid();
      if (to.lane<=priorLane) invalid();
      priorLane=to.lane;
      if (n.kind!=='start' && to.kind!=='boss' && n.lane!==to.lane) {
        const dir=to.lane-n.lane;
        if (direction.has(n.row) && direction.get(n.row)!==dir) invalid();
        direction.set(n.row,dir);
      }
      reached.add(id);
    }
  }
  return true;
}
