import { readFileSync } from 'node:fs';

// The supplied UI is a single precompiled module. Bind its helpers once and
// use the engine's current hit packets and individual cast previews verbatim.
export function combatFeedback({name, stats, icon, pill}) {
  function packets(hit) {
    const sum = key => hit.hits.reduce((n, h) => n + h[key], 0);
    const incoming = sum('incoming'), absorbed = sum('absorbed');
    return {incoming, absorbed, bypass:sum('bypass'), excess:incoming-absorbed-hit.maxLoss};
  }
  function loss(hit) {
    return hit.maxLoss ? '−'+hit.maxLoss : '0';
  }
  // An enemy break cancels its main attack. A separate summon or core can still hit.
  function hasImpact(hit) {
    return hit.hits?.some(h=>h.incoming>0);
  }
  function reading({intent, targets, hits, battle}) {
    if (!targets.length || (intent.cancelled && !targets.some(id=>hasImpact(hits[id])))) return '';
    const rows = targets.map(id=>{
      const hit = hits[id], {incoming, absorbed, excess} = packets(hit);
      const label = targets.length > 1 ? name(id)+' ' : '';
      const tail = excess > 0 ? ` · 초과 ${excess}` : '';
      return `<span>${label}피해 ${incoming} · <b class="num-cyan">흡수 ${absorbed}</b>${tail}</span>`;
    });
    if (intent.target === 'threat') {
      const who = intent.tauntBy === targets[0] ? '도발 고정' :
        `위협 젬쨩 ${battle.unit.gemchan.threat} · 지피쨩 ${battle.unit.gptchan.threat}`;
      rows.push(`<span class="num-amber">${who}</span>`);
    }
    return `<span class="strike-reading mono">${rows.join('')}</span>`;
  }
  function retarget(forecast) {
    if (!forecast?.valid || forecast.cancels) return false;
    const {targetBefore:before, targetAfter:after} = forecast;
    return before.length === 1 && after.length === 1 && before[0] !== after[0];
  }
  // Each button represents a different decision. Show the victim(s) of that
  // decision, even when the shield recipient will no longer be attacked.
  function guardOption(state, data, id, forecast) {
    const {battle} = state.run, {actor, allies, incoming, targetAfter, cancels} = forecast;
    const gained = who => allies[who].shield - battle.unit[who].shield;
    const cap = Math.floor(stats(state, data, id).maxHp * .6);
    const capped = allies[id].shield >= cap;
    const gain = gained(id);
    const label = gain > 0 ? `방어막 +${gain}` : capped ? '방어막 한도' : '방어막 +0';
    const targets = cancels ? targetAfter.filter(who=>hasImpact(incoming[who])) : targetAfter;
    const changed = retarget(forecast);
    const targetText = cancels ? (targets.length?'붕괴 · 추가타 주의':'자세 붕괴 · 공격 취소') :
      !targets.length ? '공격 없음' : battle.intent.target === 'all' ? '전체 공격' :
      changed ? `표적 변경 → ${name(targets[0])}` :
      `${battle.intent.tauntBy ? '도발 고정' : '표적 유지'} · ${name(targets[0])}`;
    const threat = allies[actor].threat - battle.unit[actor].threat;
    const extra = actor !== id && gained(actor) > 0 ? ` · ${name(actor)} +${gained(actor)}` : '';
    const recipient=state.party.find(hero=>hero.id===id);
    const hp=allies[id].hp-recipient.hp, mp=allies[id].mp-recipient.mp;
    const recovery=[hp>0 && 'HP +'+hp,mp>0 && 'MP +'+mp].filter(Boolean).join(' · ');
    const shieldNote=recovery?`${capped?'한도 ':''}${allies[id].shield}/${cap}`:
      `${capped?'한도 도달 ':'방어막 '}${allies[id].shield}/${cap}`;
    const notes = targets.map(victim=>{
      const hit = incoming[victim];
      const {absorbed, excess, bypass} = packets(hit);
      const note = excess ? `초과 ${excess}` : bypass ? `관통 ${bypass}` : '';
      return `<span class="guard-victim">${name(victim)} HP <b class="mono ${hit.hpAfterHit===0?'num-crimson':hit.maxLoss?'num-amber':'num-emerald'}">${hit.hpBefore} → ${hit.hpAfterHit}</b></span>`+
        (targets.length === 1 ? `<span class="guard-note">흡수 ${absorbed}${note?' · '+note:''}${!hit.hpAfterHit?' · 전투불능':''}</span>` : '');
    }).join('');
    return `<button type="button" class="ally-card is-pick guard-choice${changed?' switches-target':''}" data-hero="${id}" data-action="battle-target" data-target="${id}">
      <span class="ally-head"><b>${name(id)}</b>${pill(label,'info')}</span>
      <span class="guard-note mono">${shieldNote}${extra}${recovery?`<b class="num-emerald">${recovery}</b>`:''}</span>
      <b class="guard-outcome ${changed?'num-amber':''}">${targetText}</b>
      ${notes}
      <span class="guard-note">${name(actor)} 위협 ${battle.unit[actor].threat}${threat?' → '+allies[actor].threat:''}</span>
    </button>`;
  }
  function skillValue(view, battle, style) {
    const {base, quote, forecast, attack, value} = view;
    if (quote.reason === 'cooldown') {
      const ready = battle.unit[battle.actor].readyAt[base.id];
      return `<span class="cooldown-label">재사용 대기</span>
        <span class="skill-foot cooldown-time">${ready-battle.round===1?'다음 라운드':'현재 R'+battle.round} · R${ready}에 가능</span>`;
    }
    let hint = '';
    if (quote.ok) {
      if (retarget(forecast) && base.target !== 'ally') hint = '표적 → '+name(forecast.targetAfter[0]);
      else if (base.cd) hint = `사용 후 ${base.cd}R 대기`;
    }
    const points = base.target==='ally' && quote.ok && value==='보조' ? '+0' : value;
    return `<span class="skill-output"><span class="skill-big mono ${style}">${attack?'':icon('shield')}${points}</span>${hint?`<small>${hint}</small>`:''}</span>`;
  }
  function details(state, data, ids, hits, hold) {
    const {unit, intent} = state.run.battle;
    const limits = state.party.map(({id})=>`${name(id)} ${Math.floor(stats(state,data,id).maxHp*.6)}`).join(' · ');
    const results = ids.filter(id=>!intent.cancelled || hasImpact(hits[id])).map(id=>{
      const hit=hits[id], {incoming, absorbed, excess, bypass} = packets(hit);
      const why = [bypass ? `방어막 관통 ${bypass}` : '',excess ? `남은 HP 초과 ${excess}` : '',
        hit.dodgeBP?`회피 ${hit.dodgeBP/100}%`:''].filter(Boolean);
      return `<div class="hit-detail"><b>${name(id)} · HP ${hit.hpBefore} → ${hit.hpAfterHit}</b>
        <span>피해 ${incoming} · 방어막 흡수 ${absorbed} · HP ${loss(hit)}</span>
        ${why.length?`<span>${why.join(' · ')}</span>`:''}</div>`;
    }).join('');
    return `${results}${hold}
    <details class="combat-help">
      <summary>표적 변경과 방어막 규칙</summary>
      <b class="num-amber">위협　젬쨩 ${unit.gemchan.threat} · 지피쨩 ${unit.gptchan.threat}</b>
      <p class="card-text">단일 공격은 적이 행동할 때 위협이 높은 쪽을 노려. 동점이면 지피쨩이 맞아. 공격하거나 방어막을 주면 행동한 사람의 위협이 올라가. 정면 도발은 이번 단일 공격을 지피쨩에게 고정해.</p>
      <div class="card-title">방어막 한도 · 최대 HP의 60%</div>
      <b class="num-cyan">${limits}</b>
      <p class="card-text">적 행동이 끝나면 남은 방어막이 절반으로 줄어. 관통 피해와 독·화상, 필드 피해는 방어막을 무시해.</p>
      <p class="card-text">HP 예고는 지금 공격이 명중할 때의 수치야. 회피·치명타와 라운드 종료 피해는 별도야.</p>
    </details>`;
  }
  function changeLog(before, after, entries) {
    if (!after || before.seq!==after.seq || before.cancelled || after.cancelled) return;
    const prev = before.aim, next = after.aim;
    if (prev && next && prev !== next) {
      entries.unshift({tone:'sys',text:`표적 변경 · ${name(prev)} → ${name(next)} (${after.taunt?'도발':'위협 역전'})`});
    }
  }
  return {reading, guardOption, skillValue, details, changeLog, loss, hasImpact};
}

