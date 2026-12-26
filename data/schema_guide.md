# JSON 데이터 스키마 가이드 (1단계)

## 1. 피해 소스 태그 (`sourceType`)
- `external_attack`: 적의 직접 공격 (HP 손실 시 연산 게이지 -30, 1턴 집중 끊김. 집중 보호가 있으면 이번 턴 1회 방지)
- `self_curse`: 자해 저주 피해 (집중 유지, `onSelfDamage` 트리거 발동)
- `dot`: 독·화상 지속 피해 (집중 유지)
- `reflect`: 마법 반사 피해 (집중 유지)

## 2. 이벤트 버스 훅 (`EventBus`, `MAX_TRIGGER_DEPTH = 5`)
- `onTurnStart` : 플레이어 턴 시작 (자연 MP 회복, 턴 시작 저주, 첫 턴 패시브)
- `onSkillCast` : 스킬 시전 직후 (연산 게이지·오버클럭·코스트 처리)
- `onHit` : 적 적중 (피해 배율 보정, 비치명타 저주, 결계 피해 보정)
- `onCrit` : 치명타 발생 (추가타, AP 페이백, 극복 카운트)
- `onDodge` : 회피 성공 (회피 반격, 극복 카운트)
- `onTakeDamage` : 플레이어 HP 손실 발생 (외부/지속/반사 피해 포함)
- `onSelfDamage` : 플레이어 `self_curse` 피해 발생 (고통의 회로, 과부하 극복 카운트)
- `onShieldBreak` : 플레이어 또는 적 보호막/결계 파괴 (역류의 방벽, 결계 파쇄, 섬광 파쇄식)
- `onKill` : 적 처치 완료 (마나 착취, 무피해/저HP/활성저주 극복 카운트)
- `onTurnEnd` : 플레이어 턴 종료 (자해 저주, 도트 정산, 집중 끊김 해제)

## 3. 데이터 파일 구조
- `data/stats_config.json`: Lv1 기본 스탯, 레벨 성장치, 전투 상수, `saveVersion` (실행 시 기준은 `src/engine/state.js`의 `CURRENT_SAVE_VERSION`)
- `data/skills.json`: 기본 카탈로그 16종과 `defaultEquipped` 4슬롯
- `data/gemchan-new-140.json`에서 스킬 40종을 추가하며, 56종 모두 Lv.1~10 숙련과 Lv.5 분기를 지원
- `data/glossary.json`에서 집중 보호, 집중 끊김, 집중 유지, 자세, 보류 설명을 관리
- `data/gears.json`: 장비 본체 7종(`weapon` / `armor` / `acc`, 고유 패시브 및 각인 슬롯)
- `data/engravings.json`: 기본 각인 10종 + 히든 변이 3종 + 합성 레시피 3종
- `data/shop.json`: 미궁도시 보급소·암시장 품목 목록
- `data/floors/b1f.json`: 지하 1층 타일맵, 범례, 몬스터 4종(일반 2, 정예 1, 수문장 1)
