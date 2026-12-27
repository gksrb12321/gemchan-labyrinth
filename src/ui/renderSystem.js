/**
 * System screen: save backup and restore, and the 1,000-fight balance and stress simulator.
 */

import { icon } from './icons.js';

function renderReport(report) {
  if (!report) {
    return '<p class="card-text">B1F~B10F 수문장과 최종 보스, EX 심층을 1,000판 자동 전투로 굴려 턴 수 밸런스와 무한 루프 차단기를 검증해 볼 수 있어!</p>';
  }
  const rows = report.scenarios.map((sc) => `
    <tr><td>${sc.label}</td><td class="mono">${sc.winRatePct}%</td><td class="mono">${sc.avgTurns.toFixed(1)}턴</td><td class="mono">${sc.loopGuardHits}</td></tr>`).join('');
  return `
    <div class="row-wrap">
      <span class="s-pill good mono">${report.totalFights}판 완료</span>
      <span class="s-pill info mono">훅 ${report.totalEvents.toLocaleString()}회</span>
      <span class="s-pill mono">최고 깊이 ${report.peakTriggerDepth}/5</span>
      <span class="s-pill ${report.anomalies === 0 ? 'good' : 'bad'} mono">이상 ${report.anomalies}건</span>
    </div>
    <table class="stat-table">
      <thead><tr><th>시나리오</th><th>승률</th><th>평균턴</th><th>루프차단</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>`;
}

export function renderSystemView(container, state, saveManager, simReport = null, simProgress = null) {
  const status = saveManager.getStatus();
  const storage = status.storageAvailable
    ? '<span class="s-pill good">자동 저장 활성</span>'
    : '<span class="s-pill bad">저장소 제한 · 코드로 백업해 줘</span>';
  container.innerHTML = `
    <div class="page system-screen">
      <section class="card">
        <div class="section-head"><b class="card-title">${icon('save')} 세이브 관리</b><span class="row-wrap">${storage}<span class="s-pill mono">v${status.saveVersion}</span></span></div>
        <p class="card-text">다른 기기나 파일로 옮기기 전에 아래 코드를 복사해 보관해. 전투 도중 종료해도 마지막 행동까지 저장돼.</p>
        <textarea class="save-area mono" id="save-code" aria-label="세이브 백업 코드" spellcheck="false">${saveManager.encode(state)}</textarea>
        <div class="cta-row">
          <button type="button" class="cta-btn" data-action="copy-save">${icon('copy')} 코드 복사</button>
          <button type="button" class="cta-btn secondary" data-action="import-save">${icon('load')} 코드 불러오기</button>
        </div>
        <div class="row-between">
          <button type="button" class="pill-btn" data-action="guide">길잡이</button>
          <button type="button" class="pill-btn" data-action="glossary">전투 용어</button>
          <button type="button" class="pill-btn danger" data-action="reset-save">${icon('trash')} 처음부터 초기화</button>
        </div>
      </section>
      <section class="card">
        <div class="section-head"><b class="card-title">${icon('spark')} 1,000판 밸런스·트리거 검증</b>
          <button type="button" class="pill-btn accent" id="btn-run-sim" data-action="run-sim">${simProgress === null ? `${icon('play')} 실행` : `<span class="mono">${simProgress}/1000</span> · 중지`}</button></div>
        ${renderReport(simReport)}
      </section>
    </div>`;
}
