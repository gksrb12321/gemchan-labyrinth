/**
 * Exploration: the branching node map on top, the text event under it. Picking a node opens its scene in the
 * lower panel. A choice settles there, or the same tap leads into the battle.
 *
 * `ui` is what the player has open, never part of the save:
 * { wholeMap: every row is shown, result: what the last choice or battle gave }
 */

import { backpack, pursuer } from '../engine/expeditionRisk.js';
import { quoteNodeChest } from '../engine/gradedChest.js';
import { quoteChoice } from '../engine/nodeEvents.js';
import { nextNodes } from '../engine/nodeRun.js';
import { HEROES, member } from '../engine/party.js';
import { getEffectiveStats } from '../engine/stats.js';
import { innMenu } from '../engine/workshop.js';
import { rTag } from './gearSlots.js';
import { escapeHtml, heroName, signed } from './heroes.js';
import { icon } from './icons.js';
import { renderPartyVitalsHtml } from './renderHeader.js';

const KINDS = {
  start: ['입구', 'dungeon', '출발점'], battle: ['전투', 'sword', '골드·경험치'], elite: ['정예', 'warn', '핵심 소재'],
  event: ['사건', 'help', '선택지'], spring: ['회복샘', 'heart', 'HP·MP 회복'], treasure: ['보물상자', 'gift', '장비·파편'],
  boss: ['수문장', 'victory', '층 클리어'],
};
const RARITIES = ['일반', '고급', '희귀', '영웅', '전설', '신화'];
const STATS = { atk: '공격', agi: '민첩', def: '방어', calc: '연산' };
const COSTS = {
  hp: 'HP', mp: 'MP', gold: '골드', shards: '파편', potions: '포션', antidotes: '해독제', manaPotions: '마력 포션', stones: '강화석', bookmarks: '책갈피',
};
const TICKETS = {
  upgradeVouchers: ['상자 승급권', '한 등급 위의 상자로 바꿔 연다. 전설까지 가능'],
  poisonVouchers: ['맹독 스킬북 지정권', '맹독 스킬북을 추가로 받는다'],
  slotVouchers: ['부위 지정권', '고른 부위의 장비를 확정으로 받는다'],
};
const TICKET_SLOTS = { weapon: '무기', armor: '방어구', acc: '장신구' };

const BLOCKED = {
  invalid_actor: '행동 불가', invalid_target: '쓰러진 동료 없음', chest_cost: 'HP·MP 부족', missing_ticket: '보유 없음',
  invalid_ticket: '이 상자에는 쓸 수 없음',
};
export function runReasonText(reason) {
  if (reason?.startsWith('insufficient_')) return `${COSTS[reason.slice(13)]} 부족`;
  return BLOCKED[reason] || '지금은 고를 수 없어';
}

/* ---------- Node map ---------- */

/** Rows around the party: small enough that the event panel stays on the same screen. */
const WINDOW = 4;

function getReachable(graph, from) {
  const seen = new Set([from]);
  for (const id of seen) for (const next of graph.nodes[id].next) seen.add(next);
  return seen;
}

/** Paths between two rows. Every node reaches only the lanes it names, so the lines tell which choice leads where. */
function renderEdges(upper, run, available, reachable) {
  const x = (lane) => 50 + lane * 100;
  const lines = upper.flatMap((node) => node.next.map((id) => {
    const to = run.graph.nodes[id];
    const walked = run.path.includes(node.id) && run.path.includes(id);
    const cls = walked ? 'is-walked' : node.id === run.current && available.has(id) ? 'is-open' : reachable.has(node.id) ? '' : 'is-lost';
    return `<line class="${cls}" x1="${x(node.lane)}" y1="0" x2="${x(to.lane)}" y2="14"/>`;
  }));
  return `<svg class="map-edges" viewBox="0 0 300 14" preserveAspectRatio="none" aria-hidden="true">${lines.join('')}</svg>`;
}

