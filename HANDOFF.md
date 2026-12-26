# Stage 7.0 완료

Stage 7(7-1 능력치·스킬북, 7-2 전투 콕핏, 7-3 격자 가방, 7-4 도서관·공방 `<select>` 제거, 7-5 필요한 정보만 보이는 화면)이 모두 `main`에 들어갔다. 세이브는 v7 그대로다.

- **`<select>` 0개**: `src/ui`와 도서관·공방의 모든 화면에 드롭다운이 없다. `main.js`의 `equip-skill-select` change 핸들러와 `getElementById('sel-...')` 조회도 없다. 남은 `change` 핸들러는 강화 안정제 체크박스용이다.
- **인게임 선택 상태 (`state.js` 기본값, `main.js` 클릭 액션)**

| 상태 | 액션 | 쓰는 곳 |
|---|---|---|
| `selectedSkillSlot` | `select-library-slot` | 장착할 전투 슬롯(0~3) |
| `selectedLibrarySkillId` | `select-library-skill` | 도서관 편성·해독 탭에서 연 술식 |
| `selectedWorkshopGearUid` | `select-workshop-gear` | 강화·각인·슬롯 확장의 대상 장비 |
| `selectedWorkshopEngUid` | `select-workshop-eng` | 보관함 또는 장비에서 연 각인 |

- **검증**: `npm test` 121개와 `npm run sim` 1,000판(이벤트 61,724회, 최고 깊이 5, 루프 차단 0회, NaN 0건)이 통과했다. `tests/stage7_4_pickers.test.js`가 `<select` 0개, 레벨 순차 해금, 슬롯 교체·자리바꿈, 각인 전승·만석 처리를 검사하고, 모의 DOM에서 `main.js`를 부팅해 실제 클릭도 확인한다.

## Stage 7-5 필요한 정보만 보이는 화면

Stage 7-4 위에서 가방 장비 상세, 도서관, 공방을 "지금 고르는 데 필요한 것만" 보이게 다시 짰다. 세이브 v7과 계산 규칙은 그대로다.

- **가방 장비 상세 (`gearSlots.js`, `renderInventory.js`)**: 카드가 `요약 / 능력치 내역 / 각인` 세 부분이다(`state.inspectTab`). 요약은 능력치 합계 또는 교체 시 변화와 패시브만 보여 준다. 나머지 둘을 열면 장착 칸과 격자가 사라지고 카드가 그 자리를 쓴다. 각인은 `<details name>`이라 한 번에 하나만 펼쳐진다. 한 스탯에서만 나온 치명타율·회피율은 그 스탯 칩 안에 `연산 +4 → 치명타율 +2%`로 적는다.
- **도서관 (`renderTown.js`)**: 술식을 누르면 4슬롯은 번호와 이름만 남는다. 카드는 설명과 현재 위력 한 줄이고, `계산식`(`state.librarySkillDetail`)을 누르면 타일 대신 전체 계산이 나온다.
- **공방 (`renderWorkshop.js`)**: 강화·슬롯 확장은 장비 격자와 고른 장비 하나의 작업 카드, 변이는 결과 격자와 고른 레시피 하나(`state.workshopRecipeIdx`)다. 각인은 한 줄씩 접혀 있고 누르면 저주·극복과 해제·강제정화가 열린다. 보관함 각인을 고르면 소켓 패널은 장비 이름과 빈 슬롯 수만 남는다.
- **핸들러 (`main.js`)**: `inspect-tab`, `toggle-skill-detail`, `select-recipe`를 추가했다. 다른 대상을 고르면 요약으로 돌아간다.
- **검증**: Chromium `375×667`, `360×610`, `320×640`, `360×570`에서 장비 63종(각인 슬롯을 저주로 모두 채움), 각인 44종, 스킬 16종, 변이 8종의 상세 카드를 열어 안쪽 스크롤과 잘린 버튼이 없는 것을 확인했다. 목록이 길면 격자만 스크롤된다.

## Stage 7-4 도서관·공방 인게임 선택 UI

기준 커밋은 `fa97dbc`(Stage 7-3)이다. 세이브 v7과 스킬·각인·강화 규칙은 그대로이며, OS 팝업을 띄우는 드롭다운은 `src/ui`에 하나도 없다.

