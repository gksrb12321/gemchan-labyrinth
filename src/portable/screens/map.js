import { pursuer } from '../../engine/expeditionRisk.js';
import { awardLabel } from '../../engine/nodeEvents.js';
import { HEROES } from '../../engine/party.js';
import {
  backpack,
  getEffectiveStats,
  jobStatus,
  member,
  nextNodes,
  quoteChoice,
  quoteNodeChest,
} from '../../engine/stage10.js';
import { innMenu } from '../../engine/workshop.js';
import { icon } from '../../ui/icons.js';
import { heroName } from '../api/heroes.js';
import { escapeHtml } from '../components/markup.js';
import { rarityTag } from '../components/rarity.js';
import { partyVitals } from '../components/vitals.js';
import { orderStrip, orderWarning } from './orders.js';

const NODE_TYPES = {
  start: ['입구', 'dungeon', '출발점'],
  battle: ['전투', 'sword', '골드·경험치'],
  elite: ['정예', 'warn', '핵심 소재'],
  event: ['사건', 'help', '선택지'],
  spring: ['회복샘', 'heart', 'HP·MP 회복'],
  treasure: ['보물상자', 'gift', '장비·파편'],
  boss: ['수문장', 'victory', '층 클리어'],
};

const CHEST_GRADES = ['일반', '고급', '희귀', '영웅', '전설', '신화'];

const CHECK_STATS = {
  atk: '공격',
  agi: '민첩',
  def: '방어',
  calc: '연산',
};

const RESOURCES = {
  hp: 'HP',
  mp: 'MP',
  gold: '골드',
  shards: '파편',
  potions: '포션',
  antidotes: '해독제',
  manaPotions: '마력 포션',
  stones: '강화석',
  bookmarks: '책갈피',
};

const VOUCHERS = {
  upgradeVouchers: ['상자 승급권', '한 등급 위의 상자로 바꿔 연다. 전설까지 가능'],
  poisonVouchers: ['맹독 스킬북 지정권', '맹독 스킬북을 추가로 받는다'],
  slotVouchers: ['부위 지정권', '고른 부위의 장비를 확정으로 받는다'],
};

const CHEST_SLOTS = {
  weapon: '무기',
  armor: '방어구',
  acc: '장신구',
};

const CHOICE_ERRORS = {
  invalid_actor: '행동 불가',
  invalid_target: '쓰러진 동료 없음',
  chest_cost: 'HP·MP 부족',
  missing_ticket: '보유 없음',
  invalid_ticket: '이 상자에는 쓸 수 없음',
};

export function choiceError(reason) {
  return reason?.startsWith('insufficient_')
    ? `${RESOURCES[reason.slice(13)]} 부족`
    : CHOICE_ERRORS[reason] || '지금은 고를 수 없어';
}

const MAP_ROWS = 4;

function reachableNodes(graph, startId) {
  const reachable = new Set([startId]);
  for (const nodeId of reachable) {
    for (const nextId of graph.nodes[nodeId].next) {
      reachable.add(nextId);
    }
  }
  return reachable;
}

function mapEdges(row, run, available, reachable) {
  const laneX = lane => 50 + lane * 100;
  return `<svg class="map-edges" viewBox="0 0 300 14" preserveAspectRatio="none" aria-hidden="true">${row
    .flatMap(node =>
      node.next.map(nextId => {
        const nextNode = run.graph.nodes[nextId];
        return `<line class="${run.path.includes(node.id) && run.path.includes(nextId) ? 'is-walked' : node.id === run.current && available.has(nextId) ? 'is-open' : reachable.has(node.id) ? '' : 'is-lost'}" x1="${laneX(node.lane)}" y1="0" x2="${laneX(nextNode.lane)}" y2="14"/>`;
      })
    )
    .join('')}</svg>`;
}

