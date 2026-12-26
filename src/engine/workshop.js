/**
 * Town shop, Inn rest & blessings, field consumables, Equipment equipping, Engraving socketing,
 * Purification, Catalyst slot expansion, Enhancement (술식 조율) / Fracture repair, and Hidden Mutation synthesis logic.
 */

import {
  FLOOR_IDS,
  FLOOR_MATERIAL_KEYS,
  EQUIP_SLOT_ORDER,
  addProficiencyXp,
  healingMultiplier,
  proficiencyPrice,
  validId,
  validPresetName,
  hasActiveCursePenalty,
  isActiveCurse,
  isCommonEngraving,
  isFloorUnlocked,
  nextUid,
} from './state.js';
import { clampVitals, getEffectiveStats, getEnhanceBonus } from './stats.js';
import { grantUnidentifiedRelic } from './appraiser.js';
import { pickDialogue } from './dataLoader.js';

function inDungeonFail() {
  return {
    ok: false,
    reason: 'in_dungeon',
    gem: { mood: 'annoyed', text: '던전 탐사 중엔 도시 시설을 이용할 수 없어! 도시로 귀환한 뒤에 이용해 줘~' },
  };
}

export const INN_BLESSINGS = Object.freeze({
  meal: Object.freeze({
    id: 'meal',
    name: '특식 정찬',
    cost: 35,
    shield: 18,
    calc: 0,
    uses: 3,
    desc: '출정 후 3전투 동안 전투 시작 보호막 +18',
  }),
  warmup: Object.freeze({
    id: 'warmup',
    name: '마력 예열',
    cost: 40,
    shield: 0,
    calc: 20,
    uses: 3,
    desc: '출정 후 3전투 동안 전투 시작 연산 +20',
  }),
});

export const ENHANCE_TABLE = Object.freeze({
  1: Object.freeze({ gold: 20, shards: 8, materials: Object.freeze([]), catalysts: 0, success: 100, downgrade: 0, fracture: 0 }),
  2: Object.freeze({ gold: 35, shards: 14, materials: Object.freeze([]), catalysts: 0, success: 100, downgrade: 0, fracture: 0 }),
  3: Object.freeze({ gold: 55, shards: 22, materials: Object.freeze([]), catalysts: 0, success: 100, downgrade: 0, fracture: 0 }),
  4: Object.freeze({ gold: 80, shards: 32, materials: Object.freeze([]), catalysts: 0, success: 100, downgrade: 0, fracture: 0 }),
  5: Object.freeze({ gold: 110, shards: 44, materials: Object.freeze([]), catalysts: 0, success: 100, downgrade: 0, fracture: 0 }),
  6: Object.freeze({ gold: 150, shards: 60, materials: Object.freeze(['spore_core', 'power_coil']), catalysts: 1, success: 80, downgrade: 0, fracture: 20 }),
  7: Object.freeze({ gold: 200, shards: 80, materials: Object.freeze(['frost_prism', 'gravity_lens']), catalysts: 1, success: 70, downgrade: 15, fracture: 15 }),
  8: Object.freeze({ gold: 260, shards: 104, materials: Object.freeze(['memory_drop', 'ash_ember']), catalysts: 1, success: 55, downgrade: 25, fracture: 20 }),
  9: Object.freeze({ gold: 340, shards: 136, materials: Object.freeze(['silent_chime', 'golden_scale']), catalysts: 1, success: 40, downgrade: 35, fracture: 25 }),
  10: Object.freeze({ gold: 450, shards: 180, materials: Object.freeze(['debug_fragment', 'eternal_shard']), catalysts: 2, success: 30, downgrade: 40, fracture: 30 }),
});

const VALID_SHOP_KINDS = new Set([
  'potion',
  'antidote',
  'mana_capsule',
  'ward_charm',
  'mana_potion',
  'ether_ampoule',
  'unstable_mana_drink',
  'chant_elixir',
  'stabilizer',
  'suppressant',
  'gear',
  'engraving',
]);

