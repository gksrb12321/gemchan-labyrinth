> 이 문서는 이전 버전 작업 기록입니다. 통합판은 [플레이 안내](README.md)와 [검증 기록](docs/VERIFICATION.ko.md)을 참고하세요.

# 세이브 v9 · 탐사 도감, 전투 용어, 가방과 장비

[파일별 수정 명세와 테스트 안내](V9_SPEC.ko.md)

- 도감과 도시는 층별 최고 탐사율을, 던전은 이번 출정의 진행률을 표시한다. 이미 지워진 구버전 지도 기록은 복원할 수 없다.
- 전투 용어는 집중 보호와 집중 끊김으로 통일했다. 가방은 착용품과 보유품을 UID로 구별하고 탭별 정렬·필터를 저장한다.
- v1~8 데이터를 v9로 이관한다. 기존 장비는 레벨 1, 품질 0, 수식어 없음으로 시작한다. 새 감정 장비는 개체별 보너스를 가진다. +11 이상은 +10의 비용과 확률을 반복한다.
- `npm test` 또는 Node.js 24에서 `node --test --test-isolation=none tests/*.test.js`로 검증한다. 아래는 이전 버전의 기록이다.

---

# Stage 8.0 완료 (8-5 남은 UI 크롬 아이콘) · 세이브 v8

[Stage 8-4 SVG 아이콘 기록](https://github.com/gksrb12321/gemchan-labyrinth/blob/0881b9379cfc141a6bd481d938c604a4064bbecf/HANDOFF.md) · [Stage 8-3 비주얼 리디자인 기록](https://github.com/gksrb12321/gemchan-labyrinth/blob/0d3943ce614c470933e9888ea74c4764b0852fa9/HANDOFF.md) · [Stage 8-2 편의 UI 기록](https://github.com/gksrb12321/gemchan-labyrinth/blob/0453a19888fc62fb006479fe3b244e6c9e6d8d17/HANDOFF.md) · [Stage 8-1 엔진 기록](https://github.com/gksrb12321/gemchan-labyrinth/blob/cdc016e141318ff3bab853cbc65c9c66679b5022/HANDOFF.md) · [Stage 7.0 완료본과 이전 기록](https://github.com/gksrb12321/gemchan-labyrinth/blob/4c01bd0cec0425e61b6a3b600269e897d8ed9c96/HANDOFF.md)

스탯·도감·시스템·출정·탐험 화면과 보상 팝업의 장식 이모지를 `src/ui/icons.js`의 SVG 아이콘으로 바꿨다. 아이콘은 18종을 더해 78종이다. 한글 라벨, `data-action`, `id`, 엔진 규칙, 세이브 버전은 그대로다.

| 파일 | 내용 |
|---|---|
| `src/ui/icons.js` | 출정·탐험용 10종(`map`, `star`, `contract`, `famine`, `help`, `descend`, 방향 4종)과 스탯·도감·시스템용 8종(`mage`, `monster`, `tip`, `save`, `copy`, `load`, `trash`, `play`) 추가 |
| `renderStats.js`, `renderCodex.js`, `renderSystem.js` | 탭, 카드 헤더, 상태 배지, 버튼 아이콘 교체 |
| `rewardPopup.js` | 보상 카드, 토스트, 레벨 업 안내의 아이콘 교체. 품목별 `icon` 옵션은 쓰는 곳이 없어져 삭제 |
| `main.js` | 스킬북 습득 팝업에 넘기던 `icon: '📘'` 삭제. 스킬북 기본 아이콘이 나온다 |
| `renderDungeon.js` | 출정 화면, 리스크 계약, 축복·계약 배지, 기믹 배너, 수문장 격파 배너, D-pad, 귀환·범례 등 버튼 교체 |
| `styles/polish.css` | 14번 구역에 D-pad 화살표 크기, 채운 별(`.ico-star`), 보상 아이콘 정렬 추가 |

## 이모지를 일부러 남긴 곳

- 던전 맵 안의 방 아이콘과 잠긴 숏컷(🚧), 그 그림을 설명하는 범례 패널. 맵과 범례는 같은 그림이어야 한다.
- 탐사 피드 전체(제목의 📜 포함)와 엔진이 만드는 전투 로그·경고 문구.
- `main.js`가 여는 확인 창과 이벤트 창의 제목과 버튼. `modal.js`가 `textContent`로 넣으므로, 바꾸려면 `modal.js`부터 고쳐야 한다. 이번 범위에는 없었다.
- `◆ ❖ ★ ✦ ✓ ✕ ← →`는 글자색을 따르는 글꼴 문자라서 비용 표기, 변이 이름, 닫기·이동 버튼 등에 그대로 둔다. 층 클리어 별은 `icon('star')`다.

## 이어받을 때 알아둘 점

- 아이콘 색은 주변 글자색(`currentColor`)이다. 장비 칸, 소재 칸, 보상 줄에서는 등급·속성 색을 받는다.
- `icon()` 결과는 마크업이다. `textContent`, `title=""`, `aria-label=""`에 넣으면 안 된다. 보상 팝업은 `iconEl()`이 아이콘만 마크업으로 넣고 제목은 글자로 붙인다.
- 지역 변수나 매개변수 이름을 `icon`으로 지으면 함수가 가려진다. `renderGridCellHtml`은 `icon`을 매개변수로 받으므로 자물쇠는 `LOCK_ICON` 상수를 쓴다.
- 없는 이름을 넣으면 빈 문자열이 나온다. `tests/stage8_4_icons.test.js`가 화면 코드와 `index.html`에서 쓰는 이름을 확인한다. D-pad는 `icon(id)`로 부르므로 렌더 결과로 따로 확인한다.
- `CONTRACTS`의 `name`은 한글 이름만 담고, 아이콘은 `icon` 필드에 있다.
- `polish.css`의 원칙은 그대로다. 게임 박스에 padding, margin, gap, height, font-size를 넣지 않는다. 크기와 여백을 정한 것은 아이콘 자신뿐이다.

## 검증

- `npm test` 22개 파일, 168개 통과. 새 테스트 1개는 탐험 화면의 버튼과 배지에 이모지가 없고 맵, 범례, 피드에는 남아 있는지 확인한다. `stage7_3`의 가짜 DOM은 `append()`로 넣은 문자열도 읽도록 한 줄 고쳤고, 검사 조건은 그대로다.
- Chromium에서 17개 화면 상태를 320×568, 360×640, 390×844, 412×915로 교체 전과 비교했다. 가로 넘침과 페이지 오류 0건. 스탯, 출정 화면, 보상 팝업의 측정한 크기는 같다. 도감 탐사 목록은 글자 폭 차이로 높이가 최대 11px 달라지고, 320에서는 귀환 버튼이 한 줄로 줄어 탐험 화면이 17px 짧아진다.
- 실제 버튼으로 하단 5탭, 도시 시설 5곳, 출정, 방 이동, 전투의 스킬과 턴 종료까지 진행해 페이지 오류가 없는 것을 확인했다.
- iOS Safari 실기기에서는 확인하지 않았다.