function renderNode(node, run, available, reachable, revision) {
  const next = available.get(node.id);
  const isCurrent = node.id === run.current;
  const [label, iconName, desc] = next?.pursuerId ? ['추격자', 'warn', '소음을 쫓아옴'] : KINDS[node.kind];
  let cls = 'locked';
  let sub = desc;
  if (isCurrent) [cls, sub] = ['current', run.phase === 'floorClear' ? '돌파 완료' : '현재 위치'];
  else if (run.path.includes(node.id)) [cls, sub] = ['cleared', '지나옴'];
  else if (next) cls = 'available';
  else if (!reachable.has(node.id)) [cls, sub] = ['locked is-lost', '길이 끊김'];
  if (next && node.denseMist) sub = '짙은 독안개';
  return `
    <button type="button" class="map-node ${cls} kind-${node.kind}" style="grid-column:${node.lane + 1}" data-action="choose-node" data-node-id="${node.id}" data-rev="${revision}" aria-label="${node.row}번째 칸 ${label}, ${sub}" ${next ? '' : 'disabled'}>
      <span class="map-label">${icon(iconName)}${label}</span><span class="map-sub">${sub}</span>
    </button>`;
}

function renderMap(session, ui) {
  const { run } = session;
  const { graph } = run;
  const rows = Array.from({ length: graph.rows }, () => []);
  for (const node of Object.values(graph.nodes)) rows[node.row].push(node);
  const available = new Map(nextNodes(session).map((node) => [node.id, node]));
  const reachable = getReachable(graph, run.current);
  const at = graph.nodes[run.current].row;
  // While an event waits for an answer the map only has to say where this is and what comes next
  const size = run.pending ? 2 : WINDOW;
  const first = ui.wholeMap ? 0 : Math.max(0, Math.min(run.pending ? at : at - 1, graph.rows - size));
  const last = ui.wholeMap ? graph.rows : Math.min(graph.rows, first + size);
  const html = [];
  for (let r = first; r < last; r += 1) {
    if (r > first) html.push(renderEdges(rows[r - 1], run, available, reachable));
    html.push(`<div class="map-row">${rows[r].map((node) => renderNode(node, run, available, reachable, session.revision)).join('')}</div>`);
  }
  return `<div class="map-canvas" id="node-map">${html.join('')}</div>`;
}

/* ---------- Text event ---------- */

const WHO = { eachUp: '전원 ', partner: '동료 ', actor: '', down: '쓰러진 동료 ' };
const whoText = (who) => WHO[who] ?? `${heroName(who)} `;

/** What one branch of a choice does, in the shortest words that still allow a decision. */
function describeBranch(branch, session, data) {
  const floor = data.floorOrder.indexOf(session.currentFloor);
  const parts = branch.effects.map((e) => {
    if (e.op === 'give') return `${COSTS[e.key]} +${typeof e.amount === 'number' ? e.amount : e.amount.base + e.amount.perFloor * floor}`;
    if (e.op === 'noise') return `소음 +${e.n}`;
    if (e.op === 'healPct') return `${whoText(e.who)}HP +${e.pct}%`;
    if (e.op === 'hurtPct') return `${whoText(e.who)}HP −${e.pct}%`;
    if (e.op === 'restoreMpPct') return `${whoText(e.who)}MP +${e.pct}%`;
    if (e.op === 'revivePct') return `${whoText(e.who)}HP ${e.pct}%로 구조`;
    if (e.op === 'carryShield') return `${whoText(e.who)}다음 전투 방어막 +${e.n}`;
    return '';
  });
  if (branch.fight) parts.push({ ambush: '기습당한 채 전투', scout: '선점하고 전투' }[branch.fight.opener] || '전투');
  return parts.filter(Boolean).join(', ');
}

const costText = (costs) => Object.entries(costs).map(([key, n]) => `${COSTS[key]} −${n}`).join(' · ');

function attrs(extra) {
  return Object.entries(extra).map(([key, value]) => `data-${key}="${escapeHtml(value)}"`).join(' ');
}

