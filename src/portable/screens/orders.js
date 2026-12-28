import { jobAction, jobStatus, materialName, revisitBonusPct } from '../../engine/stage10.js';

export function orderStrip(state) {
  const job = jobStatus(state);
  if (!job || state.run.pending) {
    return '';
  }
  const [gemBonus, gptBonus] = state.party.map(hero => revisitBonusPct(state, hero));
  const bonus =
    gemBonus || gptBonus
      ? `<div class="order-strip ready"><div>
    <strong>재탐험 피해 · 젬쨩 +${gemBonus}% · 지피쨩 +${gptBonus}%</strong>
    <small>무기·방어구 강화 1당 공격 스킬 +15% · 최대 90%</small>
  </div></div>`
      : '';
  const button = (action, label, style = '') => `<button type="button" class="pill-btn ${style}"
    data-action="order" data-order="${action}" data-rev="${state.revision}">${label}</button>`;
  const earned = job.material + ' ×' + job.units + ' · 분해금속 ' + job.metal;
  const line = (title, sub, action, tone = '') =>
    bonus +
    `<div class="order-strip ${tone}">
    <div><strong>${title}</strong><small>${sub}</small></div>${action}</div>`;
  switch (job.phase) {
    case 'open':
      return line(
        '원정 의뢰 · ' + job.floor,
        '첫 이동 전 선택 · ' + materialName(job.floor) + ' 획득',
        button('pick', '의뢰 보기', 'accent')
      );
    case 'active':
      return line(job.name, job.goal, `<span class="s-pill mono">${job.material} ×1</span>`);
    case 'ready':
      return line(
        job.name + ' 완료',
        earned,
        button('bank', '받기', 'accent') + button('double', '2배 도전'),
        'ready'
      );
    case 'staked':
      return line('수문장 격파 시 2배', earned, `<span class="s-pill warn">귀환 시 포기</span>`, 'risk');
    default:
      return line(
        job.name + ' · ' + (job.phase === 'double' ? '2배 획득' : '수령 완료'),
        earned,
        '<span class="s-pill good">확보</span>',
        'ready'
      );
  }
}

export function orderMenu(app, say, { order, rev }) {
  const state = app.state;
  const status = jobStatus(state);
  if (!status || Number(rev) !== state.revision) {
    return;
  }
  const commit = action => {
    const result = jobAction(state, action, Number(rev));
    if (!result.ok) {
      return;
    }
    const job = result.job;
    const text =
      action === 'stake'
        ? '수문장을 쓰러뜨려야 보상을 받아.'
        : action === 'bank'
          ? job.material + ' +1 · 분해금속 +' + job.metal
          : job.name + ' 수락 · ' + job.goal;
    say('system', text);
    app.commit();
  };
  if (order === 'pick' && status.phase === 'open') {
    const material = materialName(status.floor);
    return app.modal.open(
      '원정 의뢰 · ' + status.floor,
      '한 층에 하나만 선택해. 성공하면 세트 제작 재료를 받거나 수문장 격파에 걸어 두 배를 노릴 수 있어.',
      status.jobs.map(job => ({
        label: job.name + ' · ' + job.goal + '\n' + material + ' ×1 · 분해금속 ' + job.metal,
        cls: 'pack-choice',
        onSelect: () => commit(job.id),
      })),
      {
        closable: true,
      }
    );
  }
  if (order === 'double' && status.phase === 'ready') {
    return app.modal.open(
      '의뢰 보상을 걸까요?',
      '이 층의 수문장을 쓰러뜨리면 ' +
        status.material +
        ' 2개와 분해금속 ' +
        status.metal * 2 +
        '개를 받아. 귀환·도주·패배하면 의뢰 보상은 사라져.',
      [
        {
          label: '두 배에 도전',
          cls: 'btn-gold',
          onSelect: () => commit('stake'),
        },
        {
          label: '지금 수령',
          onSelect: () => commit('bank'),
        },
      ],
      {
        closable: true,
      }
    );
  }
  if (order === 'bank') {
    commit('bank');
  }
}

export function orderWarning(state, returning = false) {
  const job = jobStatus(state);
  if (!['staked', 'ready'].includes(job?.phase)) {
    return '';
  }
  const reward = job.material + ' ×' + job.units + ' · 분해금속 ' + job.metal;
  if (returning && job.phase === 'ready') {
    return ' 완료한 의뢰 보상도 받아. ' + reward;
  }
  return ' ' + (returning ? '귀환하면' : '도주하거나 패배하면') + ' 의뢰 보상을 잃어. ' + reward;
}