- **마법 도서관 (`renderTown.js`)**: 두 탭 모두 한 화면이다. 편성 탭은 2×2 슬롯(`state.selectedSkillSlot`), 선택한 술식의 상세 카드(`state.selectedLibrarySkillId`), 3열 보유 술식 타일 순서다. 장착은 기존 `quick-equip-skill`을 쓰고, 다른 칸에 있는 술식이면 두 칸이 자리를 바꾼다. 해독 탭은 `getLibrarySnapshot().visibleDecode`만 타일로 보여 주고, 다음 레벨 예고 1줄과 스킬북 안내 1줄을 붙인다.
- **각인 전승 (`renderWorkshop.js`)**: 위는 대상 장비 띠와 소켓 패널(`state.selectedWorkshopGearUid`), 아래는 각인 보관함 4열과 상세(`state.selectedWorkshopEngUid`)다. 걸러지거나 사라진 uid는 무시하고 화면의 첫 장비를 쓴다. 가방의 `각인 공방 →`은 `data-gear-uid`로 보던 장비를 바로 연다.
- **확률 표기 (`gearSlots.js`)**: 치명타율·회피율은 스탯 칸에서 빼고 `치명타율 총 +N%` 한 줄로 합쳤다. 출처가 둘 이상일 때만 `연산 +4 효과 +2% · 각인·패시브 +4%`로 나눠 적는다. 교체 비교도 같다.
- **공용 헬퍼 (`gearSlots.js`)**: `renderKeepingScroll`은 `data-scroll-key`가 같은 영역의 스크롤을 다시 그린 뒤에도 유지한다. `getEngravingLook`은 가방과 공방이 함께 쓴다.
- **핸들러 (`main.js`)**: `select-library-slot`, `select-library-skill`, `select-workshop-gear`, `select-workshop-eng`를 추가했다. `socket-eng`는 버튼의 `data-eng-uid`를 읽는다. `equip-skill-select` change 핸들러는 삭제했다.
- **검증**: 신규 `tests/stage7_4_pickers.test.js`(6개)를 포함해 당시 `npm test` 116개가 통과했다. Chromium `320×640`, `375×667`, `390×844`에서 두 화면 모두 페이지 가로·세로 넘침이 없었다. 상세를 연 작은 화면이나 술식·각인이 많을 때는 타일 영역 안에서만 스크롤된다. 주소창이 보이는 `360×570`에서도 장착·해독·전승 버튼이 하단 메뉴에 가려지지 않는다.

# Stage 7-3 격자 가방 & 양방향 스탯 인스펙터 완료

기준 커밋은 `6641103`(Stage 7-2)이다. 세이브 v7과 엔진(`src/engine/*`의 계산·드롭 규칙), 전투 콕핏은 그대로이며 `state.js`에는 UI 선택 상태 기본값만 추가했다.

## Stage 7-3 격자 가방과 스탯창

- **격자 가방 (`renderInventory.js`, `gearSlots.js`)**: 4개 탭 모두 `.item-row` 대신 4열 정사각형 격자(`.inv-grid` / `.inv-cell`)를 쓴다. 칸은 `renderGridCellHtml`, 격자는 `renderInvGridHtml`(빈 칸으로 마지막 줄 채움), 상세 카드는 `renderInspectPanelHtml`이 만든다. 소모·재료 탭은 1개 이상 보유한 품목과 스킬북만 표시한다.
- **단일 상세 카드**: `state.selectedInvItem`은 `gear:<uid>`, `eng:<uid>`, `relic:<uid>`, `item:<id>`, `book:<skillId>` 형식이다. 다른 탭의 키나 이미 사라진 항목은 무시한다. 값이 있으면 `selectedEquippedSlot` 상세보다 우선하고, 이때 `selectedEquippedSlot`은 장신구를 넣을 칸으로 쓰인다. 장착하지 않은 장비는 교체 시 최종 능력치 차이를 ▲▼로 표시한다.
- **스탯창 (`renderStats.js`)**: 상단은 레벨·EXP·엔딩 배지만 남겼다. 한 화면에 담기 위해 `state.statsTab`(`numbers` 능력치 / `loadout` 장착 세팅)으로 나눴다. 장착 장비 배지는 6등급 색을 쓴다.
- **양방향 인스펙터**: 스탯 행은 `getStatInspectionData().byStat`, 파생 카드는 `byDerived`를 읽는다. `state.selectedStatKey`와 `state.selectedDerivedKey`는 한쪽을 열면 다른 쪽이 닫히며, 카드 안의 이동 버튼(`.trace-jump`)이 서로를 연다.
- **핸들러 (`main.js`)**: `inspect-item`, `close-inspect`, `inspect-stat`, `inspect-derived`, `stats-tab`을 추가했다. `inspect-equipped`는 칸 상세를 닫고, `unequip-gear`는 격자에서 연 장착 장비에도 동작하며, `gear-slot-filter`는 열린 상세를 닫는다. `use-skill-book` 성공 시 `showRewardPopup`으로 `새 술식 습득!` 카드를 띄운다.
- **화면 고정 (`components.css`)**: `#app:has(.one-screen)`이 가방·스탯에서 페이지 스크롤을 잠그고, 넘치는 내용은 격자·상세 카드·스탯 본문 안에서만 스크롤한다. 창 높이 560px 이하에서는 잠금을 풀고 상세 카드를 하단에 고정한다.

