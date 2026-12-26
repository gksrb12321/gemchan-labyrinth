# Stage 8-1 엔진 완료 · 세이브 v8

[Stage 7.0 완료본과 이전 기록](https://github.com/gksrb12321/gemchan-labyrinth/blob/4c01bd0cec0425e61b6a3b600269e897d8ed9c96/HANDOFF.md)

| 기능 | 다음 UI에서 호출할 함수와 규칙 |
|---|---|
| 장비 잠금 | `toggleGearLock`은 탐사 중에도 사용 가능하다. 잠금은 해당 UID의 분해만 막는다. |
| 일괄 감정·분해 | `appraiseBatch`와 `dismantleBatch`는 원본 순서로 처리한다. 결과의 `skipped`에 최초 인덱스와 사유가 남는다. 일괄 분해 기본 상한은 고급이며 +1 이상은 보호한다. |
| 빌드 프리셋 | `savePreset`, `applyPreset`, `deletePreset`은 도시에서 0~2번 칸에 사용한다. 적용 시 누락 내역은 `skippedGear`와 `skippedSkills`로 확인한다. |
| 비전투 숙련 | `getProficiencyLevel`로 연금·감정·탐사 레벨을 조회한다. 최대 300 XP, 레벨당 강화 골드·감정료 3% 할인 또는 함정 회피 +3%p. 견적은 `getEnhanceQuote`와 `getAppraisalCost(relic, state)`를 쓴다. |
| 부위 연성 | `craftTargetedRelic`은 B2F~EX 소재 1개, 파편 15개, 40G를 소모해 부위가 정해진 미감정 유물을 지급한다. 감정료는 별도다. |
| 리스크 계약 | `switchFloor(state, floorId, { contracts })`에 클리어한 층 또는 EX에서 최대 2개를 전달한다. 전투 시작 시 복사하고 귀환하면 해제한다. 계약당 승리 골드·파편과 전투 유물 1차 드롭에 15%씩 가산한다. |

`gemchan_labyrinth_save_v8`을 우선 읽고 v1~v7 로드 시 구키를 보존한다. v7의 탐사·시드·축복·유물 등급은 유지한다. 가방·감정소의 견적과 잠긴 장비의 분해 버튼에 새 규칙을 반영했다. 신규 조작 메뉴와 `main.js` 연결은 후속 UI 작업이다.

## 검증

- `npm test` 19개 파일 통과. 개별 집계 150개 통과(기존 121개, `tests/stage8_1_cco_systems.test.js` 29개).
- `npm run sim` 1,000판 완료. 이벤트 61,724회, 최고 깊이 5, 루프 차단·AP 0 시작·NaN 각 0건.