export function getRestCost(state) {
  let highestIdx = 0;
  for (let i = 0; i < FLOOR_IDS.length; i += 1) {
    if (isFloorUnlocked(state, FLOOR_IDS[i])) {
      highestIdx = i;
    }
  }
  const n = highestIdx + 1; // B1F=1 .. B10F=10, EX=11
  return 3 * (n - 1);
}

export function restInTown(state, data) {
  if (state.inDungeon) return inDungeonFail();
  const st = getEffectiveStats(state, data);
  if (state.hp >= st.maxHp && state.mp >= st.maxMp) {
    return {
      ok: false,
      reason: 'already_full',
      cost: 0,
      gem: { mood: 'smug', text: 'HP랑 MP가 이미 꽉 찼잖아? 숙박비 아끼고 바로 던전 가자~' },
    };
  }
  const cost = getRestCost(state);
  if ((state.gold || 0) < cost) {
    return {
      ok: false,
      reason: 'insufficient_gold',
      cost,
      gem: { mood: 'annoyed', text: `여관 숙박비 ${cost}G가 모자라잖아! 포션이나 회복 샘으로 버텨야겠네~` },
    };
  }
  state.gold -= cost;
  state.hp = st.maxHp;
  state.mp = st.maxMp;
  state.winStreak = 0;
  return {
    ok: true,
    cost,
    gem: {
      mood: 'happy',
      text: pickDialogue(data, 'town_rest', {
        fallback: `도시 여관에서 푹 쉬고 HP·MP 풀충전 완료!${cost > 0 ? ` (${cost}G)` : ' (무료)'} 자, 다시 미궁 털러 가자~`,
      }),
    },
  };
}

