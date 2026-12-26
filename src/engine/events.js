/**
 * Random Event Resolver — 40 interactive dungeon events
 * (Risk-Return, Engraving/Relic, Traps/Quizzes, NPCs, Gem-chan exclusives, Pack 2).
 */

import {
  addProficiencyXp,
  healingMultiplier,
  proficiencyPrice,
  getAllEquippedEngravings,
  getAllEquippedGear,
  hasActiveCursePenalty,
  hasGear,
  isActiveCurse,
  nextUid,
} from './state.js';
import { clampVitals, getEffectiveStats } from './stats.js';
import {
  BUCKET_TO_RARITY,
  LOOT_FLOOR_ORDER,
  RARITY_ORDER,
  getAppraisalDistribution,
  grantUnidentifiedRelic,
} from './appraiser.js';
import { SKILL_BOOK_DROP_RULES } from './library.js';
import { bookInfo, missingBook, takeBook } from './books.js';
import { ENHANCE_TABLE } from './workshop.js';
import { createGear } from './gear.js';

/* ── Event pack 2 helpers (events 26-40) ── */

const EVENT_NORMAL_MOB = Object.freeze({
  B1F: 'goblin_raider',
  B2F: 'spore_vine',
  B3F: 'overvolt_drone',
  B4F: 'frost_skeleton',
  B5F: 'gravity_eye',
  B6F: 'curse_wraith',
  B7F: 'ash_pyro',
  B8F: 'formula_cutter',
  B9F: 'scale_knight',
  B10F: 'bug_apostle',
  EX: 'ex_rift_stalker',
});

const EVENT_ELITE_MOB = Object.freeze({
  B1F: 'rust_sentinel',
  B2F: 'vial_chimera',
  B3F: 'reactor_overseer',
  B4F: 'ice_golem',
  B5F: 'reactor_overseer',
  B6F: 'gemchan_doppel',
  B7F: 'furnace_guard',
  B8F: 'formula_cutter',
  B9F: 'gold_automaton',
  B10F: 'gold_automaton',
  EX: 'ex_rift_stalker',
});

const EVENT_FLOOR_MATERIAL = Object.freeze({
  B2F: { key: 'spore_core', name: 'B2F 부식 포자핵' },
  B3F: { key: 'power_coil', name: 'B3F 폭주 동력 코일' },
  B4F: { key: 'frost_prism', name: 'B4F 영구동토 프리즘' },
  B5F: { key: 'gravity_lens', name: 'B5F 뒤틀린 중력 렌즈' },
  B6F: { key: 'memory_drop', name: 'B6F 침수 기억의 물방울' },
  B7F: { key: 'ash_ember', name: 'B7F 소각로 잔불핵' },
  B8F: { key: 'silent_chime', name: 'B8F 무음의 결계 종편' },
  B9F: { key: 'golden_scale', name: 'B9F 황금 심판 천칭' },
  B10F: { key: 'debug_fragment', name: 'B10F 디버그 코어 조각' },
  EX: { key: 'eternal_shard', name: 'EX 영원 균열 파편' },
});

const RELIQUARY_CURSES = Object.freeze(['glass_cannon', 'counter_barrier', 'wraith_step', 'mana_siphon']);

const clampChance = (p, min = 0.2, max = 0.9) => Math.max(min, Math.min(max, p));
const pctText = (p) => `${Math.round(p * 100)}%`;
const floorIndexOf = (floorId) => Math.max(1, LOOT_FLOOR_ORDER.indexOf(floorId) + 1);
const rarityRank = (relic) => RARITY_ORDER.indexOf(relic.rolledRarity);

/** Raises next-combat overclock gauge (hard cap 100). */
function addCarryCalc(state, amount) {
  state.carryCalcGauge = Math.min(100, (state.carryCalcGauge || 0) + amount);
}

/** Raises next-combat opening shield (hard cap 60, same as the shop ward charm). */
function addCarryShield(state, amount) {
  state.carryShield = Math.min(60, (state.carryShield || 0) + amount);
}

/**
 * Event relic with `rolls` independent pre-rolls; only the best rarity is kept.
 * rolledRarity always comes from grantUnidentifiedRelic, so the appraiser pool is never empty.
 */
function grantEventRelic(state, { kind, floorId, label }, rng, rolls = 1) {
  const count = Math.max(1, rolls);
  const rolled = [];
  for (let i = 0; i < count; i += 1) {
    const relic = grantUnidentifiedRelic(state, { kind, source: 'event', floorId, label }, rng);
    if (relic) rolled.push(relic);
  }
  if (rolled.length === 0) return null;
  const best = rolled.reduce((a, b) => (rarityRank(b) > rarityRank(a) ? b : a));
  const discarded = new Set(rolled.filter((r) => r !== best).map((r) => r.uid));
  state.unidentifiedRelics = state.unidentifiedRelics.filter((r) => !discarded.has(r.uid));
  return best;
}

/** Real chance that a best-of-`rolls` event relic is 희귀 or better on this floor. */
function eventRareChance(kind, floorId, rolls) {
  const { weights } = getAppraisalDistribution('event', kind, floorId);
  const rareSlots = Object.entries(weights)
    .filter(([bucket]) => RARITY_ORDER.indexOf(BUCKET_TO_RARITY[bucket]) >= RARITY_ORDER.indexOf('희귀'))
    .reduce((acc, [, w]) => acc + w, 0);
  return 1 - (1 - rareSlots / 10000) ** rolls;
}

function eventRareText(kind, floorId, rolls) {
  return `희귀↑ ${(eventRareChance(kind, floorId, rolls) * 100).toFixed(1)}%`;
}

function getUndiscoveredRecipe(state, data) {
  const known = new Set([...(state.codex?.discoveredMutations || []), ...(state.discoveredRecipes || [])]);
  return (data?.mutationRecipes || []).find((r) => !known.has(r.id)) || null;
}

function recordEventRecipe(state, recipeId) {
  if (!state.discoveredRecipes) state.discoveredRecipes = [];
  if (!state.discoveredRecipes.includes(recipeId)) state.discoveredRecipes.push(recipeId);
  if (!state.codex) state.codex = { seenMobs: {}, discoveredMutations: [], claimedRewards: {} };
  if (!state.codex.discoveredMutations) state.codex.discoveredMutations = [];
  if (!state.codex.discoveredMutations.includes(recipeId)) state.codex.discoveredMutations.push(recipeId);
}

/** Costs on previously free rewards live beside their choice, and use the same
 * amount for the button, affordability check and actual payment. */
export function resolveDungeonEvent(args) {
  const { state, floorState, tileKey } = args;
  const finished = () => floorState?.flags?.clearedTiles?.[tileKey];
  const prepare = (outcome) => {
    if (outcome?.type === 'combat' && outcome.onWin) {
      // Some event encounters have their own payout in addition to regular battle loot.
      const grant = outcome.onWin;
      let granted = false;
      outcome.onWin = (...params) => {
        if (granted) return;
        granted = true;
        return grant(...params);
      };
    }
    if (outcome?.type !== 'modal') return outcome;
    if (outcome.allowSkip) outcome.choices.push({
      label: '그냥 지나간다',
      action: () => {
        floorState.flags.clearedTiles[tileKey] = true;
        return { type: 'none' };
      },
    });
    for (const choice of outcome.choices) {
      const { payMp = 0, enemyShield = 0, action } = choice;
      if (payMp) {
        choice.label += ` · MP −${payMp}`;
        if (state.mp < payMp) choice.disabled = true;
      }
      if (enemyShield) choice.label += ` · 다음 적 보호막 +${enemyShield}`;
      choice.action = () => {
        if (finished() || choice.disabled || state.mp < payMp) return { type: 'none' };
        if (payMp) state.mp -= payMp;
        if (enemyShield) state.carryEnemyShield = (state.carryEnemyShield || 0) + enemyShield;
        return prepare(action());
      };
    }
    return outcome;
  };
  return prepare(buildDungeonEvent(args));
}

