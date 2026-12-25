/**
 * Town shop, Inn rest, field consumables, Equipment equipping, Engraving socketing,
 * Purification, Catalyst slot expansion, and Hidden Mutation synthesis logic.
 */

import { hasActiveCursePenalty, isActiveCurse, isCommonEngraving, nextUid } from './state.js';
import { clampVitals, getEffectiveStats } from './stats.js';
import { pickDialogue } from './dataLoader.js';

export function restInTown(state, data) {
  const st = getEffectiveStats(state, data);
  state.hp = st.maxHp;
  state.mp = st.maxMp;
  state.winStreak = 0;
  return {
    ok: true,
    gem: {
      mood: 'happy',
      text: pickDialogue(data, 'town_rest', {
        fallback: '도시 여관에서 푹 쉬고 HP·MP 풀충전 완료! 자, 다시 미궁 털러 가자~',
      }),
    },
  };
}

export function useFieldPotion(state, data) {
  if ((state.potions || 0) < 1) {
    return {
      ok: false,
      reason: 'no_potion',
      gem: { mood: 'annoyed', text: '포션이 다 떨어졌잖아! 상점에서 좀 사 와~' },
    };
  }
  const st = getEffectiveStats(state, data);
  if (state.hp >= st.maxHp) {
    return {
      ok: false,
      reason: 'full_hp',
      gem: { mood: 'smug', text: '체력 이미 꽉 찼는데 포션을 왜 마셔? 아껴 두라구~' },
    };
  }
  state.potions -= 1;
  let mult = 1.0;
  if (hasActiveCursePenalty(state, data, 'pain_circuit')) mult *= 0.5;
  if (hasActiveCursePenalty(state, data, 'deaths_edge')) mult *= 0.5;
  const heal = Math.round(35 * mult);
  state.hp = Math.min(st.maxHp, state.hp + heal);
  return {
    ok: true,
    heal,
    gem: {
      mood: 'happy',
      text: pickDialogue(data, 'use_hp_potion', {
        fallback: `가방에서 포션 꿀꺽! HP +${heal} 회복했어${mult < 1 ? ' (저주 회복 반감 적용)' : '~'}`,
      }),
    },
  };
}

const FIELD_MANA_POTIONS = Object.freeze({
  mana_potion: { stateKey: 'manaPotions', restore: 20, label: '초급 마력 회복 포션' },
  ether_ampoule: { stateKey: 'etherAmpoules', restore: 38, label: '고농축 에테르 앰플' },
});

export function useFieldManaPotion(state, data, kind) {
  const cfg = FIELD_MANA_POTIONS[kind];
  if (!cfg) return { ok: false, reason: 'invalid_kind' };
  if ((state[cfg.stateKey] || 0) < 1) {
    return {
      ok: false,
      reason: 'no_potion',
      gem: { mood: 'annoyed', text: `${cfg.label}이(가) 없잖아! 상점에서 좀 챙겨 와~` },
    };
  }
  const st = getEffectiveStats(state, data);
  if (state.mp >= st.maxMp) {
    return {
      ok: false,
      reason: 'full_mp',
      gem: { mood: 'smug', text: '마나가 이미 꽉 찼는데 왜 마셔? 아껴 두라구~' },
    };
  }
  state[cfg.stateKey] -= 1;
  state.mp = Math.min(st.maxMp, state.mp + cfg.restore);
  return {
    ok: true,
    restore: cfg.restore,
    gem: {
      mood: 'happy',
      text: pickDialogue(data, 'use_mp_potion', {
        fallback: `${cfg.label} 섭취! MP +${cfg.restore} 회복 완료♡`,
      }),
    },
  };
}

function pickInsufficientShopLine(data) {
  const list = data?.dialogues?.shop_action;
  if (Array.isArray(list) && list.length > 1) {
    const brokeLines = list.slice(1);
    const idx = Math.min(brokeLines.length - 1, Math.floor(Math.random() * brokeLines.length));
    return brokeLines[idx];
  }
  return '재화가 모자라잖아~ 던전 좀 더 털고 와!';
}

