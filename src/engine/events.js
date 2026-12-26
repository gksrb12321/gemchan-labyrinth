/**
 * Stage 2 Random Event Resolver — 15 distinct interactive dungeon events
 * (Risk-Return, Engraving/Relic, Traps/Quizzes, NPCs, Gem-chan exclusives).
 */

import { getAllEquippedEngravings, hasGear, isActiveCurse, nextUid } from './state.js';
import { clampVitals, getEffectiveStats } from './stats.js';
import { grantUnidentifiedRelic } from './appraiser.js';

export function resolveDungeonEvent({
  eventId,
  state,
  data,
  floorState,
  tileKey,
  rng = Math.random,
}) {
  const markDone = () => {
    floorState.flags.clearedTiles[tileKey] = true;
  };
  const floorId = floorState.floorId || 'B1F';

  // 1. Sparking Ancient Noticeboard
  if (eventId === 'evt_spark_notice') {
    return {
      type: 'modal',
      title: '⚡ 스파크 튀는 고대 안내판',
      body: '금 간 고대 안내판에 "결함 술식을 지하에 폐기했다"는 문구가 적혀 있다. 프레임 구석에 마력 코어가 반짝인다.',
      choices: [
        {
          label: '📖 기록만 읽고 넘긴다 (안전)',
          action: () => {
            markDone();
            return {
              type: 'message',
              gem: { mood: 'smug', text: '결함 술식 폐기장이라... 1층 수문장은 마법 반사, 2층 여왕은 환기가 핵심이래~' },
            };
          },
        },
        {
          label: '⚡ 마력 코어 억지로 뜯기 (파편 +15 / HP -6)',
          cls: 'btn-gold',
          action: () => {
            markDone();
            state.shards += 15;
            state.hp = Math.max(1, state.hp - 6);
            return {
              type: 'message',
              gem: { mood: 'panic', text: '어, 엇?! 고작 안내판에 방범 술식을 남겨 뒀다고?! 아 진짜 고대인들 성질 더럽네...' },
            };
          },
        },
      ],
    };
  }

  // 2. Cracked Wall & Unstable Capsule
  if (eventId === 'evt_cracked_capsule') {
    return {
      type: 'modal',
      title: '🧱 금 간 벽 & 불안정 술식 캡슐',
      body: '미세하게 빛이 새어 나오는 비밀 벽을 발견했다. 마력탄(MP 5)으로 부수면 안쪽 결함 캡슐에 닿을 수 있다.',
      choices: [
        {
          label: '🔥 결함 회로 통째 추출 (MP -5 → 각인 [과부하 마력])',
          cls: 'btn-primary',
          disabled: state.mp < 5,
          action: () => {
            state.mp -= 5;
            markDone();
            state.engravingsBag.push({ uid: nextUid(state, 'e'), id: 'overload', state: 'active', progress: 0 });
            return {
              type: 'message',
              gem: { mood: 'smug', text: '고대인들 주제에 이 정도 반동도 제어를 못 해? 이 천재가 쓰면 공짜 화력 뻥튀기거든♡' },
            };
          },
        },
        {
          label: '🔧 안전 분해 (MP -5 → 골드 +40, 파편 +20)',
          disabled: state.mp < 5,
          action: () => {
            state.mp -= 5;
            markDone();
            state.gold += 40;
            state.shards += 20;
            return { type: 'message', gem: { mood: 'happy', text: '깔끔하게 재료만 쏙 털었네~' } };
          },
        },
        { label: '나중에 온다', action: () => ({ type: 'none' }) },
      ],
    };
  }

  // 3. Lamp Dispenser (Repeatable risk-return)
  if (eventId === 'evt_dispenser') {
    const heat = floorState.flags.dispenserHeat || 0;
    const lamp =
      heat === 0
        ? '🔵 파란 불 (안전 100%)'
        : heat === 1
          ? '🟡 노란 불 (과열 위험 30%)'
          : '🔴 빨간 불 (과열 폭발 위험!)';
    return {
      type: 'modal',
      title: '🎰 폐기된 자동 배급기',
      body: `현재 상태: ${lamp}\n골드 25를 넣으면 포션·파편·해독제를 뱉어 낸다.`,
      choices: [
        {
          label: '🪙 골드 25 투입',
          cls: heat >= 2 ? 'btn-danger' : 'btn-gold',
          disabled: state.gold < 25,
          action: () => {
            state.gold -= 25;
            floorState.flags.dispenserHeat = heat + 1;
            if (heat === 0 || (heat === 1 && rng() > 0.3)) {
              state.potions += 1;
              state.shards += 12;
              if (floorId === 'B2F') state.antidotes += 1;
              return {
                type: 'message',
                gem: { mood: 'happy', text: '오~ 보급품 득템! 한 번 더 욕심부려 볼 거야~?' },
              };
            }
            markDone();
            state.hp = Math.max(1, state.hp - 10);
            return {
              type: 'combat',
              mobId: floorId === 'B2F' ? 'spore_vine' : 'mirror_slime',
              gem: { mood: 'panic', text: '퍽! 아야야!! 과열 램프 뜨는데 왜 또 눌렀어?! 경비 몹 튀어나왔잖아!!' },
            };
          },
        },
        { label: '그만둔다', action: () => ({ type: 'none' }) },
      ],
    };
  }

  // 4. Exhausted Guild Senior
  if (eventId === 'evt_senior_adventurer') {
    return {
      type: 'modal',
      title: '🤕 뻗어 있는 길드 선배 모험가',
      body: '아까 나를 비웃던 선배가 거울 파수꾼에게 마법 반사를 맞고 끙끙 앓고 있다.',
      choices: [
        {
          label: '🧪 포션 1개 나눠 주기 ([마력 전도 단검] 획득)',
          cls: 'btn-primary',
          disabled: state.potions < 1,
          action: () => {
            state.potions -= 1;
            markDone();
            floorState.flags.seniorHelped = true;
            state.inventoryGear.push({
              uid: nextUid(state, 'g'),
              id: 'dagger_mana',
              extraSlots: 0,
              enhance: 0,
              fractured: false,
              engravings: [],
            });
            return {
              type: 'message',
              gem: { mood: 'smug', text: '어휴, 햇병아리한테 살려 달라고 매달리는 꼴 좀 봐~ 대신 [마력 전도 단검] 챙겼으니까 퉁 쳐 줄게♡' },
            };
          },
        },
        {
          label: '😏 놀리며 구조비 뜯기 (골드 +60)',
          cls: 'btn-gold',
          action: () => {
            markDone();
            state.gold += 60;
            return {
              type: 'message',
              gem: { mood: 'smug', text: '어라라~ 아까 그렇게 잘난 척하더니 꼴이 그게 뭐야? 구조비 60골드 잘 쓸게~♡' },
            };
          },
        },
      ],
    };
  }

  // 5. Glowing Rune Pressure Plate
  if (eventId === 'evt_rune_plate') {
    const st = getEffectiveStats(state, data);
    const hasGlasses = hasGear(state, 'glasses_researcher');
    return {
      type: 'modal',
      title: '💠 발광 룬 압력판 복도',
      body: `바닥에 고대 마력 압력판이 깔려 있다.${hasGlasses ? '\n(👓 고대 연구원의 안경으로 회로를 완벽 간파!)' : ''}`,
      choices: [
        {
          label: `🧠 술식 역해석 (연산력 ${st.calc} → 파편 +${hasGlasses ? 28 : 18})`,
          cls: 'btn-primary',
          action: () => {
            markDone();
            state.shards += hasGlasses ? 28 : 18;
            return {
              type: 'message',
              gem: { mood: 'smug', text: '하, 이딴 단순한 순열 함정에 이 천재가 걸릴 줄 알았어? 코어까지 싹 빼 먹었지롱~' },
            };
          },
        },
        {
          label: '🏃 그냥 강행 돌파 (HP -12 + 매복 전투)',
          cls: 'btn-danger',
          action: () => {
            markDone();
            state.hp = Math.max(1, state.hp - 12);
            return {
              type: 'combat',
              mobId: floorId === 'B2F' ? 'spore_vine' : 'goblin_raider',
              gem: { mood: 'panic', text: '으악! 왜 굳이 함정을 정면으로 밟고 지나가냐고!!' },
            };
          },
        },
      ],
    };
  }

  // 6. Blood-drinking Curse Altar
  if (eventId === 'evt_blood_altar') {
    return {
      type: 'modal',
      title: '🩸 피를 먹는 저주 제단',
      body: '붉게 맥동하는 고대 제단이 마력 생명력을 요구한다. 피를 바치면 미감정 각인 결정이나 심연의 촉매를 뱉어 낸다.',
      choices: [
        {
          label: '🩸 HP 18 봉헌 → 미감정 각인 결정 + 파편 22',
          cls: 'btn-danger',
          disabled: state.hp <= 19,
          action: () => {
            markDone();
            state.hp -= 18;
            state.shards += 22;
            grantUnidentifiedRelic(
              state,
              {
                kind: 'engraving',
                source: 'event',
                floorId,
                label: '제단의 미감정 각인 결정',
              },
              rng
            );
            return {
              type: 'message',
              gem: { mood: 'overclock', text: '아야... 근데 제단에서 묵직한 미감정 각인 결정이 떨어졌어! 감정소 가서 까 보자♡' },
            };
          },
        },
        {
          label: '🕯️ 저주 문양만 베끼고 떠난다 (파편 +10)',
          action: () => {
            markDone();
            state.shards += 10;
            return { type: 'message', gem: { mood: 'smug', text: '피까지 줄 필요 있나~ 도식만 훔쳐도 이득이지!' } };
          },
        },
      ],
    };
  }

  // 7. Broken Mana Converter
  if (eventId === 'evt_mana_converter') {
    return {
      type: 'modal',
      title: '⚙️ 고장 난 마력 변환로',
      body: '덜컹거리는 고대 변환로. MP를 밀어 넣으면 골드와 미감정 유물로 연성할 수 있지만, 과부하 위험이 있다.',
      choices: [
        {
          label: '⚡ MP 18 주입 — 대박 연성 시도 (75% 대성공)',
          cls: 'btn-primary',
          disabled: state.mp < 18,
          action: () => {
            markDone();
            state.mp -= 18;
            if (rng() < 0.75) {
              state.gold += 75;
              grantUnidentifiedRelic(
                state,
                {
                  kind: 'relic_box',
                  source: 'purple',
                  floorId,
                  label: '변환로 연성 상자',
                },
                rng
              );
              return {
                type: 'message',
                gem: { mood: 'happy', text: '짜잔! MP 살짝 넣었더니 75골드랑 연성 상자까지 뽑아냈어♡' },
              };
            }
            state.hp = Math.max(1, state.hp - 12);
            return {
              type: 'combat',
              mobId: 'gremlin_thief',
              gem: { mood: 'panic', text: '쾅!! 변환로에서 술식 도둑 그렘린이 튀어나왔잖아?! 3턴 안에 잡아 족쳐!!' },
            };
          },
        },
        {
          label: '🔩 부품만 회수한다 (골드 +30)',
          action: () => {
            markDone();
            state.gold += 30;
            return { type: 'message', gem: { mood: 'smug', text: '고장 난 기계에 무리할 필요 없지~ 안전하게 30골드 겟!' } };
          },
        },
      ],
    };
  }

  // 8. Twin Sealed Chests (Mimic Ambush Risk!)
  if (eventId === 'evt_twin_chests') {
    return {
      type: 'modal',
      title: '🎁 쌍둥이 봉인 상자',
      body: '나란히 놓인 두 개의 보물 상자. 왼쪽은 차분한 은빛, 오른쪽은 탐욕스럽게 보랏빛 침을 흘리는 듯하다...',
      choices: [
        {
          label: '🤍 은빛 상자 개봉 (안전: 골드 +45 + 포션 1)',
          cls: 'btn-gold',
          action: () => {
            markDone();
            state.gold += 45;
            state.potions += 1;
            return { type: 'message', gem: { mood: 'happy', text: '안전 제일~ 골드 45에 포션까지 깔끔하네!' } };
          },
        },
        {
          label: '💜 보랏빛 탐욕 상자 개봉 (미감정 장비 or 미믹 기습!)',
          cls: 'btn-danger',
          action: () => {
            markDone();
            if (rng() < 0.55) {
              return {
                type: 'combat',
                mobId: 'mimic_greed',
                gem: { mood: 'panic', text: '꺄악!! 상자에 이빨이 달렸잖아?! 탐욕의 미믹이다!! 잡으면 대박 보상이야!' },
              };
            }
            grantUnidentifiedRelic(
              state,
              {
                kind: 'gear',
                source: 'chest',
                floorId,
                label: '쌍둥이 상자의 미감정 장비',
              },
              rng
            );
            state.shards += 20;
            return {
              type: 'message',
              gem: { mood: 'overclock', text: '미믹 아니었어!! 미감정 장비 + 파편 20 꿀꺽♡ 역시 이 천재 운빨 좀 봐~' },
            };
          },
        },
      ],
    };
  }

  // 9. Alchemist's Reagent Shelf (B2F signature)
  if (eventId === 'evt_reagent_shelf') {
    return {
      type: 'modal',
      title: '🧪 연금술사의 시약 선반',
      body: '부식된 온실 한쪽에 라벨이 반쯤 녹은 시약병들이 줄지어 있다.',
      choices: [
        {
          label: '🌿 녹색 중화병 챙기기 (연금 해독제 +2)',
          cls: 'btn-primary',
          action: () => {
            markDone();
            state.antidotes += 2;
            return {
              type: 'message',
              gem: { mood: 'happy', text: '오~ 연금 해독제 2병 확보! 독안개 심부도 이제 무서울 거 없지~' },
            };
          },
        },
        {
          label: '☠️ 농축 포자 추출 (각인 [상태이상 변환기] or 파편 +25)',
          cls: 'btn-gold',
          action: () => {
            markDone();
            const already = state.engravingsBag.some((e) => e.id === 'status_converter');
            if (!already) {
              state.engravingsBag.push({ uid: nextUid(state, 'e'), id: 'status_converter', state: 'active', progress: 0 });
              return {
                type: 'message',
                gem: { mood: 'overclock', text: '각인 [상태이상 변환기] 추출 성공!! 2층 독안개를 역으로 화력 버프로 써먹어 보자♡' },
              };
            }
            state.shards += 25;
            return { type: 'message', gem: { mood: 'happy', text: '고농도 마력 파편 25개 추출 완료!' } };
          },
        },
      ],
    };
  }

  // 10. Purifying Holy Water Pool
  if (eventId === 'evt_purify_pool') {
    const activeEquipped = getAllEquippedEngravings(state).find((e) => isActiveCurse(e, data));
    return {
      type: 'modal',
      title: '✨ 정화의 성수 웅덩이',
      body: '은은한 빛이 감도는 맑은 성수. 장착 중인 저주 각인을 공짜로 정화하거나, 몸을 담가 회복할 수 있다.',
      choices: [
        {
          label: activeEquipped
            ? `💧 [${data.engravingsById[activeEquipped.id].name}] 무료 정화 (50%, 저주 제거)`
            : '💧 정화할 활성 저주 각인 없음',
          cls: 'btn-primary',
          disabled: !activeEquipped,
          action: () => {
            markDone();
            if (activeEquipped) {
              activeEquipped.state = 'purified';
              clampVitals(state, data);
            }
            return {
              type: 'message',
              gem: { mood: 'smug', text: '공방 공임 안 내고 공짜로 저주 떼어 냈네~ 알뜰하지 않아?' },
            };
          },
        },
        {
          label: '🫧 성수 마시기 (HP +30, MP +20)',
          cls: 'btn-gold',
          action: () => {
            markDone();
            const st = getEffectiveStats(state, data);
            state.hp = Math.min(st.maxHp, state.hp + 30);
            state.mp = Math.min(st.maxMp, state.mp + 20);
            return { type: 'message', gem: { mood: 'happy', text: '크으~ 머리까지 맑아지는 기분이야!' } };
          },
        },
      ],
    };
  }

  // 11. Cracked Relic Display Case
  if (eventId === 'evt_relic_case') {
    return {
      type: 'modal',
      title: '🏺 금 간 유물 진열장',
      body: '먼지 쌓인 유리 진열장 안에 정체불명의 고대 장비가 빛나고 있다. 옆에서 부스럭거리는 소리가 들린다...',
      choices: [
        {
          label: '🖐️ 유리 깨고 미감정 장비 낚아채기 (그렘린 난입 확률 35%)',
          cls: 'btn-gold',
          action: () => {
            markDone();
            grantUnidentifiedRelic(
              state,
              {
                kind: 'gear',
                source: 'chest',
                floorId,
                label: `${floorId} 진열장 미감정 장비`,
              },
              rng
            );
            if (rng() < 0.35) {
              return {
                type: 'combat',
                mobId: 'gremlin_thief',
                gem: { mood: 'panic', text: '유물은 챙겼는데 술식 도둑 그렘린이 노리고 달려들었어! 도망치기 전에 털어 버려!' },
              };
            }
            return {
              type: 'message',
              gem: { mood: 'happy', text: '슥싹! 미감정 장비 획득♡ 도시 감정소 가서 정체 확인해 보자!' },
            };
          },
        },
        { label: '조용히 지나간다', action: () => ({ type: 'none' }) },
      ],
    };
  }

  // 12. Whispering Gatekeeper Statue (Game Rules Quiz!)
  if (eventId === 'evt_whisper_statue') {
    return {
      type: 'modal',
      title: '🗿 속삭이는 문지기 석상 (술식 퀴즈)',
      body: '석상이 퀴즈를 던진다:\n"오버클럭을 노리는 자여 답하라. [과부하 마력]의 자해 저주(self_curse)로 HP가 줄었을 때, 연산 집중이 깨지는가?"',
      choices: [
        {
          label: '✅ "아니오! 자해 저주와 도트 피해는 절대 연산 집중을 깨지 않는다!"',
          cls: 'btn-primary',
          action: () => {
            markDone();
            state.gold += 50;
            state.shards += 20;
            grantUnidentifiedRelic(
              state,
              {
                kind: 'engraving',
                source: 'event',
                floorId,
                label: '석상의 미감정 각인',
              },
              rng
            );
            return {
              type: 'message',
              gem: { mood: 'smug', text: '푸흡~ 당연하지! 이 천재 젬쨩님 앞에서 기본 술식 규칙으로 퀴즈를 내? 보상 싹 챙겨 갈게♡' },
            };
          },
        },
        {
          label: '❌ "네, HP가 깎이면 무조건 연산 집중이 깨진다."',
          cls: 'btn-danger',
          action: () => {
            markDone();
            state.hp = Math.max(1, state.hp - 10);
            return {
              type: 'message',
              gem: { mood: 'panic', text: '으악!! 왜 오답을 눌러?! 자해 저주는 집중 안 깨진다고 몇 번을 말했잖아!!' },
            };
          },
        },
      ],
    };
  }

  // 13. Black Market Goblin Merchant
  if (eventId === 'evt_goblin_merchant') {
    return {
      type: 'modal',
      title: '🧳 암시장 고블린 상인',
      body: '"히히, 모험가 아가씨! 던전 특가로 미감정 유물이나 해독제 하나 업어가실?"',
      choices: [
        {
          label: '🎁 미감정 유물 보따리 구매 (35G)',
          cls: 'btn-gold',
          disabled: state.gold < 35,
          action: () => {
            markDone();
            state.gold -= 35;
            grantUnidentifiedRelic(
              state,
              {
                kind: 'relic_box',
                source: 'purple',
                floorId,
                label: '암시장 특가 유물 보따리',
              },
              rng
            );
            return {
              type: 'message',
              gem: { mood: 'happy', text: '35골드에 유물 보따리면 완전 남는 장사지~ 감정소 가서 뜯어 보자!' },
            };
          },
        },
        {
          label: '🧪 포션 1 + 해독제 1 묶음 구매 (35G)',
          cls: 'btn-primary',
          disabled: state.gold < 35,
          action: () => {
            markDone();
            state.gold -= 35;
            state.potions += 1;
            state.antidotes += 1;
            return { type: 'message', gem: { mood: 'smug', text: '보급품 할인 득템 완료!' } };
          },
        },
        { label: '안 산다', action: () => ({ type: 'none' }) },
      ],
    };
  }

  // 14. Warm Mana Hot Spring (Gem-chan Exclusive)
  if (eventId === 'evt_warm_spring') {
    return {
      type: 'modal',
      title: '♨️ 따뜻한 마력 온천',
      body: '부서진 배관 사이로 김이 모락모락 나는 천연 마력 온천이 고여 있다. 잠깐 발만 담가도 마력이 차오른다.',
      choices: [
        {
          label: '♨️ 잠깐 발 담그며 재정비 (HP +40%, MP +40%)',
          cls: 'btn-primary',
          action: () => {
            markDone();
            const st = getEffectiveStats(state, data);
            state.hp = Math.min(st.maxHp, state.hp + Math.round(st.maxHp * 0.4));
            state.mp = Math.min(st.maxMp, state.mp + Math.round(st.maxMp * 0.4));
            return {
              type: 'message',
              gem: { mood: 'happy', text: '하아~ 고대 마도사들 쓸데없이 복지는 좋았네? 기운 펄펄 나니까 마저 털러 가자♡' },
            };
          },
        },
        { label: '그냥 간다', action: () => ({ type: 'none' }) },
      ],
    };
  }

  // 15. Plagiarized Research Paper (Recipe hint + Shards)
  if (eventId === 'evt_plagiarized_paper') {
    const recordRecipe = (recId) => {
      if (!state.discoveredRecipes) state.discoveredRecipes = [];
      if (!state.discoveredRecipes.includes(recId)) state.discoveredRecipes.push(recId);
      if (!state.codex) state.codex = { seenMobs: {}, discoveredMutations: [] };
      if (!state.codex.discoveredMutations.includes(recId)) {
        state.codex.discoveredMutations.push(recId);
      }
    };
    const nextRecipe =
      (data?.mutationRecipes || []).find(
        (r) => !(state.codex?.discoveredMutations || state.discoveredRecipes || []).includes(r.id)
      ) || { id: 'rec_plague_alchemist', a: 'status_converter', b: 'toxin_inject', result: 'mut_plague_alchemist' };
    const nameA = data?.engravingsById?.[nextRecipe.a]?.name || '상태이상 변환기';
    const nameB = data?.engravingsById?.[nextRecipe.b]?.name || '독소 주입';
    const nameRes = data?.engravingsById?.[nextRecipe.result]?.name || '★ 역병의 연금술사';

    return {
      type: 'modal',
      title: '📜 고대 마도사의 표절 논문 조각',
      body: '어디서 본 듯한 허술한 논문이 떨어져 있다. 여백에 히든 변이 합성 메모가 적혀 있다!',
      choices: [
        {
          label: '📝 붉은 펜으로 싹 첨삭하고 합성 공식 챙기기 (파편 +20 + 도감 레시피 해금)',
          cls: 'btn-primary',
          action: () => {
            markDone();
            state.shards += 20;
            recordRecipe(nextRecipe.id);
            return {
              type: 'message',
              gem: {
                mood: 'smug',
                text: `푸흡! 이 수준으로 수석 논문이라고 썼어? 그래도 [${nameA} + ${nameB} → ${nameRes}] 공식은 도감에 적었어♡`,
              },
            };
          },
        },
      ],
    };
  }

  // 16. Collapsing Treasure Vault
  if (eventId === 'evt_collapsing_vault') {
    const st = getEffectiveStats(state, data);
    const nimble = st.agi >= 25;
    return {
      type: 'modal',
      title: '🏚️ 무너지는 보물 창고',
      body: `천장이 무너져 내리는 고대 보물고! 안쪽에 번쩍이는 유물 상자가 보인다.${
        nimble ? '\n(💨 민첩 25 이상! 낙석 회피 가능!)' : ''
      }`,
      choices: [
        {
          label: nimble
            ? '💨 날렵하게 다이빙! (무피해 · 골드 +85 + 미감정 장비)'
            : '⚡ 목숨 걸고 돌진! (HP -20 · 골드 +85 + 미감정 장비)',
          cls: 'btn-danger',
          disabled: !nimble && state.hp <= 21,
          action: () => {
            markDone();
            if (!nimble) state.hp = Math.max(1, state.hp - 20);
            state.gold += 85;
            grantUnidentifiedRelic(
              state,
              {
                kind: 'gear',
                source: 'chest',
                floorId,
                label: `${floorId} 붕괴 창고 미감정 장비`,
              },
              rng
            );
            return {
              type: 'message',
              gem: {
                mood: nimble ? 'overclock' : 'panic',
                text: nimble
                  ? '히힛! 내 민첩 앞에 낙석이 닿을 리가 없지~ 85골드랑 미감정 장비 완벽 회수♡'
                  : '으아악 머리야!! 그래도 85골드랑 미감정 장비는 절대 안 놓쳤어!!',
              },
            };
          },
        },
        {
          label: '🪙 입구에 떨어진 주머니만 줍는다 (골드 +40, 파편 +18)',
          cls: 'btn-gold',
          action: () => {
            markDone();
            state.gold += 40;
            state.shards += 18;
            return { type: 'message', gem: { mood: 'happy', text: '욕심 안 부리고 안전하게 챙겼네~' } };
          },
        },
      ],
    };
  }

  // 17. Ancient Blacksmith Spirit
  if (eventId === 'evt_ancient_smith') {
    const eqWeapon = state.inventoryGear.find((g) => g.uid === state.equipped?.weapon);
    const wName = eqWeapon ? data?.gearsById?.[eqWeapon.id]?.name : null;
    return {
      type: 'modal',
      title: '⚒️ 고대 대장장이 혼령',
      body: '"그대의 무기에 잠든 회로를 한 칸 더 열어 주겠노라... 대신 정당한 대가를 치러라."',
      choices: [
        {
          label: eqWeapon
            ? `⚒️ [${wName}] 각인 슬롯 +1 확장 (70G + 파편 30)`
            : '⚒️ 장착 중인 무기 없음',
          cls: 'btn-primary',
          disabled: !eqWeapon || state.gold < 70 || state.shards < 30,
          action: () => {
            markDone();
            state.gold -= 70;
            state.shards -= 30;
            eqWeapon.extraSlots = (eqWeapon.extraSlots || 0) + 1;
            return {
              type: 'message',
              gem: {
                mood: 'overclock',
                text: `촉매도 안 쓰고 [${wName}] 각인 슬롯을 1칸 뚫어 줬어!! 장인 영감님 실력 인정♡`,
              },
            };
          },
        },
        {
          label: '✨ 쇠부스러기 마력 파편만 얻어 간다 (파편 +25)',
          action: () => {
            markDone();
            state.shards += 25;
            return { type: 'message', gem: { mood: 'smug', text: '공짜 파편 25개 잘 받아 갈게요~' } };
          },
        },
      ],
    };
  }

  // 18. Mutation Mana Forge
  if (eventId === 'evt_mutation_forge') {
    const pool = ['phys_convert', 'deaths_edge', 'frost_shackle', 'relic_eye'];
    const pick = pool[Math.floor(rng() * pool.length)];
    const edb = data?.engravingsById?.[pick];
    return {
      type: 'modal',
      title: '🔥 변이 마력 용해로',
      body: '푸른 불꽃이 소용돌이치는 연성 용해로. 파편 25를 투입하면 심층 고급 각인을 주조할 수 있다.',
      choices: [
        {
          label: '🔥 파편 25 투입 → 심층 고급 각인 주조 + 도감 변이 힌트',
          cls: 'btn-primary',
          disabled: state.shards < 25,
          action: () => {
            markDone();
            state.shards -= 25;
            if (edb) {
              state.engravingsBag.push({ uid: nextUid(state, 'e'), id: pick, state: 'active', progress: 0 });
            }
            const nextRec = (data?.mutationRecipes || []).find(
              (r) => !(state.codex?.discoveredMutations || []).includes(r.id)
            );
            if (nextRec) {
              if (!state.codex) state.codex = { seenMobs: {}, discoveredMutations: [] };
              state.codex.discoveredMutations.push(nextRec.id);
              if (!state.discoveredRecipes.includes(nextRec.id)) state.discoveredRecipes.push(nextRec.id);
            }
            return {
              type: 'message',
              gem: {
                mood: 'overclock',
                text: `용해로 주조 대성공!! [${edb?.name || pick}] 각인 획득${nextRec ? ' + 변이 레시피 1종 도감 등록' : ''}♡`,
              },
            };
          },
        },
        {
          label: '🧯 잔불만 채집한다 (파편 +18)',
          action: () => {
            markDone();
            state.shards += 18;
            if (state.materials) state.materials.ash_ember = (state.materials.ash_ember || 0) + 1;
            return { type: 'message', gem: { mood: 'happy', text: '소각 잔불이랑 파편 18개 챙겼어!' } };
          },
        },
      ],
    };
  }

  // 19. Inverted Clocktower (B5F/B8F Mechanism Quiz)
  if (eventId === 'evt_inverted_clock') {
    return {
      type: 'modal',
      title: '🕰️ 거꾸로 매달린 시계탑',
      body: '중력이 뒤틀린 시계바늘이 묻는다:\n"B5F 중력 주기 반전 구역에서, 짝수 턴(2, 4, 6...)에 발동하는 필드 효과는 무엇인가?"',
      choices: [
        {
          label: '✅ "짝수 턴에는 플레이어 회피율이 2배(상한 85%)로 증폭된다!"',
          cls: 'btn-primary',
          action: () => {
            markDone();
            state.gold += 60;
            state.shards += 25;
            state.carryCalcGauge = Math.min(100, (state.carryCalcGauge || 0) + 50);
            return {
              type: 'message',
              gem: {
                mood: 'smug',
                text: '정답~ 홀수 턴 보호막 -50%, 짝수 턴 회피 2배! 보너스로 다음 전투 연산 +50 충전 완료♡',
              },
            };
          },
        },
        {
          label: '❌ "짝수 턴에는 모든 스킬 AP가 0이 된다."',
          cls: 'btn-danger',
          action: () => {
            markDone();
            state.hp = Math.max(1, state.hp - 12);
            return {
              type: 'message',
              gem: { mood: 'panic', text: '땡! 시계추에 머리 찍혔잖아! 짝수 턴은 회피 2배라고!!' },
            };
          },
        },
      ],
    };
  }

  // 20. Lost Academy Junior
  if (eventId === 'evt_lost_junior') {
    return {
      type: 'modal',
      title: '🎓 길 잃은 아카데미 후배',
      body: '"선배님!! 젬쨩 선배님 맞죠?! 저 여기서 길 잃고 포션도 다 떨어졌어요... 제발 살려 주세요!"',
      choices: [
        {
          label: '🧪 포션 1병 건네주기 (미감정 장비 + 변이 도감 1종 해금)',
          cls: 'btn-primary',
          disabled: state.potions < 1,
          action: () => {
            markDone();
            state.potions -= 1;
            grantUnidentifiedRelic(
              state,
              {
                kind: 'gear',
                source: 'chest',
                floorId,
                label: '후배가 주운 미감정 장비',
              },
              rng
            );
            const nextRec = (data?.mutationRecipes || []).find(
              (r) => !(state.codex?.discoveredMutations || []).includes(r.id)
            );
            if (nextRec) {
              if (!state.codex) state.codex = { seenMobs: {}, discoveredMutations: [] };
              state.codex.discoveredMutations.push(nextRec.id);
              if (!state.discoveredRecipes.includes(nextRec.id)) state.discoveredRecipes.push(nextRec.id);
            }
            return {
              type: 'message',
              gem: {
                mood: 'smug',
                text: '어휴~ 이 천재 선배님이 없었으면 어쩔 뻔했어? 대신 주워 둔 미감정 장비는 내가 압수한다♡',
              },
            };
          },
        },
        {
          label: '😏 훈계하고 귀환 지도 팔아먹기 (골드 +65)',
          cls: 'btn-gold',
          action: () => {
            markDone();
            state.gold += 65;
            return {
              type: 'message',
              gem: { mood: 'smug', text: '출구 지도는 유료거든~ 65골드 깔끔하게 수업료로 받았어!' },
            };
          },
        },
      ],
    };
  }

  // 21. Cursed Ancient Knight
  if (eventId === 'evt_cursed_knight') {
    const hasActiveCurse = getAllEquippedEngravings(state).some((e) => isActiveCurse(e, data));
    return {
      type: 'modal',
      title: '⚔️ 저주에 잠식된 고대 기사',
      body: '검은 갑주의 기사가 웅얼거린다. "저주를 품은 자여... 나의 맹세를 이겨 낼 자격이 있는가?"',
      choices: [
        {
          label: '⚔️ 기사의 저주와 맞붙는다! (전투 → 승리 시 심연의 촉매 +1 & 32G)',
          cls: 'btn-danger',
          action: () => {
            markDone();
            return {
              type: 'combat',
              mobId: floorId === 'B6F' ? 'curse_wraith' : 'curse_mass',
              floorId,
              gem: { mood: 'overclock', text: '좋아, 저주 덩어리째로 박살 내고 촉매 뜯어 가자!!' },
              onWin: () => {
                state.catalysts += 1;
                state.gold += 32;
              },
            };
          },
        },
        {
          label: hasActiveCurse
            ? '🟣 활성 저주로 공명한다 (미감정 각인 결정 + 파편 30)'
            : '🟣 활성 저주 각인 장착 시 공명 가능',
          cls: 'btn-primary',
          disabled: !hasActiveCurse,
          action: () => {
            markDone();
            state.shards += 30;
            grantUnidentifiedRelic(
              state,
              {
                kind: 'engraving',
                source: 'event',
                floorId,
                label: '고대 기사의 각인 결정',
              },
              rng
            );
            return {
              type: 'message',
              gem: { mood: 'smug', text: '저주 파장 맞춰 줬더니 순순히 각인 결정 내놓네~ 역시 나야♡' },
            };
          },
        },
        { label: '조용히 물러난다', action: () => ({ type: 'none' }) },
      ],
    };
  }

  // 22. Ghost Researcher's Debugging Request
  if (eventId === 'evt_ghost_researcher') {
    return {
      type: 'modal',
      title: '👻 유령 연구원의 디버깅 의뢰',
      body: '"제발 내 실험체 버그 좀 잡아 줘! 폭주 술식만 셧다운해 주면 연구비랑 유물 보따리 다 줄게!"',
      choices: [
        {
          label: '🧪 실험체 디버깅 수락! (전투 → +44G + 유물 보따리)',
          cls: 'btn-primary',
          action: () => {
            markDone();
            const targetMob =
              floorId === 'B8F'
                ? 'formula_cutter'
                : floorId === 'B7F'
                  ? 'ash_pyro'
                  : floorId === 'B5F'
                    ? 'gravity_eye'
                    : 'overvolt_drone';
            return {
              type: 'combat',
              mobId: targetMob,
              floorId,
              gem: { mood: 'smug', text: '후배 연구원 버그 처리쯤이야~ 보상 44골드 꼭 준비해 두라구!' },
              onWin: () => {
                state.gold += 44;
                grantUnidentifiedRelic(
                  state,
                  {
                    kind: 'relic_box',
                    source: 'purple',
                    floorId,
                    label: '연구원의 보답 유물 보따리',
                  },
                  rng
                );
              },
            };
          },
        },
        {
          label: '📋 논문 메모만 받아 간다 (파편 +18)',
          action: () => {
            markDone();
            state.shards += 18;
            return { type: 'message', gem: { mood: 'happy', text: '귀찮은 전투는 패스~ 파편 18개만 챙겼어!' } };
          },
        },
      ],
    };
  }

  // 23. Ancient Mage's Mirror (Gem-chan Doppelganger Battle!)
  if (eventId === 'evt_mage_mirror') {
    return {
      type: 'modal',
      title: '🪞 고대 마도사의 거울 (환영전)',
      body: '수면처럼 일렁이는 거대한 거울 속에 금발 트윈테일이 씨익 웃고 있다.\n"어라~ 짭퉁이 먼저 걸어왔네? 진짜 천재가 누군지 겨뤄 볼래♡"',
      choices: [
        {
          label: '🪞 거울 속 [거울 속 젬쨩]과 일기토! (승리 시 심연의 촉매 +1 & 대량 보상!)',
          cls: 'btn-danger',
          action: () => {
            markDone();
            return {
              type: 'combat',
              mobId: 'gemchan_doppel',
              floorId,
              gem: { mood: 'overclock', text: '감히 이 젬쨩님 얼굴을 베껴?! 진짜 천재의 오버클럭으로 싹 지워 줄게!!' },
            };
          },
        },
        {
          label: '💅 거울 보고 리본만 고쳐 맨다 (파편 +22 + 다음 전투 연산 +40)',
          cls: 'btn-gold',
          action: () => {
            markDone();
            state.shards += 22;
            state.carryCalcGauge = Math.min(100, (state.carryCalcGauge || 0) + 40);
            return {
              type: 'message',
              gem: { mood: 'smug', text: '으음~ 오늘도 트윈테일 각도 완벽하네♡ 기분 좋아져서 연산 +40 충전!' },
            };
          },
        },
      ],
    };
  }

  // 24. Runaway Spatial Rift
  if (eventId === 'evt_space_rift') {
    return {
      type: 'modal',
      title: '🌀 폭주 공간 균열',
      body: '일그러진 아공간 틈새에서 고대 촉매와 보물 상자의 기운이 흘러나온다... 동시에 차원 사냥개의 으르렁거림도 들린다.',
      choices: [
        {
          label: '🖐️ 균열 속으로 손을 뻗는다! (55% 촉매+보따리 대박 / 45% 차원 사냥개 기습)',
          cls: 'btn-danger',
          action: () => {
            markDone();
            if (rng() < 0.55) {
              state.catalysts += 1;
              grantUnidentifiedRelic(
                state,
                {
                  kind: 'relic_box',
                  source: 'purple',
                  floorId,
                  label: '아공간 균열 유물 보따리',
                },
                rng
              );
              return {
                type: 'message',
                gem: { mood: 'overclock', text: '대박!! 아공간에서 [심연의 촉매 +1]이랑 유물 보따리 통째로 낚아챘어♡' },
              };
            }
            return {
              type: 'combat',
              mobId: 'rift_hound',
              floorId,
              gem: { mood: 'panic', text: '으악!! 손 물릴 뻔했잖아! 차원 도약 사냥개 튀어나왔어!!' },
            };
          },
        },
        {
          label: '🧲 안정화만 하고 잔여 파편 회수 (파편 +30)',
          cls: 'btn-primary',
          action: () => {
            markDone();
            state.shards += 30;
            return { type: 'message', gem: { mood: 'happy', text: '안전하게 아공간 파편 30개만 쏙 빼 먹었어~' } };
          },
        },
      ],
    };
  }

  // 25. Sparkling Golden Mana Puddle (Gold Slime Ambush!)
  if (eventId === 'evt_golden_puddle') {
    return {
      type: 'modal',
      title: '✨ 반짝이는 황금 마력 웅덩이',
      body: '바닥에 눈부신 황금 액체가 찰랑거린다. 가까이 다가가자 웅덩이가 몽글몽글 움직이기 시작한다!',
      choices: [
        {
          label: '✨ 지팡이로 콕 찔러 본다! ([황금 마력 슬라임] 출현 — HP 6 · 다단타 대박!)',
          cls: 'btn-gold',
          action: () => {
            markDone();
            return {
              type: 'combat',
              mobId: 'gold_slime',
              floorId,
              gem: { mood: 'overclock', text: '와!! [황금 마력 슬라임]이다!! 모든 피해 1 고정이니까 삼연 마력침 같은 다단타로 3턴 안에 잡아!!' },
            };
          },
        },
        {
          label: '🪙 가장자리 사금만 떠 간다 (골드 +50)',
          action: () => {
            markDone();
            state.gold += 50;
            return { type: 'message', gem: { mood: 'happy', text: '슬라임 놓칠 걱정 없이 깔끔하게 50골드 확보!' } };
          },
        },
      ],
    };
  }

  return { type: 'none' };
}