function mapNode(node, run, available, reachable, revision, objective) {
  const option = available.get(node.id);
  const current = node.id === run.current;
  const [label, iconId, description] = option?.pursuerId
    ? ['추격자', 'warn', '소음을 쫓아옴']
    : NODE_TYPES[node.kind];
  let status = 'locked';
  let subtitle = description;
  if (current) {
    [status, subtitle] = ['current', run.phase === 'floorClear' ? '돌파 완료' : '현재 위치'];
  } else if (run.path.includes(node.id)) {
    [status, subtitle] = ['cleared', '지나옴'];
  } else if (option) {
    status = 'available';
  } else if (!reachable.has(node.id)) {
    [status, subtitle] = ['locked is-lost', '길이 끊김'];
  }
  if (option && node.denseMist) {
    subtitle = '짙은 독안개';
  }
  if (option && !option.pursuerId && objective === node.kind) {
    subtitle = '의뢰 목표';
  }
  return `
    <button type="button" class="map-node ${status} kind-${node.kind}" style="grid-column:${node.lane + 1}" data-action="choose-node" data-node-id="${node.id}" data-rev="${revision}" aria-label="${node.row}번째 칸 ${label}, ${subtitle}" ${option ? '' : 'disabled'}>
      <span class="map-label">${icon(iconId)}${label}</span><span class="map-sub">${subtitle}</span>
    </button>`;
}

function nodeMap(state, ui) {
  const { run } = state;
  const { graph } = run;
  const rows = Array.from(
    {
      length: graph.rows,
    },
    () => []
  );
  for (const node of Object.values(graph.nodes)) {
    rows[node.row].push(node);
  }
  const available = new Map(nextNodes(state).map(node => [node.id, node]));
  const reachable = reachableNodes(graph, run.current);
  const job = jobStatus(state);
  const objective = job?.phase === 'active' ? job.kind : null;
  const currentRow = graph.nodes[run.current].row;
  const visibleRows = run.pending ? 2 : MAP_ROWS;
  const startRow = ui.wholeMap
    ? 0
    : Math.max(0, Math.min(run.pending ? currentRow : currentRow - 1, graph.rows - visibleRows));
  const endRow = ui.wholeMap ? graph.rows : Math.min(graph.rows, startRow + visibleRows);
  const content = [];
  for (let row = startRow; row < endRow; row += 1) {
    if (row > startRow) {
      content.push(mapEdges(rows[row - 1], run, available, reachable));
    }
    content.push(
      `<div class="map-row">${rows[row].map(node => mapNode(node, run, available, reachable, state.revision, objective)).join('')}</div>`
    );
  }
  return `<div class="map-canvas" id="node-map">${content.join('')}</div>`;
}

const TARGETS = {
  eachUp: '전원 ',
  partner: '동료 ',
  actor: '',
  down: '쓰러진 동료 ',
};
const targetLabel = recipient => TARGETS[recipient] ?? `${heroName(recipient)} `;

function outcomeText(outcome, state, data) {
  const floorIndex = data.floorOrder.indexOf(state.currentFloor);
  const labels = outcome.effects.map(effect => {
    const { amount, who, pct } = effect;
    switch (effect.op) {
      case 'award':
      case 'salvage':
        return escapeHtml(awardLabel(state, data, effect));
      case 'give':
        return `${RESOURCES[effect.key]} +${typeof amount === 'number' ? amount : amount.base + amount.perFloor * floorIndex}`;
      case 'noise':
        return `소음 +${effect.n}`;
      case 'healPct':
        return `${targetLabel(who)}HP +${pct}%`;
      case 'hurtPct':
        return `${targetLabel(who)}HP −${pct}%`;
      case 'restoreMpPct':
        return `${targetLabel(who)}MP +${pct}%`;
      case 'revivePct':
        return `${targetLabel(who)}HP ${pct}%로 구조`;
      case 'carryShield':
        return `${targetLabel(who)}다음 전투 방어막 +${effect.n}`;
      default:
        return '';
    }
  });
  if (outcome.fight) {
    labels.push(
      {
        ambush: '기습당한 채 전투',
        scout: '선점하고 전투',
      }[outcome.fight.opener] || '전투'
    );
  }
  if (outcome.fight?.win.length) {
    labels.push(
      '승리 시 ' +
        outcomeText(
          {
            effects: outcome.fight.win,
          },
          state,
          data
        )
    );
  }
  return labels.filter(Boolean).join(', ');
}
const costText = costs =>
  Object.entries(costs)
    .map(([key, amount]) => `${RESOURCES[key]} −${amount}`)
    .join(' · ');