/** One choice. A choice that either member can take gets one button per member with their own odds. */
function renderChoice(session, data, choice, node) {
  const { pending } = session.run;
  const base = { action: 'run-choice', choice: choice.id, receipt: pending.receiptId, rev: session.revision };
  const isChest = choice.id === 'open' && pending.event.id === 'node_treasure';
  const quoteFor = (hero) => {
    const quote = quoteChoice(session, data, choice.id, hero);
    if (!quote.ok || !isChest) return quote;
    const chest = quoteNodeChest(session, data, node, hero, {});
    return chest.ok ? { ...quote, costs: { ...(chest.hp ? { hp: chest.hp } : {}), ...(chest.mp ? { mp: chest.mp } : {}) } } : { ...chest, ok: false };
  };
  const ids = choice.actor === 'pick' ? HEROES : [null];
  const quotes = ids.map((id) => [id, quoteFor(id)]);
  const known = quotes.find(([, quote]) => quote.ok)?.[1];
  const outcome = known
    ? [
        [known.check ? '성공' : '', describeBranch(known.success, session, data)],
        [known.failure ? '실패' : '', known.failure ? describeBranch(known.failure, session, data) || '변화 없음' : ''],
      ].filter(([, text]) => text).map(([label, text]) => (label ? `${label}: ${text}` : text)).join(' / ')
    : '';
  const check = choice.check ? `<span class="s-pill info">${STATS[choice.check.stat]} 판정</span>` : '';
  const note = outcome ? `<small>${outcome}</small>` : '';

  if (choice.actor === 'pick') {
    const buttons = quotes.map(([id, quote]) => {
      const chance = quote.check ? `<b class="mono num-emerald">${quote.check.successPct}%</b>` : '';
      const cost = quote.ok ? costText(quote.costs) : runReasonText(quote.reason);
      return `
        <button type="button" class="hero-choice" ${attrs({ ...base, hero: id })} ${quote.ok ? '' : 'disabled'}>
          <span>${heroName(id)}</span>${chance}${cost ? `<small class="mono">${cost}</small>` : '<small class="is-free">비용 없음</small>'}
        </button>`;
    }).join('');
    return `
      <div class="event-choice">
        <div class="event-choice-head"><b>${escapeHtml(choice.label)}</b>${check}</div>
        ${note}
        <div class="hero-choices">${buttons}</div>
      </div>`;
  }

  const quote = quotes[0][1];
  const pay = quote.ok ? costText(quote.costs) : runReasonText(quote.reason);
  const button = (label, extra, sub = note) => `
    <button type="button" class="choice-btn" ${attrs({ ...base, ...extra })} ${quote.ok ? '' : 'disabled'}>
      <span class="choice-main"><b>${escapeHtml(label)}</b>${sub}</span>
      <span class="choice-side">${check}${quote.check ? `<b class="mono num-emerald">${quote.check.successPct}%</b>` : ''}${pay ? `<small class="mono">${pay}</small>` : ''}</span>
    </button>`;
  if (choice.id === 'variant') {
    return node.variants.map((id) => {
      const mob = data.monstersById[id];
      return button(`변종 도전 · ${mob.name}`, { variant: id }, `<small>${escapeHtml(mob.passiveDesc || '')}</small>`);
    }).join('');
  }
  if (choice.id === 'protect') {
    const count = backpack(session).risky.length;
    return count ? button(`${choice.label} · 위험 유물 ${count}개`, { action: 'run-protect' }, '<small>도망치거나 쓰러져도 고른 유물은 남는다</small>') : '';
  }
  return button(choice.label, {});
}

/** Vouchers need a voucher, sometimes a slot, and a payer. That is a sheet of its own. */
function renderTicketChoice(session, choice) {
  const owned = Object.keys(TICKETS).reduce((n, key) => n + (session[key] || 0), 0);
  return `
    <button type="button" class="choice-btn" data-action="run-tickets" ${owned ? '' : 'disabled'}>
      <span class="choice-main"><b>${escapeHtml(choice.label)}</b></span><span class="choice-side"><small class="mono">${owned ? `보유 ${owned}장` : '교환권 없음'}</small></span>
    </button>`;
}

