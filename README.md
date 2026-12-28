# 젬쨩의 미궁도시 · Stage 12

휴대폰에서는 **Gemchan-Stage12.html**을 내려받아 브라우저로 연다. 저장 위치는 브라우저와 주소에 따라 달라질 수 있으니 기기나 실행 위치를 바꾸기 전에 시스템에서 저장 코드를 백업한다.

첫 이동 전에 **의뢰 보기**를 열어 이번 층의 목표를 고른다. 달성 후 바로 받거나 수문장 격파에 두 배를 걸 수 있다. 도시로 돌아오면 **공방 → 세트 제작**에서 층·부위·접두어를 선택한다. 같은 영웅에게 서로 다른 두 부위를 장착하면 세트 효과가 발동한다.

**재탐험**에서 이미 수문장을 쓰러뜨린 B1F~B10F에 다시 들어가면 각 영웅이 착용한 무기와 방어구의 강화 수치를 더해 1당 공격 스킬 피해가 15% 오른다. 최대 90%까지 적용된다. 예를 들어 무기 +2와 방어구 +1을 착용한 영웅은 45%를 받는다. 새 층과 EX에서는 장비 자체 능력치만 적용된다.

[층별 전투 비교와 장비 예시](docs/STAGE12_DEPTH.ko.md) · [장비 등급과 강화 효과 비교](docs/STAGE12_GROWTH.ko.md) · [Stage 12 콘텐츠 전체 목록과 검증 결과](docs/STAGE12_CONTENT.ko.md) · [Stage 11 기록](docs/STAGE11_CONTENT.ko.md)

## 실행과 배포

Node.js 24에서 `npm ci`로 준비한다. 모바일 검사는 Python Playwright와 Chromium을 사용한다.

| 작업 | 명령 |
|---|---|
| 단일 HTML과 GitHub Pages 진입점 생성 | `npm run build:stage10` 또는 `npm run build` |
| 전체 회귀 검사 | `npm run check` |
| B1F~B3F 두 봇 비교 | `npm run sim:party -- --strict --out dist/party.json` |
| B4F~EX 새 층과 직전 층 비교 | `npm run sim:depth -- --out dist/depth.json` |
| B4F~EX 연전과 회복샘 검증 | `npm run sim:depth -- --route --out dist/route.json` |
| 진입점 일치, 엔진 예고 및 모바일 화면 검사 | `npm run qa:ui` |
| 빌드 후 실행 파일과 소스 패키지 생성 | `python3 scripts/package.py` |

GitHub Pages는 `main` 브랜치의 루트 `index.html`을 게시한다. 빌드 결과인 루트 `index.html`은 커밋에 포함한다. `dist/index.html`과 `dist/Gemchan-Stage10-UI.html`은 같은 내용으로 생성된다. 생성된 HTML은 직접 수정하지 않는다. 2인 파티 화면은 `src/portable/`, 빌더는 `scripts/build-portable.mjs`, 전투 보정값은 `data/stage10/enemies.json`에 있다.

[화면별 소스 위치와 이전 빌드 대조 방법](docs/PORTABLE_UI.ko.md)

[머지 전 검증 기록](docs/STAGE10_PREMERGE_QA.ko.md) · [2인 파티 API](docs/STAGE10_ENGINE_API.ko.md) · [설계서](STAGE10_SPEC.md)

---

# 이전 버전 기록 · Stage 9 Final

아래는 구 버전의 규칙과 개발 기록이다. 이전 간이 화면의 템플릿은 `index.legacy.html`에 보존한다.

## 이전 버전에서 이어 하기

1. 이전 게임에서 **시스템 → 코드 복사**로 백업한다. 브라우저와 파일 주소에 따라 자동 저장 공간이 달라질 수 있다.
2. Final의 **시스템**에서 코드 칸 전체를 지우고 백업을 붙여 넣은 뒤 **코드 불러오기**를 누른다. 시스템에 `세이브 v9 · Final`이 표시되는지 확인한다.
3. R1 저장의 개체값과 재단조권 사용 기록은 유지된다. R1 이전 버전에서 처음 옮긴 구 장비에는 무상 재단조권이 한 번씩 생긴다. **연금 공방 → 장비 가공 → 남길 본체**에서 결과를 확인하고 사용한다. 내 레벨과 해금된 층이 오를 때까지 보관할 수 있다.

이전 저장의 탐사 기록은 실제로 남은 증거만 반영한다. 전투 중에 종료하면 해당 턴을 이어갈 수 없다. 상자 전투에서 도주하거나 종료하면 그 상자의 보상을 잃는다. 전투를 마친 뒤 지도가 보일 때 백업하는 편이 좋다.

## Final의 새 기능