function dataAttributes(attributes) {
  return Object.entries(attributes)
    .map(([key, value]) => `data-${key}="${escapeHtml(value)}"`)
    .join(' ');
}

function chestCosts({ hp, mp }) {
  const costs = {};
  if (hp) costs.hp = hp;
  if (mp) costs.mp = mp;
  return costs;
}

function choiceButton(state, data, choice, node) {
  const { pending } = state.run;
  const attributes = {
    action: 'run-choice',
    choice: choice.id,
    receipt: pending.receiptId,
    rev: state.revision,
  };
  const opensChest = choice.id === 'open' && pending.event.id === 'node_treasure';
  const quoteFor = heroId => {
    const choiceQuote = quoteChoice(state, data, choice.id, heroId);
    if (!choiceQuote.ok || !opensChest) {
      return choiceQuote;
    }
    const chestQuote = quoteNodeChest(state, data, node, heroId, {});
    return chestQuote.ok
      ? { ...choiceQuote, costs: chestCosts(chestQuote) }
      : { ...chestQuote, ok: false };
  };
  const options = (choice.actor === 'pick' ? HEROES : [null]).map(heroId => [heroId, quoteFor(heroId)]);
  const firstValid = options.find(([, option]) => option.ok)?.[1];
  const summary = firstValid
    ? [
        [firstValid.check ? '성공' : '', outcomeText(firstValid.success, state, data)],
        [
          firstValid.failure ? '실패' : '',
          firstValid.failure ? outcomeText(firstValid.failure, state, data) || '변화 없음' : '',
        ],
      ]
        .filter(([, text]) => text)
        .map(([label, text]) => (label ? `${label}: ${text}` : text))
        .join(' / ')
    : '';
  const checkBadge = choice.check
    ? `<span class="s-pill info">${CHECK_STATS[choice.check.stat]} 판정</span>`
    : '';
  const description = summary ? `<small>${summary}</small>` : '';
  if (choice.actor === 'pick') {
    const heroButtons = options
      .map(([heroId, heroQuote]) => {
        const chance = heroQuote.check
          ? `<b class="mono num-emerald">${heroQuote.check.successPct}%</b>`
          : '';
        const price = heroQuote.ok ? costText(heroQuote.costs) : choiceError(heroQuote.reason);
        return `
        <button type="button" class="hero-choice" ${dataAttributes({
          ...attributes,
          hero: heroId,
        })} ${heroQuote.ok ? '' : 'disabled'}>
          <span>${heroName(heroId)}</span>${chance}${price ? `<small class="mono">${price}</small>` : '<small class="is-free">비용 없음</small>'}
        </button>`;
      })
      .join('');
    return `
      <div class="event-choice">
        <div class="event-choice-head"><b>${escapeHtml(choice.label)}</b>${checkBadge}</div>
        ${description}
        <div class="hero-choices">${heroButtons}</div>
      </div>`;
  }
  const quote = options[0][1];
  const costLabel = quote.ok ? costText(quote.costs) : choiceError(quote.reason);
  const renderButton = (label, extraAttributes, hint = description) => `
    <button type="button" class="choice-btn" ${dataAttributes({
      ...attributes,
      ...extraAttributes,
    })} ${quote.ok ? '' : 'disabled'}>
      <span class="choice-main"><b>${escapeHtml(label)}</b>${hint}</span>
      <span class="choice-side">${checkBadge}${quote.check ? `<b class="mono num-emerald">${quote.check.successPct}%</b>` : ''}${costLabel ? `<small class="mono">${costLabel}</small>` : ''}</span>
    </button>`;
  if (choice.id === 'variant') {
    return node.variants
      .map(variantId => {
        const monster = data.monstersById[variantId];
        return renderButton(
          `변종 도전 · ${monster.name}`,
          {
            variant: variantId,
          },
          `<small>${escapeHtml(monster.passiveDesc || '')}</small>`
        );
      })
      .join('');
  }
  if (choice.id === 'protect') {
    const riskyCount = backpack(state).risky.length;
    return riskyCount
      ? renderButton(
          `${choice.label} · 위험 유물 ${riskyCount}개`,
          {
            action: 'run-protect',
          },
          '<small>도망치거나 쓰러져도 고른 유물은 남는다</small>'
        )
      : '';
  }
  if (HEROES.includes(choice.actor) && choice.check) {
    const other = HEROES.find(id => id !== choice.actor);
    const helper =
      quote.check?.assist > 0
        ? heroName(other) + ' ' + CHECK_STATS[choice.check.assist] + ' 보조 +' + quote.check.assist
        : '';
    const cost = quote.ok
      ? ''
      : costText(Object.fromEntries(choice.costs.map(({ key, n: amount }) => [key, amount])));
    const preview = quote.ok
      ? summary
      : '성공 ' +
        outcomeText(choice.success, state, data) +
        ' / 실패 ' +
        outcomeText(choice.failure, state, data);
    return renderButton(
      heroName(choice.actor) + ' · ' + choice.label,
      {},
      [cost, helper, preview]
        .filter(Boolean)
        .map(line => '<small>' + line + '</small>')
        .join('')
    );
  }
  return renderButton(choice.label, {});
}

