# Stage 8-2 편의 UI 완료 · 세이브 v8

[Stage 8-1 엔진 기록](https://github.com/gksrb12321/gemchan-labyrinth/blob/cdc016e141318ff3bab853cbc65c9c66679b5022/HANDOFF.md) · [Stage 7.0 완료본과 이전 기록](https://github.com/gksrb12321/gemchan-labyrinth/blob/4c01bd0cec0425e61b6a3b600269e897d8ed9c96/HANDOFF.md)

Stage 8-1 엔진 기능을 모두 화면에 연결했다. 엔진 규칙과 세이브 버전은 그대로다. Stage 7-5의 무스크롤 원칙에 따라 도시·출정·감정소·공방은 페이지가 스크롤되지 않고, 목록만 자기 칸 안에서 스크롤된다.

| 화면 | 추가된 조작 | `main.js` 액션 → 엔진 함수 |
|---|---|---|
| 가방 (`gearSlots.js`, `renderInventory.js`) | 격자 칸 🔒 표시, 장비 카드의 잠금 버튼. 탐사 중에도 가능 | `toggle-gear-lock` → `toggleGearLock` |
| 감정소 (`renderAppraiser.js`) | 일괄 감정·분해 버튼, 숙련 할인 배지, 보호 규칙 한 줄 | `appraise-batch` → `appraiseBatch`, `dismantle-batch` → `dismantleBatch` |
| 도시 (`renderTown.js`) | 프리셋 1·2·3 저장·적용, 시설 알림 배지 | `save-preset` → `savePreset`, `apply-preset` → `applyPreset` |
| 공방 (`renderWorkshop.js`) | 숙련 칩 3개, 부위 연성(`craft`) 화면 | `select-craft-slot`, `select-craft-floor`, `craft-targeted-relic` → `craftTargetedRelic` |
| 출정 (`renderDungeon.js`) | 층 선택 → 브리핑 → 계약(최대 2개) → 출정 확정 | `select-sortie-floor`, `toggle-risk-contract`, `confirm-sortie` → `switchFloor(..., { contracts })` |

## 이어받을 때 알아둘 점

- 일괄 버튼의 개수와 금액은 상태 복사본에 엔진 함수를 미리 돌려 구한다. 규칙을 바꾸면 버튼 표시도 함께 바뀐다.
- 일괄 감정 결과는 보상 팝업, 일괄 분해 결과는 보상 토스트로 보여 준다. 엔진은 프리셋에만 든 장비를 보호하지 않으므로, 그런 장비가 분해 대상이면 확인 창을 먼저 띄운다.
- 화면 상태 `craftSlot`, `craftFloorId`, `sortieFloorId`, `sortieContracts`를 `createInitialState`에 추가했다. 없는 세이브도 화면에서 기본값으로 처리한다.
- 층 카드는 바로 출정하지 않고 브리핑을 연다. 예전 `switch-floor` 액션은 `confirm-sortie`로 바뀌었다.
- 도감의 "출정 →"(`codex-jump-floor`)은 바로 출정하지 않고, 그 층이 선택된 브리핑을 연다.
- 보스 처치 후 "다음 층으로"(`descend-next-floor`)와 EX 심도 전진(`next-ex-depth`)은 빠른 진군용이라 브리핑과 계약 선택 없이 바로 진행한다. 의도된 동작이다.
- 던전 지도 화면은 이번 범위가 아니어서 작은 화면에서는 예전처럼 페이지가 스크롤된다.

## 검증

- `npm test` 20개 파일, 157개 통과(기존 150개, `tests/stage8_2_cco_ui.test.js` 7개). 기존 UI 테스트는 수정 없이 통과했다.
- 실제 브라우저(Chromium)에서 프리셋, 잠금, 일괄 감정·분해, 연성, 계약 출정, 귀환, 도감에서 브리핑 열기를 눌러 확인했다. 페이지 오류 0건.
- 360×640, 375×667, 390×844에서 새 화면의 페이지 스크롤이 없다. 320×568에서 파손 장비가 여러 개면 공방 로비의 메뉴 목록만 칸 안에서 스크롤된다.
- `npm run sim` 1,000판 결과는 Stage 8-1과 같다. 이벤트 61,724회, 최고 깊이 5, 루프 차단·AP 0 시작·NaN 각 0건.
