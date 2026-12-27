# Stage 10 파티 엔진 · 3단계 UI 연결 안내

구현 브랜치는 `codex/stage10-engine`이며 부모는 `eba7215`다. [설계서](../STAGE10_SPEC.md)의 P1 규칙과 저장 v10, 지도 v3을 적용했다. 설계서 첫머리의 `775a989`는 화면 개편본의 기준점이다. 3단계에서 화면을 새로 연결했다. 전투와 지도 조작은 [runActions.js](../src/ui/runActions.js), 도시와 정비 조작은 [panelActions.js](../src/ui/panelActions.js)에 있다.

## 1. 첫 화면과 저장

공개 함수는 [src/engine/stage10.js](../src/engine/stage10.js)에서 가져온다. 아래 예제의 상대 경로는 저장소 루트 기준이다. `d`는 한 번 읽은 데이터, `s`는 현재 게임 상태다.

```js
import * as game from './src/engine/stage10.js'

const d = await game.loadGameData()
const saves = game.createSaveManager({ data: d })
const loaded = saves.load()
if (loaded.source === 'error') {
  // 실제 화면에서는 loaded.backup 원문을 복사할 수 있게 표시하고 복구를 기다린다.
  throw new Error(loaded.error)
}
const s = loaded.state ?? game.createInitialState(d)

function commit(result) {
  if (!result.ok) return result
  const saved = saves.save(s)
  if (!saved.ok) return { ...result, saveError: saved.error, backup: saves.getBackup() }
  return result
}
```

- `load()`는 `gemchan_labyrinth_save_v10`을 우선한다. 구버전은 v9 정규화 후 v10으로 한 번 변환하며 원래 키를 남긴다. `loaded.warning`은 자동 저장 실패다. 불러오기 오류를 빈 슬롯으로 처리하지 않는다.
- `migrateSaveState(raw,d)`, `decodeSaveCode(text,d)`는 새로운 상태를 반환한다. 코드는 JSON과 Base64를 받는다. 가져오기 전 `encodeSaveCode(s)`로 기존 상태를 백업하고 변환 결과를 확인한다. `validateSave(s,d)`는 유효한 상태를 반환하며 오류 시 예외를 던진다.
- v9 출정 중 저장은 탐사 기록을 병합한 뒤 도시로 1회 귀환한다. 재화·위험 유물·보관 포션을 보존한다. `s.migratedFrom?.returnedFrom`으로 이전 층을 확인하고 `s.quarantine`에서 격리된 원본을 확인한다. v10 출정은 저장된 그래프, 선택지, 전투 입력 지점에서 재개한다.
- 각 버튼은 **렌더 시점**의 `s.revision`과 명령을 보관한다. `move`, `chooseOption`, `applyAction` 등은 성공 시 같은 `s`를 갱신한다. 하위 객체는 교체될 수 있으므로 성공 후 다시 읽는다. 실패한 명령은 저장하지 않는다. `stale_action`이면 현재 상태로 화면을 다시 그린다.
- `saveError`는 게임 명령이 이미 반영된 상태다. 미저장 경고와 메모리 백업을 제공하고 저장만 재시도한다. 명령 재전송은 중복 입력이 된다. UI의 탭·펼침·선택 항목은 별도로 저장한다.

버전과 키는 `CURRENT_SAVE_VERSION`, `SAVE_KEY`를 참조한다. 화면의 정렬 순서는 `EQUIP_SLOT_ORDER`와 `FLOOR_IDS`를 사용한다. 층 선택을 열 때 `isFloorUnlocked(s,floorId)`로 잠금 여부를 확인한다.

## 2. 파티와 장비

| 화면에 필요한 값 | 읽기 방법 |
|---|---|
| 영웅 ID, 레벨, 경험치, HP, MP, 생존 | `s.party` 순서는 `gemchan`, `gptchan`이다. `game.member(s,hero)`의 `lv, exp, hp, mp, life`를 읽는다. `life`는 `up` 또는 `down`이다. |
| 실효 스탯과 상세 | `getEffectiveStats(s,d,hero)`, `getDetailedStatsBreakdown(s,d,hero)`, `getStatInspectionData(s,d,hero)`에 ID를 명시한다. `spd`는 평시 속도, `dodgeBP / 100`과 `critBP / 100`은 퍼센트다. |
| 장비 | `member.equipped`의 `weapon, armor, acc1, acc2, core`는 UID 또는 `null`이다. 실물은 `s.inventoryGear`에만 있다. `ownerOf(s,uid)`는 `{hero,slot}` 또는 `null`이다. |
| 스킬 | `member.equippedSkills` 4칸, `unlockedSkills`, `skillMastery`를 사용한다. 이름과 대상은 `d.skillsById[id]`, 기본 덱은 `d.heroes[hero].deck`에서 찾는다. |
| 공유 재화와 출정 위험 | `s.gold, s.shards, s.potions, s.materials, s.expedition` 및 `backpack(s)`를 사용한다. `ITEMS`는 전투 아이템 ID를 재고 필드로 연결한다. |