export function renderTicketsHtml(session, data) {
  const { pending, graph, current } = session.run;
  const node = graph.nodes[current];
  const rows = Object.entries(TICKETS).filter(([key]) => session[key] > 0).flatMap(([ticket, [name, desc]]) =>
    (ticket === 'slotVouchers' ? Object.keys(TICKET_SLOTS) : [null]).map((slot) => {
      const buttons = HEROES.map((id) => {
        const quote = member(session, id).hp > 0
          ? quoteNodeChest(session, data, node, id, { ticket, slot })
          : { ok: false, reason: 'invalid_actor' };
        const cost = quote.ok ? costText({ ...(quote.hp ? { hp: quote.hp } : {}), ...(quote.mp ? { mp: quote.mp } : {}) }) : runReasonText(quote.reason);
        const extra = {
          action: 'run-choice', choice: 'ticket', hero: id, receipt: pending.receiptId, rev: session.revision, ticket, ...(slot ? { slot } : {}),
        };
        return `<button type="button" class="hero-choice" ${attrs(extra)} ${quote.ok ? '' : 'disabled'}><span>${heroName(id)}</span>${cost ? `<small class="mono">${cost}</small>` : '<small class="is-free">비용 없음</small>'}</button>`;
      }).join('');
      return `
        <div class="event-choice">
          <div class="event-choice-head"><b>${name}${slot ? ` · ${TICKET_SLOTS[slot]}` : ''}</b><span class="s-pill">${session[ticket]}장</span></div>
          <small>${desc}</small>
          <div class="hero-choices">${buttons}</div>
        </div>`;
    }));
  return `<p class="muted">쓴 교환권은 전투에서 도망쳐도 돌아오지 않아.</p>${rows.join('')}`;
}

function renderEventPanel(session, data) {
  const { pending, graph, current } = session.run;
  const { event } = pending;
  const node = graph.nodes[current];
  const foe = event.id === 'node_pursuer' ? pursuer(session).name : data.monstersById[node.mobId]?.name ?? '';
  const scene = event.scene.replaceAll('{floor}', session.currentFloor).replaceAll('{foe}', foe);
  const chest = node.kind === 'treasure' && event.id === 'node_treasure' ? quoteNodeChest(session, data, node, HEROES.find((id) => member(session, id).hp > 0), {}) : null;
  const grade = chest ? Number(node.chestId.at(-1)) : 0;
  const risk = chest?.ok ? [chest.mimicPct ? `미믹 ${chest.mimicPct}%` : '', chest.guarded ? '수호자 전투' : ''].filter(Boolean).join(' · ') : '';
  return `
    <section class="event-card" id="event-panel" aria-label="${escapeHtml(event.title)}">
      <div class="section-head"><b class="card-title">${escapeHtml(event.title)}</b><span class="row-wrap">${foe ? `<span class="s-pill bad">${escapeHtml(foe)}</span>` : ''}${chest ? rTag(RARITIES[grade]) : ''}${risk ? `<span class="s-pill warn">${risk}</span>` : ''}<span class="s-pill warn">선택 필요</span></span></div>
      <p class="event-scene">${escapeHtml(scene)}</p>
      <div class="choice-list">${event.choices.map((choice) => (choice.id === 'ticket' ? renderTicketChoice(session, choice) : renderChoice(session, data, choice, node))).join('')}</div>
    </section>`;
}

