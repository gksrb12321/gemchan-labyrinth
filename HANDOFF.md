# Stage 6.0 완료 인수인계

Stage 6-4 UI/UX 개편까지 완료했다. 기존 세이브 v7(`gemchan_labyrinth_save_v7`)을 유지한다.

## Stage 6-4 UI/UX

- **도시**에서 공방(`workshopSubView`)을 열면 메뉴를 통해 강화·각인 전승 및 정화·변이·슬롯 확장으로 진입한다. 감정소(`appraiserSubView`)는 감정과 분해, 도서관(`librarySubView`)은 편성과 해독, 상점(`shopSubView`)은 포션과 부적·강화 재료를 나눠 표시한다.
- **가방**에서 장착 슬롯을 누르면 `selectedEquippedSlot`과 부위 필터가 함께 바뀐다. 같은 슬롯을 다시 누르면 상세가 닫히고 전체 목록으로 돌아간다. 상세에는 장착 전후의 최종 능력치 차이, 강화·균열, 패시브와 각인이 표시된다. 장신구를 새로 장착할 때 선택한 칸을 우선한다.
- 장비 상세에서 장착을 해제하거나 **공방 바로가기**로 해당 부위의 강화·각인 화면을 연다. 탐사 중에는 귀환 확인 후에만 이동한다. 강화 버튼은 현재 단계와 안정제 선택을 `enhanceGear`에 전달한다.
- 가방의 소모품·강화 보조재·촉매·층별 소재는 **1개 이상 보유한 품목**만 표시한다. 6등급 색상은 `styles/tokens.css`의 `--rarity-*`를 사용하며 장비·유물·보상 팝업에 동일하게 적용한다.

## 기존 기능과 세이브 호환

