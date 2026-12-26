import { loadGameData } from '../src/engine/dataLoader.js';
import { runBalanceSimulation } from '../src/engine/simulator.js';

const data = await loadGameData();
const t0 = performance.now();
const report = runBalanceSimulation(data, { totalFights: 1000 });
const elapsedMs = (performance.now() - t0).toFixed(1);

console.log(`\n=== 젬쨩의 미궁도시 Stage 9 (B1F~B10F + EX) 밸런스 & 트리거 스트레스 시뮬레이터 ===`);
console.log(
  `총 전투: ${report.totalFights}판 | 소요: ${elapsedMs}ms | 이벤트 버스 발동: ${report.totalEvents.toLocaleString()}회 | 최고 깊이: ${report.peakTriggerDepth} | 루프 차단: ${report.loopGuardHits}회 | AP0 시작: ${report.apZeroStarts ?? 0}회 | 수치 이상(NaN): ${report.anomalies}건\n`
);

for (const sc of report.scenarios) {
  const med = sc.medianWinTurns == null ? '-' : sc.medianWinTurns.toFixed(1);
  console.log(
    `[${sc.tier.padEnd(4)}] ${sc.label.padEnd(24)} | 승률 ${String(sc.winRatePct).padStart(3)}% | 평균 ${sc.avgTurns
      .toFixed(1)
      .padStart(4)}턴 · 중앙 ${String(med).padStart(4)}턴 (${sc.minTurns}~${sc.maxTurns}) | MP부족 ${String(sc.mpStarvedTurnPct ?? 0).padStart(4)}% | AP0시작 ${sc.apZeroStartCount ?? 0} | 이벤트 ${sc.events}`
  );
}
console.log('');
if (report.totalFights!==1000 || report.loopGuardHits || report.apZeroStarts || report.anomalies ||
    report.peakTriggerDepth>data.stage9Pack.meta.globalGuards.maxTriggerDepth) process.exit(1);
