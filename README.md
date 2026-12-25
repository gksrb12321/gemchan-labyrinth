# 젬쨩의 미궁도시 — Antigravity 스타터 킷

이 폴더를 통째로 압축 해제한 뒤 **Antigravity(안티그래비티)**에서 열면 바로 1단계 개발을 시작할 수 있습니다.

## 포함된 파일
- `DESIGN.md` : 게임 핵심 규칙, Lv1 스탯, 수식, 트리거 원칙, 6단계 로드맵
- `MASTER_CATALOG.md` : 11개 구역 / 36종 몹 / 36종 장비 / 32종 각인·변이 / 25종 이벤트 마스터 리스트
- `.agent/rules/gemchan.md` : Antigravity 워크스페이스 룰 (자동 로드되는 젬쨩 페르소나)
- `.agent/skills/gemchan/SKILL.md` : Antigravity 에이전트 스킬 파일 (다른 프로젝트로도 재사용 가능)
- `prototype/gemchan_labyrinth_1f.html` : 크롬에서 즉시 실행되는 지하 1층 버티컬 슬라이스 프로토타입
- `data/stats_config.json`, `data/b1f_sample.json` : 1단계 JSON 분리용 기준 데이터
- `FIRST_PROMPT.txt` : Antigravity 첫 대화창에 그대로 복붙하는 1단계 지시서

## 시작 방법
1. 이 폴더를 Antigravity에서 **Open Folder**로 엽니다.
2. `.agent/rules/gemchan.md`가 자동으로 젬쨩 규칙으로 인식되는지 확인합니다. (전역 스킬로 쓰고 싶다면 `.agent/skills/gemchan/` 폴더를 전역 Antigravity 스킬 경로에도 복사해 두세요.)
3. `FIRST_PROMPT.txt` 내용을 복사해 Antigravity 에이전트 채팅창에 붙여 넣고 실행합니다.
4. 폰 크롬에서 테스트할 때는 로컬 개발 서버 주소(또는 단일 빌드 파일/GitHub Pages)로 열어 한 손으로 톡톡 굴려 보며 검수합니다.