- **던전 루프 (`state.js`, `dungeon.js`, `renderDungeon.js`, `main.js`)**: B1F 기본 해금, 직전 층 보스 격파 시 순차 해금(EX=`b10fCleared`).
- **`state.inDungeon` / 출정·귀환**: 도시에서 던전 진입 시 해금 층 선택 화면 표시, 탐사 중 11층 바·`regen-floor` 제거, 도시 이동 시 초기화 확인 모달 → `returnToTown`(`needsReroll=true`).
- **보스·EX·시드**: 보스 격파 시 `다음 층으로 내려가기`/`도시로 귀환` 표시(촉매·엔딩 1회 제한), EX 심도 +1은 `advanceExDepth` 버튼 확정 시점. `seeds` 생략 시 `crypto.getRandomValues` 랜덤 시드, 명시 전달 시 `fixed` 결정론 유지.
- **6등급·신화·유물 선추첨 (`gears.json`, `appraiser.js`, `stats.js`, `combat.js`)**: 신화 3종 추가(총 63종: 21W/19A/23Acc), `grantUnidentifiedRelic`에서 등급 선추첨·저장(`B10F boss_omega_bug` 20/10k, `EX 3+` 수호자 10/정예 3), 등급별 감정료(20~350G)·분해(6/3~90/45).
- **경제 40% & 여관 (`dungeon.js`, `combat.js`, `events.js`, `codex.js`, `engravingHooks.js`, `workshop.js`)**: 골드·파편·도감·그렘린·이벤트 추가금 0.4배 조정(일반 도감 54/26, 수문장 80/37), 여관 숙박비 `3×(n−1)G` & 축복 2종(`meal` 35G / `warmup` 40G, 3전투).
- **술식 조율 & 상점 (`workshop.js`, `shop.json`, `stats.js`, `renderWorkshop.js`)**: +1~+10 강화(안전 +5 누계 300/120·0 RNG, +10 누계 1700/680·촉매 6), 균열(DEF -3) 및 보급품 2종(`shop_stabilizer` 80G, `shop_suppressant` 45G, 총 10종).
- **세이브 v7 호환 (`save.js`)**: v1~v6 자동 마이그레이션(FNV-1a 결정론 유물 선추첨·신화 소급 금지, `enhance` 0–10 클램프, `endingCleared→b10fCleared`, 로드 직후 v7 저장, `raw` 원본 비변경 및 누락층 `seedMode` 준수).
- **UI 동기화**: 감정 후보 풀 빈 유물 비활성, 도감 잠금 표시, 가방/스탯/분해에 `+단계`/`⚠️ 균열` 및 안정제·억제제 표시, 강화/신화 분해 확인 모달.
- **신규 던전 이벤트 15종 (`data/events.json`, `events.js`, `mapGenerator.js`, `appraiser.js`)**: 기존 25종과 ID 충돌 없이 총 40종 확장(`evt_field_anvil`~`evt_relic_roulette`), 전 층 `eventPool` 배분 반영(보장 이벤트·개수 유지). `APPRAISAL_TABLES['event:gear']` 추가(`[5500,4100,320,70,10,0,0]`, 신화 제외) 및 모든 신규 유물 지급을 `grantEventRelic` → `grantUnidentifiedRelic(..., { source: 'event' })` N회 선추첨 최고 등급 유지 경로로 통일. `resolveDungeonEvent` 재방문(`clearedTiles`) 가드 및 `state` 정합성 방어 보정(HP 하한 1, `runBlessing.remaining > 0`, `gearsById`/`engravingsBag`/`catalysts` 방어 등) 적용.
- **전투 미리보기 & 턴 종료 DoT (`combat.js`, `engravingHooks.js`, `renderCombat.js`, `components.css`)**: 순수 API `previewPlayerSkillEffect(state, combat, skill, data)`·`previewEndTurnDots(state, combat, data)` 추가. 실전과 공통 헬퍼(`getSkillCastEligibility`, `planCastGauge`, `computeCalcGain`, `computeShieldGain`, `resolveSupportEffects`, `computeSkillRaw`, `buildSkillHitOptions`, `classifyEnemyHit`, `computeHitMultiplier`, `computeEnemyHitDamage`, `computeBarrierSplit`, `resolveEnemyHit`, `resolvePlayerSkillCast`, `computePlayerDamageAmount`, `computeDotTick`, `resolveEndTurnFieldsAndPlayerDots`, `resolveEnemyDots`, `resolveEndTurnBeforeEnemy`, `getCombatOutcomeBeforeRewards`) 공유. `createPreviewContext`·`chooseCombatBranch`·`getCastDiceFactor`·`recordPreviewEffect`·`emitGemDialogue`로 무상태·무RNG 보장(`pickDialogue` 호출 자체 차단, `engravingHooks.js` 확률 분기 및 구조화 이벤트 연결). 스킬 버튼 예상 수치/오버클럭 금색/반사/조건부/치명 예시 배지, 플레이어 상태줄·적 카드 하단 DoT 알약 배지(0 초과 시만 표시, 치명/처치 강조), 예고 패널 DoT 내역·적 행동 취소 대체·턴 종료 버튼 배지 반영.

## 검증

- `node --check`로 `src/main.js`, 엔진, UI 모듈과 Stage 6 테스트의 문법을 확인했다.
- `npm test`는 테스트 파일 14개를 모두 통과했다. `node --test --test-isolation=none tests/*.test.js`로 개별 테스트 85개 통과도 확인했다. 신규 `tests/stage6_4_ui.test.js` 5개는 등급 색상, 장착 상세, 0개 숨김, 도시 화면 분리와 공방 강화 견적을 검증한다.
- `npm run sim`은 1,000판을 통과했다. 이벤트 61,724회, 최고 깊이 5, 루프 차단 0회, AP 0 시작 0회, NaN 0건으로 기준 커밋 `477dcae`와 동일하다.
- Chromium에서 320px·375px·430px 너비로 시설 이동, 장착 상세 열기·닫기와 해제, 강화 실행·재화 차감, 새로고침 후 복원, 귀환 취소·확인, 보상 팝업의 6등급 색상을 확인했다.