| 동작 | 호출과 조건 |
|---|---|
| 장착·해제 | `equip(s,d,hero,slot,uid,rev)`. 해제는 `uid=null`이다. 다른 칸에 장착 중이면 `already_worn`이다. |
| 맞교환 | `transfer(s,d,from,to,uid,rev)`. `from`과 `to`는 각각 `{hero,slot}`이다. 도시에서 양방향의 부위와 레벨을 검증한다. |
| 스킬 배치 | `equipSkill(s,d,hero,index,id,rev)`. 0~3번이며 이미 장착한 스킬을 고르면 자리를 교환한다. |
| 프리셋과 코어 | `savePartyPreset(s,index,name)`, `applyPartyPreset(s,d,index,rev)`, `craftCore(s,d,id,rev)`. 코어 ID는 `core_quick, core_guard, core_flux`이며 제작 결과의 `uid`를 사용한다. |
| 서고 | `getLibrarySnapshot(s,d,hero)`, `learnSkill(s,d,id)`, `useSkillBook(s,d,id)`. 책과 숙련은 젬쨩에게 적용한다. `getSkillMastery(s,skill)`, `getSkillTrainingQuote(s,skill)`, `trainSkill(s,d,id,expectedXp)`, `selectSkillBranch(s,d,id,branchId)`를 제공한다. |
| 회복 | `restInTown(s,d)`는 1회 결제로 두 명을 회복한다. `useFieldPotion(s,d,hero)`, `useFieldManaPotion(s,d,kind,hero)`는 살아 있는 인물에게 쓴다. 전투에서는 `item` 또는 `rescue` 명령을 사용한다. |
| 모의전 | `practiceQuote(s)`, `practiceFloors(s,d)`, `startPractice(s,d,mobId)`. 입장료를 차감한 본편만 저장한다. 반환된 `session`에 전투 API를 호출하고 `outcome`이 나오면 세션을 버린다. |

## 3. 출정과 한 칸 이동

`s.run === null`이면 도시다. `startRun(s,d,floorId,{contracts,expectedRevision:rev})`로 진입한다. 재현용 `seed`는 1~4294967295다. `generateNodeGraph(d,floorId,seed,depth)`와 `validateGraph(graph,d)`는 지도 생성 및 검사 전용이다. 저장을 불러올 때 지도는 `s.run.graph` 그대로 읽는다.

| `s.run.phase` | 표시와 다음 동작 |
|---|---|
| `chooseNode` | `nextNodes(s)`의 노드만 활성화한다. `move(s,d,nodeId,rev)`를 저장하면 이동이 확정된다. |
| `chooseOption` | `run.pending.event`의 `title, scene, choices`를 그린다. 이동·귀환은 잠긴다. |
| `combat` | `run.pending.stage === 'committed'`다. 비용을 다시 받지 않는다. `run.battle`에 전투 명령을 보낸다. |
| `floorClear` | 바로 다음 층 또는 다음 EX 심도로 `startRun`을 호출한다. 도시 귀환은 `returnFromRun(s,d,rev)`이며 `chooseNode`에서도 가능하다. |

`graph.nodes[id]`의 `row, lane, next, kind`로 배치한다. 레인은 왼쪽부터 0·1·2다. `run.path`는 진입, `run.resolved`는 해결 기록이다. `pursuerId`가 있으면 다음 일반전이 추격전이다. `run.receipts`와 `run.randomIndex`는 엔진이 관리한다.

```js
// 선택지 버튼을 그릴 때 한 번 만든다.
function optionButton(choice, hero, options = {}) {
  const { receiptId } = s.run.pending
  const rev = s.revision
  const quote = game.quoteChoice(s, d, choice.id, hero)
  return {
    quote,
    submit: () => commit(game.chooseOption(s, d, receiptId, choice.id, hero, rev, options))
  }
}
```

- `choice.actor === 'pick'`이면 살아 있는 인물 ID를 넘긴다. `auto`와 고정 인물은 `null`로 조회해도 된다. `quote.actor, costs, check?.bonus, check?.dc, check?.successPct`를 표시한다. `successPct`는 0~100 단위다. 판정식만 비교할 때는 `choice.check`가 있는 경우 `checkQuote(s,d,hero,choice.check)`를 호출한다. 확정 결과에는 `passed, roll, total, text`가 올 수 있다.
- 상자는 `quoteNodeChest(s,d,node,quote.actor,options)`로 HP·MP·미믹 확률을 추가 조회한다. `options.ticket`은 `upgradeVouchers, poisonVouchers, slotVouchers` 중 하나다. 부위 지정권만 `options.slot`에 `weapon, armor, acc`를 받는다. 수문장 변종은 `options.variant`, 추격전 보호 유물은 `options.uid`다.
- `getFloorExplorationStats(s,floorId)`는 현재 경로, `getFloorSurvey(s,floorId)`는 누적 과제 10개, `getCodexExplorationSummary(s)`는 전체 요약이다. 도시에서 `canClaimSurvey(s,floorId)` 확인 후 `claimSurvey(s,floorId)`가 **true**일 때 저장한다. 이 함수의 반환형은 boolean이다.