function voucherCounts(state, choice) {
  const ticketCount = Object.keys(VOUCHERS).reduce((total, key) => total + (state[key] || 0), 0);
  return `
    <button type="button" class="choice-btn" data-action="run-tickets" ${ticketCount ? '' : 'disabled'}>
      <span class="choice-main"><b>${escapeHtml(choice.label)}</b></span><span class="choice-side"><small class="mono">${ticketCount ? `보유 ${ticketCount}장` : '교환권 없음'}</small></span>
    </button>`;
}

export function chestOptions(state, data) {
  const { pending, graph, current } = state.run;
  const node = graph.nodes[current];
  return `<p class="muted">쓴 교환권은 전투에서 도망쳐도 돌아오지 않아.</p>${Object.entries(VOUCHERS)
    .filter(([key]) => state[key] > 0)
    .flatMap(([ticket, [label, description]]) =>
      (ticket === 'slotVouchers' ? Object.keys(CHEST_SLOTS) : [null]).map(slot => {
        const heroButtons = HEROES.map(heroId => {
          const quote =
            member(state, heroId).hp > 0
              ? quoteNodeChest(state, data, node, heroId, {
                  ticket,
                  slot,
                })
              : {
                  ok: false,
                  reason: 'invalid_actor',
                };
          const price = quote.ok ? costText(chestCosts(quote)) : choiceError(quote.reason);
          const attributes = {
            action: 'run-choice',
            choice: 'ticket',
            hero: heroId,
            receipt: pending.receiptId,
            rev: state.revision,
            ticket,
            ...(slot
              ? {
                  slot,
                }
              : {}),
          };
          return `<button type="button" class="hero-choice" ${dataAttributes(attributes)} ${quote.ok ? '' : 'disabled'}><span>${heroName(heroId)}</span>${price ? `<small class="mono">${price}</small>` : '<small class="is-free">비용 없음</small>'}</button>`;
        }).join('');
        return `
        <div class="event-choice">
          <div class="event-choice-head"><b>${label}${slot ? ` · ${CHEST_SLOTS[slot]}` : ''}</b><span class="s-pill">${state[ticket]}장</span></div>
          <small>${description}</small>
          <div class="hero-choices">${heroButtons}</div>
        </div>`;
      })
    )
    .join('')}`;
}

