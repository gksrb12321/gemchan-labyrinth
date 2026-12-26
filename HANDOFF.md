# Stage 8-3 비주얼 리디자인 완료 · 세이브 v8

[Stage 8-2 편의 UI 기록](https://github.com/gksrb12321/gemchan-labyrinth/blob/0453a19888fc62fb006479fe3b244e6c9e6d8d17/HANDOFF.md) · [Stage 8-1 엔진 기록](https://github.com/gksrb12321/gemchan-labyrinth/blob/cdc016e141318ff3bab853cbc65c9c66679b5022/HANDOFF.md) · [Stage 7.0 완료본과 이전 기록](https://github.com/gksrb12321/gemchan-labyrinth/blob/4c01bd0cec0425e61b6a3b600269e897d8ed9c96/HANDOFF.md)

다크 터미널·마도서풍 스타일을 기존 화면 위에 덧입혔다. `components.css`와 `main.css`, 엔진 규칙, 세이브 버전은 그대로다.

| 파일 | 내용 |
|---|---|
| `styles/tokens.css` | 흑요석 표면 4단계, 금색 계열, 헤어라인 변수. 기존 변수 이름은 모두 유지 |
| `styles/polish.css` (신규) | 게이지 눈금과 광택, 금속 버튼, 등급별 유리 질감, 활성 탭 표시, 오버클럭 맥동, 상세 카드 전환, 피격 연출 |
| `index.html` | `components.css` 바로 아래에서 `polish.css`를 마지막 스타일시트로 로드 |
| `src/ui/hitFx.js` (신규) | 행동 전후의 HP를 비교해 피격 클래스를 0.5초 동안 붙였다 뗀다 |
| `src/main.js` | `use-skill`, `end-turn` 처리에서 `render()` 다음에 `playHitFx` 호출 |

## 이어받을 때 알아둘 점

- `polish.css`는 색과 질감만 바꾼다. 게임 박스에 padding, margin, gap, height, font-size를 넣지 않고, 테두리는 얇아지기만 한다. 이 원칙이 Stage 7-2 콕핏과 Stage 7-5 무스크롤 레이아웃을 지킨다.
- `index.html`에서 `polish.css` 줄을 지우면 새 `tokens.css` 색만 남고 나머지는 예전 모습으로 돌아간다.
- `.fx-hit-shake`는 적의 HP나 보호막이 줄었을 때 `.ck-enemy`에, `.fx-hurt-flash`는 내 HP가 줄었을 때 `#app`에 붙는다. 턴 종료의 화상·독 피해와 자해 피해에도 재생된다. 내 보호막이 전부 막으면 재생되지 않는다.
- 전투가 끝나는 마지막 일격에는 바로 다음 화면으로 넘어가므로 재생하지 않는다.
- `playHitFx`는 `document`가 없으면 아무것도 하지 않으므로 Node 테스트에서 그대로 불러도 된다.
- 화면은 행동마다 다시 그려진다. 피격 클래스는 반드시 `render()` 뒤에 붙여야 한다.
- 동작 줄이기(`prefers-reduced-motion`)를 켜면 흔들림과 전환이 꺼지고, 피격은 부드러운 페이드로 바뀐다.

## 검증

- `npm test` 21개 파일, 163개 통과(기존 157개, `tests/stage8_3_visual_polish.test.js` 6개). 기존 테스트는 수정하지 않았다.
- Chromium 360×610, 375×667에서 전투 콕핏, 가방, 도서관, 공방의 23개 상태를 확인했다. 페이지 스크롤, 화면 밖이나 가려진 버튼 0건. 장비·각인 목록만 예전처럼 자기 칸 안에서 스크롤된다.
- 적용 전후 37개 화면을 8가지 크기(320×568~412×915)에서 비교했다. 박스 위치와 높이가 같다. 예외로 320×568 가방의 장비 카드가 약 25px 낮아져 격자 공간이 넓어진다.
- 실제 버튼을 눌러 스킬 적중과 턴 종료에서 두 연출이 재생되고 사라지는 것을 확인했다. 페이지 오류 0건.
- iOS Safari 실기기에서는 확인하지 않았다.
