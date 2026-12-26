/**
 * System screen: Versioned Save Management (v9) + Interactive 1,000-fight Balance & Stress Simulator.
 */

import { icon } from './icons.js';

export function renderSystemView(container, state, saveManager, simReport = null, simProgress = null) {
  const status = saveManager.getStatus();
  const code = saveManager.encode(state);
  const storageBadge = status.storageAvailable
    ? '<span class="badge b-good">자동 저장 활성 (localStorage)</span>'
    : '<span class="badge b-reflect">저장소 제한 모드 — 텍스트 백업 사용</span>';

  const simHtml = simReport
    ? `
      <div class="status-row" style="margin: 8px 0;">
        <span class="badge b-overclock mono">${simReport.totalFights}판 완료</span>
        <span class="badge b-shield mono">훅 ${simReport.totalEvents.toLocaleString()}회</span>
        <span class="badge b-good mono">최고 깊이 ${simReport.peakTriggerDepth}/5</span>
        <span class="badge ${simReport.anomalies === 0 ? 'b-good' : 'b-danger'} mono">이상 ${simReport.anomalies}건</span>
      </div>
      <table class="stat-table" style="margin-top: 6px;">
        <thead><tr><th>시나리오</th><th>승률</th><th>평균턴</th><th>루프차단</th></tr></thead>
        <tbody>
          ${simReport.scenarios
            .map(
              (sc) => `
            <tr>
              <td>${sc.label}</td>
              <td class="mono">${sc.winRatePct}%</td>
              <td class="val-final">${sc.avgTurns.toFixed(1)}턴</td>
              <td class="mono">${sc.loopGuardHits}</td>
            </tr>
          `
            )
            .join('')}
        </tbody>
      </table>
    `
    : '<p class="muted" style="margin: 6px 0 0;">B1F~B10F 수문장·최종 보스 오메가 버그·EX 심층 및 극한 트리거 연쇄 빌드를 1,000판 자동 전투로 굴려 턴 수 밸런스와 무한 루프 차단기를 검증해 볼 수 있어!</p>';

  container.innerHTML = `
    <section class="card">
      <div class="card-head">
        <span>${icon('save')} 세이브 관리</span>
        <button type="button" class="btn btn-sm" data-action="guide">길잡이</button>
        <span class="badge mono">세이브 v${status.saveVersion} · Final</span>
      </div>
      <div class="status-row" style="margin-bottom: 9px;">${storageBadge}</div>
      <p class="muted" style="margin: 0 0 9px;">
        다른 기기나 파일로 옮기기 전에 아래 코드를 복사해 보관해. 전투 도중 종료하면 전투는 이어지지 않아.
      </p>
      <textarea class="save-area" id="save-code" aria-label="세이브 백업 코드">${code}</textarea>
      <div class="row-gap" style="margin-top: 9px;">
        <button type="button" class="btn btn-primary" style="flex: 1;" data-action="copy-save">${icon('copy')} 코드 복사</button>
        <button type="button" class="btn btn-gold" style="flex: 1;" data-action="import-save">${icon('load')} 코드 불러오기</button>
      </div>
      <button type="button" class="btn btn-danger" style="width: 100%; margin-top: 9px;" data-action="reset-save">
        ${icon('trash')} 세이브 처음부터 초기화
      </button>
    </section>

    <section class="card">
      <div class="card-head">
        <span>${icon('spark')} 1,000판 밸런스 & 트리거 스트레스 검증</span>
        <button type="button" class="btn btn-sm btn-gold" id="btn-run-sim" data-action="run-sim">${simProgress === null ? icon('play') + ' 1,000판 실행' : simProgress + '/1000 · 중지'}</button>
      </div>
      ${simHtml}
    </section>
  `;
}