## Stage 7-3 검증

- `npm test`에서 신규 `tests/stage7_3_grid_inspectors.test.js`(7개)를 포함해 17개 파일 110개 테스트가 모두 통과했다. 신규 테스트는 격자 표시, 0개 숨김, 단일 상세·교체 비교, 스탯창 배지 정리·등급색, 양방향 상세를 검증하고, 모의 DOM에서 `main.js`를 실제로 부팅해 칸 선택·스킬북 습득 팝업·장착 해제·스탯 이동 클릭을 확인한다.
- 목록 화면을 검사하던 기존 테스트 3개(`stage5_5_step4`, `stage6_4`, `stage7_1`)는 칸을 선택한 뒤 버튼을 확인하도록 수정했다.
- 헤드리스 Chromium `320×640`, `375×667`, `390×844`, `430×932`에서 가방·스탯 모두 페이지 가로/세로 넘침이 없었다. 능력치 탭은 상세를 닫은 상태에서 375px 이상 화면에 스크롤 없이 들어가고, `320×640`에서는 본문이 25px 넘쳐 안에서 스크롤된다.

## Stage 7-2 기준

Stage 7-2의 기준 커밋은 `67614c3`(Stage 7-1)이다. 기존 세이브 v7(`gemchan_labyrinth_save_v7`), 장비·스킬 데이터와 스킬북 드롭 규칙을 유지한다.

## Stage 7-2 원스크린 전투 콕핏

- **전투 모드 레이아웃 (`styles/main.css`, `src/main.js`, `src/ui/renderHeader.js`)**: `src/main.js`의 `syncCombatMode`가 전투 진입/종료 시 `#app`에 `in-combat` 클래스를 토글하고 전투 전 스크롤 위치를 저장·복원한다. `styles/main.css`는 `html:has(#app.in-combat)` / `body:has(#app.in-combat)`으로 페이지 스크롤을 잠그고 하단 내비를 숨기며 헤더와 젬쨩 대사창을 슬림 1줄로 축약한다. 대사창 탭 펼침(`.gem-strip.is-open`)은 `renderHeader.js`의 `bindGemStrip`이 `#app.in-combat` 여부를 확인해 토글하고 대사 갱신·전투 종료 시 자동으로 닫는다.
- **패널 상태 관리 (`src/main.js`, `src/ui/renderCombat.js`)**: `main.js`의 `combatUi`(`openPanel`)와 `[data-ck-toggle]` / `[data-ck-close]` 위임, `Escape` 키 핸들러로 전투 로그 드로어(`log`), 보유 아이템 드로어(`items`), 전투 상세 시트(`battle`), 스킬 상세 시트(`skill-*`)를 단일 열린 상태로 관리한다. 전투 진입·스킬 사용·턴 종료·도주·세이브 불러오기/초기화 시 `resetCombatUi()`로 자동 초기화한다. `renderCombatView(container, combatCtx, uiState)`는 선택적 3번째 인자로 열린 패널 상태를 반영하고 `applyCombatPanelState(container, panelId)`를 export해 기존 2인자 모의 DOM 테스트와 호환된다.
- **스킬 계수 및 기존 미리보기 유지 (`src/ui/renderCombat.js`, `styles/components.css`)**: 적 HP·보스 연산 게이지·예고/예상 피해/DoT 배너·플레이어 AP/연산·2×2 스킬·턴 종료/도주/아이템 도크·최신 로그 티커를 한 화면에 배치했다. Stage 7-1의 `describeSkillStatScaling(sk, stats, data)`를 연결해 각 스킬 카드 `.skill-scale`에 단축 비율을, 스킬 상세 시트(`스탯 반영`)에 전체 `shortLabel`과 `detailLines`를 표시한다. 기존 상세 미리보기·DoT 알약·전투 상세·직전 피격 포맷(`formatSkillPreview`, `formatEndTurnDotPills`, `formatEndTurnDots`, `formatIncomingDetail`, `formatLastHit`)은 시트 내부에 그대로 유지했다.
- **CSS 호환**: `.toast-stack`의 `top: 124px;`와 6등급 `.rarity-*` 토큰 매핑은 변경하지 않았으며, 모든 전투 모드 셀렉터를 `#app.in-combat`으로 통일했다.

## Stage 7-2 검증