function renderResult(result) {
  if (!result) return '';
  const { title, text, check, gains = [] } = result;
  const roll = check ? `<span class="s-pill ${check.passed ? 'good' : 'bad'}">${check.passed ? '성공' : '실패'} · 주사위 ${check.roll} → ${check.total} / 목표 ${check.dc}</span>` : '';
  return `
    <div class="section-head"><b class="card-title">${escapeHtml(title)}</b>${roll}</div>
    ${text ? `<p class="event-scene">${escapeHtml(text)}</p>` : ''}
    ${gains.length ? `<div class="row-wrap">${gains.map((g) => `<span class="s-pill ${g.includes('−') ? 'bad' : 'good'}">${escapeHtml(g)}</span>`).join('')}</div>` : ''}`;
}

function renderIdlePanel(session, data, ui) {
  const { run } = session;
  if (run.phase === 'floorClear') {
    const next = data.floorOrder[Math.min(data.floorOrder.indexOf(session.currentFloor) + 1, data.floorOrder.length - 1)];
    const label = next === 'EX' ? `EX 심도 ${session.exDepth}` : next;
    return `
      <section class="event-card" id="event-panel">
        ${renderResult(ui.result) || `<b class="card-title">${session.currentFloor} 돌파</b>`}
        <button type="button" class="cta-btn" data-action="run-descend" data-floor="${next}">${icon('descend')} ${label} 진입</button>
        <button type="button" class="cta-btn secondary" data-action="run-return">${icon('town')} 도시로 귀환</button>
      </section>`;
  }
  return `
    <section class="event-card" id="event-panel">
      ${renderResult(ui.result) || '<p class="event-scene">갈림길이 이어진다. 두 사람은 발소리를 죽이고 다음 문을 살핀다.</p>'}
      <div class="section-head"><span class="card-text">노란 테두리의 칸을 고르면 이야기가 이어져.</span><span class="s-pill good">이동 가능</span></div>
    </section>`;
}

function renderRunStatus(session, contracts) {
  const { expedition } = session;
  const bag = backpack(session);
  const menu = innMenu(session);
  const blessings = [session.runBlessing, session.extraBlessing].filter((b) => b?.remaining > 0)
    .map((b) => `<span class="s-pill good">${menu[b.id]?.name} ${b.remaining}전투</span>`);
  const carried = session.party.filter((m) => m.carryShield > 0).map((m) => `<span class="s-pill info">${heroName(m.id)} 방어막 +${m.carryShield}</span>`);
  const active = contracts.filter((c) => session.activeContracts.includes(c.id)).map((c) => `<span class="s-pill bad">계약 ${c.name}</span>`);
  const noise = expedition.pursuerDefeated
    ? '<span class="s-pill good">추격자 격파</span>'
    : `<span class="s-pill ${expedition.noise >= 2 ? 'bad' : expedition.noise ? 'warn' : ''}">소음 ${expedition.noise}/3</span>`;
  // From noise 2 on the next fight can be the hunter, so its weak point is worth a line before the choice
  const hunter = pursuer(session);
  const warning = expedition.noise >= 2 && !expedition.pursuerDefeated && hunter.weaknesses
    ? `<div class="notice warn"><span>${icon('warn')} <b>${hunter.name}</b> ${hunter.ready ? '추격 중' : '접근 중'} · ${hunter.ready ? '다음' : '소음 3이 되면'} 전투 칸에서 만나 · 약점 ${hunter.weaknesses.join('·')} · 첫 공격 ${hunter.pattern[0].label}</span></div>`
    : '';
  const enemyShield = session.carryEnemyShield ? `<span class="s-pill bad">다음 적 보호막 +${session.carryEnemyShield}</span>` : '';
  return `
    <div class="row-wrap run-status">
      <button type="button" class="pill-btn" data-action="expedition-pack">${icon('bag')} 획득 <span class="mono">${bag.gold}G ◆${bag.shards}</span>${bag.risky.length ? ` · <span class="num-crimson">위험 유물 ${bag.risky.length}</span>` : ''}</button>
      ${noise}${blessings.join('')}${active.join('')}${carried.join('')}${enemyShield}
    </div>
    ${warning}`;
}

