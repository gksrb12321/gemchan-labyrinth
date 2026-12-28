# Stage 12 단일 HTML 빌드와 회귀 검증

기준 커밋은 `c9292a6c4c830379e92a81d5a13903c2d1c0aba5`, 작업 브랜치는 `codex/stage12-portable-ui`다. [이전 배포본과 빌드 입력](https://github.com/gksrb12321/gemchan-labyrinth/tree/stage12-depth-balance)은 해당 태그에서 복원할 수 있다.

## 소스에서 실행 파일까지

Node 24에서 `npm ci` 후 `npm run build` 또는 `npm run build:stage10`을 실행한다. 루트 `index.html`과 `dist/index.html`, `dist/Gemchan-Stage10-UI.html`은 같은 파일이다. 기존 배포 규칙에 따라 루트 파일만 Git으로 관리한다.

1. `scripts/build-portable.mjs`가 `src/portable/shell.html`과 `src/portable/main.js`에서 시작한다. 셸에 적힌 순서로 10개 스타일시트를 포함한다. CSS를 추가할 때는 `styles/`의 파일과 셸의 `{{파일명.css}}` 위치를 함께 작성한다.
2. `src/engine/dataLoader.js`가 공개하는 `DATA_FILES`에서 JSON 목록을 읽는다. 2인용 소모품 설명 3개만 `copy/supplies.js`에서 덮어쓴다. 기존 데이터 파일, 가격, 대상, 효과는 그대로다.
3. esbuild가 화면과 실제 게임 엔진의 ES 모듈을 묶는다. 셸의 `{{game}}`에 이스케이프한 데이터와 번들을 넣는다. 번들의 압축 기호나 한국어 문구를 검색해 코드를 조립하는 단계가 없다.
4. 구문 검사 후 임시 파일 세 개를 준비하고 루트 진입점을 마지막에 교체한다. `node scripts/build-portable.mjs 경로`를 사용하면 지정한 디렉터리 아래에만 세 파일을 생성한다.

### 화면별 수정 위치

아래 경로는 `src/portable/` 기준이다. 실제 게임 규칙은 `src/engine/`에서 관리한다.

| 영역 | 파일 | 유지할 계약 |
|---|---|---|
| 시작과 복구 | `app/start.js`, `app/preferences.js` | 데이터 → 저장 복구 → 패널 복원 → 입력 연결 → 진행 중 전투와 엔딩 확인 |
| 전투 | `screens/combat.js`, `components/combatFeedback.js`, `api/combat.js` | 시전 전 예고와 대상별 상세 예측을 구분한다. `previewAction`은 `details: true`를 사용한다. |
| 탐험과 의뢰 | `screens/sortie.js`, `map.js`, `orders.js`, `app/expedition.js` | 렌더링한 revision과 선택 영수증을 그대로 보낸다. 의뢰 진행은 엔진의 `jobStatus`에서 읽는다. |
| 시설과 파티 | `app/facilities.js`, `app/*Actions.js`, `api/heroes.js` | 시설별 입력 처리를 합친다. 영웅 전환과 장비 교환은 실제 소유자 및 UID를 사용한다. |
| 배낭과 수치 | `screens/inventory.js`, `gear.js`, `stats.js`, `api/gear.js` | 장착품은 빈 슬롯을 기준으로, 후보는 현재 장비를 기준으로 비교한다. |
| 강화·제작·합성 | `screens/workshop.js`, `sets.js`, `fusion.js` | 확정 전에 견적을 표시한다. 합성·세공 판정과 소모는 `src/engine/fusion.js`의 함수를 호출한다. |
| 도서관과 모의전 | `screens/library.js`, `bookTracking.js`, `app/libraryActions.js` | 덱과 숙련은 영웅별로 관리한다. 연습에는 `startPractice`가 만든 사본을 사용한다. |
| 도시·상점·기타 | `screens/town.js`, `shop.js`, `appraiser.js`, `codex.js`, `system.js`, `guide.js` | 기존 모달·보상·대사·상단바와 선택 상태를 유지한다. |

`gemchan_labyrinth_save_v10`은 게임 진행, `gemchan_labyrinth_ui_v10`은 패널 설정, `gemchan_before_import`는 코드 불러오기 전 백업이다. 화면용 속성과 첫 영웅 별칭은 열거되지 않아 저장 JSON에 섞이지 않는다. 기존 단독 버전의 `index.legacy.html`과 `src/ui/`는 보존했다. 두 화면에서 같은 78개 아이콘은 `src/ui/icons.js`를 공유한다.

## B0~B5 이식 기록

| 단계 | 작업과 확인 |
|---|---|
| B0 | 태그의 세 배포 파일과 보관한 Pages 응답이 바이트 단위로 일치했다. HTML과 기존 맵 세이브 3종을 분리 보관했다. |
| B1 | 격리된 두 브라우저에서 같은 시드·시각·입력을 재생했다. 구 빌드끼리 먼저 교차 검증하고, 접근성 문구를 바꾼 대조군에서 차이를 검출했다. |
| B2 | 화면 골격과 CSS를 분리했다. 10개 스타일 블록의 순서와 내용이 원본과 같다. |
| B3 | 일회성 구문 분석으로 축약된 이름의 선언·참조 범위를 찾아 복원했다. 명시적 import로 엔진을 연결하고 상태 복원과 모의전 경계를 분리했다. 분석 도구는 프로젝트 의존성에 포함되지 않는다. |
| B4 | 군집·전투, 지도·사건·의뢰, 도서관·상점, 장비·강화·세트, 합성·세공과 나머지 시설을 별도 소스로 옮겼다. 후보를 별도 경로에 빌드해 화면과 상태를 대조했다. |
| B5 | 기존 입력 HTML, 해시로 고정한 별칭 바인더, 패치 8개와 부분 빌드 테스트를 제거했다. 4개 테스트 파일에서 실제 함수를 가져온다. 생성된 HTML이 없는 별도 체크아웃에서도 원래 후보와 동일한 결과를 만들었다. |

## 회귀 검사 재현

아래 명령은 저장소 루트에서 실행한다. Python Playwright와 Chromium이 필요하다. `old.html`에는 신뢰할 수 있는 기준 커밋의 파일을 사용한다.

```sh
npm run check
npm run qa:ui -- --out dist/qa
git show c9292a6:index.html > dist/old.html
python3 scripts/compare-portable.py dist/old.html index.html --out dist/equivalence.json
python3 scripts/qa-stage10-ui.py dist/old.html --from-fixture --trace --out dist/trace-old
python3 scripts/qa-stage10-ui.py index.html --from-fixture --trace --out dist/trace-new
python3 scripts/qa/compare-traces.py dist/trace-old dist/trace-new > dist/traces.json
node scripts/simulate-party.mjs --strict --out dist/early.json
node scripts/simulate-depth.mjs --route --out dist/route.json
```

`scripts/verify-stage10-ui.mjs`는 세 진입점과 새로 빌드한 본문을 비교한다. 같은 컴파일 설정과 내장 데이터로 `scripts/qa/portable-exports.mjs`를 별도로 묶어 엔진과 렌더러를 호출한다. 테스트 API는 배포 페이지에 노출하지 않는다. 실제 부팅, 터치, 저장과 재개는 배포 HTML을 여는 브라우저 검사가 담당한다.

두 브라우저의 DOM, 조작 영역, 포커스, 스크롤과 저장 원문을 비교한다. `--trace`에서는 시각과 난수를 고정하고 500ms 피격 효과가 사라진 뒤 검사한다. 같은 Chromium 버전과 글꼴을 사용해야 PNG 파일을 바이트 단위로 비교할 수 있다.

## 검증 결과

Node 24.22.3, esbuild 0.25.12, Chromium 156.0.8078.79로 검사했다. 검사한 시나리오에서 기능과 저장 결과가 일치했다. 브라우저 시험은 모바일 크기로 설정한 Chromium을 사용했다.

| 검사 | 결과 |
|---|---|
| 전환 전·후 `npm run check` | 각 61개 파일, **444/444** 통과, 건너뜀 0 |
| `npm run qa:ui` | 3개 크기에서 각 96건, 총 **288/288** 통과 |
| 고정 입력 재생 | **288/288** DOM·저장 기록 일치, **249/249** PNG 파일 바이트 단위 일치 |
| 빌드와 엔진 | 적 77종, 초반 72전, 피해 예고 288건, 스킬 예측 570건, 스킬북 28종, 심층·재탐험 시작 조건 127건 일치 |
| 구·신 브라우저 비교 | **258/258** 일치. 3개 폭 × 4개 높이 × 4개 화면의 경계 검사 48건과 세트 제작 132개 조합 포함 |
| 전투·탐험 화면 | 11개 층, 적 77종, 군집·전투·턴 순서·사건·상자 등 **4,994건**에서 HTML 문자열 일치 |
| 시설 화면 | 양쪽 영웅의 도서관·배낭·강화·공방·감정·세트 등 **3,466건**에서 HTML 문자열 일치 |
| 시설 조작 | 핸들러 목록 74개 일치. 40개 핸들러에 대한 84회 조작, 34회 모달 선택 후 세이브·패널·대사 일치 |
| 합성·세공 | 161개 설계, 322개 입력, 7개 함수 **15,388회** 호출에서 반환값·잔액·각인·난수 사용 일치. 잠금·낡은 견적·재료 부족·취소 포함 |
| B1F~B3F | 5,760전, 9/9 구간 통과. 공격 반복 0~9.17%, 전략 69.58~78.33% |
| B4F~EX | 일반전 2회, 정예, 회복샘, 수문장 연전 294/400회 완주(73.5%). 두 시뮬레이션 JSON 모두 이전 기록과 바이트 단위 일치 |

| 모바일 크기 | 검사 | 최대 가로 넘침 | 대사창 | 버튼 가림·겹침 | 콘솔 오류 |
|---|---:|---:|---:|---:|---:|
| 360×800 | 96 | 0px | 한 줄 34px | 0 | 0 |
| 390×844 | 96 | 0px | 한 줄 34px | 0 | 0 |
| 412×915 | 96 | 0px | 한 줄 34px | 0 | 0 |

### 실제 조작과 세이브

처음 비교할 때 피격 효과가 사라지는 시점에 따라 DOM이 달라졌다. 구 빌드끼리도 둥근 테두리의 일부 픽셀에서 색상 채널 값이 1만큼 달라졌다. 최종 비교는 두 빌드에서 효과가 끝날 때까지 기다리고 같은 소프트웨어 렌더링 설정을 적용했다. 픽셀 차이를 허용하거나 다른 영역을 잘라내지 않았다. 일반 모바일 QA는 기본 렌더링 설정으로 따로 실행했다.

- 2인 전투에서 아군 방벽 선택에 따른 표적 변경과 실제 피해를 비교했다. 군집 3체의 공유 HP와 붕괴, 남은 소환체의 타격, 재사용 가능 라운드와 전투 로그를 검사했다.
- B1F 시드 85에서 위험종 토벌 의뢰를 선택하고 9칸을 이동했다. 3행에서 두 배를 걸고 수문장 전투 중 두 빌드의 저장 원문을 서로 바꿔 재개했다. 승리 후 금속 6개와 황동 리벳 3개를 받았다. 리벳은 두 배 보상 2개와 일반 드롭 1개다. 재로드 시 중복 지급은 없었다.
- B1F~B10F 및 EX의 무기·방어구·장신구와 접두어 4종을 모두 선택했다. 제작·장착·첫 수집 보상, 스킬 위력과 방벽 비교, +5 강화, 재료 소모와 취소를 별도로 확인했다.
- 모의전 입장료가 한 번 적용되고 연습 중 소모·피격이 본 세이브에 전파되지 않았다. 시스템에서 코드 불러오기와 백업, 상호 재개를 확인했다.
- 관리형 Chromium이 `file://` 탐색을 차단했다. 오프라인 시험은 네트워크를 끄고 첨부 HTML 한 개를 브라우저 메모리에서 제공했다. 외부 요청 없이 도시에서 출정하고 새로고침 후 저장한 지도에 복귀했다. 물리 기기의 파일 열기와 Safari는 시험하지 않았다.

### 배포 파일

구 빌드와 새 빌드의 내장 데이터 32개와 CSS 10개가 일치한다. 저장소의 엔진 변경은 데이터 목록을 공개하는 `export` 한 곳이다. 기존 세이브 버전과 게임 데이터, 수식은 유지했다.

| 대상 | 바이트 | SHA-256 |
|---|---:|---|
| `c9292a6` | 1,145,443 | `b52b3130a715d4d0cc057883e4c09fcdb3fd5b330b4584447a2cad27c1dee2db` |
| 새 빌드 3개 진입점과 첨부 HTML | 1,122,672 | `75bc1f991df46ed53cde2f87f5219cb6f33e7492b0b3efd5d0a0a0ff1c09ea19` |