export function patchCombat(html) {
  const replace = (from,to)=>{
    if (html.split(from).length!==2) throw Error('Stage 10 combat UI binding changed: '+from);
    html=html.replace(from,()=>to);
  };
  const css=readFileSync(new URL('./combat.css',import.meta.url),'utf8');
  replace('</head>',`<style>${css}</style>\n</head>`);
  replace('function Ep(e,n){',`const combatUI=(${combatFeedback.toString()})({name:D,stats:C,icon:w,pill:N});\nfunction Ep(e,n){`);
  replace('a.map(p=>`−${p}`).join("/")','"HP "+i.map(id=>combatUI.loss(s[id])).join("/")');
  replace('${mg(r,t)}','${combatUI.reading(o)}${mg(r,t)}');
  replace('Z.map(d=>vg(e,n,d,c(d)))','Z.map(d=>{const cast=c(d);return cast?combatUI.guardOption(e,n,d,cast):vg(e,n,d,null)})');
  replace('누구에게 쓸까? 위 카드를 눌러 줘.','받을 아군 선택 · 피격 예고');
  replace('f=o?o.incoming[t].hpAfterHit:u.hpAfterHit', 'f=u.hpAfterHit');
  replace('${d&&!m?` →', '${d&&!m&&(!r.intent.cancelled||combatUI.hasImpact(u))?` →');
  replace('d=o.cancelled?"취소":c==="attack"?', 'd=o.cancelled&&!i.some(id=>combatUI.hasImpact(s[id]))?"취소":c==="attack"?');
  replace('r?N(`관통 ${r/100}%`', 'r&&Object.values(o).some(combatUI.hasImpact)?N(`관통 ${r/100}%`');
  // Keep the existing end-turn action in view, ahead of longer help and lore.
  const holdAt=html.indexOf('<div class="card">\n      ${no("보류",');
  const end=html.indexOf('</div>',holdAt);
  if (holdAt<0 || end<0) throw Error('Missing hold action');
  const hold=html.slice(holdAt,end+6);
  replace(hold, '');
  const oldSummary=html.match(/,p=s\.map\(m=>\{let h=i\[m\].*?\.join\("<br>"\),f=Cg\(e\)/)?.[0];
  if (!oldSummary) throw Error('Missing intent summary');
  replace(oldSummary, ',f=Cg(e)');
  replace('      ${p?no("예상 피해",p):""}\n', '');
  const waveCard = '${c?`<div class="card"><div class="card-title">${c.badge||c.chip}';
  replace(waveCard, '${combatUI.details(e,n,s,i,`'+hold+'`)}'+waveCard);
  replace('f=`R${b}부터`','f=`재사용 대기 · R${b}에 가능`');
  replace('<span class="skill-big mono ${v}">${u?"":w("shield")}${p}</span>', '${combatUI.skillValue(e,o,v)}');
  replace('<span class="skill-foot"><span class="skill-tag">${g}</span>${b}</span>', '${l.reason==="cooldown"?"":`<span class="skill-foot"><span class="skill-tag">${g}</span>${b}</span>`}');
  replace('seq:n.intent.seq,move:n.intent.snapshot.displayName', 'seq:n.intent.seq,aim:n.intent.target==="threat"?Sn(e,n)[0]:null,taunt:n.intent.tauntBy,move:n.intent.snapshot.displayName');
  replace('for(let l of r)a.push({tone:"sys",text:l});', 'combatUI.changeLog(e,n,a);for(let l of r)a.push({tone:"sys",text:l});');
  return html;
}