export function buyShopItem(state, data, shopItemId) {
  const item = data.shopById[shopItemId];
  if (!item) return { ok: false, reason: 'unknown_item' };

  const curKey = item.currency === 'shards' ? 'shards' : 'gold';
  if ((state[curKey] || 0) < item.cost) {
    return {
      ok: false,
      reason: 'insufficient_funds',
      gem: { mood: 'annoyed', text: pickInsufficientShopLine(data) },
    };
  }

  state[curKey] -= item.cost;

  if (item.kind === 'potion') {
    state.potions += 1;
    return {
      ok: true,
      gem: {
        mood: 'smug',
        text: data?.dialogues?.shop_action?.[0] || '회복 포션 1병 챙겼어. 혹시 또 맞고 앓을까 봐 미리 사 두는 거지~?',
      },
    };
  }

  if (item.kind === 'antidote') {
    state.antidotes = (state.antidotes || 0) + 1;
    return {
      ok: true,
      gem: { mood: 'happy', text: '연금 해독제 1병 확보! 독·화상·침묵 대비 확실하네~' },
    };
  }

  if (item.kind === 'mana_capsule') {
    const st = getEffectiveStats(state, data);
    state.mp = Math.min(st.maxMp, state.mp + 25);
    state.carryCalcGauge = Math.min(100, (state.carryCalcGauge || 0) + 30);
    return {
      ok: true,
      gem: {
        mood: 'overclock',
        text: `마력 응축 캡슐 섭취! MP +25 회복 & 다음 전투 연산 게이지 ${state.carryCalcGauge}/100 예열 완료♡`,
      },
    };
  }

  if (item.kind === 'ward_charm') {
    state.carryShield = Math.min(60, (state.carryShield || 0) + 28);
    return {
      ok: true,
      gem: {
        mood: 'smug',
        text: `위상 보호 부적 가동! 다음 전투 시작 시 보호막 +${state.carryShield} 자동 전개돼~`,
      },
    };
  }

  if (item.kind === 'mana_potion') {
    state.manaPotions = (state.manaPotions || 0) + 1;
    return {
      ok: true,
      gem: {
        mood: 'happy',
        text: data?.dialogues?.shop_action?.[0] || '초급 마력 회복 포션 1병 확보! 이제 마나 걱정 끝♡',
      },
    };
  }

  if (item.kind === 'ether_ampoule') {
    state.etherAmpoules = (state.etherAmpoules || 0) + 1;
    return {
      ok: true,
      gem: {
        mood: 'happy',
        text: data?.dialogues?.shop_action?.[0] || '고농축 에테르 앰플 1병 확보! 비상시에 쫙 들이켜자~',
      },
    };
  }

  if (item.kind === 'unstable_mana_drink') {
    state.unstableManaDrinks = (state.unstableManaDrinks || 0) + 1;
    return {
      ok: true,
      gem: {
        mood: 'overclock',
        text: '불안정 마력 드링크 1병 확보! AP 0으로 마나+연산 폭주, 자해는 self_curse니까 걱정 마♡',
      },
    };
  }

  if (item.kind === 'chant_elixir') {
    state.chantElixirs = (state.chantElixirs || 0) + 1;
    return {
      ok: true,
      gem: {
        mood: 'smug',
        text: data?.dialogues?.shop_action?.[0] || '영창 가속 엘릭서 1병 확보! 3턴 동안 마나 회복이 쏠쏠해질 거야~',
      },
    };
  }

  if (item.kind === 'gear') {
    state.inventoryGear.push({
      uid: nextUid(state, 'g'),
      id: item.targetId,
      extraSlots: 0,
      engravings: [],
    });
    const gdb = data.gearsById[item.targetId];
    return {
      ok: true,
      gem: { mood: 'happy', text: `[${gdb.name}] 구매 완료! 가방이나 공방에서 바로 갈아입어 보자♡` },
    };
  }

  if (item.kind === 'engraving') {
    state.engravingsBag.push({
      uid: nextUid(state, 'e'),
      id: item.targetId,
      state: 'active',
      progress: 0,
    });
    const edb = data.engravingsById[item.targetId];
    return {
      ok: true,
      gem: {
        mood: 'smug',
        text: `[${edb.name}] 각인 확보! 저주째로 굴릴지 변이 재료로 쓸지 기대되는데~?`,
      },
    };
  }

  return { ok: false, reason: 'invalid_kind' };
}

export function equipGear(state, data, gearUid) {
  const gear = state.inventoryGear.find((x) => x.uid === gearUid);
  if (!gear) return { ok: false, reason: 'not_found' };

  const db = data.gearsById[gear.id];
  if (!db) return { ok: false, reason: 'invalid_gear' };

  if (db.slot === 'acc') {
    if (state.equipped.acc1 === gearUid) state.equipped.acc1 = null;
    else if (state.equipped.acc2 === gearUid) state.equipped.acc2 = null;
    else if (!state.equipped.acc1) state.equipped.acc1 = gearUid;
    else state.equipped.acc2 = gearUid;
  } else {
    state.equipped[db.slot] = gearUid;
  }

  clampVitals(state, data);
  return { ok: true };
}

export function socketEngraving(state, data, gearUid, engUid) {
  const gear = state.inventoryGear.find((x) => x.uid === gearUid);
  const idx = state.engravingsBag.findIndex((x) => x.uid === engUid);
  if (!gear || idx === -1) return { ok: false, reason: 'not_found' };

  const db = data.gearsById[gear.id];
  const maxSlots = db.slots + (gear.extraSlots || 0);
  if (gear.engravings.length >= maxSlots) {
    return {
      ok: false,
      reason: 'slots_full',
      gem: {
        mood: 'annoyed',
        text: '각인 슬롯이 꽉 찼거든? 기존 각인을 빼거나 심연의 촉매로 슬롯을 뚫어 봐.',
      },
    };
  }

  const [eng] = state.engravingsBag.splice(idx, 1);
  gear.engravings.push(eng);
  clampVitals(state, data);

  const edb = data.engravingsById[eng.id];
  const isCommon = isCommonEngraving(edb);
  return {
    ok: true,
    gem: {
      mood: isCommon ? 'happy' : 'smug',
      text: isCommon
        ? `[${edb.name}] 전승 완료! 기본 능력치가 든든해졌어♡`
        : pickDialogue(data, 'engrave_transfer', {
            fallback: `[${edb.name}] 전승 완료! 저주 역이용 각 제대로 서는데?`,
          }),
    },
  };
}