export function buyInnBlessing(state, id) {
  if (state.inDungeon) return inDungeonFail();
  const cfg = INN_BLESSINGS[id];
  if (!cfg) return { ok: false, reason: 'unknown_blessing' };
  if (state.pendingBlessing) {
    return {
      ok: false,
      reason: 'already_booked',
      gem: {
        mood: 'smug',
        text: `이미 [${INN_BLESSINGS[state.pendingBlessing]?.name || state.pendingBlessing}] 축복이 예약돼 있어! 한 번에 하나만 가능해~`,
      },
    };
  }
  if ((state.gold || 0) < cfg.cost) {
    return {
      ok: false,
      reason: 'insufficient_gold',
      gem: { mood: 'annoyed', text: `[${cfg.name}] 예약엔 ${cfg.cost}G가 필요해!` },
    };
  }
  state.gold -= cfg.cost;
  state.pendingBlessing = id;
  return {
    ok: true,
    blessingId: id,
    cost: cfg.cost,
    gem: {
      mood: 'happy',
      text: `[${cfg.name}] 예약 완료! 다음 던전 출정 후 ${cfg.uses}전투 동안 효과가 적용돼♡`,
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
  const heal = Math.round(35 * mult * healingMultiplier(state));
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
  if (state.inDungeon) return inDungeonFail();
  const item = data.shopById?.[shopItemId];
  if (!item) return { ok: false, reason: 'unknown_item' };
  if (!VALID_SHOP_KINDS.has(item.kind)) return { ok: false, reason: 'invalid_kind' };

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

  if (item.kind === 'stabilizer') {
    state.stabilizers = (state.stabilizers || 0) + 1;
    return {
      ok: true,
      gem: {
        mood: 'happy',
        text: `강화 안정제 1개 확보! (보유 ${state.stabilizers}개) +7~10 조율 시 단계 하락만 막아 줘♡`,
      },
    };
  }

  if (item.kind === 'suppressant') {
    state.suppressants = (state.suppressants || 0) + 1;
    return {
      ok: true,
      gem: {
        mood: 'happy',
        text: `과부하 억제제 1개 확보! (보유 ${state.suppressants}개) 균열 장비 수리에 바로 쓸 수 있어~`,
      },
    };
  }

  if (item.kind === 'gear') {
    state.inventoryGear.push({
      uid: nextUid(state, 'g'),
      id: item.targetId,
      locked: false,
      extraSlots: 0,
      enhance: 0,
      fractured: false,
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

export function equipGear(state, data, gearUid, preferredSlot = null) {
  const gear = state.inventoryGear.find((x) => x.uid === gearUid);
  if (!gear) return { ok: false, reason: 'not_found' };

  const db = data.gearsById[gear.id];
  if (!db) return { ok: false, reason: 'invalid_gear' };

  if (db.slot === 'acc') {
    if (state.equipped.acc1 === gearUid) state.equipped.acc1 = null;
    else if (state.equipped.acc2 === gearUid) state.equipped.acc2 = null;
    else if (preferredSlot === 'acc1' || preferredSlot === 'acc2') state.equipped[preferredSlot] = gearUid;
    else if (!state.equipped.acc1) state.equipped.acc1 = gearUid;
    else state.equipped.acc2 = gearUid;
  } else {
    state.equipped[db.slot] = gearUid;
  }

  clampVitals(state, data);
  return { ok: true };
}

export function socketEngraving(state, data, gearUid, engUid) {
  if (state.inDungeon) return inDungeonFail();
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
  if (state.inDungeon) return inDungeonFail();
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
  if (state.inDungeon) return inDungeonFail();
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
  if (state.inDungeon) return inDungeonFail();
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
  addProficiencyXp(state, 'alchemy', 10);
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

export function getEnhanceQuote(state, data, uid, options = {}) {
  if (state.inDungeon) {
    return { ok: false, canEnhance: false, reason: 'in_dungeon' };
  }
  const gear = state.inventoryGear?.find((x) => x.uid === uid);
  if (!gear) {
    return { ok: false, canEnhance: false, reason: 'not_found' };
  }
  const db = data?.gearsById?.[gear.id];
  if (!db) {
    return { ok: false, canEnhance: false, reason: 'invalid_gear' };
  }
  const currentLevel = Math.max(0, Math.min(10, Math.trunc(Number(gear.enhance) || 0)));
  const fractured = Boolean(gear.fractured);
  if (options.expectedLevel !== undefined && options.expectedLevel !== null && options.expectedLevel !== currentLevel) {
    return { ok: false, canEnhance: false, reason: 'level_mismatch', currentLevel, fractured };
  }
  if (fractured) {
    return {
      ok: true,
      canEnhance: false,
      reason: 'fractured',
      uid,
      gearId: gear.id,
      slot: db.slot,
      currentLevel,
      targetLevel: Math.min(10, currentLevel + 1),
      fractured: true,
      cost: null,
      rates: null,
      canUseStabilizer: false,
      useStabilizer: false,
      currentBonus: getEnhanceBonus(db.slot, currentLevel),
      nextBonus: null,
    };
  }
  if (currentLevel >= 10) {
    return {
      ok: true,
      canEnhance: false,
      reason: 'max_level',
      uid,
      gearId: gear.id,
      slot: db.slot,
      currentLevel,
      targetLevel: 10,
      fractured: false,
      cost: null,
      rates: null,
      canUseStabilizer: false,
      useStabilizer: false,
      currentBonus: getEnhanceBonus(db.slot, currentLevel),
      nextBonus: null,
    };
  }

  const targetLevel = currentLevel + 1;
  const row = ENHANCE_TABLE[targetLevel];
  const gold = proficiencyPrice(state, 'alchemy', row.gold);
  const canUseStabilizer = targetLevel >= 7;
  const useStabilizer = Boolean(canUseStabilizer && options.useStabilizer);
  const missingMaterials = row.materials.filter((mKey) => (state.materials?.[mKey] || 0) < 1);

  let reason = null;
  if ((state.gold || 0) < gold) reason = 'insufficient_gold';
  else if ((state.shards || 0) < row.shards) reason = 'insufficient_shards';
  else if ((state.catalysts || 0) < row.catalysts) reason = 'insufficient_catalysts';
  else if (missingMaterials.length > 0) reason = 'insufficient_materials';
  else if (useStabilizer && (state.stabilizers || 0) < 1) reason = 'no_stabilizer';

  return {
    ok: true,
    canEnhance: reason === null,
    reason,
    uid,
    gearId: gear.id,
    slot: db.slot,
    currentLevel,
    targetLevel,
    fractured: false,
    cost: {
      gold,
      shards: row.shards,
      catalysts: row.catalysts,
      materials: [...row.materials],
      stabilizer: useStabilizer ? 1 : 0,
    },
    missingMaterials,
    rates: {
      success: row.success,
      downgrade: useStabilizer ? 0 : row.downgrade,
      protected: useStabilizer ? row.downgrade : 0,
      fracture: row.fracture,
    },
    canUseStabilizer,
    useStabilizer,
    currentBonus: getEnhanceBonus(db.slot, currentLevel),
    nextBonus: getEnhanceBonus(db.slot, targetLevel),
  };
}

export function enhanceGear(state, data, uid, options = {}, rng = Math.random) {
  if (state.inDungeon) return inDungeonFail();
  const quote = getEnhanceQuote(state, data, uid, options);
  if (!quote.ok || !quote.canEnhance) {
    const msgs = {
      level_mismatch: '장비 단계 정보가 바뀌었어! 다시 확인하고 시도해 줘.',
      fractured: '과부하 균열이 생긴 장비야! 과부하 억제제로 먼저 수리해야 재조율할 수 있어.',
      max_level: '이미 최고 +10 단계까지 완벽하게 조율됐어!',
      insufficient_gold: `술식 조율에 골드 ${quote.cost?.gold || 0}G가 필요해!`,
      insufficient_shards: `술식 조율에 마력 파편 ${quote.cost?.shards || 0}개가 필요해!`,
      insufficient_catalysts: `술식 조율에 심연의 촉매 ${quote.cost?.catalysts || 0}개가 필요해!`,
      insufficient_materials: '필요한 층별 핵심 소재가 부족해!',
      no_stabilizer: '강화 안정제가 없어! 상점에서 사거나 체크를 해제하고 시도해 줘.',
    };
    return {
      ok: false,
      reason: quote.reason || 'cannot_enhance',
      quote,
      gem: msgs[quote.reason] ? { mood: 'annoyed', text: msgs[quote.reason] } : undefined,
    };
  }

  const gear = state.inventoryGear.find((x) => x.uid === uid);
  const db = data.gearsById[gear.id];
  const { currentLevel, targetLevel, cost, useStabilizer } = quote;
  const row = ENHANCE_TABLE[targetLevel];

  // Deduct all costs once after validation succeeds.
  state.gold -= cost.gold;
  addProficiencyXp(state, 'alchemy', 5);
  state.shards -= cost.shards;
  state.catalysts -= cost.catalysts;
  state.materials = state.materials || {};
  for (const mKey of cost.materials) {
    state.materials[mKey] = (state.materials[mKey] || 0) - 1;
  }
  if (useStabilizer) {
    state.stabilizers -= 1;
  }

  let outcome = 'success';
  if (targetLevel <= 5) {
    // Safe range: zero RNG calls
    gear.enhance = targetLevel;
  } else {
    const raw = rng();
    const roll = Number.isFinite(raw) ? Math.max(0, Math.min(9999, Math.floor(raw * 10000))) : 0;
    const successBound = row.success * 100;
    const downgradeBound = (row.success + row.downgrade) * 100;

    if (roll < successBound) {
      gear.enhance = targetLevel;
      outcome = 'success';
    } else if (roll < downgradeBound) {
      if (useStabilizer) {
        gear.enhance = currentLevel;
        outcome = 'protected';
      } else {
        gear.enhance = Math.max(5, currentLevel - 1);
        outcome = 'downgrade';
      }
    } else {
      gear.enhance = currentLevel;
      gear.fractured = true;
      outcome = 'fracture';
    }
  }

  clampVitals(state, data);

  const gemByOutcome = {
    success: {
      mood: targetLevel >= 6 ? 'overclock' : 'happy',
      text: pickDialogue(data, 'enhance_ok', {
        fallback: `[${db.name}] +${gear.enhance} 술식 조율 성공♡`,
      }),
    },
    protected: {
      mood: 'smug',
      text: `휴우~ [${db.name}] 하락할 뻔했는데 강화 안정제가 +${gear.enhance} 단계를 딱 지켜 줬어!`,
    },
    downgrade: {
      mood: 'panic',
      text: `으악! [${db.name}] 조율 실패로 +${currentLevel} → +${gear.enhance} 하락했잖아...`,
    },
    fracture: {
      mood: 'panic',
      text: pickDialogue(data, 'enhance_overload', {
        fallback: `앗!! [${db.name}]에 과부하 균열이 생겼어! (장착 DEF -3) 과부하 억제제로 수리해 줘!`,
      }),
    },
  };

  return {
    ok: true,
    outcome,
    fromLevel: currentLevel,
    toLevel: gear.enhance,
    fractured: Boolean(gear.fractured),
    usedStabilizer: useStabilizer,
    cost,
    gem: gemByOutcome[outcome],
  };
}

export function clearFracture(state, data, uid) {
  if (state.inDungeon) return inDungeonFail();
  const gear = state.inventoryGear?.find((x) => x.uid === uid);
  if (!gear) return { ok: false, reason: 'not_found' };
  if (!gear.fractured) {
    return {
      ok: false,
      reason: 'not_fractured',
      gem: { mood: 'smug', text: '이 장비는 말짱하거든? 균열 난 장비에만 억제제를 써야지!' },
    };
  }
  if ((state.suppressants || 0) < 1) {
    return {
      ok: false,
      reason: 'no_suppressant',
      gem: { mood: 'annoyed', text: '과부하 억제제가 없어! 상점에서 45G에 챙겨 와~' },
    };
  }
  state.suppressants -= 1;
  gear.fractured = false;
  clampVitals(state, data);
  const db = data?.gearsById?.[gear.id];
  return {
    ok: true,
    uid,
    gem: {
      mood: 'happy',
      text: `[${db?.name || gear.id}] 과부하 균열 수리 완료! DEF -3 해제 & 다시 조율 가능해♡`,
    },
  };
}

export function synthesizeMutation(state, data, recipeIdx) {
  if (state.inDungeon) return inDungeonFail();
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

  addProficiencyXp(state, 'alchemy', 10);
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

function presetError(state, index) {
  if (state.inDungeon) return inDungeonFail();
  if (!Number.isInteger(index) || index < 0 || index >= 3) return { ok: false, reason: 'invalid_index' };
  return null;
}

export function savePreset(state, index, name) {
  const error = presetError(state, index);
  if (error) return error;
  if (!validPresetName(name)) return { ok: false, reason: 'invalid_name' };
  const skills = state.equippedSkills;
  if (!Array.isArray(skills) || skills.length !== 4 || new Set(skills).size !== 4 ||
      ![...skills].every((id) => validId(id) && state.unlockedSkills?.includes(id))) {
    return { ok: false, reason: 'invalid_loadout' };
  }
  const preset = {
    name: name.trim(),
    equipped: Object.fromEntries(EQUIP_SLOT_ORDER.map((slot) => [slot, state.equipped[slot] ?? null])),
    equippedSkills: [...skills],
  };
  state.presets[index] = preset;
  return { ok: true, index, preset: structuredClone(preset) };
}

export function deletePreset(state, index) {
  const error = presetError(state, index);
  if (error) return error;
  const deleted = state.presets[index] !== null;
  state.presets[index] = null;
  return { ok: true, index, deleted };
}

export function applyPreset(state, data, index) {
  const error = presetError(state, index);
  if (error) return error;
  const preset = state.presets[index];
  if (!preset) return { ok: false, reason: 'empty_preset' };

  // Reserve every valid saved choice before filling holes from the current loadout.
  const equipped = {};
  const skippedGear = [];
  const usedGear = new Set();
  function gearError(slot, uid) {
    const gear = state.inventoryGear.find((g) => g?.uid === uid);
    const db = gear && data.gearsById[gear.id];
    if (!validId(uid) || !db) return 'missing_gear';
    if (db.slot !== (slot.startsWith('acc') ? 'acc' : slot)) return 'slot_mismatch';
    return usedGear.has(uid) ? 'duplicate' : null;
  }
  for (const slot of EQUIP_SLOT_ORDER) {
    const uid = preset.equipped[slot];
    const reason = uid === null ? null : gearError(slot, uid);
    equipped[slot] = reason ? null : uid;
    if (reason) skippedGear.push({ slot, uid, reason });
    else if (uid !== null) usedGear.add(uid);
  }
  for (const { slot } of skippedGear) {
    const uid = state.equipped[slot];
    if (!gearError(slot, uid)) {
      equipped[slot] = uid;
      usedGear.add(uid);
    }
  }

  const skippedSkills = [];
  const usedSkills = new Set();
  function skillError(id) {
    if (!validId(id) || !Object.hasOwn(data.skillsById, id)) return 'unknown_skill';
    if (!state.unlockedSkills.includes(id)) return 'not_unlocked';
    return usedSkills.has(id) ? 'duplicate' : null;
  }
  const equippedSkills = Array.from({ length: 4 }, (_, i) => {
    const id = preset.equippedSkills[i];
    const reason = skillError(id);
    if (reason) {
      skippedSkills.push({ index: i, id, reason });
      return null;
    }
    usedSkills.add(id);
    return id;
  });
  for (const { index: i } of skippedSkills) {
    const choices = [state.equippedSkills[i], ...state.equippedSkills, ...state.unlockedSkills];
    const id = choices.find((candidate) => !skillError(candidate));
    if (!id) return { ok: false, reason: 'invalid_loadout' };
    equippedSkills[i] = id;
    usedSkills.add(id);
  }

  state.equipped = equipped;
  state.equippedSkills = equippedSkills;
  clampVitals(state, data);
  return { ok: true, index, equipped: { ...equipped }, equippedSkills: [...equippedSkills], skippedGear, skippedSkills };
}

export function craftTargetedRelic(state, data, slot, floorId, rng = Math.random) {
  if (state.inDungeon) return inDungeonFail();
  if (!['weapon', 'armor', 'acc'].includes(slot)) return { ok: false, reason: 'invalid_slot' };
  if (!FLOOR_IDS.includes(floorId)) return { ok: false, reason: 'invalid_floor' };
  if (!isFloorUnlocked(state, floorId)) return { ok: false, reason: 'floor_locked' };
  const materialKey = FLOOR_MATERIAL_KEYS[floorId];
  if (!materialKey) return { ok: false, reason: 'no_floor_material' };
  const cost = { materialKey, materialCount: 1, shards: 15, gold: 40 };
  if (!(state.materials?.[materialKey] >= cost.materialCount)) return { ok: false, reason: 'insufficient_materials' };
  if (!(state.shards >= cost.shards)) return { ok: false, reason: 'insufficient_shards' };
  if (!(state.gold >= cost.gold)) return { ok: false, reason: 'insufficient_gold' };

  const label = `${floorId} 연성 ${({ weapon: '무기', armor: '방어구', acc: '장신구' })[slot]} 유물`;
  const relic = grantUnidentifiedRelic(state, { kind: 'gear', source: 'event', floorId, targetSlot: slot, label }, rng, data);
  if (!relic) return { ok: false, reason: 'empty_pool' };
  state.materials[materialKey] -= cost.materialCount;
  state.shards -= cost.shards;
  state.gold -= cost.gold;
  return { ok: true, relic, cost };
}