- **도시 광장 → 도시 투자**에서 시설을 고른다. B2F부터 짝수 층을 열 때마다 투자 한도가 한 단계씩 오른다. 탭으로 혜택과 영구 투자 비용을 확인할 수 있다. 남는 골드는 이곳에서 2G당 파편 1개로 교환할 수 있다.
- **연금 공방 → 각인 연금술**에서 각인을 승급하거나 금기 10종을 합성한다. **장비 가공 · 유물 연성**에서 수식어 추출·부여, 가루 세공, 부위 저격 유물 연성을 할 수 있다.
- 전투에서 **혈액 영창**을 예약하고 MP를 쓰는 공격 스킬을 고른다. 예상 HP가 15% 이하가 되면 같은 공격을 한 번 더 눌러야 한다. 사용한 전투에서는 다시 영창할 수 없다.
- **마법 도서관 → 스킬북 · 해독**의 추적 목록에서 책갈피를 사용한다. 도서관 Lv.5부터는 이 화면에서 파편 40개로 모의전을 시작할 수 있다. 입장료만 실제 저장에 반영된다.
- B1F~B10F의 소음 표시에서 다음 추격자의 약점과 예고를 확인한다. 전투 중 보조 막대나 상태 칩이 나오면 해당 기믹을 자동으로 조준한다. 등급 상자에서 추격자에게 받은 지정권과 승급권을 쓸 수 있다.

## 첫 출정

1. 여관에서 **특식 정찬**을 35G에 예약하면 첫 세 전투마다 보호막 18을 받는다.
2. **던전 → B1F → 이 층으로 출정**을 누른다. 밝은 방을 누르거나 방향 버튼으로 이동한다. 레버를 당기면 지름길이 열린다.
3. 적의 예고에 맞는 스킬로 자세를 무너뜨린다. 마법 반사에는 **마력 칼날**, 큰 공격에는 **위상 결계**가 유용하다. HP가 35 이상 줄면 포션을 쓸 수 있다. 남은 1 AP로 **보류**를 선택하면 이번 턴의 층별 효과가 적용된다.
4. 첫 B1F 수문장 격파 후에는 배낭에서 유물 하나를 보호할 수 있다. 욕심 선택과 도주로 소음이 3까지 오르면 추격자가 등장한다.
5. 도시에서 **미궁 도감**을 열어 조사 과제와 토벌 보상을 확인한다. 감정소에서 유물을 열고 아끼는 장비를 잠근다. 장비 분해로 강화석과 분해금속을 얻는다.
6. **마법 도서관 → 스킬북 · 해독 → 스킬북 추적 · 제본**에서 목표를 정한다. 책은 귀환 후 **가방 → 소모·재료**에서 무료로 읽는다. 숙련 Lv.5에서는 A 또는 B를 선택한다.
7. B10F 수문장을 쓰러뜨려 엔딩을 본 뒤 EX 영원회랑에서 심도를 올릴 수 있다.

## 규칙과 재현

- [Final 검증서](docs/VERIFICATION_FINAL.ko.md)
- [도시 투자](docs/FINAL_TOWN.ko.md) · [각인 승급과 금기](docs/FINAL_ENGRAVINGS.ko.md)
- [혈액 영창과 모의전](docs/FINAL_CHANT.ko.md) · [추격자와 웨이브](docs/FINAL_CHASERS.ko.md)

아래는 확장 전 R1의 규칙과 검증 기록이다.

- [8개 확정 기준 및 검증 결과](docs/VERIFICATION_R1.ko.md)
- [전투와 연계](docs/R1_COMBAT.ko.md) · [보상과 패배](docs/R1_RISK.ko.md) · [스킬북과 숙련](docs/SKILLS.ko.md)

소스 디렉터리에서 Node.js 24와 `npm ci`로 개발 환경을 준비한다. 빌드 전에는 `python3 -m http.server 3000 --bind 127.0.0.1`로 실행하고 [로컬 게임](http://127.0.0.1:3000/)을 연다.

| 작업 | 명령 |
|---|---|
| 전체 회귀 테스트 | `npm run check` |
| 첫 출정 200회 | `npm run opening` |
| 새 게임부터 엔딩과 EX까지 5개 시드 | `npm run progression` |
| 같은 5개 시드에서 변종 수문장 선택 | `npm run progression -- --variant` |
| 특정 시드의 출정 기록 | `npm run progression -- 9711 --verbose` |
| 전투 시뮬레이션 | `npm run sim` |
| 추격자·웨이브·금기·영창 혼합 전투 1,000판 | `npm run stress` |
| 엔딩 후 120회 출정 × 5개 시드 | `npm run economy` |
| 같은 조건에서 골드 교환을 하지 않는 경로 | `npm run economy -- --without-exchange` |
| 이전 간이 화면 dist/index.legacy.html 생성 | `npm run build:legacy` |
| 빌드한 파일의 모바일 화면 검사 | `node scripts/check_chant.cjs --portable` · `node scripts/check_final.cjs` |

모바일 화면 검사에만 Playwright와 Chromium이 추가로 필요하다. 브라우저 경로는 `CHROMIUM_PATH`로 지정할 수 있다. 실행용 HTML에는 추가 설치가 필요 없다. 이전 검증 기록은 `docs/`에 두었고, 기획서 세 편은 Git 기록(`eb9350e`)에서 볼 수 있다.
