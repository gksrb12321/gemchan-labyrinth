# 젬쨩의 미궁도시 · Stage 10 구현 설계서

**출발점**　`codex/stage9-refined-ui`의 `775a9892587d78ed588680dcc4e6e00f591c2fdc`

**대상**　세이브 v10 · 규칙 `P1` · 노드 지도 v3 · B1F~B10F 및 EX

**문서 상태**　구현 전 명세. 아래 수치는 첫 구현에 넣을 값이다. 제9절의 승률과 라운드 수는 출시 판정 목표이며 측정 결과가 아니다.

> 플레이어가 매번 내려야 할 결정은 “다음 적 공격 전에 누가 움직일 수 있고, 그 행동으로 누구를 살릴 것인가?”다. 지피쨩이 먼저라면 도발과 방벽을 준비한다. 젬쨩이 먼저라면 자세를 무너뜨리거나 표식을 남긴다. 둘 다 늦으면 직전 적 행동 직후부터 다음 예고에 대응해야 한다.

| 구분 | 개편본에서 확인한 동작 | Stage 10 결정 |
|---|---|---|
| 영속 상태 | `state.hp/mp/lv/exp/equipped`가 루트에 있음 | 고정 순서 `party[0..1]`, 공유 소지품과 개인 장착 참조 |
| 행동 | 한 명이 기본 2 AP 사용 후 적 턴 | 두 명이 **각 2 AP**, 적 주체 1개와 함께 SPD 순으로 라운드당 한 차례씩 |
| 장비 | 장착 4칸, 공방은 소유 장비 5개씩 페이지 표시 | 인당 장착 5칸, 공방의 목록 페이지는 별도 유지 |
| 전장 | `waves.damageTarget`이 전위 생존 중 공격을 가로챔 | 기존 우선순위 유지. 적의 아군 선택과 아군의 공격 대상 결정을 분리 |
| 탐험 | 좌표·양방향 통로·재방문, `modal.openRoom` 인라인 카드 | 선택한 경로만 전진하는 유향 비순환 그래프, 노드마다 2~3개 선택지 |
| 화면 | 34px 대사창, 예측 바, 2×2 스킬, 전투 중 내비게이션 숨김 | 같은 화면에서 순서와 두 사람의 생존 정보 표시. 행동자만 스킬 교체 |