function eventCard(state, data) {
  const { pending, graph, current } = state.run;
  const { event } = pending;
  const node = graph.nodes[current];
  const foeName =
    event.id === 'node_pursuer' ? pursuer(state).name : (data.monstersById[node.mobId]?.name ?? '');
  const scene = event.scene.replaceAll('{floor}', state.currentFloor).replaceAll('{foe}', foeName);
  const chest =
    node.kind === 'treasure' && event.id === 'node_treasure'
      ? quoteNodeChest(
          state,
          data,
          node,
          HEROES.find(heroId => member(state, heroId).hp > 0),
          {}
        )
      : null;
  const rarityIndex = chest ? Number(node.chestId.at(-1)) : 0;
  const warning = chest?.ok
    ? [chest.mimicPct ? `미믹 ${chest.mimicPct}%` : '', chest.guarded ? '수호자 전투' : '']
        .filter(Boolean)
        .join(' · ')
    : '';
  return `
    <section class="event-card" id="event-panel" aria-label="${escapeHtml(event.title)}">
      <div class="section-head"><b class="card-title">${escapeHtml(event.title)}</b><span class="row-wrap">${foeName ? `<span class="s-pill bad">${escapeHtml(foeName)}</span>` : ''}${chest ? rarityTag(CHEST_GRADES[rarityIndex]) : ''}${warning ? `<span class="s-pill warn">${warning}</span>` : ''}<span class="s-pill warn">선택 필요</span></span></div>
      <p class="event-scene">${escapeHtml(scene)}</p>
      <div class="choice-list">${event.choices.map(choice => (choice.id === 'ticket' ? voucherCounts(state, choice) : choiceButton(state, data, choice, node))).join('')}</div>
    </section>`;
}

function eventResult(result) {
  if (!result) {
    return '';
  }
  const { title, text, check, gains = [] } = result;
  const badge = check
    ? `<span class="s-pill ${check.passed ? 'good' : 'bad'}">${check.passed ? '성공' : '실패'} · 주사위 ${check.roll} → ${check.total} / 목표 ${check.dc}</span>`
    : '';
  return `
    <div class="section-head"><b class="card-title">${escapeHtml(title)}</b>${badge}</div>
    ${text ? `<p class="event-scene">${escapeHtml(text)}</p>` : ''}
    ${gains.length ? `<div class="row-wrap">${gains.map(gain => `<span class="s-pill ${gain.includes('−') ? 'bad' : 'good'}">${escapeHtml(gain)}</span>`).join('')}</div>` : ''}`;
}

function routeCard(state, data, ui) {
  const { run } = state;
  if (run.phase === 'floorClear') {
    const nextFloor =
      data.floorOrder[Math.min(data.floorOrder.indexOf(state.currentFloor) + 1, data.floorOrder.length - 1)];
    const label = nextFloor === 'EX' ? `EX 심도 ${state.exDepth}` : nextFloor;
    return `
      <section class="event-card" id="event-panel">
        ${eventResult(ui.result) || `<b class="card-title">${state.currentFloor} 돌파</b>`}
        <button type="button" class="cta-btn" data-action="run-descend" data-floor="${nextFloor}">${icon('descend')} ${label} 진입</button>
        <button type="button" class="cta-btn secondary" data-action="run-return">${icon('town')} 도시로 귀환</button>
      </section>`;
  }
  return `
    <section class="event-card" id="event-panel">
      ${eventResult(ui.result) || '<p class="event-scene">갈림길이 이어진다. 두 사람은 발소리를 죽이고 다음 문을 살핀다.</p>'}
      <div class="section-head"><span class="card-text">노란 테두리의 칸을 고르면 이야기가 이어져.</span><span class="s-pill good">이동 가능</span></div>
    </section>`;
}