function buildDungeonEvent({
  eventId,
  state,
  data,
  floorState,
  tileKey,
  rng = Math.random,
}) {
  if (floorState?.flags?.clearedTiles?.[tileKey]) {
    return { type: 'none' };
  }
  const markDone = () => {
    if (!floorState.flags) floorState.flags = {};
    if (!floorState.flags.clearedTiles) floorState.flags.clearedTiles = {};
    floorState.flags.clearedTiles[tileKey] = true;
  };
  const floorId = floorState?.floorId || 'B1F';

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
          disabled: state.hp <= 6,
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
      allowSkip: true,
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
            state.inventoryGear.push(createGear(nextUid(state, 'g'), 'dagger_mana'));
            return {
              type: 'message',
              gem: { mood: 'smug', text: '어휴, 햇병아리한테 살려 달라고 매달리는 꼴 좀 봐~ 대신 [마력 전도 단검] 챙겼으니까 퉁 쳐 줄게♡' },
            };
          },
        },
        {
          payMp: 8,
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
      allowSkip: true,
      type: 'modal',
      title: '💠 발광 룬 압력판 복도',
      body: `바닥에 고대 마력 압력판이 깔려 있다.${hasGlasses ? '\n(👓 고대 연구원의 안경으로 회로를 완벽 간파!)' : ''}`,
      choices: [
        {
          payMp: 8,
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
          disabled: state.hp <= 12,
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
      allowSkip: true,
      type: 'modal',
      title: '🩸 피를 먹는 저주 제단',
      body: '붉게 맥동하는 고대 제단이 마력 생명력을 요구한다. 피를 바치면 미감정 각인 결정이나 심연의 촉매를 뱉어 낸다.',
      choices: [
        {
          label: '🩸 HP 18 봉헌 → 미감정 각인 결정 + 파편 22',
          cls: 'btn-danger',
          disabled: state.hp <= 18,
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
          payMp: 4,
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
      allowSkip: true,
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
          payMp: 5,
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
      allowSkip: true,
      type: 'modal',
      title: '🎁 쌍둥이 봉인 상자',
      body: '나란히 놓인 두 개의 보물 상자. 왼쪽은 차분한 은빛, 오른쪽은 탐욕스럽게 보랏빛 침을 흘리는 듯하다...',
      choices: [
        {
          payMp: 7,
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
          label: '💜 보랏빛 탐욕 상자 개봉 (45% 장비와 파편 20 / 55% 미믹 기습)',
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
      allowSkip: true,
      type: 'modal',
      title: '🧪 연금술사의 시약 선반',
      body: '부식된 온실 한쪽에 라벨이 반쯤 녹은 시약병들이 줄지어 있다.',
      choices: [
        {
          payMp: 5,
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
          enemyShield: 14,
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
    const heal = Math.round(30 * healingMultiplier(state));
    const activeEquipped = getAllEquippedEngravings(state).find((e) => isActiveCurse(e, data));
    return {
      allowSkip: true,
      type: 'modal',
      title: '✨ 정화의 성수 웅덩이',
      body: '은은한 빛이 감도는 맑은 성수. 장착 중인 저주 각인을 정화하거나, 몸을 담가 회복할 수 있다.',
      choices: [
        {
          payMp: 10,
          label: activeEquipped
            ? `💧 [${data.engravingsById[activeEquipped.id].name}] 정화 (효과 50%, 저주 제거)`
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
              gem: { mood: 'smug', text: '마력으로 저주를 떼어 냈네~ 알뜰하지 않아?' },
            };
          },
        },
        {
          enemyShield: 8,
          label: `🫧 성수 마시기 (HP +${heal}, MP +20)`,
          cls: 'btn-gold',
          action: () => {
            markDone();
            const st = getEffectiveStats(state, data);
            state.hp = Math.min(st.maxHp, state.hp + heal);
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
          label: '🖐️ 유리 깨고 미감정 장비 챙기기 (35% 그렘린 난입 시 승리해야 획득)',
          cls: 'btn-gold',
          action: () => {
            markDone();
            const collect = () => grantUnidentifiedRelic(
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
                gem: { mood: 'panic', text: '술식 도둑 그렘린이 유물을 가로챘어! 도망치기 전에 털어 버려!' },
                winGem: { mood: 'happy', text: '진열장 장비를 되찾았어! 감정소에서 확인해 보자♡' },
                onWin: collect,
              };
            }
            collect();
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
      allowSkip: true,
      type: 'modal',
      title: '🗿 속삭이는 문지기 석상 (술식 퀴즈)',
      body: '석상이 퀴즈를 던진다.\n"오버클럭을 노리는 자여 답하라. [과부하 마력]의 자해 저주로 HP가 줄어도 집중 끊김이 발생하는가?"',
      choices: [
        {
          payMp: 5,
          label: '✏️ "아니오! 자해 저주와 지속 피해는 집중 끊김을 일으키지 않는다!"',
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
          payMp: 5,
          label: '✏️ "네, HP가 깎이면 무조건 집중 끊김이 발생한다."',
          cls: 'btn-primary',
          action: () => {
            markDone();
            state.hp = Math.max(1, state.hp - 10);
            return {
              type: 'message',
              gem: { mood: 'panic', text: '으악!! 왜 오답을 눌러?! 자해 저주로는 집중이 안 끊긴다고 했잖아!!' },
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
    const hpPct = 40 * healingMultiplier(state);
    return {
      type: 'modal',
      title: '♨️ 따뜻한 마력 온천',
      body: '부서진 배관 사이로 김이 모락모락 나는 천연 마력 온천이 고여 있다. 잠깐 발만 담가도 마력이 차오른다.',
      choices: [
        {
          enemyShield: 10,
          label: `♨️ 잠깐 발 담그며 재정비 (HP +${hpPct}%, MP +40%)`,
          cls: 'btn-primary',
          action: () => {
            markDone();
            const st = getEffectiveStats(state, data);
            state.hp = Math.min(st.maxHp, state.hp + Math.round(st.maxHp * 0.4 * healingMultiplier(state)));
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
      allowSkip: true,
      type: 'modal',
      title: '📜 고대 마도사의 표절 논문 조각',
      body: '어디서 본 듯한 허술한 논문이 떨어져 있다. 여백에 히든 변이 합성 메모가 적혀 있다!',
      choices: [
        {
          payMp: 7,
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
      allowSkip: true,
      type: 'modal',
      title: '🏚️ 무너지는 보물 창고',
      body: `천장이 무너져 내리는 고대 보물고! 안쪽에 번쩍이는 유물 상자가 보인다.${
        nimble ? '\n(💨 민첩 25 이상! 낙석 회피 가능!)' : ''
      }`,
      choices: [
        {
          payMp: nimble ? 8 : 0,
          label: nimble
            ? '💨 날렵하게 다이빙! (무피해 · 골드 +85 + 미감정 장비)'
            : '⚡ 목숨 걸고 돌진! (HP -20 · 골드 +85 + 미감정 장비)',
          cls: 'btn-danger',
          disabled: !nimble && state.hp <= 20,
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
          payMp: 6,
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
      allowSkip: true,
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
            if (!eqWeapon) return { ok: false, reason: 'not_found' };
            if (state.gold < 70) return { ok: false, reason: 'insufficient_gold' };
            if (state.shards < 30) return { ok: false, reason: 'insufficient_shards' };
            markDone();
            state.gold -= 70;
            state.shards -= 30;
            eqWeapon.extraSlots = (eqWeapon.extraSlots || 0) + 1;
            addProficiencyXp(state, 'alchemy', 10);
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
          payMp: 6,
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
      allowSkip: true,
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
          payMp: 8,
          label: '🧯 잔불만 채집한다 (파편 +18, 소각 잔불핵 +1)',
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
      allowSkip: true,
      type: 'modal',
      title: '🕰️ 거꾸로 매달린 시계탑',
      body: '중력이 뒤틀린 시계바늘이 묻는다:\n"B5F 중력 주기 반전 구역에서, 짝수 턴(2, 4, 6...)에 발동하는 필드 효과는 무엇인가?"',
      choices: [
        {
          payMp: 5,
          label: '✏️ "짝수 턴에는 플레이어 회피율이 2배(상한 85%)로 증폭된다!"',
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
          payMp: 5,
          label: '✏️ "짝수 턴에는 모든 스킬 AP가 0이 된다."',
          cls: 'btn-primary',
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
      allowSkip: true,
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
          payMp: 8,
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
          enemyShield: 18,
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
      allowSkip: true,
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
          payMp: 6,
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
      allowSkip: true,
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
          enemyShield: 14,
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
      allowSkip: true,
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
          payMp: 8,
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
      allowSkip: true,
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
          payMp: 6,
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

  /* ── Event pack 2 (26-40) ── */

  // 26. Field Anvil: +1~+5 enhancement at 60% cost, but it can fail and hurt
  if (eventId === 'evt_field_anvil') {
    const st = getEffectiveStats(state, data);
    const chance = clampChance(0.6 + (st.calc - 20) * 0.004, 0.6, 0.85);
    const failDmg = Math.max(1, Math.round(st.maxHp * 0.12));
    const targets = getAllEquippedGear(state).filter(
      (g) => data.gearsById?.[g.id] && !g.fractured && (g.enhance || 0) < 5
    );
    const quoteOf = (gear) => {
      const row = ENHANCE_TABLE[(gear.enhance || 0) + 1];
      return { gold: proficiencyPrice(state, 'alchemy', Math.ceil(row.gold * 0.6)), shards: Math.ceil(row.shards * 0.6) };
    };
    const forgeGear = (gear) => {
      const cost = quoteOf(gear);
      if (state.gold < cost.gold) return { ok: false, reason: 'insufficient_gold' };
      if (state.shards < cost.shards) return { ok: false, reason: 'insufficient_shards' };
      if ((state.catalysts || 0) < (cost.catalysts || 0)) return { ok: false, reason: 'insufficient_catalysts' };
      const name = data.gearsById[gear.id]?.name || gear.id;
      markDone();
      state.gold -= cost.gold;
      state.shards -= cost.shards;
      addProficiencyXp(state, 'alchemy', 5);
      if (rng() < chance) {
        gear.enhance = (gear.enhance || 0) + 1;
        clampVitals(state, data);
        return {
          type: 'message',
          gem: { mood: 'overclock', text: `깡! 깡! [${name}] +${gear.enhance} 조율 성공♡ 공방 아저씨, 내일부터 나한테 출근하면 되겠는데~?` },
        };
      }
      state.hp = Math.max(1, state.hp - failDmg);
      return {
        type: 'message',
        gem: { mood: 'panic', text: `아야야!! 모루 밑에 폭발 룬을 왜 깔아 놔?! [${name}]은 멀쩡한데 재료랑 HP ${failDmg}만 날렸잖아... 바, 방금 건 연습이거든?!` },
      };
    };
    return {
      type: 'modal',
      title: '🔨 버려진 야외 간이 모루',
      body: `누군가 쓰다 버린 휴대용 모루. 공방보다 40% 싸지만, 받침대에서 수상한 룬이 깜빡인다.\n조율 성공률 ${pctText(chance)} (연산력 비례) · 실패 시 재료 소멸 + HP -${failDmg} · +5까지만 가능`,
      choices: [
        {
          label: targets.length > 0 ? '⚒️ 정식 조율: 장착 장비 +1 (장비 선택)' : '⚒️ 조율할 장착 장비 없음 (+5 미만·균열 없음)',
          cls: 'btn-primary',
          disabled: targets.length === 0,
          action: () => ({
            type: 'modal',
            title: '🔨 어느 장비를 두드릴까?',
            body: `성공률 ${pctText(chance)} · 실패 시 재료 소멸 + HP -${failDmg}`,
            choices: [
              ...targets.map((gear) => {
                const cost = quoteOf(gear);
                const name = data.gearsById[gear.id]?.name || gear.id;
                return {
                  label: `[${name}] +${gear.enhance || 0} → +${(gear.enhance || 0) + 1} (${cost.gold}G + 파편 ${cost.shards})`,
                  cls: 'btn-primary',
                  disabled: state.gold < cost.gold || state.shards < cost.shards,
                  action: () => forgeGear(gear),
                };
              }),
              { label: '역시 그만둔다', action: () => ({ type: 'none' }) },
            ],
          }),
        },
        {
          label: '🔥 임시 담금질 (파편 8 → 80%로 다음 전투 연산 +25 & 보호막 +18)',
          cls: 'btn-gold',
          disabled: state.shards < 8,
          action: () => {
            markDone();
            state.shards -= 8;
            if (rng() < 0.8) {
              addCarryCalc(state, 25);
              addCarryShield(state, 18);
              return {
                type: 'message',
                gem: { mood: 'smug', text: '딱 한 판짜리 응급 튜닝 완료~ 식기 전에 아무나 패러 가자♡' },
              };
            }
            state.hp = Math.max(1, state.hp - failDmg);
            return {
              type: 'message',
              gem: { mood: 'panic', text: `앗 뜨거!! 불똥이 리본에 튀었잖아! HP ${failDmg}보다 이 리본이 더 비싸다고!!` },
            };
          },
        },
        { label: '그냥 지나간다', action: () => ({ type: 'none' }) },
      ],
    };
  }

  // 27. Heat Press: +6~+8 without floor materials (failure = fracture), or fracture repair
  if (eventId === 'evt_heat_press') {
    const st = getEffectiveStats(state, data);
    const burnDmg = Math.max(1, Math.round(st.maxHp * 0.2));
    const repairHp = Math.max(1, Math.round(st.maxHp * 0.15));
    const equippedGear = getAllEquippedGear(state).filter((g) => data.gearsById?.[g.id]);
    const targets = equippedGear.filter((g) => !g.fractured && (g.enhance || 0) >= 5 && (g.enhance || 0) < 8);
    const broken = equippedGear.find((g) => g.fractured);
    const quoteOf = (gear) => {
      const row = ENHANCE_TABLE[(gear.enhance || 0) + 1];
      return {
        gold: proficiencyPrice(state, 'alchemy', Math.ceil(row.gold * 0.6)),
        shards: Math.ceil(row.shards * 0.6),
        catalysts: row.catalysts,
        chance: (row.success - 10) / 100,
      };
    };
    const pressGear = (gear) => {
      const cost = quoteOf(gear);
      if (state.gold < cost.gold) return { ok: false, reason: 'insufficient_gold' };
      if (state.shards < cost.shards) return { ok: false, reason: 'insufficient_shards' };
      if ((state.catalysts || 0) < (cost.catalysts || 0)) return { ok: false, reason: 'insufficient_catalysts' };
      const name = data.gearsById[gear.id]?.name || gear.id;
      markDone();
      state.gold -= cost.gold;
      state.shards -= cost.shards;
      addProficiencyXp(state, 'alchemy', 5);
      state.catalysts = (state.catalysts || 0) - cost.catalysts;
      if (rng() < cost.chance) {
        gear.enhance = (gear.enhance || 0) + 1;
        clampVitals(state, data);
        return {
          type: 'message',
          gem: { mood: 'overclock', text: `푸하핫!! [${name}] +${gear.enhance}!! 층 소재도 없이 눌러 붙였어! 이게 바로 천재의 야매 단조라는 거야♡` },
        };
      }
      gear.fractured = true;
      state.hp = Math.max(1, state.hp - burnDmg);
      clampVitals(state, data);
      return {
        type: 'message',
        gem: { mood: 'panic', text: `쩌적... 어, 방금 쩌적 소리 났지?! [${name}]에 균열 갔어!! HP도 ${burnDmg} 데였고... 이, 이건 프레스가 불량인 거야!` },
      };
    };
    return {
      type: 'modal',
      title: '🌋 과열된 고대 단조 프레스',
      body: `시뻘겋게 달아오른 대형 프레스가 쿵쿵 내리찍고 있다. 층 소재 없이 +6~+8 조율이 가능하지만, 성공률이 공방보다 10%p 낮다.\n실패 시 재료 소멸 + 장비 균열(DEF -3) + HP -${burnDmg}`,
      choices: [
        {
          label: targets.length > 0 ? '🌋 +5~+7 장착 장비 강제 압착 (장비 선택)' : '🌋 압착할 장착 장비 없음 (+5~+7 필요)',
          cls: 'btn-danger',
          disabled: targets.length === 0,
          action: () => ({
            type: 'modal',
            title: '🌋 프레스에 뭘 넣을까?',
            body: `실패 시 재료 소멸 + 장비 균열(DEF -3) + HP -${burnDmg}`,
            choices: [
              ...targets.map((gear) => {
                const cost = quoteOf(gear);
                const name = data.gearsById[gear.id]?.name || gear.id;
                return {
                  label: `[${name}] +${gear.enhance} → +${gear.enhance + 1} · ${pctText(cost.chance)} (${cost.gold}G + 파편 ${cost.shards} + 촉매 ${cost.catalysts})`,
                  cls: 'btn-danger',
                  disabled:
                    state.gold < cost.gold || state.shards < cost.shards || (state.catalysts || 0) < cost.catalysts,
                  action: () => pressGear(gear),
                };
              }),
              { label: '역시 그만둔다', action: () => ({ type: 'none' }) },
            ],
          }),
        },
        {
          label: broken
            ? `🩹 [${data.gearsById[broken.id]?.name || broken.id}] 균열 용접 (HP -${repairHp} + 파편 20)`
            : '🩹 균열 난 장착 장비 없음',
          cls: 'btn-primary',
          disabled: !broken || state.shards < 20 || state.hp <= repairHp,
          action: () => {
            markDone();
            state.hp = Math.max(1, state.hp - repairHp);
            state.shards -= 20;
            broken.fractured = false;
            clampVitals(state, data);
            return {
              type: 'message',
              gem: { mood: 'smug', text: '억제제 값 45골드 굳었네~ 손끝 좀 익은 건 비밀이야. 호, 호 해 주든가.' },
            };
          },
        },
        { label: '손 데기 전에 물러난다', action: () => ({ type: 'none' }) },
      ],
    };
  }

  // 28. Shady Engraving Broker: trade one unsocketed active curse
  if (eventId === 'evt_engraving_broker') {
    const curses = [];
    for (const eng of state.engravingsBag || []) {
      if (isActiveCurse(eng, data) && !curses.some((c) => c.id === eng.id)) curses.push(eng);
    }
    const pickCurse = (title, onTrade) => ({
      type: 'modal',
      title,
      body: '가방 속 활성 저주 각인 중 하나를 넘긴다. 넘긴 각인은 돌아오지 않는다.',
      choices: [
        ...curses.map((eng) => ({
          label: `🟣 [${data.engravingsById[eng.id]?.name || eng.id}] 넘기기`,
          cls: 'btn-danger',
          action: () => {
            markDone();
            state.engravingsBag = (state.engravingsBag || []).filter((e) => e.uid !== eng.uid);
            return onTrade(data.engravingsById[eng.id]?.name || eng.id);
          },
        })),
        { label: '거래 안 한다', action: () => ({ type: 'none' }) },
      ],
    });
    const hasCurse = curses.length > 0;
    return {
      type: 'modal',
      title: '🕶️ 수상한 각인 브로커',
      body: `선글라스를 두 겹 낀 남자가 코트를 펼친다.\n"저주 각인, 산다. 출처, 안 묻는다. 환불, 없다."${hasCurse ? '' : '\n(가방에 활성 저주 각인이 없다. 장착 중인 각인은 던전에서 뺄 수 없다.)'}`,
      choices: [
        {
          label: `🏺 저주 1개 → 미감정 장비 (2회 추첨 중 최고, ${eventRareText('gear', floorId, 2)})`,
          cls: 'btn-primary',
          disabled: !hasCurse,
          action: () =>
            pickCurse('🕶️ 어떤 저주를 유물이랑 바꿀까?', (name) => {
              const relic = grantEventRelic(
                state,
                { kind: 'gear', floorId, label: '브로커의 밀수 장비' },
                rng,
                2
              );
              return {
                type: 'message',
                gem: { mood: 'smug', text: `[${name}] 넘기고 (${relic.rolledRarity}) 유물 겟~ 저 아저씨, 저게 자해 저주인 건 알고 산 걸까? 푸흡.` },
              };
            }),
        },
        {
          label: '◆ 저주 1개 → 마력 파편 14',
          cls: 'btn-gold',
          disabled: !hasCurse,
          action: () =>
            pickCurse('🕶️ 어떤 저주를 파편으로 갈아 버릴까?', (name) => {
              state.shards += 14;
              return {
                type: 'message',
                gem: { mood: 'happy', text: `[${name}] 처분 완료! 애물단지가 파편 14개로 환생했네~ 재활용은 천재의 미덕이야♡` },
              };
            }),
        },
        { label: '눈 안 마주치고 지나간다', action: () => ({ type: 'none' }) },
      ],
    };
  }

  // 29. Academy Rival: calc duel for a 30G stake, or a physical duel fought as a real battle
  if (eventId === 'evt_academy_rival') {
    const st = getEffectiveStats(state, data);
    const hasRibbon = hasGear(state, 'ribbon_gemchan');
    const chance = hasRibbon ? 1 : clampChance(0.5 + (st.calc - (18 + floorIndexOf(floorId) * 6)) * 0.015);
    const hasBladeSkill = (state.equippedSkills || []).some((id) => data.skillsById?.[id]?.kind === 'physical');
    return {
      type: 'modal',
      title: '🎀 만년 차석 동창의 도전장',
      body: `"젬쨩!! 졸업 석차 1점 차, 난 아직 인정 못 해! 오늘이야말로 결판을 내자!"\n6년 내내 2등이던 동창 루비나가 분필을 겨눈다.${hasRibbon ? '\n(🎀 예비 리본을 본 루비나가 벌써 울먹인다. 연산 대결 필승!)' : ''}`,
      choices: [
        {
          label: `🧠 암산 대결, 판돈 30G (연산력 ${st.calc} · 승률 ${pctText(chance)} → 미감정 장비 + 다음 전투 연산 +20)`,
          cls: 'btn-primary',
          disabled: state.gold < 30,
          action: () => {
            markDone();
            if (rng() < chance) {
              addCarryCalc(state, 20);
              grantEventRelic(state, { kind: 'gear', floorId, label: '루비나가 던지고 간 장비' }, rng);
              return {
                type: 'message',
                gem: { mood: 'smug', text: '답 3.7초 컷~ 어라라, 아직도 받아올림 하고 있었어? 7년째 차석 축하해, 루비나♡ 장비는 위로금으로 받아 갈게~' },
              };
            }
            state.gold -= 30;
            return {
              type: 'message',
              gem: { mood: 'panic', text: '뭐?! 부호를 틀렸다고?! 아, 아니거든! 던전 습도 때문에 분필이 번진 거야!! 30골드 도로 내놔!!' },
            };
          },
        },
        {
          label: hasBladeSkill
            ? '🗡️ 검으로 붙는다 (루비나의 소환수와 전투 → 승리 시 미감정 장비, 2회 추첨 중 최고)'
            : '🗡️ 물리 스킬 장착 시 결투 가능',
          cls: 'btn-danger',
          disabled: !hasBladeSkill,
          action: () => {
            markDone();
            return {
              type: 'combat',
              mobId: EVENT_NORMAL_MOB[floorId] || 'goblin_raider',
              floorId,
              gem: { mood: 'overclock', text: '마법 대결인 줄 알았지~? 나 검도 수석이거든! 소환수째로 썰어 줄게♡' },
              winGem: { mood: 'smug', text: '검도 1등, 마법도 1등, 미모도 1등~ 루비나, 넌 무슨 과목으로 재도전할래?' },
              onWin: () => {
                grantEventRelic(state, { kind: 'gear', floorId, label: '루비나의 압수 장비' }, rng, 2);
              },
            };
          },
        },
        {
          label: '🙄 "누구세요?" 하고 지나간다',
          action: () => {
            markDone();
            return {
              type: 'message',
              gem: { mood: 'smug', text: '울면서 뛰어가네... 흐응, 다음 동창회 때 사탕 하나쯤은 줘야겠다. 하나만!' },
            };
          },
        },
      ],
    };
  }

  // 30. Living Exam Paper: rules quiz, or an AGI-based cheat attempt
  if (eventId === 'evt_exam_trap') {
    const st = getEffectiveStats(state, data);
    const cheatChance = clampChance(0.45 + (st.agi - (10 + floorIndexOf(floorId) * 2)) * 0.015);
    const wrongDmg = Math.max(1, Math.round(st.maxHp * 0.12));
    return {
      allowSkip: true,
      type: 'modal',
      title: '📝 움직이는 졸업 시험지 함정',
      body: '문이 철컥 잠기고 시험지가 눈을 뜬다.\n"문제 1. 특수 장비가 없을 때, 연산 게이지 100에서 터지는 오버클럭의 기본 피해 배율은?"\n(칠판에 "커닝 적발 시 즉결 처분"이라고 적혀 있다.)',
      choices: [
        {
          payMp: 5,
          label: '✏️ "1.6배"',
          cls: 'btn-primary',
          action: () => {
            markDone();
            addCarryCalc(state, 30);
            return {
              type: 'message',
              gem: { mood: 'smug', text: '정답~ 내 밥줄을 시험 문제로 내다니 출제자가 양심이 없네! 머리 풀려서 다음 전투 연산 +30이야♡' },
            };
          },
        },
        {
          payMp: 5,
          label: '✏️ "2.0배"',
          cls: 'btn-primary',
          action: () => {
            markDone();
            state.hp = Math.max(1, state.hp - wrongDmg);
            state.carryCalcGauge = 0;
            return {
              type: 'message',
              gem: { mood: 'panic', text: `땡!! 2.0배는 아스트라 들었을 때 얘기잖아! 빨간 펜에 찔려서 HP ${wrongDmg} 까이고 모아 둔 연산도 날아갔어!!` },
            };
          },
        },
        {
          label: `👀 답안지 뒷면 훔쳐보기 (민첩 ${st.agi} · 성공 ${pctText(cheatChance)} → 미감정 각인 / 실패 시 그렘린 감독관)`,
          cls: 'btn-danger',
          action: () => {
            markDone();
            if (rng() < cheatChance) {
              grantEventRelic(state, { kind: 'engraving', floorId, label: '답안지 뒷면의 각인 결정' }, rng, 2);
              return {
                type: 'message',
                gem: { mood: 'happy', text: '뒷면에 각인 결정이 붙어 있었어! 이건 커닝이 아니라 자료 조사야, 자료 조사~♡' },
              };
            }
            state.hp = Math.max(1, state.hp - wrongDmg);
            return {
              type: 'combat',
              mobId: 'gremlin_thief',
              floorId,
              gem: { mood: 'panic', text: `걸렸다!! 감독관이 왜 그렘린이야?! 저 녀석이야말로 부정 입학이잖아!! (HP -${wrongDmg})` },
            };
          },
        },
      ],
    };
  }

  // 31. Copycat Senior: win back a mutation recipe by force, or settle with shards
  if (eventId === 'evt_copycat_senior') {
    const recipe = getUndiscoveredRecipe(state, data);
    const nameOf = (id) => data.engravingsById[id]?.name || id;
    const formula = recipe ? `${nameOf(recipe.a)} + ${nameOf(recipe.b)} → ${nameOf(recipe.result)}` : '';
    return {
      type: 'modal',
      title: '🖨️ 내 논문을 베낀 선배',
      body: `책상 위 논문 표지: "저자: 졸업생 대표 그레이엄". 그런데 각주마다 'ㅋㅋ 이것도 몰라?'가 그대로 남아 있다.\n"아, 아니 젬쨩! 이건 표절이 아니라 오마주야!"${recipe ? '\n(미발견 변이 레시피 1종이 부록에 실려 있다.)' : '\n(부록의 변이 레시피는 이미 전부 아는 내용이다.)'}`,
      choices: [
        {
          label: `⚔️ 공개 논파! (선배의 실험체와 전투 → ${recipe ? '변이 레시피 + ' : ''}미감정 각인, 2회 추첨 중 최고)`,
          cls: 'btn-danger',
          action: () => {
            markDone();
            return {
              type: 'combat',
              mobId: EVENT_NORMAL_MOB[floorId] || 'goblin_raider',
              floorId,
              gem: { mood: 'overclock', text: '오마주는 허락받고 하는 거거든?! 각주까지 복붙한 죄, 실험체로 갚아!!' },
              winGem: {
                mood: 'smug',
                text: recipe
                  ? `논문 철회 완료~ [${formula}] 공식은 원작자인 내 도감으로 귀환이야♡`
                  : '논문 철회 완료~ 레시피는 다 아는 거라 각인만 압수할게♡',
              },
              onWin: () => {
                if (recipe) recordEventRecipe(state, recipe.id);
                grantEventRelic(state, { kind: 'engraving', floorId, label: '표절 논문의 압수 각인' }, rng, 2);
              },
            };
          },
        },
        {
          label: recipe ? '🤝 파편 30 주고 부록만 산다 (변이 레시피 해금, 전투 없음)' : '🤝 살 만한 레시피 없음',
          cls: 'btn-gold',
          disabled: !recipe || state.shards < 30,
          action: () => {
            markDone();
            state.shards -= 30;
            recordEventRecipe(state, recipe.id);
            return {
              type: 'message',
              gem: { mood: 'annoyed', text: `내 논문을 내가 돈 주고 샀어... [${formula}] 해금은 했는데 왜 이렇게 킹받지?!` },
            };
          },
        },
        { label: '각주에 낙서만 더 하고 간다', action: () => ({ type: 'none' }) },
      ],
    };
  }

  // 32. Overcharge Circle: HP for next-combat calc
  if (eventId === 'evt_overcharge_circle') {
    const st = getEffectiveStats(state, data);
    const lowCost = Math.max(1, Math.round(st.maxHp * 0.15));
    const highCost = Math.max(1, Math.round(st.maxHp * 0.35));
    const cur = state.carryCalcGauge || 0;
    const charge = (cost, amount, text) => () => {
      markDone();
      state.hp = Math.max(1, state.hp - cost);
      addCarryCalc(state, amount);
      return { type: 'message', gem: { mood: 'overclock', text } };
    };
    return {
      type: 'modal',
      title: '⚡ 과충전 마법진',
      body: `밟는 순간 피가 마력으로 끓어오르는 불법 개조 마법진. 다음 전투를 과열 상태로 시작할 수 있다.\n현재 예열된 연산: ${cur}/100`,
      choices: [
        {
          label: `⚡ 살짝 밟기 (HP -${lowCost} → 다음 전투 연산 +50)`,
          cls: 'btn-primary',
          disabled: state.hp <= lowCost || cur >= 100,
          action: charge(lowCost, 50, '찌릿찌릿해! 머릿속 회로가 벌써 반쯤 달아올랐어~ 식기 전에 다음 방 가자, 빨리!'),
        },
        {
          label: `💥 한가운데서 풀충전 (HP -${highCost} → 첫 턴부터 오버클럭)`,
          cls: 'btn-danger',
          disabled: state.hp <= highCost || cur >= 100,
          action: charge(highCost, 100, '후하하핫!! 연산 100%!! 다음 녀석은 인사도 못 하고 증발이야♡ ...근데 나 지금 코피 나?'),
        },
        { label: '밟지 않고 돌아간다', action: () => ({ type: 'none' }) },
      ],
    };
  }

  // 33. Elite Alarm Bell: summon the floor elite for a best-of-4 gear relic, or steal the clapper
  if (eventId === 'evt_alarm_bell') {
    const st = getEffectiveStats(state, data);
    const mat = EVENT_FLOOR_MATERIAL[floorId];
    const stealChance = clampChance(0.45 + (st.agi - (10 + floorIndexOf(floorId) * 2)) * 0.015);
    const eliteId = EVENT_ELITE_MOB[floorId] || 'rust_sentinel';
    const eliteName = data.monstersById?.[eliteId]?.name || eliteId;
    return {
      type: 'modal',
      title: '🔔 봉인된 정예 경보종',
      body: `"절대 치지 마시오"라고 적힌 거대한 종. 치면 [${eliteName}]이(가) 보물을 들고 달려온다.\n종추에는 이 층의 강화 소재가 박혀 있다.`,
      choices: [
        {
          label: `🔔 있는 힘껏 친다! (강적 전투 → 미감정 장비, 4회 추첨 중 최고, ${eventRareText('gear', floorId, 4)})`,
          cls: 'btn-danger',
          action: () => {
            markDone();
            return {
              type: 'combat',
              mobId: eliteId,
              floorId,
              gem: { mood: 'panic', text: '데에에엥~♪ 치지 말라면 더 치고 싶... 어, 잠깐, 발소리가 왜 이렇게 커?!' },
              winGem: { mood: 'overclock', text: '배달 완료~ 정예가 직접 들고 온 보물이야! 역시 하지 말라는 건 해 봐야 한다니까♡' },
              onWin: () => {
                grantEventRelic(state, { kind: 'gear', floorId, label: `${floorId} 경보종 호위 장비` }, rng, 4);
              },
            };
          },
        },
        {
          label: mat
            ? `🤫 종추만 몰래 빼기 (민첩 ${st.agi} · 성공 ${pctText(stealChance)} → [${mat.name}] / 실패 시 기습)`
            : '🤫 이 층의 종추에는 소재가 없다',
          cls: 'btn-primary',
          disabled: !mat,
          action: () => {
            markDone();
            if (rng() < stealChance) {
              if (!state.materials) state.materials = {};
              state.materials[mat.key] = (state.materials[mat.key] || 0) + 1;
              return {
                type: 'message',
                gem: { mood: 'smug', text: `쉿~ [${mat.name}] 1개 슬쩍 완료♡ 이제 이 종은 평생 "틱" 소리밖에 못 내ㅋㅋ` },
              };
            }
            return {
              type: 'combat',
              mobId: EVENT_NORMAL_MOB[floorId] || 'goblin_raider',
              floorId,
              gem: { mood: 'panic', text: '땡그랑!! ...아, 아니야! 내가 떨어뜨린 거 아니야! 종이 먼저 미끄러졌어!!' },
            };
          },
        },
        { label: '착하게 안내문을 따른다', action: () => ({ type: 'none' }) },
      ],
    };
  }

  // 34. Toxic Valve: carries the B2F mist gimmick into one fight on any floor
  if (eventId === 'evt_toxic_valve') {
    const hasCape = hasGear(state, 'cape_alchemist');
    return {
      type: 'modal',
      title: '☣️ 역류하는 독안개 밸브',
      body: `온실에서 이어진 배관이 부글거린다. 안쪽 필터에 각인 결정이 끼어 있지만, 밸브를 열면 독안개 속에서 싸워야 한다. (매 턴 독 중첩)${hasCape ? '\n(🧥 방독 케이프 장착 중! 지속 피해 50% 감쇄)' : ''}`,
      choices: [
        {
          label: `☣️ 밸브를 연다! (독안개 전투 → 미감정 각인, 3회 추첨 중 최고, ${eventRareText('engraving', floorId, 3)})`,
          cls: 'btn-danger',
          action: () => {
            markDone();
            return {
              type: 'combat',
              mobId: EVENT_NORMAL_MOB[floorId] || 'goblin_raider',
              floorId,
              inToxicMist: true,
              gem: { mood: 'panic', text: '콜록! 냄새 진짜 최악이야!! 숨 참고 있을 테니까 빨리 끝내, 빨리!!' },
              winGem: { mood: 'happy', text: '푸하~! 필터에서 각인 결정 회수 완료♡ 머리에 냄새 밴 건 네가 책임져.' },
              onWin: () => {
                grantEventRelic(state, { kind: 'engraving', floorId, label: '독안개 필터의 각인 결정' }, rng, 3);
              },
            };
          },
        },
        {
          label: '🧪 해독제 1개로 정제한다 (다음 전투 보호막 +28 & 연산 +15)',
          cls: 'btn-primary',
          disabled: (state.antidotes || 0) < 1,
          action: () => {
            markDone();
            state.antidotes -= 1;
            addCarryShield(state, 28);
            addCarryCalc(state, 15);
            return {
              type: 'message',
              gem: { mood: 'smug', text: '독을 정제해서 방어막으로 재활용~ 연금술 학점도 만점이었던 거, 내가 말했었나?' },
            };
          },
        },
        { label: '코 막고 지나간다', action: () => ({ type: 'none' }) },
      ],
    };
  }

  // 35. Wandering Material Peddler (gold/shard sink)
  if (eventId === 'evt_wandering_peddler') {
    const mat = EVENT_FLOOR_MATERIAL[floorId] || EVENT_FLOOR_MATERIAL.B2F;
    const hasBlessing = Boolean(state.runBlessing && state.runBlessing.remaining > 0);
    return {
      type: 'modal',
      title: '🛒 떠돌이 소재 행상 마르모',
      body: '"던전 한복판까지 배달 왔수다! 위험수당 포함이라 좀 비싼 건 양해하시고~"\n자기 몸보다 큰 배낭을 멘 두더지 수인이 좌판을 편다.',
      choices: [
        {
          label: `⛏️ 강화 소재 [${mat.name}] 1개 (70G + 파편 15)`,
          cls: 'btn-gold',
          disabled: state.gold < 70 || state.shards < 15,
          action: () => {
            markDone();
            state.gold -= 70;
            state.shards -= 15;
            if (!state.materials) state.materials = {};
            state.materials[mat.key] = (state.materials[mat.key] || 0) + 1;
            return {
              type: 'message',
              gem: { mood: 'annoyed', text: `[${mat.name}] 샀어. 정예 때려잡으면 공짜인 걸 70골드에... 아니, 이건 시간을 산 거야. 천재의 시간은 비싸거든!` },
            };
          },
        },
        {
          label: hasBlessing ? '🍱 이미 다른 축복이 적용 중' : '🍱 두더지 도시락 (45G → 3전투 동안 시작 보호막 +18)',
          cls: 'btn-primary',
          disabled: hasBlessing || state.gold < 45,
          action: () => {
            markDone();
            state.gold -= 45;
            state.runBlessing = { id: 'meal', remaining: 3 };
            return {
              type: 'message',
              gem: { mood: 'happy', text: '냠... 어? 맛있잖아?! 지렁이 젤리만 빼면 완벽해! 그건 네가 먹어♡' },
            };
          },
        },
        { label: '구경만 한다', action: () => ({ type: 'none' }) },
      ],
    };
  }

  // 36. Ghost Librarian: pay for a skill book lead (35% the real book)
  if (eventId === 'evt_ghost_librarian') {
    const st = getEffectiveStats(state, data);
    const floorIdx = LOOT_FLOOR_ORDER.indexOf(floorId);
    const missing = (data.skills || []).filter(sk => sk.rarity !== '신화' && missingBook(state, sk));
    // Keep the original quest clues first, then let the librarian help with other books.
    const target = missing.find(sk => floorIdx >= SKILL_BOOK_DROP_RULES[sk.id]?.minFloorIdx)
      || missing.find(sk => !SKILL_BOOK_DROP_RULES[sk.id] && floorIdx >= LOOT_FLOOR_ORDER.indexOf(bookInfo(sk).floor));
    return {
      type: 'modal',
      title: '📘 유령 사서의 연체 창구',
      body: `"...연체료... 300년 치... 내세요..."\n반투명한 사서가 대출 카드를 내민다. 서가에는 ${target ? `[${target.name}] 스킬북의 대출 기록이 꽂혀 있다.` : '지금 필요한 스킬북이 없다.'}`,
      choices: [
        {
          label: target
            ? `📘 연체료 70G 대납 (35% [${target.name}] 스킬북 / 65% 입수처 단서)`
            : '📘 찾을 스킬북 없음',
          cls: 'btn-gold',
          disabled: !target || state.gold < 70,
          action: () => {
            markDone();
            state.gold -= 70;
            if (rng() < 0.35 && takeBook(state, target)) {
              return {
                type: 'message',
                gem: { mood: 'overclock', text: `[${target.name}] 스킬북 실물이야!! 도시로 돌아가서 가방에서 바로 읽자♡ 반납? 300년 뒤에 할게~` },
              };
            }
            const rule = SKILL_BOOK_DROP_RULES[target.id];
            if (!rule) {
              const { floor, wins } = bookInfo(target);
              return {
                type: 'message',
                gem: { mood: 'smug', text: `단서 확보! 도서관에서 [${target.name}] 추적을 켜 봐. ${floor}부터 더 깊은 층까지 최대 ${wins}번 이기면 스킬북을 얻을 수 있대!` },
              };
            }
            const mobs = rule.guaranteedMobs.map((id) => data.monstersById?.[id]?.name || id).join(', ');
            return {
              type: 'message',
              gem: { mood: 'smug', text: `단서 확보! [${target.name}] 스킬북은 [${mobs}] 처치나 ${rule.guaranteedPurpleFloors.join(', ')} 보라 상자에서 확정이래. 책 한 권에 70골드짜리 힌트라니, 양심 어디 갔어?` },
            };
          },
        },
        {
          label: '🕯️ 심야 속독 과외 (파편 18 → MP +15 & 다음 전투 연산 +30)',
          cls: 'btn-primary',
          disabled: state.shards < 18,
          action: () => {
            markDone();
            state.shards -= 18;
            state.mp = Math.min(st.maxMp, state.mp + 15);
            addCarryCalc(state, 30);
            return {
              type: 'message',
              gem: { mood: 'happy', text: '3초 만에 완독~ 사서가 놀라서 더 투명해졌어ㅋㅋ 예습 끝났으니까 다음 녀석은 내 숙제야!' },
            };
          },
        },
        { label: '조용히 책만 꽂아 두고 나온다', action: () => ({ type: 'none' }) },
      ],
    };
  }

  // 37. Hungry Tithe Altar (gold/shard sink)
  if (eventId === 'evt_tithe_altar') {
    const st = getEffectiveStats(state, data);
    let healMult = 1;
    if (hasActiveCursePenalty(state, data, 'pain_circuit')) healMult *= 0.5;
    if (hasActiveCursePenalty(state, data, 'deaths_edge')) healMult *= 0.5;
    const heal = Math.round(st.maxHp * 0.35 * healMult * healingMultiplier(state));
    return {
      type: 'modal',
      title: '🪙 배고픈 헌금 제단',
      body: `동전 투입구 모양의 입이 쩝쩝거린다. "성의... 성의를 보여라..."${healMult < 1 ? '\n(※ 회복 효율 저하 저주 활성 중)' : ''}`,
      choices: [
        {
          label: `🪙 30G 헌금 (HP +${heal})`,
          cls: 'btn-gold',
          disabled: state.gold < 30 || state.hp >= st.maxHp,
          action: () => {
            markDone();
            state.gold -= 30;
            state.hp = Math.min(st.maxHp, state.hp + heal);
            return {
              type: 'message',
              gem: { mood: 'happy', text: '후아~ 상처가 싹 아무네! 신앙심? 그런 건 없고 이건 그냥 병원비야♡' },
            };
          },
        },
        {
          label: '◆ 파편 40 봉헌 (70% 강화 안정제 / 30% 연금 해독제)',
          cls: 'btn-primary',
          disabled: state.shards < 40,
          action: () => {
            markDone();
            state.shards -= 40;
            if (rng() < 0.7) {
              state.stabilizers = (state.stabilizers || 0) + 1;
              return {
                type: 'message',
                gem: { mood: 'overclock', text: '[강화 안정제] 나왔다!! 상점에서 80골드 하는 거잖아! 이 제단, 단골 할까 봐♡' },
              };
            }
            state.antidotes = (state.antidotes || 0) + 1;
            return {
              type: 'message',
              gem: { mood: 'annoyed', text: '...해독제 한 병? 파편 40개 먹고 이걸 뱉어?! 야, 입 벌려! 다시 뱉어!!' },
            };
          },
        },
        { label: '못 본 척한다', action: () => ({ type: 'none' }) },
      ],
    };
  }

  // 38. Blood Pact Vault: HP for best-of-N gear relics
  if (eventId === 'evt_blood_vault') {
    const st = getEffectiveStats(state, data);
    const hasVestment = hasGear(state, 'vestment_blood');
    const mult = hasVestment ? 0.6 : 1;
    const smallCost = Math.max(1, Math.round(st.maxHp * 0.3 * mult));
    const bigCost = Math.max(1, Math.round(st.maxHp * 0.6 * mult));
    const openVault = (cost, rolls) => () => {
      markDone();
      state.hp = Math.max(1, state.hp - cost);
      const relic = grantEventRelic(state, { kind: 'gear', floorId, label: `${floorId} 혈맹 금고 장비` }, rng, rolls);
      const jackpot = rarityRank(relic) >= RARITY_ORDER.indexOf('희귀');
      return {
        type: 'message',
        gem: jackpot
          ? { mood: 'overclock', text: `터졌다!! (${relic.rolledRarity}) 유물이야!! 피 좀 뺀 보람이 있네♡ ...근데 나 왜 두 명으로 보여?` }
          : { mood: 'annoyed', text: `내 고귀한 피를 HP ${cost}어치나 먹고 (${relic.rolledRarity})?! 이 금고 완전 악덕 업주잖아!!` },
      };
    };
    return {
      type: 'modal',
      title: '🩸 혈맹의 봉인 금고',
      body: `피를 마신 만큼 더 좋은 유물을 골라 주는 금고. 바친 피가 많을수록 등급 추첨 횟수가 늘고, 가장 높은 등급 하나만 나온다.${hasVestment ? '\n(🩸 피의 계약 예복 공명! 바치는 HP 40% 감소)' : ''}`,
      choices: [
        {
          label: `🩸 한 모금 (HP -${smallCost} → 3회 추첨 중 최고, ${eventRareText('gear', floorId, 3)})`,
          cls: 'btn-primary',
          disabled: state.hp <= smallCost,
          action: openVault(smallCost, 3),
        },
        {
          label: `💀 한 바가지 (HP -${bigCost} → 7회 추첨 중 최고, ${eventRareText('gear', floorId, 7)})`,
          cls: 'btn-danger',
          disabled: state.hp <= bigCost,
          action: openVault(bigCost, 7),
        },
        { label: '헌혈은 사양한다', action: () => ({ type: 'none' }) },
      ],
    };
  }

  // 39. Cursed Reliquary: accept a socketed curse or a gear fracture for a best-of-N relic
  if (eventId === 'evt_cursed_reliquary') {
    const equippedGear = getAllEquippedGear(state).filter((g) => data.gearsById?.[g.id]);
    const openSlotGear = equippedGear.find(
      (g) => (g.engravings || []).length < (data.gearsById[g.id]?.slots || 0) + (g.extraSlots || 0)
    );
    const ownedIds = new Set(getAllEquippedEngravings(state).map((e) => e.id));
    const cursePool = RELIQUARY_CURSES.filter((id) => !ownedIds.has(id));
    const canCurse = Boolean(openSlotGear) && cursePool.length > 0;
    const fractureTarget = equippedGear
      .filter((g) => !g.fractured)
      .sort((a, b) => (b.enhance || 0) - (a.enhance || 0))[0];
    const fractureName = fractureTarget ? (data.gearsById[fractureTarget.id]?.name || fractureTarget.id) : '';
    return {
      type: 'modal',
      title: '⚱️ 저주받은 성유물함',
      body: '검은 사슬에 감긴 유물함이 속삭인다. "대가를... 네 몸에 새기거나, 네 장비에 새기거나..."\n저주는 귀환할 때까지 뺄 수 없고, 균열은 수리 전까지 DEF -3에 재조율이 막힌다.',
      choices: [
        {
          label: canCurse
            ? `🟣 몸으로 받는다 ([${data.gearsById[openSlotGear.id]?.name || openSlotGear.id}]에 무작위 저주 → 3회 추첨 중 최고, ${eventRareText('gear', floorId, 3)})`
            : '🟣 저주를 새길 빈 각인 슬롯 없음',
          cls: 'btn-danger',
          disabled: !canCurse,
          action: () => {
            markDone();
            const curseId = cursePool[Math.min(cursePool.length - 1, Math.floor(rng() * cursePool.length))];
            const curse = data.engravingsById[curseId];
            if (!Array.isArray(openSlotGear.engravings)) openSlotGear.engravings = [];
            openSlotGear.engravings.push({ uid: nextUid(state, 'e'), id: curseId, state: 'active', progress: 0 });
            clampVitals(state, data);
            const relic = grantEventRelic(state, { kind: 'gear', floorId, label: '저주 성유물함의 장비' }, rng, 3);
            return {
              type: 'message',
              gem: { mood: 'overclock', text: `[${curse.name}] 달라붙었어! (${curse.curseDesc}) 대신 (${relic.rolledRarity}) 유물 겟~ 저주 하나쯤은 이 천재한테 액세서리거든♡` },
            };
          },
        },
        {
          label: fractureTarget
            ? `⛓️ 장비로 받는다 ([${fractureName}] 균열 → 5회 추첨 중 최고, ${eventRareText('gear', floorId, 5)})`
            : '⛓️ 균열을 받을 멀쩡한 장비 없음',
          cls: 'btn-danger',
          disabled: !fractureTarget,
          action: () => {
            markDone();
            fractureTarget.fractured = true;
            clampVitals(state, data);
            const relic = grantEventRelic(state, { kind: 'gear', floorId, label: '저주 성유물함의 장비' }, rng, 5);
            return {
              type: 'message',
              gem: { mood: 'panic', text: `으악, [${fractureName}]에 금 갔어!! ...(${relic.rolledRarity}) 유물 나왔으니까 쌤쌤이야! 쌤쌤이라고 해 줘!!` },
            };
          },
        },
        { label: '사슬을 다시 감아 둔다', action: () => ({ type: 'none' }) },
      ],
    };
  }

  // 40. Relic Roulette: feed the lowest-rarity unidentified gear relic for a best-of-5 reroll
  if (eventId === 'evt_relic_roulette') {
    const stake = (state.unidentifiedRelics || [])
      .filter((r) => r?.kind === 'gear' && !Object.hasOwn(r, 'targetSlot') && rarityRank(r) >= 0)
      .sort((a, b) => rarityRank(a) - rarityRank(b))[0];
    const hasDice = hasGear(state, 'dice_gambler');
    const chance = hasDice ? 0.65 : 0.55;
    return {
      type: 'modal',
      title: '🎲 유물 먹는 룰렛',
      body: `"유물 하나 걸고 한 판? 이기면 업그레이드, 지면... 냠." 이빨 달린 룰렛이 군침을 흘린다.${hasDice ? '\n(🎲 쌍두 주사위 공명! 승률 +10%p)' : ''}${stake ? '' : '\n(걸 수 있는 미감정 장비 유물이 없다.)'}`,
      choices: [
        {
          label: stake
            ? `🎲 [${stake.label}] (${stake.rolledRarity}) + 20G 걸기 (승률 ${pctText(chance)} → 5회 추첨 중 최고, ${eventRareText('gear', floorId, 5)})`
            : '🎲 걸 유물 없음',
          cls: 'btn-danger',
          disabled: !stake || state.gold < 20,
          action: () => {
            const index = state.unidentifiedRelics.indexOf(stake);
            if (!stake || index < 0) return { ok: false, reason: 'not_found' };
            if (state.gold < 20) return { ok: false, reason: 'insufficient_gold' };
            markDone();
            state.gold -= 20;
            state.unidentifiedRelics.splice(index, 1);
            if (rng() < chance) {
              const relic = grantEventRelic(state, { kind: 'gear', floorId, label: '룰렛 당첨 장비' }, rng, 5);
              const text = `당첨~!! (${stake.rolledRarity}) 넣고 (${relic.rolledRarity}) 뽑았어! 도박은 나쁜 거지만 이기는 도박은 과학이야♡`;
              return {
                type: 'message',
                // One relic left and one came in, so main.js cannot detect the gain by list length
                reward: {
                  source: 'event',
                  title: '🎲 유물 룰렛 당첨',
                  items: [{ type: 'relic', name: relic.label, rarity: relic.rolledRarity, desc: '감정소에서 개봉', amount: 1 }],
                  gemLine: text,
                },
                gem: { mood: 'overclock', text },
              };
            }
            return {
              type: 'combat',
              mobId: 'mimic_greed',
              floorId,
              gem: { mood: 'panic', text: '삼켰어?! 내 유물을 진짜로 삼켰어!! 룰렛이 아니라 미믹이었잖아, 이 사기꾼아!!' },
            };
          },
        },
        {
          label: '🔧 룰렛 톱니를 분해한다 (탐욕의 미믹과 전투 → 승리 시 미감정 장비 1개)',
          cls: 'btn-primary',
          action: () => {
            markDone();
            return {
              type: 'combat',
              mobId: 'mimic_greed',
              floorId,
              gem: { mood: 'smug', text: '확률표도 안 붙여 놓은 도박 기계는 불법이거든? 압수 수색 들어간다~!' },
              winGem: { mood: 'happy', text: '뱃속에서 남의 유물까지 나왔어! 주인 없으면 내 거지~♡' },
              onWin: () => {
                grantEventRelic(state, { kind: 'gear', floorId, label: '룰렛 뱃속의 장비' }, rng);
              },
            };
          },
        },
        { label: '패가망신 전에 떠난다', action: () => ({ type: 'none' }) },
      ],
    };
  }

  return { type: 'none' };
}