export function unsocketEngraving(state, data, gearUid, engUid) {
  const gear = state.inventoryGear.find((x) => x.uid === gearUid);
  if (!gear) return { ok: false, reason: 'not_found' };

  const idx = gear.engravings.findIndex((x) => x.uid === engUid);
  if (idx === -1) return { ok: false, reason: 'not_found' };

  const [eng] = gear.engravings.splice(idx, 1);
  state.engravingsBag.push(eng);
  clampVitals(state, data);
  return { ok: true };
}

export function purifyEngraving(state, data, engUid) {
  if (state.gold < 20 || state.shards < 10) {
    return {
      ok: false,
      reason: 'insufficient_funds',
      gem: { mood: 'annoyed', text: '강제 정화엔 골드 20 + 파편 10이 필요해!' },
    };
  }

  let target = state.engravingsBag.find((x) => x.uid === engUid);
  if (!target) {
    for (const gear of state.inventoryGear) {
      const found = gear.engravings.find((x) => x.uid === engUid);
      if (found) {
        target = found;
        break;
      }
    }
  }

  if (!target || target.state !== 'active') return { ok: false, reason: 'not_purifiable' };
  const edb = data.engravingsById[target.id];
  if (edb?.mutated) return { ok: false, reason: 'mutated' };
  if (!isActiveCurse(target, data)) return { ok: false, reason: 'not_purifiable' };

  state.gold -= 20;
  state.shards -= 10;
  target.state = 'purified';
  clampVitals(state, data);

  return {
    ok: true,
    gem: {
      mood: 'annoyed',
      text: pickDialogue(data, 'engrave_purify', {
        fallback: '저주는 떼어 냈는데... 강제 정화라 옵션이 반 토막(50%) 났네. 실전 극복이 훨씬 이득인데 아쉽지 않아?',
      }),
    },
  };
}

export function expandGearSlot(state, data, gearUid) {
  const gear = state.inventoryGear.find((x) => x.uid === gearUid);
  if (!gear) return { ok: false, reason: 'not_found' };
  if (state.catalysts < 1) {
    return {
      ok: false,
      reason: 'no_catalyst',
      gem: { mood: 'annoyed', text: '심연의 촉매가 없어! 보라 상자나 수문장을 털어 와~' },
    };
  }
  state.catalysts -= 1;
  gear.extraSlots = (gear.extraSlots || 0) + 1;
  return {
    ok: true,
    gem: {
      mood: 'overclock',
      text: pickDialogue(data, 'enhance_ok', {
        fallback: '심연의 촉매 투입! 장비 각인 슬롯이 1칸 뚫렸어♡',
      }),
    },
  };
}

export function synthesizeMutation(state, data, recipeIdx) {
  const rec = data.mutationRecipes[recipeIdx];
  if (!rec) return { ok: false, reason: 'unknown_recipe' };
  if (isCommonEngraving(rec.a, data) || isCommonEngraving(rec.b, data)) {
    return { ok: false, reason: 'invalid_recipe' };
  }

  const iA = state.engravingsBag.findIndex((x) => x.id === rec.a);
  const iB = state.engravingsBag.findIndex((x) => x.id === rec.b);
  if (iA === -1 || iB === -1) {
    return {
      ok: false,
      reason: 'missing_ingredients',
      gem: { mood: 'annoyed', text: '재료 각인 둘 다 보관함에 빼 놓아야 변이 합성할 수 있어!' },
    };
  }

  const [hi, lo] = iA > iB ? [iA, iB] : [iB, iA];
  state.engravingsBag.splice(hi, 1);
  state.engravingsBag.splice(lo, 1);
  state.engravingsBag.push({
    uid: nextUid(state, 'e'),
    id: rec.result,
    state: 'overcome',
    progress: 1,
  });

  if (!state.discoveredRecipes) state.discoveredRecipes = [];
  if (rec.id && !state.discoveredRecipes.includes(rec.id)) {
    state.discoveredRecipes.push(rec.id);
  }
  if (!state.codex) state.codex = { seenMobs: {}, discoveredMutations: [] };
  if (!state.codex.discoveredMutations) state.codex.discoveredMutations = [];
  if (rec.id && !state.codex.discoveredMutations.includes(rec.id)) {
    state.codex.discoveredMutations.push(rec.id);
  }
  clampVitals(state, data);

  const resDb = data.engravingsById[rec.result];
  return {
    ok: true,
    resultId: rec.result,
    gem: {
      mood: 'overclock',
      text: pickDialogue(data, 'synth_mutate', {
        fallback: `히든 변이 대성공!! [${resDb.name}] 탄생이야♡ 도감 레시피에도 기록 완료!`,
      }),
    },
  };
}