## 4. 전투 표시와 입력

`b = s.run.battle`에서 `phase === 'awaitInput'`인 동안 `b.actor` 한 명의 입력만 받는다. `b.round`는 라운드, `b.intent.seq`는 적 행동 번호다. 같은 라운드라도 적이 두 영웅 사이에 행동하면 예고가 바뀐다.

| 표시 | 데이터 |
|---|---|
| 현재 순서와 다음 순서 | `b.order`, `b.cursor`, `nextOrder(s,d)`. 각 칸은 `id, index, agi, spd, status, reason`을 가진다. `waiting / acting / done / skipped / down`을 구분한다. |
| 개인 전투 상태 | `b.unit[hero]`의 `ap, shield, gauge, threat, focusGuard, chantUsed, readyAt, fx, eligibleRound`. HP·MP는 항상 `s.party`에서 읽는다. `readyAt[id]`는 다시 쓸 수 있는 첫 라운드다. |
| 속도 보정 | `fx.nextHaste`는 +10, `fx.nextSlow`는 −12로 다음 라운드에 한 번 반영한다. 현재 순서를 직접 바꾸지 않는다. 평시 계산은 `speed(agi,mods)`, `dodgeBP(agi,bonus,accuracy)`, `initiative(entries)`를 쓴다. |
| 적과 예고 | `b.enemy`의 `hp, maxHp, shield, wave?.aux`와 `b.intent.snapshot.displayName`, `answer, target, answeredBy, tauntBy, cancelled`. `targetsOf(s,b)`가 실제 표적이다. `incoming(s,d,b,hero)`는 해당 표적이 맞는 경우의 값이다. |
| 자세와 연계 | `b.posture, b.threshold, b.pressure, b.mark, b.exposedSeq, b.resistSeq`를 읽는다. 적 도감용 보정은 `scaleEnemy(d,mobId,floorId,{kind,depth,contracts})`를 쓴다. |

```js
// 화면을 그릴 때 명령을 만들고, 탭할 때 그 명령 그대로 제출한다.
function battleButton(kind, id, target, chant = false) {
  const cmd = game.commandFor(s, kind, id, target, chant)
  const quote = game.quoteAction(s, d, cmd)
  const forecast = quote.ok ? game.preview(s, d, cmd) : null
  return {
    quote, forecast,
    submit: () => commit(game.applyAction(s, d, cmd)),
    confirm: confirmKey => commit(game.applyAction(s, d, { ...cmd, confirmKey })),
    cancel: () => game.cancelConfirmation(s)
  }
}
```

| `kind` | 인자와 의미 |
|---|---|
| `cast` | `id`는 행동자 장착 스킬이다. 아군 지정기는 `target`에 영웅 ID를 전달한다. 적·자기 지정은 생략 가능하다. 영창은 젬쨩의 유효 스킬에서만 `chant=true`다. |
| `item` | `id`는 `ITEMS`의 키, `target`은 생존 아군이다. |
| `rescue` | `id=null`, `target`은 쓰러진 동료다. 2 AP와 회복 포션 1개를 소모하고 다음 라운드부터 행동한다. 전투당 1회다. |
| `hold` / `end` | 남은 AP를 보류하거나 그대로 차례를 끝낸다. |
| `flee` | 도주 가능 여부를 확인하고 귀환한다. |

`quoteAction`은 `ok, reason, cost, target, confirmationRequired`를 제공한다. `preview`는 `valid`를 검사한 뒤 `enemyHpAfter, auxHpAfter, postureAfter, responds, cancels, targetBefore, targetAfter, incoming, nextOrder`를 읽는다. 기본 예측은 적중·비치명 기준이며 `includesRoundEnd=false`다. 라운드 말 지속 피해와 필드 피해는 제외한다.

`applyAction`은 적 행동과 라운드 전환, 전투 종료 보상까지 처리한다. `outcome`은 계속 진행할 때 `null`, 끝나면 `win / loss / flee`다. `result.loot, result.chest, result.text`는 표시용이다. 별도의 전투 정산이나 보상 지급 함수를 호출하지 않는다. `confirm_chant`가 오면 같은 명령에 응답의 `confirmKey`를 추가해 한 번 더 제출한다. 취소나 재로드 후에는 다시 확인해야 한다.

## 5. 검증 경계

Node 24에서 `npm run check`와 `npm run build`를 실행한다. 신규 검사는 `tests/stage10_party.test.js`, `tests/stage10_combat.test.js`, `tests/stage10_nodes.test.js`다. 구버전 저장·좌표 지도·단독 전투에 고유한 검사는 R1 경로를 유지한다. 기존 패널의 P1 검사는 `tests/partyFixture.js`를 사용한다.

전 층 재접속 검사는 진행 검증을 위해 고레벨 파티를 사용한다. 설계서 제9절의 정책별 승률 및 평균 라운드 벤치마크는 별도다. 기존 `npm run sim`은 R1 시뮬레이터다.