- `node --check`로 `src/main.js`, `src/ui/renderCombat.js`, `src/ui/renderHeader.js`, `tests/stage7_2_combat_cockpit.test.js` 문법을 확인했다.
- `npm test`에서 신규 `tests/stage7_2_combat_cockpit.test.js`(4개)를 포함해 16개 파일 103개 테스트가 모두 통과했다(실패 0건).
- 헤드리스 Chrome `375×740` 실측에서 B1F 일반 전투(고정 시드 `seedB1F: 17`, 실제 `main.js` 클릭 진입)와 B10F 보스 `boss_omega_bug` 2P+(연산 게이지·DoT·경고·4복합 스킬·포션 6종) 모두 핵심 요소 7종(적 HP·예고·예상 피해·AP·연산·4스킬·턴 종료/로그 티커)이 한 화면에 수용됨(`allCoreFit: true`, 가로/세로 오버플로 0)을 확인했다. `375×667`에서도 동일하게 오버플로 없이 수용됐다.
- 젬쨩 대사창 펼침/닫기, 로그 드로어(`Escape` 닫기), 아이템 드로어(배경 닫기), 전투 상세/스킬 상세 시트(`스탯 반영 ·` 표시, 애니메이션 완료 후 불투명 배경 `rgb(30, 28, 35)`), 도주 후 `#app.in-combat` 해제 및 하단 내비 복귀(`grid`), 콘솔/런타임 오류 0건을 확인했다.

## Stage 7-1 능력치와 스킬 계수

- `src/engine/stats.js`의 `describeSkillStatScaling(skill, stats, data)`에 `getDetailedStatsBreakdown(state, data).final`을 전달한다. 전투와 공유하는 `getSkillBasePower`에서 공격은 1타, 보호막은 출력과 내구를 합산한 값을 구한다. `terms`와 `raw`는 반올림 전 값이고 `base`만 반올림한다. 유틸은 `raw`와 `base`가 `null`이다.
- 시전 직전 연산 게이지, 적 독 중첩과 현재 보호막은 `detailLines`에 조건식으로 남긴다. 오버클럭·적 방어·필드 등을 적용한 전투 예측은 기존 `previewPlayerSkillEffect`를 사용한다.
- `getStatInspectionData(state, data)`는 `computeBreakdown`을 한 번 호출해 `byStat` 7개와 `byDerived` 4그룹 11개 지표를 반환한다. 장착 스킬 영향은 앞 4칸의 원래 인덱스를 유지한다. 지표의 `sources`는 직접 항이며 `parts`는 스탯의 세부 출처다. 하위 행을 다시 합산하지 않는다. 조건 미충족·봉인 행은 `active=false`와 사유를 담는다.
- 확률과 피격률은 비율로, 지속 피해 저항은 0 또는 50으로, 면역은 불리언으로 반환한다. 조회 함수는 입력을 변경하거나 난수를 사용하거나 저장하지 않는다. 스탯창(Stage 7-3)이 이 조회 결과를 표시한다.

## Stage 7-1 스킬북과 도서관

- 도시에서 **가방 → 소모·재료 → 스킬북 칸 → 스킬북 익히기**를 누르면 `useSkillBook`이 책 한 권을 소비하고 즉시 해금한다. `triple_dart`와 `flare_nova`는 레벨·파편 조건 없이 습득한다. 장착 슬롯은 유지되며 도서관 편성에서 직접 장착한다. 탐사 중에는 사용할 수 없다.
- `getVisibleDecodeSkills`는 현재 레벨 이하 미해독 일반 스킬을 원본 순서로 반환한다. `getLibrarySnapshot`의 `visibleDecode`와 `locked`는 같은 배열이며 `lockedDetails`는 같은 순서의 해독 조건이다. 파편이 부족하면 버튼만 비활성화한다. 빈 목록은 `nextUnlockLv`에 따라 다음 해독 레벨 또는 완료를 표시한다.
- `learnSkill`은 미해금 책 전용 스킬을 `use_skill_book`으로 차단한다. 레벨업 알림에는 새로 해독 가능한 일반 스킬만 표시한다.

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

## Stage 7-1 검증

- `node --check`로 `src/main.js`, 엔진·UI 모듈과 테스트 전체의 문법을 확인했다.
- `npm test`에서 15개 파일이 통과했고 `node --test --test-isolation=none tests/*.test.js`에서 99개 개별 테스트가 모두 통과했다. 신규 `tests/stage7_1_inspect_skillbook.test.js` 14개는 16종 스킬, 전투 `onHit` 피해량, 출처·상하한·순수성, 책 사용·실패 우선순위, 레벨별 목록과 UI를 검증한다.
- 장비 63종과 각인 44종을 포함한 5,000개 조합에서 `94fbf5b`의 능력치 계산과 현재 반환값이 일치했다.
- `npm run sim` 1,000판에서 이벤트 61,724회, 최고 깊이 5, 루프 차단 0회, AP 0 시작 0회, NaN 0건을 확인했다.
- Chromium 320px·375px·430px에서 Lv.1·파편 0으로 스킬북 사용, 새로고침 후 해금 유지, 수동 장착, 탐사 중 사용 차단을 확인했다.
