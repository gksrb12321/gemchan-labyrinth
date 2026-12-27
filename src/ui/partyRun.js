/** Minimal P1 controls until the dedicated party views land. No combat arithmetic here. */
import { startRun, nextNodes, move, chooseOption, returnFromRun } from '../engine/nodeRun.js';
import { quoteChoice } from '../engine/nodeEvents.js';
import { commandFor, applyAction, quoteAction, targetsOf, ITEMS } from '../engine/partyCombat.js';
import { getEffectiveStats } from '../engine/stats.js';

const esc=x=>String(x).replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';');
const kinds={battle:'전투',elite:'정예',boss:'수문장',event:'사건',treasure:'상자',spring:'회복샘'};
const items={potion:'포션',antidote:'해독제',ether_ampoule:'에테르',mana_potion:'마력 포션',chant_elixir:'엘릭서',unstable_mana_drink:'불안정 드링크'};

export function renderPartyRun(el,s,d,done) {
  const r=s.run,b=r.battle,p=r.pending,node=r.graph.nodes[r.current],rev=s.revision;
  const names={enemy:b?.enemy.name,...Object.fromEntries(s.party.map(m=>[m.id,d.heroes[m.id].name]))};
  const html=[],actions=[];
  const line=text=>html.push('<p>'+esc(text)+'</p>');
  function button(label,action,disabled=false) {
    const index=actions.push(action)-1;
    html.push('<button class="btn btn-sm" type="button" data-action="party" data-rev="'+rev+
      '" data-index="'+index+'" '+(disabled?'disabled':'')+'>'+esc(label)+'</button> ');
  }
  line(s.currentFloor+' · '+node.row+' / '+(r.graph.rows-1)+(b?' · R'+b.round:''));
  for (const m of s.party) {
    const st=getEffectiveStats(s,d,m.id),u=b?.unit[m.id];
    line(names[m.id]+'  HP '+m.hp+'/'+st.maxHp+'  MP '+m.mp+'/'+st.maxMp+
      (!m.hp?' · 전투불능':u?' · 방벽 '+u.shield+' · AP '+u.ap:''));
  }
  if (b) {
    const e=b.enemy;
    line(b.order.map(o=>(b.actor===o.id?'▶ ':'')+names[o.id]+' '+o.spd).join(' → '));
    line(e.name+'  HP '+e.hp+'/'+e.maxHp+' · 방벽 '+e.shield+' · 자세 '+b.posture+'/'+b.threshold);
    if (e.wave?.aux) line('전위 HP '+e.wave.aux);
    line(b.intent.cancelled?'자세 붕괴':b.intent.snapshot.displayName+' → '+targetsOf(s,b).map(id=>names[id]).join(', '));
    const actor=s.party.find(m=>m.id===b.actor);
    const act=(label,kind,id,target,chant=false)=>{
      const cmd=commandFor(s,kind,id,target,chant);
      const q=quoteAction(s,d,cmd);
      button(label,()=>{
        const result=applyAction(s,d,cmd);
        if (result.reason!=='confirm_chant') return result;
        return globalThis.confirm('영창 후 HP가 15% 이하가 됩니다. 계속할까요?')?
          applyAction(s,d,{...cmd,confirmKey:result.confirmKey}):{ok:false};
      },!q.ok);
    };
    line(names[b.actor]+' 차례');
    for (const id of actor.equippedSkills) {
      const sk=d.skillsById[id];
      if (sk.target==='ally') {
        for (const m of s.party) if (m.hp) act(sk.name+' → '+names[m.id],'cast',id,m.id);
      } else act(sk.name,'cast',id);
      if (b.actor==='gemchan' && sk.mp && ['magic','physical'].includes(sk.kind)) act('영창 · '+sk.name,'cast',id,'enemy',true);
    }
    html.push('<hr>');
    for (const m of s.party) {
      if (!m.hp) act('응급 구조','rescue',null,m.id);
      else for (const [id,k] of Object.entries(ITEMS)) if (s[k]) act(items[id]+' → '+names[m.id],'item',id,m.id);
    }
    html.push('<hr>');
    act('보류','hold');act('차례 종료','end');act('도주','flee');
  } else if (p) {
    const foe=d.monstersById[node.mobId]?.name??d.chasersByFloor[s.currentFloor]?.name??'추격자';
    line(p.event.title);
    line(p.event.scene.replaceAll('{floor}',s.currentFloor).replaceAll('{foe}',p.event.id==='node_pursuer'?'추격자':foe));
    for (const c of p.event.choices) {
      const heroes=c.actor==='pick'?s.party.filter(m=>m.hp).map(m=>m.id):[null];
      for (const id of heroes) {
        const q=quoteChoice(s,d,c.id,id);
        const suffix=(id?' · '+names[id]:'')+(q.check?' '+q.check.successPct+'%':'');
        const option=(label,opts)=>button(label+suffix,()=>chooseOption(s,d,p.receiptId,c.id,id,rev,opts),!q.ok);
        if (c.id==='variant') for (const v of node.variants) option(d.monstersById[v].name,{variant:v});
        else if (c.id==='ticket') {
          for (const ticket of ['upgradeVouchers','poisonVouchers','slotVouchers']) if (s[ticket]) {
            if (ticket==='slotVouchers') for (const slot of ['weapon','armor','acc']) option('지정 '+slot,{ticket,slot});
            else option(ticket==='upgradeVouchers'?'승급':'맹독',{ticket});
          }
        } else option(c.label);
      }
    }
  } else {
    for (const n of nextNodes(s)) button(['좌','중','우'][n.lane]+' · '+(n.pursuerId?'추격자':kinds[n.kind]),
      ()=>move(s,d,n.id,rev));
    if (r.phase==='floorClear') {
      const f=d.floorOrder[Math.min(d.floorOrder.indexOf(s.currentFloor)+1,10)];
      button(f+' 진입',()=>startRun(s,d,f,{expectedRevision:rev}));
    }
    button('도시 귀환',()=>returnFromRun(s,d,rev));
  }
  el.innerHTML='<section class="card">'+html.join('')+'</section>';
  return dataset=>{
    if (+dataset.rev!==s.revision || rev!==s.revision) return;
    const result=actions[+dataset.index]?.();
    if (result) done(result);
  };
}