function expeditionInfo(state, contracts) {
  const { expedition } = state;
  const pack = backpack(state);
  const menu = innMenu(state);
  const blessings = [state.runBlessing, state.extraBlessing]
    .filter(blessing => blessing?.remaining > 0)
    .map(
      blessing => `<span class="s-pill good">${menu[blessing.id]?.name} ${blessing.remaining}전투</span>`
    );
  const shields = state.party
    .filter(hero => hero.carryShield > 0)
    .map(hero => `<span class="s-pill info">${heroName(hero.id)} 방어막 +${hero.carryShield}</span>`);
  const activeContracts = contracts
    .filter(contract => state.activeContracts.includes(contract.id))
    .map(contract => `<span class="s-pill bad">계약 ${contract.name}</span>`);
  const noise = expedition.pursuerDefeated
    ? '<span class="s-pill good">추격자 격파</span>'
    : `<span class="s-pill ${expedition.noise >= 2 ? 'bad' : expedition.noise ? 'warn' : ''}">소음 ${expedition.noise}/3</span>`;
  const pursuerInfo = pursuer(state);
  const warning =
    expedition.noise >= 2 && !expedition.pursuerDefeated && pursuerInfo.weaknesses
      ? `<div class="notice warn"><span>${icon('warn')} <b>${pursuerInfo.name}</b> ${pursuerInfo.ready ? '추격 중' : '접근 중'} · ${pursuerInfo.ready ? '다음' : '소음 3이 되면'} 전투 칸에서 만나 · 약점 ${pursuerInfo.weaknesses.join('·')} · 첫 공격 ${pursuerInfo.pattern[0].label}</span></div>`
      : '';
  const enemyShield = state.carryEnemyShield
    ? `<span class="s-pill bad">다음 적 보호막 +${state.carryEnemyShield}</span>`
    : '';
  return `
    <div class="row-wrap run-status">
      <button type="button" class="pill-btn" data-action="expedition-pack">${icon('bag')} 획득 <span class="mono">${pack.gold}G ◆${pack.shards}</span>${pack.risky.length ? ` · <span class="num-crimson">위험 유물 ${pack.risky.length}</span>` : ''}</button>
      ${noise}${blessings.join('')}${activeContracts.join('')}${shields.join('')}${enemyShield}
    </div>
    ${warning}`;
}

function returnRisk(state) {
  const { exempt, lost } = backpack(state);
  return exempt
    ? '첫 수문장 격파 전에는 패배해도 배낭을 지켜.'
    : `쓰러지면 −${lost.gold}G · 파편 −${lost.shards}${lost.relic ? ' · 최근 위험 유물 −1' : ''}`;
}

export function renderMap(root, state, data, ui, { contracts, gimmick }) {
  const { run } = state;
  const row = run.graph.nodes[run.current].row;
  const floor = data.floors[state.currentFloor];
  root.innerHTML = `
    <div class="page run-page" id="run-screen">
      <div class="section-head">
        <span class="section-title">${escapeHtml(floor.name.replace(/^EX /, ''))} · <span class="mono">${row}/${run.graph.rows - 1}</span></span>
        <span class="row-wrap">
          <button type="button" class="pill-btn" data-action="run-map-toggle" aria-pressed="${!!ui.wholeMap}">${ui.wholeMap ? '접기' : '전체 지도'}</button>
          ${run.pending ? '' : '<button type="button" class="pill-btn" data-action="run-return">도시 귀환</button>'}
        </span>
      </div>
      ${partyVitals(state, (view, heroId) => getEffectiveStats(state, data, heroId))}
      ${orderStrip(state)}
      ${nodeMap(state, ui)}
      ${run.pending ? eventCard(state, data) : routeCard(state, data, ui)}
      ${expeditionInfo(state, contracts)}
      <p class="muted">${icon('mist')} ${gimmick}<br>${returnRisk(state)}${orderWarning(state)}</p>
    </div>`;
}