**읽는 순서**　[저장과 이전](#save) · [능력치와 장비](#stats) · [라운드](#round) · [스킬](#skills) · [피해와 적](#combat) · [지도](#map) · [이벤트](#event) · [화면](#ui) · [밸런스 검증](#balance) · [구현 순서와 합격 사례](#tests)

공통 표기에서 `R(x)=floor(x+0.5)`, `C(lo,hi,x)=min(hi,max(lo,x))`다. 모든 수치는 단위가 적힌 정수로 저장한다. 확률과 배율의 내부 단위는 bp로 10,000이 100%다. 수식에 명시한 지점에서만 반올림한다. 예를 들어 `×1.35`는 `×13500/10000`이다. 실수 오차를 막기 위해 정수 분자·분모를 유지하며 안전 정수 범위를 넘는 중간 곱은 정수 연산으로 계산한다.

<a id="save"></a>
## 1. 파티와 저장 계약

### 1.1. 저장 경계

`src/engine/state.js`와 `save.js`의 단일 인물 필드를 아래처럼 분리한다. 타입 표기는 저장 JSON의 계약이다. `Nat`는 0 이상의 안전 정수, `Pos`는 1 이상의 안전 정수, `U32`는 0~4,294,967,295의 정수다. `V9.*`는 기준 커밋에서 정규화된 기존 값의 형태를 의미한다. 저장 데이터에 함수, 카탈로그 객체, DOM, 번역된 이름을 식별자로 넣지 않는다.

```ts
type Hero = "gemchan" | "gptchan"
type Actor = Hero | "enemy"
type Floor = "B1F" | "B2F" | "B3F" | "B4F" | "B5F" | "B6F" | "B7F" | "B8F" | "B9F" | "B10F" | "EX"
type UID = string
type Slot = "weapon" | "armor" | "acc1" | "acc2" | "core"
type Worn = Record<Slot, UID | null>
type Deck = [string, string, string, string]
type Mastery = { xp: Nat, branch: "A" | "B" | null, credit?: Nat }
type Member<H extends Hero> = {
  id: H, lv: Pos, exp: Nat, hp: Nat, mp: Nat, life: "up" | "down",
  equipped: Worn, unlockedSkills: string[], equippedSkills: Deck,
  skillMastery: Record<string, Mastery>, carryShield: Nat, carryCalcGauge: Nat
}
type Pair = [Member<"gemchan">, Member<"gptchan">]
type Loadout = { equipped: Worn, equippedSkills: Deck }
type Preset = { name: string, members: { gemchan: Loadout, gptchan: Loadout } }
type Save10 = Shared9 & {
  saveVersion: 10, rulesRevision: "P1", revision: Nat, uidSeq: Nat,
  party: Pair, inventoryGear: Gear10[], presets: (Preset | null)[],
  quarantine: {source:string, reason:string, raw:unknown}[],
  runSeq: Nat, run: Run | null, expedition: V9.Expedition | null,
  inDungeon: boolean, currentFloor: Floor, codex: Codex10,
  migratedFrom: null | { version: Pos, returnedFrom: Floor | null }
}
type Gear10 = V9.Gear  // 새 부위는 장비 DB의 slot으로 결정
type SurveyFlag = "entered"|"half"|"deep"|"lever"|"spring"|"events"|"finds"|"elite"|"chest"|"boss"
type ByFloor<T> = Partial<Record<Floor,T>>
type Codex10 = V9.Codex & {
  nodeBest: ByFloor<{visited:Nat,total:Pos}>,
  nodeTotals: ByFloor<{runs:Nat,nodes:Nat}>,
  nodeTasks: ByFloor<{flags:Record<SurveyFlag,boolean>,events:string[],finds:string[]}>
}
```

| 소유자 | 필드와 규칙 |
|---|---|
| 개인 | 위 `Member` 전체. 채워진 `equipped`에는 `inventoryGear`의 UID만 저장한다. HP 0과 `down`은 동치다. 영구 전열은 지피쨩, 후열은 젬쨩이다. 배열 순서는 화면 정렬과 무관하다. |
| 공유 `Shared9` | 기준 `createInitialState`의 경제·진행 필드. `gold, shards, catalysts, stones, metal, materials, materialPity`, 모든 소모품·교환권·도시 투자·할인 잔액·숙련도, 각인 가방·수식어·미감정 유물, 책·추적·제본, 제조법, 층 클리어·엔딩·EX, 연승, 예약과 출정 축복, `activeContracts, carryEnemyShield, seedMode, stepFeed`를 한 벌 유지한다. `Save10`에서 재정의한 키, `Member`로 옮긴 키, `floorStates` 및 화면 선택값은 제외한다. |
| 일시 상태 | `view, tab, selected*, inspectTab, *SubView, *Filter, sortieFloorId, sortieContracts` 등 UI 선택값은 별도 `UiState`. 기존 `inventoryLists` 설정은 사용자 설정으로 보존한다. `combatUi.inspect/previewId/openPanel`, 영창 확인 토큰은 저장하지 않는다. |
| 출정 | `inDungeon === (run !== null) === (expedition !== null)`. 현재 층은 출정 중 `run.graph.floorId`와 일치한다. `expedition`은 금고 기준액, 유물 보호, 소음·추격자 기록을 담당한다. `run`은 지도·선택·전투 체크포인트를 담당한다. |
| 전투 | HP·MP의 유일한 원본은 `party`다. 별도 `player` 복사본에 쓰지 않는다. 전투 상태는 `run.battle`에 저장하는 제3절의 JSON 값이다. 모의전은 저장본을 복제한 별도 세션에서만 돌린다. |

두 사람은 같은 경험치 곡선을 쓴다. 적 하나의 XP를 분할하지 않고 두 명에게 각각 한 번씩 준다. 전투불능자도 받는다. 반복해서 `exp >= 50×lv`이면 해당 비용을 차감하고 `lv += 1` 한다. 생존자는 레벨당 제2절의 기본 HP·MP 성장분만 회복한다. 전투불능자는 레벨이 올라도 HP 0이다. 골드·파편·소재·토벌 수·드롭·전투 후크는 전투당 한 번이다. UI의 대표 레벨과 기존 드롭 레벨 인자는 `min(gem.lv,gpt.lv)`다.

### 1.2. 새 게임과 v9 → v10 이전

로컬 키는 `gemchan_labyrinth_save_v10`이다. 백업은 기존 `UTF-8 JSON → Base64`와 생 JSON 입력을 모두 읽는다. 신규 게임은 기존 공유 초기값과 젬쨩의 `g1/staff_novice`, `g2/robe_academy`, `e1,e2`를 유지한다. 지피쨩 장비는 아래 4단계로 만든다. 신규 `revision=runSeq=0, migratedFrom=null, quarantine=[]`이다.

1. **입력과 백업.** v10 키가 있으면 먼저 읽는다. 없으면 v9, 이어서 기존 `LEGACY_SAVE_KEYS` 순서로 읽는다. 손상된 최신 저장을 빈 게임으로 덮지 않는다. 구조·버전 오류는 `invalid_save`, 11 이상은 `future_version`으로 원문 보존 후 복구 화면을 보여 준다. 코드 가져오기는 현재 저장 백업과 미리보기 확인 뒤에만 교체한다.
2. **구버전 정규화.** v1~9는 `775a989`의 `migrateSaveState`를 `normalizeThroughV9`로 고정해 복제본에 한 번 적용한다. 이 경로는 v9 기본 상태, 4슬롯, `R1` 판정과 원래 56개 스킬·103개 장비 DB를 쓴다. v9/R1 장비의 품질, 개체 레벨, 강화, 균열, 잠금, 소켓, 각인 UID·진행도, 수식어, 장비 각인문, 무상 재단조권을 보존한다. 구버전 보정권을 재지급하지 않는다. `town.js`에서 검사하는 Stage 9 팩의 `meta.targetSaveVersion=9`는 원본 팩의 버전이다. 새 저장 버전 검사와 분리한다.
3. **젬쨩.** 정규화된 `lv,exp,hp,mp,unlockedSkills,equippedSkills,skillMastery,carryShield,carryCalcGauge`를 복사한다. `weapon/armor/acc1/acc2` UID를 그대로 옮기고 `core=null`을 추가한다. 기존 해금 목록에 기본 4종을 합집합으로 추가한다. 장착 스킬은 순서대로 유효한 고유 ID를 최대 4개 보존하고 빈자리를 `bolt,shield,blade,burst` 순으로 채운다. 스킬북·숙련 분기와 `credit`을 유지한다. HP·MP는 재계산한 최대치로 상한만 자른다.
4. **지피쨩.** 젬쨩의 정규화된 레벨과 잔여 XP로 합류한다. `gp_bash,gp_wall,gp_call,gp_finish` 순서로 4개 해금·장착, 숙련 `{}`, 이월값 0, 최대 HP·MP로 시작한다. `gp_training_ram`과 `gp_training_plate` 각 1개를 `createGear` 기본 옵션으로 생성해 무기·방어구에 장착한다. 나머지 3칸은 비운다. 모든 장비·각인·유물 UID에서 끝 숫자의 최댓값과 `uidSeq`, 20 중 최댓값을 카운터로 잡고 `nextUid(state,'g')`를 두 번 쓴다. 기존 UID는 재발급하지 않는다.
5. **참조 검증.** 실물 인스턴스 UID가 중복되면 `duplicate_uid`로 이전 중단 후 원본 보존. 중복 **장착 참조**는 젬쨩 → 지피쨩, `weapon → armor → acc1 → acc2 → core` 순서에서 첫 유효 참조만 남긴다. 유실·부위 오류·착용 레벨 부족은 해당 칸만 비우고 경고한다. 알 수 없는 물품은 삭제하지 않고 격리 목록에 원문을 남긴다. 기존 프리셋은 이름·순서를 유지해 `members.gemchan`으로 옮기고 지피쨩의 초기 세팅을 깊은 복사한다. 비어 있던 프리셋은 계속 `null`이다.
6. **진행과 지도.** 기존 층 해금, 도감 최고 기록 원분수·조사 증거·수령 키·소재 보장 횟수는 보존한다. 옛 좌표를 새 노드로 추측하지 않는다. 출정 중이면 마지막 유효 탐사 기록을 먼저 병합하고 **이전 시 1회 무손실 귀환**한다. 보유 잔액과 유물은 유지하고 위험 표시만 지운다. 미확정 보상, 전투 승리, 클리어, XP, 미해결 상자 보상은 만들지 않는다. `activeContracts=[]`, `runBlessing=extraBlessing=null`, 사용 중이던 이월 효과와 적 보호막, 연승, 소음 및 추격 플래그를 해제한다. 도시의 미사용 예약은 보존한다. `run=expedition=null, inDungeon=false`, `migratedFrom.returnedFrom`에 해당 층을 기록한다. 도시 저장은 `returnedFrom=null`이다. v9의 HP 0은 도시에서 젬쨩 HP 1로 복구한다.
7. **커밋.** 새 허용 목록으로 구성한 객체를 검사하고 임시 키 `gemchan_labyrinth_save_v10.tmp`에 기록·재파싱·검증한 뒤 정식 키를 갱신한다. 정식 키 재검증 후 임시 키만 삭제한다. 실패 시 원본·이전 정식 키 유지, 메모리 백업과 내보내기 제공. v9 키는 자동 삭제하지 않는다. v10/P1은 v10 검증만 수행해 동료, 보상, 재단조권, 장비 재생성을 막는다. `migrate(migrate(x))`의 게임 상태와 UID 카운터는 한 번 이전한 결과와 같다.

**이전 예시**　다른 UID의 숫자 부분이 모두 20 이하고 `uidSeq=20`인 도시 저장에서 아래 값이 나온다. 생략한 공유 필드는 입력과 같다.

```json
{
  "before": {"saveVersion":9,"rulesRevision":"R1","lv":7,"exp":91,"hp":41,"mp":23,"uidSeq":20,"equipped":{"weapon":"g1","armor":"g2","acc1":null,"acc2":null}},
  "after": {
    "saveVersion":10,"rulesRevision":"P1","uidSeq":22,
    "party":[
      {"id":"gemchan","lv":7,"exp":91,"hp":41,"mp":23,"life":"up","equipped":{"weapon":"g1","armor":"g2","acc1":null,"acc2":null,"core":null}},
      {"id":"gptchan","lv":7,"exp":91,"hp":170,"mp":54,"life":"up","equipped":{"weapon":"g21","armor":"g22","acc1":null,"acc2":null,"core":null}}
    ]
  }
}
```

<a id="stats"></a>
## 2. 캐릭터와 개별 장비

### 2.1. 기본 능력치

각 칸은 `Lv.1 기본값 / 레벨당 증가량`이다. `base = start + (lv-1)×growth`에 해당 멤버의 장비·각인·효과만 더한다. 기존 `stats.js`의 레벨·품질·강화 일괄 반올림과 수식어 중첩 규칙을 유지한다.

| 인물 | HP | MP | 출력 ATK | 연산 능력 CALC | 민첩 AGI | 내구 DEF | AP | 역할 |
|---|---:|---:|---:|---:|---:|---:|---:|---|
| 젬쨩 | 80 / 7 | 50 / 4 | 18 / 2 | 20 / 2 | 12 / 1 | 8 / 1 | 2 | 표식, 결계 파쇄, 연산 폭발, 혈액 영창 |
| 지피쨩 | 108 / 9 | 36 / 3 | 16 / 2 | 10 / 1 | 9 / 1 | 14 / 2 | 2 | 전열, 도발, 방벽, 자세 압박, 연계 마무리 |

지피쨩의 `gp_training_ram`은 일반 무기 ATK +4, `gp_training_plate`는 일반 방어구 HP +8, DEF +4다. 둘 다 소켓 0, 요구 Lv.1, 초기 품질 100, 거래·분해·합성 재료·드롭 불가, 교체 가능이다. Lv.1 장착 후 젬쨩은 **80/55/22/20/12/12**, 지피쨩은 **116/36/20/10/9/18**이다. 순서는 표와 같다. `CALC`는 능력치이며 전투 자원 `gauge`와 별개다.

### 2.2. 소유권과 다섯 번째 슬롯

| 장착 키 | DB `slot` | 적용 |
|---|---|---|
| `weapon` | `weapon` | 무기 1개 |
| `armor` | `armor` | 방어구 1개 |
| `acc1`, `acc2` | `acc` | 장신구 2개. 서로 다른 UID 필요 |
| `core` | `core` | 전술 코어 1개. 인물 구분 없이 장착 |

- 첫 코어 3종은 `core_quick`(민첩 +3), `core_guard`(내구 +4), `core_flux`(최대 MP +8)이다. 고급, 요구 Lv.1, 소켓 0, 강화·확장·변이·수식어·분해 불가. 공방 전용 제작으로 각각 금속 2와 파편 30을 소모하고 새 UID 하나를 만든다. 기존 감정 확률표와 부위 지정권 3종은 유지한다.
- `ownerOf(uid) → {hero,slot} | null`은 현재 10칸에서 계산한다. 착용 중인 장비도 `inventoryGear`에 실물 1개만 존재한다. `equip(hero,slot,uid)`는 다른 칸에 장착 중이면 `already_worn`을 반환한다. 도시에서만 `transfer(from,to,uid,expectedRevision)`로 두 칸을 원자적으로 교환한다. 역방향 부위·레벨 검증에도 실패하면 전체 취소한다. 프리셋은 최종 10칸을 한 번에 검증한 후 적용한다.
- 스탯 조회·패시브·저주·치명·회피·각인 진행은 착용자만 대상으로 한다. 각인 UID는 장비 소켓 한 곳 또는 가방 한 곳에만 있다. 직접 피격 및 적중 후크는 실제 수신자와 공격자의 장비에서만 발생한다. 금기 한도는 **파티 전체 2개**로 고정한다. 분해·가공은 두 사람의 장착과 모든 프리셋 참조를 검사한다.
- 장착 변경은 도시 또는 해결된 노드에서만 허용한다. HP·MP 상한이 낮아지면 잘라내고 높아져도 채워 주지 않는다. 전투불능 HP는 0을 유지한다. `getEffectiveStats(state,data,hero)`와 `getDetailedStatsBreakdown(state,data,hero)`에서 `hero`는 필수다. 전역 선택 캐릭터를 계산의 기본값으로 쓰지 않는다.

<a id="round"></a>
## 3. AGI, SPD와 라운드 상태 기계

**라운드**는 세 주체의 고정 순서표 한 바퀴, **차례**는 주체 하나의 슬롯, **시전**은 차례 안에서 지불한 행동 1회다. **예고**는 다음 적 슬롯에서 실행할 행동 1개다. 전위 소환체·코어·군집·후열 쌍둥이는 적 슬롯에 묶인 기존 웨이브 기믹이며 독립 턴을 얻지 않는다.

### 3.1. 확정 수식과 정렬

```text
A         = max(0, floor(기본 AGI + 성장 + 장비 + 각인 + 임시 AGI))
dodgeBP   = C(0, 4500, 50×A + 장비·각인 회피 보너스bp + 상태 보너스bp - 명중 보정bp)
SPD       = C(1, 300, 20 + floor(3×A/2) + flatSPD + haste - slow + intentSPD)
critBP    = C(0, 9500, 500 + 50×CALC + 개인 치명 보너스bp)
```

- AGI 1마다 회피 +0.5%p, SPD는 +1, +2가 교대로 오른다. AGI 0/9/12/13/20/90의 `(SPD,회피)`는 각각 `(20,0%), (33,4.5%), (38,6%), (39,6.5%), (50,10%), (155,45%)`다. 기존 75% 회피 상한은 파티전에서 45%로 낮춘다. B5F 회피 배율도 상한 적용 전에 반영한다. 회피 불가는 마지막에 0으로 덮는다.
- 적은 제5절의 AGI로 SPD만 계산한다. 적 회피는 원래 패시브·웨이브 값에만 의존한다. `flatSPD`는 명시된 고정 보정의 합, 가속 `haste=10`과 감속 `slow=12`는 각각 1회분만 적용한다. 둘이 겹치면 −2다. `intentSPD`는 적만 사용하며 `intent.speedMod`에 첫 예고·진입 태세 보정을 더한다. 미지정 값은 0이다.
- 라운드 시작 시 예약한 속도 효과를 적용하고 스냅숏을 뜬다. **SPD 내림차순 → AGI 내림차순 → 지피쨩, 젬쨩, 적** 순으로 정렬한다. 마지막 순위는 고정 정수 0,1,2다. 난수와 배열 순서에 의존하지 않는다. 도중 발생한 속도 변화는 다음 라운드에만 적용하고 회피·피해 판정은 현재 능력치를 사용한다. 추가 AP로 순서표를 수정할 수 없다.
- 전투 시작 예고는 `intentSPD`에 추가로 −8을 적용한다. 첫 예고부터 적이 선행할 수 있으므로 출전 카드에서 순서를 보여 준다. 제어로 적 차례가 취소되어도 그 슬롯은 소모된다.

### 3.2. 전투 저장과 읽기 모델

```ts
type Phase = "roundStart" | "slotStart" | "awaitInput" | "enemyAct" | "slotEnd" | "roundEnd" | "settled"
type Entry = {
  id: Actor, agi: Nat, spd: Pos, index: Nat,
  status: "waiting" | "acting" | "done" | "skipped" | "down",
  reason: null | "stun" | "break" | "ko" | "revived" | "resolved"
}
type Status = {
  poison: Nat, burn: Nat, chill: Nat, stun: 0|1, stunImmuneThrough: Nat,
  silence: 0|1, disrupted: 0|1, nextSlow: boolean, nextHaste: boolean
}
type Unit = {
  ap: Nat, shield: Nat, gauge: Nat, threat: Nat, fx: Status,
  focusGuard: boolean, chantUsed: boolean, charmUsed: boolean,
  readyAt: Record<string,Pos>, refundCount: Nat, castCount: Nat,
  freeCount: Nat, itemUsed: boolean, commandCount: Nat,
  lastSkill: string|null, heldFor: Pos|null, eligibleRound: Pos,
  legacy: PersonalEffects9
}
type Intent = {
  seq: Pos, source: "pattern"|"reaction"|"punish", moveId: string,
  answer: "magic"|"physical"|"defense"|"burst", target: "threat"|"all"|"self",
  speedMod: number, heavy: boolean, answeredBy: Hero|null, cancelled: boolean,
  tauntBy: Hero|null, heldBy: Hero[], snapshot: ResolvedMove
}
type Battle = {
  id: string, round: Pos, phase: Phase, order: Entry[], cursor: Nat,
  actor: Actor|null, actionSeq: Nat, unit: Record<Hero,Unit>,
  enemy: Enemy10, intent: Intent, posture: Nat, threshold: Pos, pressure: Nat,
  resistSeq: Pos|null, exposedSeq: Pos|null, rescueUsed: boolean,
  mark: null|{kind:"arcane"|"breach",throughRound:Pos}, teamHoldSeq: Pos|null,
  heldFieldRound: Pos|null,
  randomIndex: Record<string,Nat>, after: Continuation, legacy: EncounterEffects9,
  outcome: null|"win"|"loss"|"flee"
}
```

`Enemy10`은 `mobId, tier, hp, maxHp, def, agi, shield, gauge, patternCursor, reactionReady, fx, wave`와 원본 적의 패시브 단계·카운터다. `ResolvedMove`는 `dataLoader`가 합친 원본 패턴 또는 반응 행의 값과 제5절의 보정을 담는다. `moveId`는 `mobId/pattern/i`, `mobId/reaction/i` 또는 `mobId/punish`다. 선택한 행·대응 종류는 고정하고 독·연산·방벽 등 가변량은 미리보기와 실행에서 다시 평가한다.

`PersonalEffects9`에는 개인별 무료 포션, 다음 시전 할인·강화, 동결된 스킬, 각인·소모품·연계·숙련 상태를, `EncounterEffects9`에는 계약, 필드·추격자·웨이브의 공유 카운터, 반응 이력과 전투 보상 단서를 넣는다. 기준 `createCombatSession`의 잔여 가변 필드를 이 두 집합에 하나씩 배정한다. 적 웨이브 수치는 `enemy.wave`가 단일 원본이다. 기존 `combat.turn`을 읽는 필드·턴 제한은 `round`, 개인 할인·연계는 해당 인물의 차례, 예고 관련 판정은 `intent.seq`를 사용한다. `onWin` 함수는 `after`로 대체한다.

**표시 예시**　2라운드, 젬쨩이 완료했고 지피쨩이 행동 중이다. 이번 라운드에 부여한 감속으로 적의 다음 라운드 예상 SPD가 29로 내려간다. `nextSpd`는 UI에만 계산한다.

```json
{
  "round":2,"cursor":1,"actor":"gptchan","phase":"awaitInput",
  "order":[
    {"id":"gemchan","agi":16,"spd":44,"index":0,"status":"done","reason":null},
    {"id":"gptchan","agi":14,"spd":41,"index":1,"status":"acting","reason":null},
    {"id":"enemy","agi":14,"spd":41,"index":2,"status":"waiting","reason":null}
  ],
  "nextSpd":{"gemchan":44,"gptchan":41,"enemy":29}
}
```

예시에서 지피쨩과 적의 SPD·AGI가 같으므로 지피쨩이 먼저다. 다음 예고 역시 속도 보정 0으로 가정했다. UI에는 `waiting=대기, acting=행동 중, done=완료, skipped=행동 취소, down=전투불능`을 출력한다. 취소 사유를 텍스트로 병기한다. `cursor`는 0부터 시작하며 종료 후 3이다. 입력 가능한 상태는 `awaitInput`이면서 `actor`가 해당 생존 인물인 경우뿐이다.

### 3.3. 진행 순서

| 단계 | 한 번만 수행할 일 | 다음 |
|---|---|---|
| 전투 진입 | `round=1, actionSeq=0`. 개인 이월 방벽과 젬쨩 이월 연산을 소비한다. 축복은 전투당 한 번만 차감하며 방벽은 생존자 각각, 연산·집중은 젬쨩에게만 준다. 초기 위협은 젬쨩 10, 지피쨩 30. 첫 예고 `seq=1`을 선택한다. | `roundStart` |
| `roundStart` | 속도 스냅숏과 3칸 순서 생성 후 `nextSlow/nextHaste`를 소모한다. 기절자도 슬롯을 가진다. 전투불능자는 `down`이다. `cursor=0`으로 둔다. | `slotStart` |
| `slotStart` | 사망·이번 라운드 부활자는 건너뛴다. 기절은 1회 소모 후 `skipped`. 생존 인물은 AP 2와 기존 예약 보너스 최대 1을 받고 환급·시전 수를 초기화한다. 2라운드부터 자기 차례 시작에 MP +5. | 영웅 `awaitInput`, 적 `enemyAct`, 건너뛰면 `slotEnd` |
| `awaitInput` | `cast / item / rescue / hold / end / flee` 중 하나를 검증 후 원자적으로 처리한다. 시전·반격·강제 후크까지 마치고 승패를 판정한다. | AP가 남으면 반복. 0이면 무료 소모품 가능 여부와 무관하게 `slotEnd` |
| `enemyAct` | 취소된 예고면 `skipped/break`, 아니면 대상 확정 후 적 행동과 연결된 웨이브를 1회 처리한다. 이전 예고 효과를 만료시키고 승패 확인 후 **즉시 다음 예고**를 만든다. | `slotEnd` |
| `slotEnd` | 남은 AP 소멸. 행동자에 한해 개인 차례 종료 효과 처리. `acting`만 `done`으로 바꾸고 `actor=null, cursor+=1`. | 3 미만이면 `slotStart`, 아니면 `roundEnd` |
| `roundEnd` | 필드 → 양측 지속 피해 동시 정산 → 승패 → 잔여 효과 만료·위협 감쇠. 30라운드 종료까지 미결이면 패배한다. | `round+=1` 후 `roundStart` |
| `settled` | `battle.id`당 승패 정산 1회. 중단된 선택의 후속 처리까지 한 트랜잭션으로 저장한다. | `run`의 다음 단계 |

초기 `eligibleRound=1`, `readyAt`에 없는 기술은 첫 라운드부터 사용 가능하다. 별도 지정이 없는 수치·배열·불리언·선택값의 기본은 0, 빈 배열, false, null이다. `slotStart` 전에 `actor`를 배정하고 한 칸만 `acting`으로 표시한다. 자동 처리는 다음 입력 또는 종결까지 반복한다. 입력 도중 페이지를 닫으면 마지막으로 커밋된 경계로 복원한다. 입력 직후 자동 진행을 포함한 결과를 저장하므로 재개할 때 AP·MP·축복을 두 번 지급하지 않는다.

### 3.4. 기절, 빈사, 전투 종료

| 상태 | 판정 | 처리와 해제 |
|---|---|---|
| 빈사 | `0 < hp×100 ≤ 15×maxHp` | 경고만 표시한다. 행동과 표적 지정은 가능하다. |
| 기절 | `hp>0 && fx.stun=1` | 다음 미소모 차례 1개를 건너뛴다. MP·AP·보류를 주지 않는다. 표적이 될 수 있다. 해독제로 해제 가능하다. |
| 전투불능 | 피해 후 생존 후크까지 끝나고 HP 0 | `down`, 개인 AP·방벽·연산·위협·나쁜 상태·도발·예약을 0으로 초기화한다. 이미 사용한 부적·영창·구조 기록과 재사용 제한은 유지한다. 기존 순서 칸은 `down/ko`로 바꾼다. 일반 회복과 적 표적에서 제외한다. |
| 전원 전투불능 | 같은 피해 묶음 처리 후 생존자 0 | 즉시 패배. 두 사람이 기절했지만 HP가 남아 있다면 자동으로 차례를 넘겨 진행한다. |

1. 직접 공격의 각 타격, 반격, 자해, 필드, 지속 피해 묶음이 끝날 때 `charm_phase` 착용자만 전투당 1회 HP 1과 방벽 +25를 먼저 적용한다. 이미 `down`인 대상에게 다시 발동하지 않는다. 동시 광역 피해와 라운드 말 지속 피해는 대상 전원의 적용량을 먼저 확정한다. 부적과 필수 후크 정산 후 **전멸 → 적 최종 사망 → 다음 단계** 순이다. 동시 전멸은 패배다. 적의 마지막 HP를 깎은 뒤 남은 일반 예고는 실행하지 않는다.
2. **응급 구조**는 생존자 차례에 2 AP와 공유 회복 포션 1개를 지불한다. 전투당 파티 1회, 쓰러진 동료만 대상으로 한다. `hp=ceil(0.25×maxHp), life=up, eligibleRound=round+1`, MP는 보존한다. 부활 즉시 다시 공격 대상이 된다. 현 라운드의 기존 슬롯은 `skipped/revived`로 남고 AP가 재지급되지 않는다. 포션 부족 시 비용과 기회를 모두 보존한다.
3. 1인 생존 승리는 승리로 처리한다. 생존자는 MP +8, 쓰러진 인물은 HP 0인 채 다음 노드까지 동행한다. 회복샘 구조, 다음 전투의 응급 구조, 도시 귀환으로 회복할 수 있다. 혼자 출정 중일 때도 필수 선택지 하나 이상은 실행 가능해야 한다. 자발 귀환 시 쓰러진 인물은 HP 1로 안정시키고 여관 휴식은 원래 가격 한 번으로 둘 모두 완전 회복한다.
4. 전멸과 30라운드 시간 초과는 `settleDefeat`를 한 번 호출한다. B1F 첫 격파 전은 손실 면제다. 이후 미사용 원정 수입의 골드와 파편을 각각 `floor(0.30×max(0,잔액-safe잔액))` 잃고, 보호되지 않은 최신 위험 유물 1개를 잃는다. 장비·영구 진행은 그대로 둔다. 전원 `max(1,ceil(maxHp×0.25))` HP, `ceil(maxMp×0.25)` MP로 귀환하고 출정 상태·연승을 정리한다. 지급된 승리 보상은 없다.
5. `flee`는 영웅 차례에서만 가능하다. 기존 도주 금지 저주와 이벤트의 도주 제한을 먼저 검사한다. 허용된 도주는 확정 귀환, 이번 전투·미개봉 상자 보상 0, 이미 쓴 비용·권은 복원하지 않는다. 위험 재화는 패배 손실의 절반인 15%씩 잃고 유물 손실은 없다. B1F 면제는 동일하다. 후퇴 이동이 없는 지도의 규칙으로 종전 입구 이동을 대체한다. 모의전은 입장료 외 모든 전투 결과를 폐기한다.

<a id="skills"></a>
## 4. 고유 스킬과 협동

### 4.1. 스킬 계약

```ts
type Signature = {
  id: string, owner: Hero, kind: "magic"|"physical"|"defense"|"utility",
  target: "enemy"|"self"|"ally", ap: 1|2, mp: Nat, cd: Nat,
  effectId: string, extraPoise: Nat, calcGain: Nat, canOverclock: boolean
}
```

`effectId`는 아래 ID와 같다. JSON 식 문자열을 평가하지 않고 허용 목록에 등록된 효과만 실행한다. `cd=N>0`이면 성공 시 `readyAt[id]=round+1+N`으로 둔다. `cd=0`은 같은 차례에 다시 쓸 수 있다. 잠긴 경우 `round < readyAt[id]`에서 거절한다. 실패·미리보기·영창 재확인은 비용과 재사용 대기를 발생시키지 않는다. 표의 AP는 할인 전 값, 피해는 방어·치명타 적용 전 값이다. `T=시전자 ATK, D=시전자 DEF, G=지불 직전 gauge`다.

#### 젬쨩 · 후열 제어와 연산

기존 4개 ID를 유지해 **기본기 효과를 확장**한다. 표는 숙련 Lv.1 기준이다. `resolveSkill`을 먼저 호출해 표의 기존 계수·비용·연산 획득량에 숙련 보너스를 한 번만 반영한다. 나머지 52개 스킬도 젬쨩의 서고·스킬북·교체 대상에 남긴다.

| ID / 이름 | 종류 · 대상 | AP / MP / CD | 피해·방어 산식 | 자원과 추가 효과 |
|---|---|---:|---|---|
| `bolt` 마력탄 | 마법 · 적 | 1 / 4 / 0 | `1.00T` | 연산 +20. 적중 시 **비전 표식**. 오버클럭 가능 |
| `shield` 위상 결계 | 방어 · 생존 아군 1명 | 1 / 6 / 0 | 방벽 `R(0.9T+1.5D)` | 연산 +12. 대상에게 집중 보호 1회. 자기 자신 선택 가능 |
| `blade` 마력 칼날 | 물리 · 적 | 1 / 5 / 0 | `1.05T` | 연산 +15. 적중 시 추가 자세 +8. 적 방벽을 이번 시전으로 깨면 다음 라운드 감속. 치명 AP 환급은 개인 상한 적용 |
| `burst` 아케인 버스트 | 마법 · 적 | 2 / 14 / 0 | `2.10T×(1+0.5G/100)` | 연산 +15. 오버클럭 시 고유 ×1.25. **균열 표식** 소비 시 이번 시전 적 DEF 35% 무시, 자세 +12 |

#### 지피쨩 · 전열 통제와 마무리

지피쨩은 아래 전용 4개만 사용하며 순서를 바꿀 수 있다. `gauge=0` 고정, 혈액 영창·연산 회복·집중 끊김을 적용하지 않는다. 지피쨩의 전용기는 초기 출시 시 숙련 보너스가 없다. 장비와 각인의 공통 공격·방어·속도 효과는 받는다. 연산 전용 옵션은 착용 비교에 ‘미적용’으로 표시한다.

| ID / 이름 | 종류 · 대상 | AP / MP / CD | 피해·방어 산식 | 자원과 추가 효과 |
|---|---|---:|---|---|
| `gp_bash` 방패 밀치기 | 물리 · 적 | 1 / 0 / 0 | `0.75T+0.50D` | 적중 시 자세 +7, MP +3. 비전 표식이 있으면 소비하고 자세 +10 및 다음 라운드 감속. 적중 후 균열 표식 부여 |
| `gp_wall` 교차 방벽 | 방어 · 생존 아군 1명 | 1 / 6 / 1 | 방벽 `R(0.50T+1.40D)` | 다른 아군을 보호하면 자신도 산출량의 40%를 반올림해 얻는다. 자기 자신 선택 시 부가분 없음 |
| `gp_call` 정면 도발 | 방어 · 자신 | 1 / 4 / 1 | 방벽 `R(0.80D)` | 개인 위협 +60. 아직 취소되지 않은 단일 예고를 자신에게 고정하고 해당 예고의 직접 피해 ×0.75. 광역·자기 강화 예고에는 사용 불가 |
| `gp_finish` 공명 일격 | 물리 · 적 | 2 / 10 / 1 | `1.80T+0.75D` | 적중 시 자세 +10. 비전 표식을 소비하면 위력 ×1.40, 젬쨩 연산 +15. 붕괴 노출과 곱연산 |

**표식과 연계.** 표식은 적 주체당 하나다. 부여 시 `throughRound=round+1`, 해당 라운드 종료까지 유효하다. 적중 판정이 확정되면 기존 표식 보너스 계산 → 기존 표식 소모 → 새 표식 부여 순이다. `bolt`는 균열을 덮어쓴다. `gp_bash`는 비전을 소모하면서 균열로 교체할 수 있다. 적 방벽 또는 전위에 1 이상 흡수돼도 적중이다. 전부 회피·반사되면 표식과 자세를 건드리지 않는다. 증원 교체 시 표식은 지운다. 기존 `elements.js`의 12연계는 개인의 직전 스킬만 보며, 파티원 사이에는 이 표식만 공유한다. 표식 보너스는 시전당 한 번이다.

### 4.2. 연산, 혈액 영창, 공통 행동

- 연산 범위는 0~100이다. `G≥50`이면 젬쨩의 마법에 ×1.20. `G=100`이고 오버클럭 가능하면 이를 ×1.60으로 교체하고 연산을 0으로 초기화한다. 그 시전의 기본 연산 획득은 생략한다. 그 외에는 성공 시 `calcGain`을 더한다. 피격으로 HP를 잃으면 직접 공격 예고당 한 번 −30, 다음 자기 차례의 기본 연산 획득을 절반 내림한다. 집중 보호를 먼저 소모하면 이 두 효과를 막는다. 완전 방어·자해·지속 피해는 집중을 끊지 않는다.
- `bloodChantQuote`는 젬쨩의 유효 HP를 본다. 전투당 1회, 원본 MP 1 이상인 마법·물리 공격의 MP만 0으로 대체한다. `pct=max(12,16-도서관 절감%p)`, `cost=max(12,ceil(maxHp×pct/100))`. 방벽 무시, 지불 후 HP 1 미만이면 거절한다. 지불 후 `hp×100 ≤ maxHp×15`이면 같은 `(battleId,revision,actor,actionSeq,skillId,target,hp,cost)`로 두 번째 입력이 필요하다. 취소·다른 입력·재로드 시 확인 토큰을 폐기한다.
- 영창은 피해 ×1.35, 자세 ×1.30, 기존 속성 연계 수치 ×1.50, 연산 +15를 준다. `min(2.25,연산 배율×영창 피해 배율)`까지만 상한을 적용한다. 버스트 고유 ×1.25는 그 밖에 곱한다. 연계 보완과 반복 반감은 기존 팩 규칙을 따른다. 영창의 +15는 오버클럭 초기화 후에도 준다. 영창 시전은 AP를 환급하지 않는다.
- 일반 시전은 유료 시전당 AP 환급 최대 1, 개인 차례당 총 2, 남은 AP 최대 3이다. 무료 행동은 환급하지 않는다. 무한 반복을 막기 위해 개인 차례당 무료 시전 2회, 아이템 1회, 총 명령 8회까지만 허용하고 한도에 도달하면 자동 종료한다. 토글·상세·취소는 명령 수에 포함하지 않는다.
- 기존 포션은 생존 아군 1명 HP 35, 마력 포션 MP 20, 에테르 MP 38, 해독제는 개인 독·화상·냉기·기절·침묵 해제다. 공유 재고에서 1개 차감한다. 기본 1 AP이고 기존 무료 사용 조건과 나머지 품목의 비용·효과는 유지한다. 회복은 `min(결손량,R(기본량×개인 회복 배율×필드 배율×기근 배율))`, 기근은 0.75이며 구조와 레벨업은 제외한다.
- `hold`는 남은 AP가 1 이상일 때만 가능하다. 남은 AP 전부를 소멸시키고 개인 집중 보호 1회와 해당 층의 보류 효과를 얻는다. 집중 보호는 다음 적 슬롯 종료까지다. 개인 효과는 각자, 공동 필드·웨이브·추격자 대응은 `intent.seq`당 최초 한 번만 적용한다. `end`는 보류 효과가 없다. 그 라운드의 필드 면역은 `heldFieldRound`에 따로 기록해 예고가 교체돼도 지우지 않는다.

<a id="combat"></a>
## 5. 피해, 자세, 적 강화

### 5.1. 위협과 방어 순서

위협은 개인별 `0..999`의 정수다. 직접 피해를 준 시전자에게 `ceil((실제 적 HP 감소+적 방벽 흡수)/4)`, 방벽을 만든 인물에게 `ceil(실제 부여량 합/5)`, 회복을 사용한 인물에게 `ceil(실제 HP 회복/3)`을 더한다. 자기 피해·지속 피해·반사·과잉 피해는 제외한다. 도발의 +60은 별도 가산이다. 라운드 말에 `floor(threat×0.75)`로 감쇠한다.

- 단일 예고 대상은 살아 있는 도발자 → 위협 최댓값 → 동률 시 지피쨩 순이다. 예고가 뜬 뒤에도 위협 변화에 따라 **실시간**으로 재계산하며 실제 실행 직전에 고정한다. 연타는 한 사람을 대상으로 하며 도중 쓰러지면 잔여 타격을 버린다. 대상이 실행 전에 쓰러졌다면 생존자로 재지정하고 도발 감면은 제거한다.
- 광역은 생존자 각각에게 지정된 배율로 준다. 도발 전환과 도발 감면이 없다. 단일 공격의 회피는 예고당 1회, 광역은 대상별 1회 굴린다. 종속 추가타는 원래 표적과 판정을 공유한다. 필드·자해·지속 피해·진짜 피해는 회피하지 않는다.
- 아군 공격에서는 전위·코어가 살아 있는 동안 `waves.damageTarget`의 우선순위를 지킨다. 본체 탭은 HP와 예고를 살펴보는 용도다. 일반 공격으로 전위를 우회할 수 없다. 기존 증원, 군집, 쌍둥이, 코어 전환은 피해 처리 직후, 최종 승리 판정 전에 실행한다.

```text
mitigation(def) = 100 / (100 + 2×max(-40,def))
heroRaw = skillBase × 숙련 외 개인·속성·장비 배율 × 연산영창 × 고유추가 × 표식 × 노출 × 치명
heroHit = max(1, R(heroRaw × mitigation(유효 적 DEF)))
enemyRaw = moveDamage × tierATK × bandATK × EX × 계약 × 패턴 × 광역 × 격노
incoming = max(1, R(enemyRaw × 대응 × 도발 × 받는피해배율 × mitigation(개인 DEF)))
bypass = floor(incoming × 방벽관통bp / 10000)
absorbed = min(개인방벽, incoming-bypass)
hpLoss = min(현재HP, incoming-absorbed)
shieldAfter = 개인방벽 - absorbed
```

1. `moveDamage`는 선택한 패턴의 `dmg`에 독 폭발·연산포·복제·페이즈·웨이브 등 **해당 패턴의 기존 가변 효과만** 평가한 값이다. 이미 대응 감면, EX 및 계약을 적용한 v9 최종 프리뷰에 다시 곱하지 않는다. 무피해·회피·취소는 `incoming=0`이 우선이다. `fury`는 ×1.15, `fortified`는 HP만 ×1.25다. EX 보정은 HP와 공격 각각 `1+0.18×(exDepth-1)`을 한 번만 곱한다.
2. 일반 영웅 치명은 ×1.50이며 개인 장비 보정을 반영한다. 적의 일반 치명 확률은 0, 기존 저주가 부여하는 추가 확률은 유지한다. 방어 무시가 있으면 `DEF=0`, 부분 무시는 무시율을 합산해 100%에서 자르고 `R(DEF×(1-무시율))`을 사용한다. 파티 스킬의 디버프는 반복 적용하지 않는다. 개인 피해 상한 장비는 방어 계산 뒤, 방벽 차감 전에 적용한다.
3. 방벽은 **개인별 합산**, 상한 `floor(0.60×maxHp)`. 적 슬롯의 본 공격과 추가타를 마친 뒤 남은 양의 50%를 내림해 유지한다. 취소된 슬롯에서도 같은 감쇠를 적용한다. 다음 적 슬롯 전에 얻은 새 방벽은 온전히 유지한다. 도발·회피·방벽에 막힌 실제 HP 손실을 기준으로 집중·피격 후크를 실행한다.
4. 기존 `reactions`와 `elements`, 장비·저주 후크는 대응자·대상·`castId`를 인자로 받는다. 연계와 자세는 시전당 1회만 판정한다. `MAX_TRIGGER_DEPTH=5`를 유지하고 `(battleId,actionSeq,hookId,sourceUid,target)` 중복 발화를 막는다. 같은 다단 시전의 정당한 타격 후크에는 `hitIndex`를 추가한다. 실제 전투와 미리보기는 동일한 순서로 실행한다.

### 5.2. 적 수치표

기준은 `dataLoader.loadGameData()`가 패턴을 병합한 후의 개별 몬스터다. 원본 DB는 수정하지 않는다. `f`는 B1F부터 순서대로 1~10, EX는 11이다. `boss`에는 최종 보스를 포함한다. 적 최대 HP는 `R(baseHp×tierHP×bandHP×EX×fortified)`다. 방벽 최대량은 별도이며, 원래 적이 생성하는 방벽은 `R(원량×tierShield)`이다. DEF는 원본을 유지한다.

| 적 구분 | HP | 공격력 `tierATK` | 적 방벽 | v9 기본 자세 → P1 기본 자세 | AGI 가산 | 강화 패턴 주기 K |
|---|---:|---:|---:|---:|---:|---:|
| 일반·난입 | ×1.70 | ×1.45 | ×1.25 | 45 → 70 | 0 | 4 |
| 정예 | ×1.80 | ×1.65 | ×1.35 | 75 → 110 | +2 | 3 |
| 추격자 | ×1.75 | ×1.70 | ×1.35 | 전용치 → `max(110,R(원값×1.4))` | +4 | 3 |
| 수문장 | ×2.00 | ×1.85 | ×1.50 | 100 → 140 | +3 | 3 |
| 최종 보스 | ×1.75 | ×1.95 | ×1.60 | 100 → 160 | +4 | 3 |

| 지역 | `bandHP` | `bandATK` | 추가 자세 | 기본 AGI | 강타 부가 상태 확률 | 격노 시작 라운드 |
|---|---:|---:|---:|---|---:|---:|
| B1~3 | 1.00 | 1.00 | 0 | 10 / 14 / 17 | 35% | 10 |
| B4~6 | 1.00 | 1.08 | 10 | 21 / 24 / 27 | 50% | 11 |
| B7~9 | 0.95 | 1.16 | 20 | 31 / 35 / 39 | 65% | 12 |
| B10 / EX | 0.95 | 1.24 | 30 | 43 / 46 | 75% | 14 |

- 최종 자세 `threshold`는 위 두 열의 합이다. 전용 `mob.poise`가 있는 일반·정예·보스는 `max(표 기본값,R(원값×1.4))`를 기본값으로 쓴다. `AGI=지역 기본+등급 가산`. `spd`는 제3절 단일 수식이다. 추격자가 EX 밀렵꾼일 때 기존 추가 HP ×1.25는 추격자 행으로 대체한다.
- `enrage=1+min(1,0.15×max(0,round-start+1))`. B7F 인페르노는 원래 11라운드부터의 기본 120 고정 공격을 쓰고 이 일반 격노를 생략한다. 기존 웨이브 체력 비율은 보정된 HP에 한 번만 적용한다. 예를 들어 전위 22%를 계산한 후 다시 등급 보정을 곱하지 않는다.
- 변종은 자기 원본 체력·패턴·보상에서 시작한다. 원형의 웨이브를 상속한다. 층에 정예가 없는 B5·6·8·10의 정예 노드는 그 층 일반 원형을 승격한다. 이 경우 `baseHp=R(원본×1.75)`, `moveDamage=원본 가변 피해×1.15`, `DEF=원본+4`로 만든 뒤 정예 행만 적용한다. XP·골드·파편 각 1.5배 반올림, 정예 소재와 드롭 표 사용, 토벌 ID는 원본 1회다. EX 일반 노드는 `ex_rift_stalker`의 HP 65%, 공격 80%, 기본 재화·XP 60%에 일반 행만 적용한다. EX 정예는 원본 정예 행이다.

### 5.3. 다음 적 행동을 읽는 법

**예고 결정 시점**은 전투 진입과 이전 적 슬롯 종료 직후다. `seq`는 1부터 슬롯을 소비할 때마다 1씩 증가한다. 한 예고에 반응 한 종류만 선택한다.

| 우선 | 조건 | 생성 규칙 |
|---|---|---|
| 1 | `pressure=2` | **붕괴 처형**. 원본 패턴 최대 양수 `dmg`의 1.6배를 단일 대상에게 사용한다. 최대값이 없으면 `15+3f`가 기준이다. `answer=defense`, 방벽 관통 50%, `speedMod=-8`. 대응 성공 시 관통 0%. 패턴 커서는 멈춘다. |
| 2 | 재사용 가능한 원래 반응 | `tactics.beginTacticalTurn`의 조건을 마지막 적 슬롯 이후의 기록에 적용한다. 원본 배열의 첫 일치 행을 사용하고 `readySeq=seq+cooldown+1`을 기록한다. 일반 커서는 진행하지 않는다. |
| 3 | 나머지 | `pattern[patternCursor % length]` 선택 후 커서 +1. 최초 커서는 0이다. |

- `low_mp, high_calc`는 생존 중인 젬쨩, `poisoned`는 살아 있는 둘 중 하나, `repeat`는 같은 인물의 같은 공격 2회 연속, `unguarded/turtling`은 직전 두 예고 구간에서 파티 방어 시전 0회/매 구간 1회 이상을 뜻한다. `magic_last/physical_last`는 마지막 적중 공격, `after_break`는 직전 예고 취소, `low_hp`는 적 HP 40% 이하다.
- 강타는 원본 `type=heavy` 또는 원래 `dmg≥35`인 행동이다. `seq % K=0`에 선택한 공격은 **강화 강타**로 승격해 원본 가변 피해 ×1.25, `speedMod=-6`, 관통 최소 25%를 부여한다. 정예 이상은 짝수 번째 강화 강타(`seq % (2K)=0`)를 광역으로 바꾸고 각자 ×0.70을 적용한다. 기존 관통이 더 크면 큰 값만 쓴다. 순수 자기 강화·충전·무피해 행동은 주기 보정 없이 소모한다. 처형은 이 보정에서 제외한다.
- 일반 강타는 `speedMod=-4`, 그 밖의 패턴은 0이다. 강화·처형 속도는 일반 강타와 더하지 않는다. 가변 공격이 강화되더라도 첫 예고에서 확정된 분류·속도·대응 종류는 유지한다. 다음 라운드에 반영될 변화는 순서표에 따로 표시한다.
- 취소하지 못한 유해 공격을 대응 없이 맞을 때마다 `pressure=min(2,pressure+1)`이다. 완전 회피 또는 방벽으로 전부 막은 경우도 예고를 풀지 못했다면 가산한다. 올바른 대응, 자세 취소 또는 처형을 소모하면 0이다. 무피해 자기 강화는 유지한다. 1 이상이면 다음 위험을 적 카드에 표시한다.

### 5.4. 자세 붕괴와 보호 구간

- 역할은 기본 AP 1 마법 `magic`, 2 이상 마법 `burst`, 물리 `physical`, 방어 `defense`다. 원래 `responseForMove`를 사용한다. 반사로 마법이 불가능할 때는 물리로 변환한다. `utility`와 아이템은 대응을 발생시키지 않는다.
- **한 예고에 파티 전체 1회**만 최초로 일치한 유효 시전이 `answeredBy`를 채운다. 공격은 적중, 방어는 유효한 대상에게 성공해야 한다. 해당 예고 피해를 ×0.60으로 줄인다. 적 행동 종료 후 두 번째 캐릭터가 움직인다면 새 예고를 상대한다. v9의 보스별 `counterPower` 공격력 보너스는 P1에서 제거해 두 캐릭터에게 중복 적용되지 않게 한다.
- `basePoise = 공격 ? 5×기본AP : 0`, `reply = 최초 대응 ? 27 : 0`이다. `points=R((basePoise + 고유추가 + 표식추가 + reply)×연계자세배율×영창자세배율)`. `gp_call`과 `gp_wall`은 방어 대응일 때만 +27이다. 공격 실패는 0이다. 전위 파괴·보류 등 고정 자세 보상은 해당 트리거에서 따로 한 번 더한다.
- 자세가 한도에 도달하면 그 순간 `intent.cancelled=true`로 고정한다. 남은 시전으로 추가 자세를 쌓지 않는다. 그 적 슬롯에서 일반 예고·강화·부가 상태를 모두 취소하고 자세를 0으로 초기화하며 생존자 각각 MP +6을 준다. 필드·기존 지속 피해·강제 반격·명시된 독립 웨이브 타격은 유지한다. 취소된 예고를 다시 뽑지 않는다.
- 취소된 `seq=s` 바로 다음 `s+1`은 **노출과 붕괴 저항**을 동시에 갖는다. 그 예고가 나타난 순간부터 해당 적 슬롯이 끝날 때까지 두 영웅의 공격 ×1.5, 자세 누적 상한 `threshold-1`이다. 추격자의 원래 노출 배율 1.35가 명시된 경우만 그 값을 쓴다. `s+2`부터 다시 취소할 수 있다. 일반 예고를 소모해도 누적 자세는 유지한다. 적이 바뀌는 증원은 기존 초과 피해 이월 상한을 우선한다.

### 5.5. 상태이상과 필드

원래 패턴이 가진 상태는 원래 발동 조건을 유지하고 아래 표의 강도로 한 번만 변환한다. 강타에는 추가로 `B1~3 독 / B4~6 냉기 / B7~9 화상 / B10·EX 침묵`을 지역 확률로 시도한다. 같은 종류가 원래 패턴에 있으면 강한 한 건만 적용한다. 추가 상태 확률은 `C(0,10000,지역bp-대상저항bp-대응성공시2000)`다. 기본 저항 0, 명시적 면역은 확률 0이다. 직접 타격에 의한 추가 상태는 실제 HP 손실이 있을 때 대상별 1회만 굴린다.

| 상태 | 기준 입력 → P1 | 상한·시간·해제 |
|---|---|---|
| 독 | 원래 `n>0`이면 `n+1`, 강타 부가 2 | 8중첩. 라운드 말 `ceil(maxHp×0.015×중첩)` 피해 후 1 감소 |
| 화상 | 원래 `n>0`이면 `n+1`, 강타 부가 2 | 6중첩. 라운드 말 `ceil(maxHp×0.025×중첩)` 피해 후 2 감소 |
| 냉기 | 원래 `n>0`이면 `n+1`, 강타 부가 1 | 1 이상이면 다음 순서 결산의 감속 1회. 3 도달 시 중첩을 0으로 만들고 기절 1 부여. 미달 중첩은 전투 내 유지 |
| 기절 | 냉기 3 또는 명시된 기절 | 미소모 차례 1회 취소. 소모한 라운드 `r`에서 `stunImmuneThrough=r+1`. 면역 중 재부여는 무효, 냉기 3은 0으로 정리 |
| 침묵 | 원래 `silencePlayer` 또는 강타 부가 | 다음 실제 행동 차례 1회 마법과 혈액 영창 봉인. 물리·방어·사용품·보류 가능. 기절로 건너뛴 차례는 세지 않음 |
| 마력 강탈 | 원래 양수 `n → ceil(1.25n)` | 현재 MP까지만 즉시 차감. 실제로 1 이상 뺏으면 기존 `selfShield` 적용 |

독과 화상은 각자 방벽·DEF를 무시하고 개인 지속 피해 저항을 적용한다. 둘을 합산한 뒤 HP를 차감한다. 새 중첩도 그 라운드 말부터 피해를 준다. 기존 적의 독·화상 피해는 원래 수식을 쓴다. `disrupted`는 다음 실제 차례 종료 시 해제한다. `stunImmuneThrough=0`으로 시작한다. 기절 면역은 기절 자체에만 적용한다. 별도의 기존 스킬 슬롯 동결과 행동력 감소는 중첩 가능하되 기절 외에는 행동 시작 AP 최저 1을 보장한다.

**필드 이식**　`combat.js`의 B2 독안개·B3 과전류·B4 혹한·B5 중력·B6 기억·B7 소각·B8 무음·B9 공리·B10 순환·EX 심도 카운터는 라운드당 한 번만 전진한다. 전원 대상 효과는 양쪽 개인 상태에 한 번씩, 스킬 봉인·모방·반격은 실제 시전자에게, 연산 절단은 젬쨩에게만 적용한다. 젬쨩이 쓰러져 있으면 연산 절단의 추가 피해는 0이다. B2의 전투 노드에는 `denseMist`를 저장하며 일반 독 2, 짙은 안개 3으로 둔다. 이 수치에는 위 표의 패턴 +1을 더하지 않는다. 보류의 필드 완화는 `docs/R1_COMBAT.ko.md`, 전위·쌍둥이·추격자 전용 수치는 `docs/FINAL_CHASERS.ko.md`를 계승하되 해당 주체와 발동 횟수는 이 문서를 우선한다.

### 5.6. 손계산 기준 전투

B1F `mirror_warden`의 원본은 HP 168, DEF 10, 공격 18 → 반사 결계 13 → 강타 41이다. P1은 HP 336, 자세 140, AGI 13, 첫 SPD 31이다. Lv.1 기본 장비, 무계약, 비치명·비회피, 선택 보너스 없음으로 고정한다.

| 순서 | 행동 | 기대값 |
|---|---|---|
| 젬쨩 38 | 마력탄 → 마력 칼날 | `R(22/1.2)=18`, `R(23.1/1.2)=19`. 첫 마법 대응으로 자세 `32+13=45`, 연산 35, MP 46. 비전 표식 유지 |
| 지피쨩 33 | 방패 밀치기 → 정면 도발 | `R((15+9)/1.2)=20`. 표식을 소모해 자세 `45+5+7+10=67`, 균열 부여, 다음 라운드 적 감속. 도발 방벽 `R(14.4)=14`. 첫 대응은 이미 소비됨 |
| 수문장 31 | 단일 공격 18 | 적 HP 279. 지피쨩에게 `R(18×1.85×0.60×0.75×100/136)=11`. HP 손실 0, 방벽 3에서 감쇠 후 1. 반사 결계 예고, 다음 SPD `39-12=27` |

별도 단위 사례로 `seq=2`에 기본 피해 41인 강타를 넣고 격노·강화 주기·상태를 끈다. 무방비 젬쨩은 `R(41×1.85×100/124)=61`, 도발로 방어 대응한 지피쨩은 `R(41×1.85×0.60×0.75×100/136)=25`를 받는다. 도발 방벽만 있으면 HP 손실 11이다. 실제 세 번째 예고의 강화 강타라면 **×1.25와 관통 25%**를 추가해 위 단위 사례와 구분한다.

<a id="map"></a>
## 6. 층별 분기 노드 지도

### 6.1. 그래프와 출정 저장

```ts
type Kind = "start"|"battle"|"elite"|"event"|"spring"|"treasure"|"boss"
type NodeId = string
type Node3 = {
  id: NodeId, row: Nat, lane: 0|1|2, kind: Kind, seed: U32,
  next: NodeId[], eventId: string, mobId: string|null,
  variants: string[], chestId: string|null, denseMist: boolean
}
type Graph = {
  version: 3, floorId: Floor, depth: Pos, seed: U32, rows: Pos,
  startId: NodeId, bossId: NodeId, nodes: Record<NodeId,Node3>
}
type Run = {
  id: string, graph: Graph, current: NodeId, path: NodeId[], resolved: NodeId[],
  phase: "chooseNode"|"chooseOption"|"combat"|"floorClear",
  pending: Pending|null, battle: Battle|null, receipts: Record<string,Receipt>,
  evidence: { events: string[], finds: string[], lever: boolean },
  randomIndex: Record<string,Nat>
}
type Receipt = { id: string, nodeId: NodeId, action: string, revision: Nat, outcome: string }
```

`run.id="r"+runSeq`, `runSeq`는 새 출정 또는 하층 진입 확정 시 1 증가한다. 같은 출정의 하층 전환에서는 이전 층의 진행도를 먼저 정산하고 `expedition`을 보존한다. `depth`는 EX의 심도, 다른 층은 1이다. 노드 ID는 `floorId/depth/row/lane`이며 참조는 같은 그래프 내부에서만 유효하다. `row`는 경로의 진행도, `lane`은 왼쪽부터 0·1·2다. `next`만 이동 권한을 부여한다. 시작은 `path=resolved=[startId],current=startId,phase=chooseNode`다.

**재현 가능한 난수**　출정당 하나의 0이 아닌 32비트 시드를 확정한다. 테스트의 고정 시드는 그대로 쓴다. `derive(seed,parts)`는 `[seed의 10진 문자열,...parts].join("|")`의 UTF-8 바이트에 기존 `save.js` 방식의 FNV-1a 32비트(시작 2166136261, 바이트마다 XOR 후 `Math.imul(h,16777619) >>> 0`)를 적용하고 결과 0은 1로 치환한다. 각 스트림은 `mapGenerator.createSeededRng(derive(...))`다. `draw(n)=floor(rng()×n)`, 인덱스는 0부터며 소비 후 1 증가한다. 로드 시 저장한 소비 횟수만큼 해당 스트림을 복원한다. bp 확률 판정은 해당 스트림에서 `draw(10000) < probabilityBP`일 때 성공한다. 성립한 판정은 0%와 100%에서도 한 번 소비한다. 회피로 사라진 후속 상태이상처럼 판정 조건을 충족하지 못하면 소비하지 않는다.

- 지도는 `[floorId,depth,"layout"]`, 노드 시드는 `[floorId,depth,"node",row,lane]`에서 파생한다. 노드 시드 아래 `["mob"],["event"],["chest"],["check",choiceId],["loot",receiptId]`를 분리한다.
- 전투는 노드 시드 아래 `["battle",battleId,"hit"|"crit"|"status"|"proc"|"loot"]`로 나눈다. 다수 대상 순서는 젬쨩 → 지피쨩 → 적이다. 연출·젬쨩 대사·미리보기·힌트·비활성 버튼 연타로 게임 스트림을 소비할 수 없다. `Math.random` 기본값으로 되돌아가는 하위 호출이 없어야 한다.
- `graph`를 통째로 저장한다. 같은 시드라도 향후 생성기 버전이 다르면 기존 경로를 재생성하지 않는다. 저장된 노드·선택지·영수증이 불일치하면 자동 보상 대신 `invalid_run`을 반환한다.

### 6.2. 생성 알고리즘

`N`은 시작·수문장을 제외한 내부 행 수다. `rows=N+2`, `row=0`과 `row=N+1`에는 중앙 노드 한 개씩, 내부 행은 세 칸씩 만든다. 총 노드 수는 `3N+2`다. 아래 **기본 8행** 앞에 지역별 추가 행을 붙인다. 표의 왼쪽·가운데·오른쪽은 미러링 전 논리 레인이다.

| 층 | N | 선행 행을 위에서부터 추가 | 노드 수 / 한 경로의 해결 수(시작 제외) |
|---|---:|---|---:|
| B1~3 | 8 | 없음 | 26 / 9 |
| B4~6 | 10 | `전투·사건·전투`, `사건·전투·정예` | 32 / 11 |
| B7~10·EX | 12 | `전투·사건·전투`, `사건·전투·정예`, `샘·전투·상자`, `전투·사건·전투` | 38 / 13 |

| 기본 행 | 0 · 보급 | 1 · 혼합 | 2 · 고위험 |
|---|---|---|---|
| 1 | 일반전투 | 일반전투 | 일반전투 |
| 2 | 사건 | 사건 | 일반전투 |
| 3 | 일반전투 | 보물상자 | 정예 |
| 4 | 회복샘 | 일반전투 | 보물상자 |
| 5 | 사건 | 사건 | 일반전투 |
| 6 | 일반전투 | 정예 | 사건 |
| 7 | 회복샘 | 사건 | 정예 |
| 8 | 일반전투 | 회복샘 | 보물상자 |

1. 시작에서 첫 행 3칸, 마지막 내부 행 3칸에서 수문장으로 연결한다. 내부 행 `r`에서 다음 내부 행의 같은 레인으로 항상 연결한다. 홀수 행에는 `0→1, 1→2`를, 짝수 행에는 `2→1, 1→0`을 추가한다. 모든 화살표는 반드시 `r→r+1`이다.
2. `layout` 스트림의 첫 `draw(2)=1`이면 노드와 기본 간선의 좌우 레인을 `2-lane`으로 함께 뒤집는다. 이후 각 내부 행 경계마다 `draw(100)<35`면 방금 정한 두 대각선의 방향을 **둘 다** 반대로 바꾼다. 직진은 남긴다. 후보 간선 중 `elite→elite`가 있으면 **두 대각선을 모두 반대로 바꾸고** 재추첨하지 않는다. 기본 6→7행은 이 제약을 받는다. 좌우 반전 전에는 `1→2`를 피하려고 `2→1, 1→0`을 사용한다. 반전된 지도에서는 그 반대다. 직진 간선에 연속 정예가 있거나 양쪽 방향 모두 실패하는 데이터는 생성 전에 거절한다. 오른쪽으로 가는 선과 왼쪽으로 가는 선이 같은 경계에서 교차하지 않는다. `next`는 목적지 레인 오름차순으로 저장한다.
3. 원형·변종 후보를 해당 층과 원본 등급으로 필터하고 ASCII ID 오름차순 정렬 후 `draw(length)`로 하나 선택한다. 원형 없을 때는 제5.2절 대체 규칙을 쓴다. 수문장은 원형과 해당 변종 중 하나를 선택하도록 `variants`에 보존한다. 추격자는 무작위 몬스터 풀에서 제외한다. `treasure`는 `gradedChest.rollChestId`로 등급을 확정한다. 비전투 노드의 `mobId=null`, 비상자 노드의 `chestId=null`, 변종 없는 노드는 `variants=[]`이다. `eventId`는 사건 ID 또는 `"node_"+kind`다. 시작 노드는 이동 대상이 아니다. B2의 일반·정예에서 노드 시드 `["mist"]`의 `draw(100)<25`면 짙은 안개다.
4. 기본 2행의 레인 0은 반드시 `relay_gate` 사건이다. 기본 5행 레인 0은 반드시 `fallen_archive`다. 나머지 사건은 제7절의 해당 층 풀에서 선택한다. 같은 레인에서 연달아 같은 사건이면 정렬상 다음 후보로 한 칸 순환한다. 빈 풀은 로드 오류다.
5. 검증 시 시작에서 전 노드 도달, 모든 노드에서 수문장 도달, 중복 간선·역방향·건너뛰기 0개, 수문장 출구 0개를 확인한다. 직진 경로 중 정예 없이 샘을 거치는 경로 하나 이상, 정예와 상자를 모두 지나는 경로 하나 이상이 있어야 한다. 어떤 경로도 정예를 연속 통과하지 않는다. 실패 시 해당 시드를 기록하고 생성 오류를 반환한다.

### 6.3. 노드 전이와 도감

`chooseNode → chooseOption → [combat] → chooseNode 또는 floorClear`. `move(to)`는 `current.next`에 포함된 미방문 노드에만 허용한다. 이동과 동시에 `current, path, pending`을 하나의 저장으로 커밋한다. 다른 갈래는 되돌릴 수 없다. 해결 전 재이동과 자유 귀환은 금지한다. 진행 중인 선택의 ‘뒤로’는 상세 화면만 닫는다. 해결 후 `resolved`에 한 번 추가하고 도시 귀환 또는 다음 한 칸을 선택한다. 수문장 승리 시 첫 클리어·해금·엔딩·EX 심도 처리를 한 번만 한다. 하층 진입은 새 그래프를 만들되 같은 출정의 안전 잔액·축복 잔여량·위험 유물은 유지한다.

소음 3이면 다음 일반전투 노드에 추격 표시를 띄운다. 진입 전 취소·보호 설정은 자유다. 확정 시 해당 일반전을 추격전으로 대체해 한 전투만 지급한다. 맵 구조는 바꾸지 않는다. 승리 시 소음 0, 해당 출정 재등장 금지, 희귀 소재 보장 횟수 불변이다. 나머지 노드는 소음 3이어도 원래 종류를 유지한다.

분기 지도는 지나지 않은 갈래가 영구히 닫히므로 **한 경로의 진행률**과 **여러 출정의 과제 달성도**를 분리한다.

- `visited=resolved.length-1, total=N+1, pct=R(100×visited/total)`. 전투 진입만으로 올라가지 않는다. `Codex10`은 v9 도감에 `nodeBest[floor]={visited,total}, nodeTotals[floor]={runs,nodes}, nodeTasks[floor]`를 추가한다. 옛 `floorExploration/floorTotals`는 ‘구 지도 기록’으로 보존한다. 화면의 층별 최고 퍼센트는 두 방식의 최고값을 각각 계산한 뒤 큰 쪽이다.
- 과제 10개는 기존 키를 유지한다. `entered` 첫 노드 해결, `half/deep` 한 출정에서 각각 50%/80% 이상(반올림 전 비교), `lever` 계전문 조작 성공, `spring` 샘 이용, `events` 서로 다른 사건 2종, `finds` 서로 다른 발견 유형 3종, `elite` 정예 승리, `chest` 상자 획득, `boss` 수문장 승리다. 발견 유형은 전투 재화 `loot`, 회복샘 `buff`, 사건 피해 `hazard`, 상자 `relic`, 추격전 `ambush`, 서고 `lore`다. 한 출정에서 모두 마칠 필요가 없다.
- `nodeTasks`는 `flags` 아래 키별 boolean 및 중복 제거한 `events/finds` ID 배열이다. 이전 완료 증거와 합집합을 취한다. 도시에서 해금 층의 10개가 모두 참이고 `claimedRewards["survey:"+floorId]`가 없을 때만 촉매 1개를 지급한다. EX 전체 심도는 한 수령 키를 쓴다. 회귀 시 기존 완료 과제를 취소하거나 신규 보상을 이중 지급하지 않는다.

<a id="event"></a>
## 7. 한 칸마다 나타나는 텍스트 RPG

### 7.1. 데이터 형식과 비용 판정

모든 도착 노드는 `상황 서술 → 2~3개 선택지 → 실행자와 판정 → 결과 문장 → 보상·전투 또는 다음 경로` 순서다. 일반전투도 즉시 전투를 시작하지 않는다. 태세 선택 카드를 한 번 보여 준다. 이름·사건 서술·결과 문장은 `textContent`로 출력하며 `{hero}, {foe}, {floor}, {roll}, {total}, {dc}`만 치환한다.

```ts
type Stat = "atk"|"calc"|"agi"|"def"
type Who = Hero|"actor"|"partner"|"eachUp"|"down"
type Resource = "gold"|"shards"|"potions"|"antidotes"|"manaPotions"|"stones"|"bookmarks"
type Amount = Nat | { base: Nat, perFloor: Nat }
type Cost = { key: Resource|"hp"|"mp", n: Nat }
type Check = { stat: Stat, baseDC: Pos, assist: Stat|null }
type Effect =
  | { op:"give", key:Resource, amount:Amount }
  | { op:"healPct"|"hurtPct"|"restoreMpPct"|"revivePct", who:Who, pct:Pos }
  | { op:"noise", n:Pos }
  | { op:"evidence", key:"lever"|"lore"|"hazard"|"buff"|"loot"|"relic"|"ambush" }
  | { op:"carryShield", who:Who, n:Pos }
  | { op:"openChest" }
type Fight = {
  pool:"node"|"normal"|"elite"|"guardian"|"pursuer"|"mimic", opener:"none"|"ambush"|"scout",
  win:Effect[], winText:string
}
type Branch = { text:string, effects:Effect[], fight:Fight|null }
type Choice = {
  id:string, label:string, actor:Hero|"pick"|"auto", costs:Cost[],
  check:Check|null, success:Branch, failure:Branch|null
}
type Event10 = { id:string, version:Pos, title:string, scene:string, choices:Choice[] }
type Pending = {
  nodeId:NodeId, event:Event10, receiptId:string, stage:"offered"|"committed",
  actor:Hero|null, choiceId:string|null, roll:Pos|null, total:Nat|null, passed:boolean|null
}
type Continuation = {
  receiptId:string, nodeId:NodeId, choiceId:string, win:Effect[], winText:string,
  chestPlan:ChestPlan|null
}
```

- `pick`은 생존자 한 명을 지정한다. `auto`는 지피쨩 우선, 쓰러졌으면 젬쨩이다. `partner`는 다른 한 명, `down`은 유일한 전투불능자다. 선택한 대상이 없으면 해당 선택지만 비활성화한다. 어느 선택에서도 소모 자원이 없는 생존자가 영구적으로 갇히지 않도록 무비용·무판정 대안 하나를 둔다.
- `Amount=base+perFloor×(f-1)`. `pct`는 정수 1~100이다. 최대치 기준 회복은 `ceil(max×pct/100)`에 제4절 회복 보정을 적용한다. 야외 피해는 방벽을 무시하고 `min(hp-1,ceil(maxHp×pct/100))`로 제한한다. HP 비용도 지불 후 최소 1, MP는 0까지 허용한다. 같은 키 비용은 합산한 뒤 검증하고, 지불 직후 `settleSpending`을 호출한다. 금액 범위 초과·잘못된 ID·중첩 전투·알 수 없는 op는 `invalid_event`로 데이터 적재 단계에서 거절한다.
- `give`는 공유 자산, `carryShield`는 해당 인물의 다음 전투 시작 방벽에 가산한다. `noise`는 `makeNoise`를 n번 실행하되 최대 3이다. `openChest`는 상자 노드 단독 효과로만 허용한다. `fight.win` 안에 다른 전투나 `openChest`를 넣을 수 없다. 판정이 있으면 `failure`가 필수이고 없으면 `failure=null`이다.

**d20 판정**　선택 시점의 장착 스탯을 사용한다. 전투 전용 위협·방벽·필드 임시 버프는 제외한다.

```text
statBonus = floor(실행자의 유효 판정 스탯 / 4)
assist    = assist 키가 있고 동료가 생존하면 min(4,floor(동료의 해당 스탯 / 10)), 아니면 0
prof      = min(3,floor(탐사 숙련 레벨 / 2))
bonus     = statBonus + assist + prof
dc        = baseDC + floor(1.5×(f-1)) + (EX이면 min(5,depth-1), 그 외 0)
roll      = 1 + draw(20)
passed    = roll == 20 또는 (roll != 1 그리고 roll+bonus >= dc)
success%  = 5 × C(1,19,21+bonus-dc)
```

미리보기는 정수 성공률, 실패 비용과 전투 가능성까지 보여 준다. 자연 1은 항상 실패, 20은 항상 성공한다. 성공·실패 효과의 실행 가능성을 모두 확인한 다음 지불한다. 실행자마다 무작위 주사위를 미리 공개하거나 재선택으로 다시 굴릴 수 없다.

### 7.2. 동작하는 데이터 예시

B1F의 `row=2`, 미러링 없음, 다음 경계의 대각선이 오른쪽인 경우다. 예시의 시드는 판정 테스트에서 교체할 수 있는 고정 입력이다.

```json
{
  "id":"B1F/1/2/0","row":2,"lane":0,"kind":"event","seed":202610,
  "next":["B1F/1/3/0","B1F/1/3/1"],"eventId":"relay_gate",
  "mobId":null,"variants":[],"chestId":null,"denseMist":false
}
```

```json
{
  "id":"relay_gate","version":1,"title":"맥박을 세는 문",
  "scene":"문틈에서 푸른 전류가 세 번 튄다. 젬쨩이 바닥의 회로를 짚는다. “한 번만 더 흐르면 경비병이 깨어나.” 지피쨩은 손잡이를 잡고 대답한다. “내가 버틸게. 끊을 선을 골라 줘.”",
  "choices":[
    {
      "id":"rewire","label":"회로의 박자를 늦춘다","actor":"pick",
      "costs":[{"key":"mp","n":6}],"check":{"stat":"calc","baseDC":15,"assist":"def"},
      "success":{"text":"마지막 불빛이 꺼지고 금고가 열린다.","effects":[{"op":"evidence","key":"lever"},{"op":"give","key":"shards","amount":{"base":12,"perFloor":2}}],"fight":null},
      "failure":{"text":"문이 비명을 지른다. 바닥 아래에서 발소리가 난다.","effects":[{"op":"noise","n":1},{"op":"hurtPct","who":"actor","pct":8}],"fight":{"pool":"normal","opener":"ambush","win":[{"op":"give","key":"stones","amount":1}],"winText":"경비병의 동력축에서 강화석을 빼냈다."}}
    },
    {
      "id":"brace","label":"지피쨩이 문을 들어 올린다","actor":"gptchan",
      "costs":[{"key":"hp","n":8}],"check":{"stat":"def","baseDC":13,"assist":"atk"},
      "success":{"text":"문이 걸쇠에 맞물린다. 둘은 방패 조각을 챙긴다.","effects":[{"op":"evidence","key":"lever"},{"op":"carryShield","who":"eachUp","n":12}],"fight":null},
      "failure":{"text":"문이 떨어지며 경보종을 친다.","effects":[{"op":"noise","n":1},{"op":"evidence","key":"hazard"}],"fight":null}
    },
    {
      "id":"crawl","label":"배수로로 조용히 우회한다","actor":"auto","costs":[],"check":null,
      "success":{"text":"등 뒤에서 문이 닫힌다. 발소리는 멀어진다.","effects":[],"fight":null},"failure":null
    }
  ]
}
```

**B1F 검산**　기본 젬쨩 CALC 20, 지피쨩 DEF 18, 탐사 숙련 0이면 회로 판정 보너스 `5+1=6`, DC 15, 9~20 성공으로 **60%**다. 실패 시 젬쨩은 HP 80→73, MP 55→49, 소음 +1이고 경비병 승리 전까지 강화석은 없다. 문 들기는 `floor(18/4)+floor(22/10)=6`, DC 13, 성공률 **70%**다. 지피쨩 HP 8 이하면 문 들기는 잠긴다.

### 7.3. 노드 템플릿과 최소 콘텐츠

모든 층은 아래 공통 템플릿을 사용한다. `{floor}`에는 실제 층명, `{foe}`에는 확정된 적 이름을 넣는다. `scout`는 첫 예고 적 SPD −6 추가, `ambush`는 +10 추가다. 둘은 중첩되지 않는다.

| 노드 | 도착 서술 | 선택지와 정확한 결과 |
|---|---|---|
| 일반전투 | “{foe}의 발자국이 두 줄로 갈라진다. 앞질러 갈 틈이 짧다.” | ① 정면 진입, 비용 없이 `node/none` 전투 ② 선점, 실행자 MP 3, AGI 기본 DC 12·동료 CALC. 성공 `node/scout`, 실패 `node/ambush` |
| 정예 | “{foe}가 길목에 방패를 박는다. 뒤쪽에서 쇳소리가 다가온다.” | ① 도전, `node/none` ② 지피쨩이 엄호, MP 6 지불 후 두 생존자에게 이월 방벽 15, 같은 적 전투. 정예 우회는 상위 갈래를 고를 때만 가능 |
| 텍스트 사건 | `event.scene` | 예시 `relay_gate` 및 아래 사건 풀에서 1개를 확정 |
| 회복샘 | “샘물은 두 모금뿐이다. 누구에게 건넬까?” | ① 나눠 마시기, 생존자 각 HP 20%·MP 25% ② 집중 회복, 지정 생존자 HP 40%·MP 40% ③ 쓰러진 동료가 있으면 구조, 그 동료만 HP 35%·MP 20%. 샘 1회 소모 |
| 보물상자 | “잠금쇠 안에서 무언가 숨을 쉰다. 뚜껑에는 {floor}의 인장이 찍혀 있다.” | ① 지정 인물로 개봉 ② 보유권이 있으면 지정권·승급권 1장 선택 후 개봉 ③ 건너뛰기. 세부 선택은 같은 카드의 하위 메뉴다. 등급 확률·비용·미믹은 `gradedChest.js` 유지 |
| 수문장 | “{foe}가 계단을 막는다. 이 문 너머로는 돌아올 수 없다.” | ① 원형 도전 ② 변종이 있으면 변종 한 종 선택 후 도전 ③ 도시로 귀환. 변종 후보가 여러 명이면 ② 안에서 선택한다. 귀환은 클리어가 아니다. |
| 추격전 대체 | “{foe}의 그림자가 우리 발밑에 닿았다.” | ① 추격전 진입 ② 유물 보호 확인 후 진입. 보호 설정은 비용·전투를 발생시키지 않으며 최종 진입 확인은 한 번이다. |

**사건 풀**　`relay_gate`와 `fallen_archive`는 전 층에 넣고, `f≤5`는 `shaking_bridge`, `f≥6`은 `heat_sink`를 추가한다. 각 행의 ②는 무비용·무판정이다. 성공/실패 문장은 해당 결과를 직접 서술하고 수치 내역은 엔진이 채운다.

| ID와 장면 | ① 실행자·조건 | 성공 | 실패 | ② |
|---|---|---|---|---|
| `fallen_archive` · 물이 차오르는 서고에서 책 한 권이 떠내려간다 | 생존자 선택, CALC 14, 동료 AGI 보조, MP 4 | 책갈피 +1, `lore` | 소음 +1, `normal/none` 전투, 승리 추가 파편 +6 | 표지만 읽고 떠난다. `lore` 기록 |
| `shaking_bridge` · 다리 너머에 약상자가 매달렸다 | 선택, AGI 13, 동료 DEF 보조 | 포션 +1, `loot` | 실행자 HP −10%, `hazard` | 난간을 따라 건넌다. 변화 없음 |
| `heat_sink` · 과열된 배관이 숨을 쉴 때마다 균열이 벌어진다 | 선택, DEF 16, 동료 CALC 보조, 파편 8 | 전원 생존자 MP +30%, `buff` | 생존자 HP −12%, 소음 +1, `hazard` | 우회한다. 변화 없음 |

`node`는 노드의 확정 적, `normal/elite`는 해당 층 풀, `guardian`은 선택된 수문장 또는 상자 수비자, `pursuer`는 추격자, `mimic`은 `mimic_greed`다. `ChestPlan`은 `{chestId,grade,ticket,slot,payer,guardMobId,lootSeed}`이며 미사용 선택값은 null이다. 등급·권·지불자를 확정한 시점에 비용을 한 번 차감하고 전투가 있으면 승리 때만 개봉 보상을 준다. 이전의 콜백·타일 맵 의존 검사는 `receiptId`와 현재 노드 일치 검사로 교체한다.

### 7.4. 재로드와 중복 입력

1. `receiptId=run.id+"/"+node.id`. `move` 수락 시에만 장면과 선택지 원본을 확정한다. `chooseOption(receiptId,choiceId,actor,expectedRevision)`가 현재 제안과 일치하지 않으면 `stale_action`이다. 권·대상·자원이 부족하면 이유만 반환한다.
2. 복제 상태에서 자격 확인 → 비용 차감 → 판정 1회 → 분기 즉시 효과 → `pending.stage=committed`를 처리한다. 전투가 있으면 `battle.id=receiptId+"/fight"`로 생성하고 `after`를 붙인다. 없으면 바로 해결한다. 이 전체를 `revision+1`로 한 번 저장하고 화면을 갱신한다.
3. 전투 승리는 일반 전투 보상 1회 → `after.win` 또는 상자 보상 → 해결 영수증 추가 → `pending=battle=null` 순서다. 이미 해결된 영수증이면 무지급이다. 도주·패배 시 후속 보상을 폐기한다. 동일한 이중 탭, 뒤로 가기, 탭 재개가 재추첨·재차감으로 이어지지 않는다.
4. 전투 명령은 `battle.id, actionSeq, expectedRevision, actor` 모두를 비교한다. 실제로 수락된 명령만 `actionSeq`와 전역 `revision`을 증가시킨다. 저장 쓰기 실패는 원상태에서 복구 가능하게 하고 ‘저장 안 됨’ 표시와 현재 메모리 백업을 제공한다. 연출·팝업 닫기 완료를 보상의 커밋 조건으로 삼지 않는다.

<a id="ui"></a>
## 8. 개편본 화면에 연결하는 계약

### 8.1. 전투 화면

`775a989`의 `.combat-top → #dialogue → .battle-field → .skill-grid → .ck-actions` 순서와 `#app.in-combat` 내비게이션 숨김을 유지한다. 360px에서 가로 스크롤로 두 번째 인물을 숨기지 않는다.

```text
B3F · R04      전위 ×1                      도주
젬쨩   지피쨩, 한 번만 더 막아 줘.             ›   34px
[젬쨩 44 완료] [지피쨩 41 행동 중] [적 41 대기]
폭주 동력 감독관      단일 · 지피쨩 → HP -31
본체 349 / 499       소환체 110 / 110 · 공격 대상
자세 82 → 110 / 110       방어 대응 · 취소 가능
젬쨩    HP 88/112    MP 33/64     연산 62 · 완료
지피쨩  HP 92→61     MP 20/48     방벽 0 · AP ■■
[방패 밀치기]          [교차 방벽]
[정면 도발]            [공명 일격]
[아이템]          [차례 종료·보류]           [기록]
```

위 배치는 화면 구성 예시이며 실제 수치는 아래 조회 결과에서만 가져온다.

| 영역 | 읽기·입력 규칙 |
|---|---|
| 순서표 | `order` 3칸과 다음 라운드 SPD 증감. 행동 중은 윤곽과 문구, 완료는 체크와 문구, 기절·붕괴는 취소 사유, 전투불능은 HP 0. 탭은 상세만 연다. 행동자를 강제로 바꾸지 않는다. |
| 적 카드 | `intent.seq`, 이름, 단일·광역, 실제 표적, 예상 HP 감소·방벽 소모, 관통·상태 확률, 권장 대응, 다음 처형 경고, 자세 예측과 취소 가능성을 표시한다. 원본 `label`에 들어 있던 옛 공격 수치는 별도 `displayName`으로 교체해 현재 계산값과 중복시키지 않는다. |
| 파티 | 두 줄을 동시에 표시한다. 실제 행동자만 AP 블록, 쿨다운과 상세 자원을 펼친다. 젬쨩은 연산 50% 기준선·집중·영창을 유지한다. 지피쨩은 위협·도발 대상과 남은 방벽을 표시한다. 회피 전 예상값과 회피 확률은 분리한다. |
| 스킬·아이템 | 현재 인물의 4개를 2×2로 표시한다. 아군 지정 스킬은 탭 후 두 상태 행 중 유효 대상만 활성화한다. 대상 확정 전에는 비용이 없다. 대상이 하나뿐이면 그 대상과 비용을 버튼에 명시한다. `down`은 구조만 가능하다. |
| 하단 바 | `end-turn`은 해당 인물 차례만 종료한다. 남은 AP가 있으면 보류, 상세에는 보류 없이 종료. 응급 구조는 아이템 서랍 최상단에서 실행한다. 적 처리 중 중복 입력을 막는다. 전투 중 상단 도주·기록·34px 한 줄 대사창의 전문 열기를 유지한다. |

```ts
type Command = {
  battleId:string, expectedRevision:Nat, actionSeq:Nat, actor:Hero,
  kind:"cast"|"item"|"hold"|"end"|"rescue"|"flee",
  id?:string, target?:Actor, chant?:boolean, confirmKey?:string
}
type Forecast = {
  valid:boolean, reason:string|null, actor:Hero, target:Actor|null,
  cost:{ap:Nat,mp:Nat,hp:Nat}, enemyHpAfter:Nat, auxHpAfter:Nat|null,
  postureAfter:Nat, responds:boolean, cancels:boolean,
  targetBefore:Hero[], targetAfter:Hero[], intentSeq:Pos,
  incoming:Record<Hero,{hpBefore:Nat,hpAfterHit:Nat,shieldAfter:Nat,
    dodgeBP:Nat, minLoss:Nat,maxLoss:Nat, stunBP:Nat}>,
  nextOrder:Entry[], confirmationRequired:boolean
}
```

`preview(command)`는 복제본에서 `applyAction`과 같은 계산기를 사용한다. 기본값은 적중·비치명이며 치명·회피·불확정 효과는 범위로 반환한다. 예고까지 남은 다른 아군의 선택은 `end`로 가정해 ‘추가 행동 없음’이라고 표시한다. `nextOrder`는 현재 정보로 추정한 다음 라운드 순서다. 입력이 가능해질 때까지의 예상 HP에는 도트·필드 포함 여부를 명시한다. `inspect-enemy`와 `preview-choice`가 바꾸는 것은 읽기 모델뿐이다. 예측을 100번 호출해도 저장·로그·난수·토큰·가격은 동일해야 한다.

### 8.2. 탐험과 도시

- `renderDungeonView`의 좌표 이동·방향키·기존 자동 걷기는 새 출정에서 제거한다. 3열 지도의 세로축이 진행 순서다. 현재 행과 다음 분기를 한 화면에 우선 노출한다. `data-action="choose-node" data-node-id`를 사용한다. 선택 불가 이유를 현재·해결·다른 갈래·이벤트 진행 중으로 구분한다.
- `modal.openRoom`은 `run.pending`에서 매번 재구성한다. `scene`, 실행자 전환, 정확한 성공률, 비용, 위험, 결과·전투 진입을 카드 안에 둔다. 상자 권 선택이나 다른 화면을 닫았다 열어도 확정된 금액과 주사위는 유지한다.
- `renderTownView`의 출정 카드에서 두 인물 HP/MP·권장 레벨·계약·빠른 휴식을 표시한다. 도시 프리셋은 두 세팅을 함께 불러온다. 서고는 인물 탭으로 나누고 지피쨩에게 젬쨩 책 소비 버튼을 보이지 않는다.
- `renderInventoryView`에 인물 선택과 5개 실착 슬롯, 개인 합산 스탯, AGI 변경에 따른 회피·SPD 증감, 상대 착용자와 교환 후 두 사람의 증감을 표시한다. `renderWorkshopView`의 `renderGearStrip`은 소유 장비 5개씩 탐색하는 기능을 유지한다. 선택 장비의 실제 소유자·실착 부위를 별도 표시한다. 기존 장비/유물/도감 탭, 등급 테두리, 10과제 2열과 촉매 수령을 유지한다.
- 개편본의 표면 토큰·1px 테두리·고정폭 숫자·`r-common`~`r-legend`와 `.r-tag`를 재사용한다. 위험은 Crimson, 방벽은 Cyan, 자세·행동은 Amber, 회복·대응은 Emerald, 연산·웨이브는 Violet이다. 색만으로 생존·행동 가능 여부를 표현하지 않는다. 배경 그림·캐릭터 초상·회전 링은 추가하지 않는다.

<a id="balance"></a>
## 9. 고난이도 밸런스의 수치 기준

### 9.1. 표준 파티

기존 `simulator.js`의 1인 승률을 2인 목표값과 직접 비교하지 않는다. 첫 구현에서는 장비 드롭에 영향받지 않는 합성 스탯을 사용해 전투 자체를 검증하고, 이후 실제 성장 경로를 별도로 측정한다.

| 층 | B1 | B2 | B3 | B4 | B5 | B6 | B7 | B8 | B9 | B10 | EX |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 기준 레벨 L | 1 | 4 | 7 | 10 | 13 | 16 | 20 | 24 | 28 | 33 | 36 |
| 장비 지수 q | 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 |

`stat = 제2절 Lv.1 장착 후 값 + growth×(L-1) + q×아래 증가량`. 슬롯을 다시 계산해 장비를 두 번 더하지 않는다.

| 인물 | HP | MP | ATK | CALC | AGI | DEF |
|---|---:|---:|---:|---:|---:|---:|
| 젬쨩 | +12 | +4 | +8 | +4 | +1 | +1 |
| 지피쨩 | +15 | +3 | +7 | +1 | +0 | +1 |

스킬은 표의 고유기 순서, 숙련 Lv.1, 각인·추가 패시브·축복·계약·투자 없음, 전원 HP/MP 100%, 초기 연산·방벽 0이다. 공유 포션 2개, 해독제 1개, 마력 포션 1개, 나머지는 0이다. 고립 전투에서는 태세 `none`과 추격 소음 0으로 고정하고 B2는 기본 안개다. EXP와 드롭은 기록만 한다. 강화 변형군은 q+2, 저스펙 변형군은 `max(0,q-2)`이며 통과 판정은 기준군만 쓴다.

### 9.2. 비교할 입력 정책

모든 정책은 사람에게 표시되는 정보와 합법 입력만 쓴다. 결과 난수, 아직 안 연 사건, 다음 반응의 숨은 주사위를 참조하지 않는다. 전투 중 자발 도주는 없다.

| 정책 | 재현 규칙 |
|---|---|
| `random` 무작위 | 현재 사용 가능한 스킬 ID를 중복 없이 균등 추출하고 대상도 균등 추출한다. 영창·소모품·구조·보류는 쓰지 않는다. 가능한 스킬이 없으면 종료한다. |
| `greedy` 공격 우선 | 비치명 예상 적 HP·전위 HP 감소 합을 실제 AP 비용(최소 1)으로 나눈 값이 최대인 공격을 반복한다. 피해가 0이면 종료한다. 동률은 장착 칸 순서다. |
| `tactical` 전술 | 아래 우선순위를 한 명령씩 평가하고 매번 새 예측을 읽는다. 구조·도발·방벽·영창과 보류를 포함한다. |
| `ablated` 요소 제거 | 전술 정책에서 ① 방벽·도발 금지 ② 자세 기여와 대응 보너스를 0으로 한 실험용 전투 ③ 표식 생성·소비만 제거 ④ 순서표를 읽지 않고 자신이 항상 적 직전이라고 가정하는 실험을 각각 독립 실행한다. 출시 게임에서 해당 기능을 비활성화하지 않는다. |

전술 정책은 현재 차례에서 가능한 길이 1~3의 명령열을 열거한다. 남은 AP가 있으면 `hold/end`를 분기하고, 무료 사용을 포함해 길이 3에 도달하면 종료 명령을 별도로 허용한다. 영창 사용은 지불 후 HP가 15%를 초과하는 경우만 후보에 넣는다. 다음 적 슬롯 전에 동료가 실제로 행동 가능하면 동료의 합법 단일 시전 하나를 추가로 가정하고, 가장 좋은 결과를 쓴다. 허용 범위를 넘어서는 처리에는 비치명·적중 가정을 쓴다. 다음 튜플을 **왼쪽부터 사전식 최대화**하고 첫 명령만 실제로 실행한다.

```text
(전멸 없이 최종 승리 여부, 다음 적 슬롯 후 생존 인원,
 다음 적 슬롯 종료 시 각 생존자의 HP 비율 중 최솟값을 10% 단위로 내린 정수,
 처형 또는 강타 취소 여부, 미취소 유해 예고의 대응 성공 여부,
 R(1000×(실제 적 HP 감소+전위 HP 감소)/적 최대 HP)
   + R(120×자세 순증/threshold) + 40×표식 소비 횟수
   - 30×포션류 소비 개수 - MP 총 소비량,
 -명령 수)
```

불리언은 참 1, 거짓 0이다. 생존자가 없으면 최저 HP 항은 0이다. 구조로 살아난 인물도 생존자다. 붕괴 시 자세 순증은 초기화 전 한도까지 계산한다. 동률은 장착 1~4번 → 구조 → 아이템 ID 오름차순 → 보류 → 종료, 대상은 젬쨩 → 지피쨩 → 적, 영창 미사용 우선이다. 동료의 가정 입력은 현재 명령이 아니다. 다음 차례가 시작되면 다시 계산한다.

### 9.3. 목표 승률과 전투 길이

단일 전투가 시작된 수를 분모로 삼고 전멸·시간 초과·도주는 실패로 센다. 승리한 전투의 **평균 라운드 수**는 마지막 적을 처치한 1부터의 `round` 평균이다. **평균 아군 차례 수**는 실제 입력이 가능했던 아군 슬롯 진입 수로, 2 AP를 연속 사용해도 1회다. 기절·전투불능 건너뛰기는 제외한다. 첫 아군이 처치하면 그 라운드의 다른 아군 차례를 더하지 않는다.

| 독립 전투 | 전술 승률 목표 | 무작위 상한 | 공격 우선 상한 | 전술 승리 평균 라운드 | 평균 아군 차례 |
|---|---:|---:|---:|---:|---:|
| B1F 일반 학습전 | 95~100% | 100% | 100% | 1.5~3.0 | 3~6 |
| B2~10 일반 | 85~97% | 65% | 75% | 2~5 | 3~10 |
| 정예 | 60~80% | 25% | 40% | 4~8 | 7~16 |
| 추격자 | 50~70% | 15% | 30% | 4~9 | 7~18 |
| B1~3 수문장 | 65~85% | 25% | 40% | 4~9 | 7~18 |
| B4~6 수문장 | 50~70% | 12% | 25% | 6~11 | 10~22 |
| B7~9 수문장 | 40~60% | 8% | 20% | 7~15 | 12~30 |
| B10 최종 보스 | 35~55% | 5% | 15% | 10~18 | 17~36 |
| EX 심도 3 수문장 | 25~45% | 3% | 10% | 12~20 | 20~40 |

**고난이도 합격선**　B4~10 수문장 전체에서 전술과 무작위 승률 차이는 최소 35%p, 전술과 공격 우선은 최소 20%p다. 전술 기준 대비 요소 제거군의 평균 승률 하락은 방벽·도발 12%p 이상, 대응·붕괴 15%p 이상, 표식 5%p 이상, 순서 무시 5%p 이상이어야 한다. B4~10의 무작위 정책 완주율은 5% 이하로 제한한다. 학습전의 쉬운 첫 승은 허용한다. 기본 장비로 전원 행동 기회가 생기기 전 파티 전멸 0건, 최초의 합법 방어 기회가 없는 강제 처형 0건이 필수다.

### 9.4. 벤치마크와 조정 절차

1. **독립 전투**마다 `(floor,mobId,정책,기준군)`별 2,000회, 시드 `10001..12000`를 쓴다. 원형·변종·승격·EX와 추격자는 ID별로 분리한다. 정책별 같은 전투 시드를 쓰고 정책 선택 난수는 `["bot",policy]` 스트림으로 분리한다. 같은 지역은 적 ID별 산술평균 후 층별 동일 가중치로 집계한다. 표는 해당 지역군 평균에 적용한다. 개별 원형과 변종의 승률 차이가 15%p를 넘으면 별도 조정한다.
2. **지도 완주**는 층별 1,000개 시드 `20001..21000`에서 기준 파티로 출발한다. 동일 시드에서는 같은 경로와 선택지를 쓴다. 기준 경로는 제6절 논리 레인 1 직진이다. 샘은 구조 → 두 생존자의 HP 비율 차이 30%p 이상이면 낮은 쪽 집중 → 나눠 마시기 순이다. 사건은 무비용 우회, 전투는 정면, 수문장은 원형, 상자는 건너뛴다. 노드 간 HP·MP·소모품·승리 후 회복을 유지하고 장비 교체·추가 구매·레벨업은 끈다. 수문장 승리/출정 시작이 완주율이다. 전술 목표는 B1~3 **45~70%**, B4~6 **25~45%**, B7~10 **12~30%**다. 보급·고위험 레인도 별도로 측정해 안전 경로가 전투 횟수와 회복 면에서 실제 이점을 주는지 확인한다.
3. **실제 성장**은 신규 게임부터 고정 시드 `9711..9730`에서 장비·숙련·제작·도시 투자를 켜고 별도 기록한다. 지피쨩 추가로 XP·첫 격파 보상·소재를 두 번 주지 않았는지 확인한다. 포션 0, 전원 HP 1, 골드 0에서도 재출정이 막히지 않도록 여관에서 둘 중 한 명이라도 HP 25% 이하이고 전액 지불 불가 시 무료 응급 휴식을 제공한다. 생존자 HP를 최소 40%, MP 최소 25%까지만 올리고 축복·숙박 보너스·연승은 주지 않는다.
4. **산출물**은 시드, 데이터 버전, 정책, 적 ID, 전투 시작 스탯, 승패, 최종 라운드, 행동 수, 전투불능 수, 받은 피해, 방벽 흡수, 도발 전환, 대응·취소·표식 횟수, 영창 사용, 처형 발생, 난수 카운터와 재생 가능한 명령열이다. 승률과 95% Wilson 구간, 평균·중앙값·P90 라운드, 시간 초과율을 남긴다. `z=1.96, p=wins/n`일 때 구간은 `(p+z²/(2n) ± z√(p(1-p)/n+z²/(4n²)))/(1+z²/n)`다. 상·하한에서 2%p 이내이면 동일 정책으로 8,000개 새 시드를 추가해 총 10,000회로 재판정한다.
5. **조정 순서**는 행동 불능·즉사 오류 → 평균 길이(적 HP ±5%) → 승률(공격 ±5%) → 대응 가치(자세 ±5) → 상태 빈도(±5%p)다. 한 번에 한 축만 바꾸고 같은 시드로 재측정한다. 무작위만 강하면 피해 일괄 상향보다 처형·전위·강화 강타 대응의 차이를 먼저 점검한다. 목표 구간을 벗어난 수치는 실측으로 기록하고 테스트를 통과시키려고 판정 기준을 바꾸지 않는다.

<a id="tests"></a>
## 10. 구현 순서와 합격 사례

### 10.1. 작업 단위

기준 커밋에서 별도 구현 브랜치를 만든다. 아래 순서로 한 단계의 입출력과 테스트가 고정된 후 다음 단계를 연결한다. 기존에는 `src/main.js`가 전투 종료 콜백·방 선택·저장을 함께 처리하므로 화면 파일부터 고치면 이중 정산이 발생하기 쉽다.

| 순서 | 변경 지점 | 완료 조건 |
|---|---|---|
| 1. 카탈로그·저장 | `state.js, save.js, dataLoader.js, town.js`, 신규 `data/stage10/party.json` | v9 전용 입력 경로 고정. `Save10` 생성·복구, 10칸 검증, 이전 왕복. v9 데이터 원본은 별도 보존 |
| 2. 인물별 계산 | `stats.js, gear.js, workshop.js, fusion.js, inventory.js, engraving*.js, library.js, books.js, skillMastery.js` | 모든 개인 조회에 인물 ID 전달. 공유 보상과 개인 효과 분리. 장착·교환·프리셋 원자성 |
| 3. 시간과 전투 | 신규 `turnOrder.js, partyCombat.js`, 기존 `combat.js, tactics.js, waves.js, chasers.js, bloodChant.js, elements.js, eventBus.js, practice.js` | `getOrder, quoteAction, applyAction, advanceUntilInput, settleBattle` 단일 경로. 원래 `endTurn`에서 적 행동·필드가 두 번 돌지 않음 |
| 4. 적·스킬 데이터 | 신규 `data/stage10/skills.json, enemies.json` | 8개 고유기, 원본 ID별 이동 패턴 표시명, 계수·속도·상태표 검증. 기존 4종은 override, 지피쨩 4종만 추가. `stage9Pack` 참조 유지 |
| 5. 지도·사건 | `mapGenerator.js, dungeon.js, exploration.js, codex.js, expeditionRisk.js, gradedChest.js, eventPack.js`, 신규 `nodeGraph.js, nodeEvents.js, data/stage10/events.json` | 11개 지역 그래프, 선택지·체크포인트·상자·추격·도감. 기존 타일 사건은 v9 이전 경로에서만 읽고, 재사용할 선택지는 제7절 형식으로 등록 |
| 6. 화면 | `src/main.js`, `src/ui/render{Combat,Dungeon,Header,Town,Workshop,Inventory,Stats,Codex}.js`, `gearSlots.js, modal.js, styles/` | 기존 개편본 구조와 동작 유지. 두 사람의 정보와 참조를 구별하고, 화면 재구성만으로 게임 상태 불변 |
| 7. 검증 | `simulator.js, scripts/, tests/` | Node 24 회귀, 새 케이스·반복 시뮬레이션, 모바일 점검, 단일 HTML 동작 |

`dataLoader.js`의 명시적 파일 목록과 `scripts/build.mjs`의 내장 데이터 경로를 함께 검증한다. 스킬 총 60개 중 기존 56개만 젬쨩 책·무작위 해금·숙련 풀에 넣는다. 장비 총 108개 중 기존 103개만 종전 감정 풀에 넣는다. 동료 시작 장비·코어·지피쨩 스킬은 별도의 획득 경로를 쓴다. 이번 확장으로 원형과 변종의 고유 데이터 ID를 재발급하지 않는다.

### 10.2. 자동화할 합격 사례

| ID | 주어진 상태와 입력 | 기대 결과 |
|---|---|---|
| S01 | `1.2`의 Lv.7 저장을 v10으로 두 번 연속 불러옴 | `g21,g22`만 새로 추가. 두 번째 결과 `uidSeq=22`, 젬쨩 HP 41, 지피쨩 HP 170 |
| S02 | v8, v9/R1, 품질 118·균열·소켓 보유 v9/R1을 각각 가져옴 | 구형 재단조권은 한 번만 부여. R1의 수치·숙련 분기·유물 등급 불변. 원본 키 삭제 없음 |
| S03 | 사건 중인 v9 저장, 위험 유물 2개, 소음 3 | 손실 없이 도시로 1회 귀환. 위험 유물 2개 보유, 소음 0, 미정 보상·토벌 증가 없음 |
| S04 | v10 손상·v11·저장소 용량 초과 | 오류 표시 및 백업 제공. 정상 키에 새 게임을 쓰지 않음 |
| E01 | 한 UID를 양 인물에게 중복 착용, 레벨 미달 역교환, 프리셋 분해 시도 | 모두 무변경 거절. 합법 교환만 최종 장착 10칸에 일괄 반영 |
| E02 | 젬쨩이 `core_quick` 착용, Lv.1 기본 장비 | AGI 12→15, SPD 38→42, 회피 6→7.5%. 지피쨩 수치 불변 |
| T01 | 세 주체 AGI 14, 보정 0 | 모두 SPD 41. 지피쨩 → 젬쨩 → 적. 재로드 후 동일 |
| T02 | 현재 대기 중인 적에게 감속 부여 | 현재 순서 불변. 다음 라운드에만 −12, 그 다음에는 원복. 중복 감속 −24 금지 |
| T03 | 적이 두 인물 사이에서 먼저 행동함 | 느린 인물이 새 예고에 대응 가능. 이미 실행된 피해를 소급 취소하지 않음 |
| T04 | 한 사람이 행동 직전 기절, 다음에 둘 다 기절 | 기절자만 슬롯 1회 건너뜀. 생존자 2명의 연속 기절은 패배가 아니고 면역 처리 뒤 다음 입력에 도달 |
| K01 | 한 명 HP 0, 다른 한 명이 포션 1개와 2 AP로 최대 HP 81인 동료 구조 | HP 21로 복귀. AP 0, 재고 −1. 이번 라운드 재행동과 두 번째 구조 불가 |
| K02 | 광역으로 둘 모두 치명 피해, 한 명만 미사용 위상 부적 | 부적 소유자 HP 1과 방벽 25 발생 후 슬롯 종료 시 남은 방벽 감쇠. 전멸 처리 없음 |
| K03 | 양쪽 최종 HP가 동시 지속 피해로 0 | 패배 1회, 승리 0회. 첫 수문장 격파 이후 원정 수입 101G·19파편이면 30G·5파편과 최신 비보호 유물 1개만 손실 |
| C01 | 제5.6절 기본 전투 | 수문장 HP 279, 자세 67. 지피쨩 HP 116, 방벽 1, 다음 적 SPD 27 |
| C02 | 최대 HP 80, 도서관 절감 0, 현재 25 또는 13에서 영창 | 비용 13. 25→12는 정확히 15%라 재확인, 13→0은 거절. 미승인 상태 자원·횟수 불변 |
| C03 | 자세 115/140, `defense` 예고. 방어 2회 | 최초 +27로 140에 도달해 취소. 한 차례만 취소하고 MP +6씩. 다음 저항 구간 최대 139 |
| C04 | `gp_wall`을 2라운드에 정상 시전 | 2·3라운드 재사용 불가, 4라운드 가능. Lv.1 대상 방벽 35, 다른 아군에게 썼다면 자신 +14 |
| C05 | 전위 HP 20, 본체 정보 탭 이후 단발 피해 15 | 전위 5, 본체 HP 불변. 다음 예고의 아군 대상은 위협·도발 규칙에 따름 |
| C06 | 강화 강타 피해 계산 후 `incoming=32`, 관통 25%, 방벽 40 | 우회 8, 방벽 흡수 24, HP −8, 행동 직후 방벽 16, 슬롯 종료 후 8 |
| C07 | 한 예고 안에서 두 번 대응, 두 명 모두 보류 | 최초 대응만 +27 및 ×0.60, 필드 완화 1회, 개인 집중 보호는 각 1회 |
| G01 | 11개 층 × 시드 1~1,000 생성 | 모든 간선이 다음 행을 가리킴. 도달 불가·막힌 갈래·연속 정예 0. 안전 경로와 고위험 경로 존재 |
| G02 | `N=8`에서 입구와 내부 5개 해결 | 최고 기록 후보 5/9, 표시 56%, `half=true, deep=false`. 미선택 갈래는 분모에 미포함 |
| G03 | 추격 소음 3에서 샘과 일반전투가 다음 갈래임 | 샘은 그대로, 일반전투만 추격전으로 대체. 승리 영수증 1개, 희귀 소재 카운터 불변 |
| V01 | `relay_gate`의 회로 판정에 주사위 8, 9, 1, 20을 주입 | 실패·성공·실패·성공. 성공 시 파편 12, 실패 후 전투 패배 시 추가 강화석 0 |
| V02 | 같은 `receiptId`로 이중 탭, 판정 직후 로드, 상자 수비자 승리 직후 로드 | 선택 비용과 주사위 각각 1회, 승리 보상·권 차감 각각 1회. 이전 루트로 이동 불가 |
| V03 | 스탯을 매우 높이거나 낮추고 모든 판정에 d20 1~20 전수 입력 | 성공률 범위 5~95%, 표시된 확률과 성공한 눈의 수가 정확히 일치 |
| U01 | 모든 고유기·전위·도발·동료 구조를 각각 100회 예측 | 입력 전후 게임 JSON·후크 횟수·난수 인덱스·저장 revision 동일 |
| U02 | 360×640, 390×844, 412×915 세로 화면에서 긴 적 이름·10칸 장비·기절·저체력·선택지 3개 | 페이지·내부 스크롤 영역 가로 넘침 0px, 콘솔 오류 0, 대사창 34px 한 줄, 행동자 외 스킬 실행 0회 |

### 10.3. 완료 판정

- 구현 직전 `775a989`에서 `npm run check`의 320개 통과를 기준으로 보존한다. v9 이전기와 의미가 유지되는 테스트는 계속 실행한다. 단일 인물·좌표 전용 단언은 대응하는 v9 호환 테스트와 v10 사례를 매핑한 뒤 전환한다. 기존 테스트 수만 맞추기 위한 삭제·건너뛰기는 허용하지 않는다.
- 신규 단위·통합 테스트와 기존 회귀를 Node 24의 `npm run check`에 포함한다. `npm run build`의 단일 HTML에서도 이전 코드 입력 → 프리셋 → 출정 → 사건 → 전투 → 재로드 → 승패 → 귀환 → 도감 수령을 검증한다.
- `npm run sim:party`와 `npm run sim:routes`는 구현 단계에서 **추가할** 실행 명령이다. 제9절 목표표 옆에 실제 표본 수·승률·구간·평균 차례·전멸 원인·재현 시드를 붙인다. 범위를 벗어난 항목, 저장 손실, 중복 지급, 교착, 예고와 실행의 수치 불일치가 남으면 출시 판정을 보류한다.

### 10.4. 설계 단계 검산 기록

기준 커밋의 초기 능력치와 B1F 수문장 데이터를 대조하고 본문 예시를 별도로 검산했다. 아래 결과는 규칙과 예시를 대상으로 한 검사다. 실제 파티 전투 승률과 평균 차례 수는 구현 후 제9절의 절차로 측정한다.

| 검사 대상 | 범위와 결과 |
|---|---|
| 예시 데이터 | JSON 4개 파싱 성공, TypeScript 계약 6개 구문 검사 통과. 구현 타입과의 대조는 구현 시 수행 |
| 경로 | B1F~B10F와 EX 심도 1에 각각 시드 1~1,000 적용. 지도 11,000개 중 3,842개에서 제6.2절의 대각선 방향 보정 발생. 보정 후 간선 581,000개에서 연속 정예·교차·도달 불가 노드 0건 |
| 사건 판정 | 보너스와 난이도의 차이 −200~200에 주사위 1~20을 대입한 8,020건에서 성공한 눈의 비율과 표시 확률 일치 |