/** What the trip would lose right now if both members fell. */
function describeDefeat(session) {
  const { exempt, lost } = backpack(session);
  if (exempt) return '첫 수문장을 격파하기 전이라 쓰러져도 잃는 건 없어.';
  return `쓰러지면 −${lost.gold}G · 파편 −${lost.shards}${lost.relic ? ' · 최근 위험 유물 −1' : ''}`;
}

export function renderRunView(container, session, data, ui, { contracts, gimmick }) {
  const { run } = session;
  const at = run.graph.nodes[run.current].row;
  const floor = data.floors[session.currentFloor];
  container.innerHTML = `
    <div class="page run-page" id="run-screen">
      <div class="section-head">
        <span class="section-title">${escapeHtml(floor.name.replace(/^EX /, ''))} · <span class="mono">${at}/${run.graph.rows - 1}</span></span>
        <span class="row-wrap">
          <button type="button" class="pill-btn" data-action="run-map-toggle" aria-pressed="${Boolean(ui.wholeMap)}">${ui.wholeMap ? '접기' : '전체 지도'}</button>
          ${run.pending ? '' : '<button type="button" class="pill-btn" data-action="run-return">도시 귀환</button>'}
        </span>
      </div>
      ${renderPartyVitalsHtml(session, (_view, id) => getEffectiveStats(session, data, id))}
      ${renderMap(session, ui)}
      ${run.pending ? renderEventPanel(session, data) : renderIdlePanel(session, data, ui)}
      ${renderRunStatus(session, contracts)}
      <p class="muted">${icon('mist')} ${gimmick}<br>${describeDefeat(session)}</p>
    </div>`;
}

/* ---------- What a step changed ---------- */

const COUNTED = {
  gold: '골드', shards: '파편', stones: '강화석', potions: '회복 포션', antidotes: '해독제', manaPotions: '마력 포션', etherAmpoules: '에테르 앰플',
  chantElixirs: '엘릭서', bookmarks: '책갈피', catalysts: '심연 촉매', suppressants: '억제제',
};

export function readSupplies(session) {
  return {
    counts: Object.fromEntries(Object.keys(COUNTED).map((key) => [key, session[key] || 0])),
    relics: (session.unidentifiedRelics || []).length,
    gear: session.inventoryGear.map((g) => g.uid),
    books: [...session.skillBooks],
    materials: { ...session.materials },
    noise: session.expedition?.noise || 0,
    party: Object.fromEntries(session.party.map((m) => [m.id, { hp: m.hp, mp: m.mp, lv: m.lv }])),
  };
}

/** Short lines for everything that went up or down between two `readSupplies` calls. */
export function describeGains(before, session, data) {
  const after = readSupplies(session);
  const lines = [];
  for (const [id, m] of Object.entries(after.party)) {
    const old = before.party[id];
    if (m.lv > old.lv) lines.push(`${heroName(id)} Lv.${m.lv}`);
    if (m.hp !== old.hp) lines.push(`${heroName(id)} HP ${signed(m.hp - old.hp)}`);
    if (m.mp !== old.mp) lines.push(`${heroName(id)} MP ${signed(m.mp - old.mp)}`);
  }
  for (const [key, label] of Object.entries(COUNTED)) {
    const diff = after.counts[key] - before.counts[key];
    if (diff) lines.push(`${label} ${signed(diff)}`);
  }
  if (after.relics > before.relics) lines.push(`미감정 유물 +${after.relics - before.relics}`);
  for (const g of session.inventoryGear) {
    if (!before.gear.includes(g.uid)) lines.push(`${data.gearsById[g.id]?.name ?? '장비'} 획득`);
  }
  for (const id of after.books) {
    if (!before.books.includes(id)) lines.push(`스킬북 ${data.skillsById[id]?.name ?? id}`);
  }
  const materials = Object.entries(after.materials).reduce((n, [key, v]) => n + v - (before.materials[key] || 0), 0);
  if (materials > 0) lines.push(`핵심 소재 +${materials}`);
  if (after.noise > before.noise) lines.push(`소음 +${after.noise - before.noise}`);
  return lines;
}
