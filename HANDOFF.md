# Stage 8.0 완료 (8-4 SVG 아이콘) · 세이브 v8

[Stage 8-3 비주얼 리디자인 기록](https://github.com/gksrb12321/gemchan-labyrinth/blob/0d3943ce614c470933e9888ea74c4764b0852fa9/HANDOFF.md) · [Stage 8-2 편의 UI 기록](https://github.com/gksrb12321/gemchan-labyrinth/blob/0453a19888fc62fb006479fe3b244e6c9e6d8d17/HANDOFF.md) · [Stage 8-1 엔진 기록](https://github.com/gksrb12321/gemchan-labyrinth/blob/cdc016e141318ff3bab853cbc65c9c66679b5022/HANDOFF.md) · [Stage 7.0 완료본과 이전 기록](https://github.com/gksrb12321/gemchan-labyrinth/blob/4c01bd0cec0425e61b6a3b600269e897d8ed9c96/HANDOFF.md)

핵심 화면의 장식 이모지를 직접 그린 인라인 SVG 아이콘 60종으로 바꿨다. 한글 라벨, `data-action`, `id`, 엔진 규칙, 세이브 버전은 그대로다.

| 파일 | 내용 |
|---|---|
| `src/ui/icons.js` (신규) | `icon(name)`은 SVG 문자열, `mountIcons(root)`는 정적 HTML의 `data-icon` 자리를 채운다 |
| `styles/polish.css` | 14번 구역에 `.ui-ico` 정렬과 등급 색 상속 추가. 하단 메뉴 이모지를 흑백으로 만들던 `filter` 두 줄 삭제 |
| `index.html`, `renderHeader.js` | 재화 3종과 하단 5탭을 `data-icon`으로 표시하고 `updateHeaderView`에서 채운다 |
| `renderTown.js`, `renderWorkshop.js`, `renderAppraiser.js`, `renderInventory.js`, `gearSlots.js`, `renderCombat.js` | 장식 이모지를 `icon(...)`으로 교체 |

## 이어받을 때 알아둘 점

- 아이콘 색은 주변 글자색(`currentColor`)이다. 장비 칸과 소재 칸에서는 등급·속성 색을 받는다.
- `icon()` 결과는 마크업이다. `textContent`, `title=""`, `aria-label=""`에 넣으면 안 된다. 그래서 전투 상태 칩은 `add(cls, 아이콘 이름, mini, full)`로 아이콘을 따로 받는다.
- 지역 변수나 매개변수 이름을 `icon`으로 지으면 함수가 가려진다. `renderGridCellHtml`은 `icon`을 매개변수로 받으므로 자물쇠는 `LOCK_ICON` 상수를 쓴다.
- 없는 이름을 넣으면 빈 문자열이 나온다. `tests/stage8_4_icons.test.js`가 화면 코드와 `index.html`에서 쓰는 이름을 모두 확인한다.
- 이모지 글자를 직접 검사하던 테스트는 같은 자리의 아이콘(`icon('shield')` 또는 `ico-lock` 클래스)을 검사하도록 바꿨다. 검사하는 한글 문구와 조건은 그대로다.
- `◆ ❖ ★ ✦ ✓ ✕`는 이미 글자색을 따르는 글꼴 문자라서 비용 표기 등에 그대로 둔다.
- 이모지가 남은 곳: `renderDungeon.js`, `renderCodex.js`, `renderStats.js`, `renderSystem.js`, `rewardPopup.js`, `main.js`, 엔진이 만드는 전투 로그와 경고 문구. `rewardPopup.js`는 아이콘을 `textContent`로 넣으므로 그 부분부터 고쳐야 한다.
- `polish.css`의 원칙은 그대로다. 게임 박스에 padding, margin, gap, height, font-size를 넣지 않는다. 8-4에서 크기와 여백을 정한 것은 아이콘 자신뿐이다.

## 검증

- `npm test` 22개 파일, 167개 통과(기존 163개, `tests/stage8_4_icons.test.js` 4개). 기존 테스트는 5개 파일에서 이모지 검사 16줄만 바꿨다.
- Chromium에서 24개 화면 상태를 320×568, 360×640, 390×844, 412×915로 교체 전과 비교했다. 320과 390에서는 측정한 높이가 모두 같다. 글자 폭이 줄어 360에서는 전투 예고 배너가, 412에서는 강화 카드가 한 줄 짧아지고, 그만큼 스킬 칸과 목록이 늘어난다. 가로 넘침과 페이지 오류 0건.
- 실제 버튼으로 하단 5탭, 도시 시설 5곳, 장비 상세, 출정, 전투의 스킬과 턴 종료까지 진행해 페이지 오류가 없는 것을 확인했다.
- iOS Safari 실기기에서는 확인하지 않았다.
