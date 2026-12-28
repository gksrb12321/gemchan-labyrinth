import { heroName } from '../api/heroes.js';
import { escapeHtml } from './markup.js';

const TURN_STATES = {
  waiting: '대기',
  acting: '행동 중',
  done: '✓ 완료',
  down: '전투불능',
};

const SKIP_REASONS = {
  stun: '기절',
  break: '붕괴',
  revived: '구조됨',
  resolved: '종료',
};

export function turnStatus(turn) {
  return turn.status === 'skipped'
    ? `취소 · ${SKIP_REASONS[turn.reason] || '행동 불가'}`
    : TURN_STATES[turn.status];
}

export function actorName(battle, actorId) {
  return actorId === 'enemy' ? battle.enemy.name : heroName(actorId);
}

export function turnQueue(battle) {
  return `<ol class="turn-line" aria-label="속도 턴 순서">${battle.order
    .map(turn => {
      const isActing = turn.id === battle.actor;
      return `
      <li class="turn-slot ${[turn.id === 'enemy' ? 'is-enemy' : 'is-ally', isActing ? 'is-acting' : ['done', 'skipped'].includes(turn.status) ? 'is-done' : turn.status === 'down' ? 'is-down' : ''].join(' ')}" ${isActing ? 'aria-current="step"' : ''}>
        <b>${escapeHtml(actorName(battle, turn.id))}</b>
        <small class="mono">${turn.spd} ${turnStatus(turn)}</small>
      </li>`;
    })
    .join('')}</ol>`;
}
