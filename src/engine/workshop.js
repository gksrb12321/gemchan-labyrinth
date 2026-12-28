import { usableEngravings } from './engravingCraft.js';
import { isForbidden, forbiddenCount, forbiddenLimit, MAX_FORBIDDEN, rankOf, recoveryRate } from './engravingEffects.js';
export { promoteEngraving, fuseForbidden, quoteEngravingCraft, applyEngravingCraft } from './engravingCraft.js';
/**
 * Town shop, Inn rest & blessings, field consumables, Equipment equipping, Engraving socketing,
 * Purification, Catalyst slot expansion, Enhancement (술식 조율) / Fracture repair, and Hidden Mutation synthesis logic.
 */

import {
  FLOOR_IDS,
  LEGACY_SLOTS as EQUIP_SLOT_ORDER,
  healingMultiplier,
  validId,
  validPresetName,
  isActiveCurse,
  isCommonEngraving,
  isFloorUnlocked,
  nextUid,
  addProficiencyXp,
} from './state.js';
import { awardAlchemyXp, townEffects, presetCount, workshopPrice, discounted } from './town.js';
import { clampVitals, getEffectiveStats, getEnhanceBonus } from './stats.js';
import { grantUnidentifiedRelic } from './appraiser.js';
import { canWear, normalizeGearTraits, createGear, getEnhanceLevel } from './gear.js';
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

const breakthroughs = {
  10: ['outer_rivet','spore_core','power_coil'],
  15: ['frost_prism','gravity_lens','memory_drop','ash_ember'],
  20: ['silent_chime','golden_scale','debug_fragment','eternal_shard'],
};
export function enhancementStep(n) {
  const stones = n >= 6 && n <= 9 ? n - 5 : 0;
  return Object.freeze({
    gold: stones ? 0 : 36 + 8*n + 4*n*n,
    shards: stones ? 0 : 20 + 4*n + 3*n*n,
    stones, catalysts: 0, materials: Object.freeze(breakthroughs[n] || []),
    success: n <= 5 ? 100 : n <= 10 ? 145 - 10*n : Math.max(10,45-2*(n-10)),
  });
}
// Common milestones for inventory tooltips. Quotes can go beyond this list.
export const ENHANCE_TABLE = Object.freeze(Object.fromEntries(
  Array.from({length:20},(_,i)=>[i+1,enhancementStep(i+1)])));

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
  return discounted(3*(n-1),townEffects(state,'inn').restCostDiscountPct);
}

import { equip, ownerOf, applyPartyPreset, savePartyPreset, memberView, member, canEdit, changed, fail } from './party.js';
export function restInTown(state, data) {
  if (state.inDungeon) return inDungeonFail();
  const members=state.party ?? [state];
  const maxima=members.map(m=>getEffectiveStats(state,data,m.id));
  if (members.every((m,i)=>m.hp>=maxima[i].maxHp && m.mp>=maxima[i].maxMp)) {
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
  members.forEach((m,i)=>{
    m.hp=maxima[i].maxHp; m.mp=maxima[i].maxMp;
    if (state.party) m.life='up';
  });
  if (state.party) state.revision++;
  state.winStreak = 0;
  if (townEffects(state,'inn').postRestFirstCombatShield) state.postRestShield=true;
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

export function innMenu(state) {
  const e=townEffects(state,'inn');
  const menu={};
  for (const b of Object.values(INN_BLESSINGS)) {
    const strength=1+(e.blessingPowerPct || 0)/100;
    const shield=Math.round(b.shield*strength), calc=Math.round(b.calc*strength);
    const uses=b.uses+(e.blessingUsesBonus || 0);
    const desc='출정 후 '+uses+'전투 동안 전투 시작 '+(shield?'보호막 +'+shield:'연산 +'+calc);
    menu[b.id]={...b,uses,shield,calc,desc};
  }
  if (e.unlockBlessing) menu[e.unlockBlessing.id]=e.unlockBlessing;
  return menu;
}

export function buyInnBlessing(state, id) {
  if (state.inDungeon) return inDungeonFail();
  const menu=innMenu(state);
  const cfg = Object.hasOwn(menu,id) && menu[id];
  if (!cfg) return { ok: false, reason: 'unknown_blessing' };
  const booked=[state.pendingBlessing,state.extraBooking].filter(Boolean);
  if (booked.includes(id) || booked.length >= (townEffects(state,'inn').maxBookedBlessings || 1)) {
    return {
      ok: false,
      reason: 'already_booked',
      gem: {
        mood: 'smug',
        text: `이미 예약한 축복이거나 예약 칸이 가득 찼어!`,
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
  if (state.pendingBlessing) state.extraBooking=id;
  else state.pendingBlessing = id;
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

function fieldItem(state, hero, use) {
  if (!canEdit(state)) return fail('busy');
  if (!member(state,hero)?.hp) return fail('invalid_target');
  const result=use(memberView(state,hero));
  return result.ok ? changed(state,result) : result;
}

export function useFieldPotion(state, data, hero='gemchan') {
  if (state.party) return fieldItem(state,hero,view=>useFieldPotion(view,data));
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
  mult *= recoveryRate(state,data);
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

export function useFieldManaPotion(state, data, kind, hero='gemchan') {
  if (state.party) return fieldItem(state,hero,view=>useFieldManaPotion(view,data,kind));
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
  if (state.party) {
    const result=buyShopItem(memberView(state,'gemchan'),data,shopItemId);
    return result.ok ? changed(state,result) : result;
  }
  if (state.inDungeon) return inDungeonFail();
  const item = data.shopById?.[shopItemId];
  if (!item) return { ok: false, reason: 'unknown_item' };
  if (!VALID_SHOP_KINDS.has(item.kind)) return { ok: false, reason: 'invalid_kind' };
  if (item.unlockFloor && !isFloorUnlocked(state,item.unlockFloor)) {
    return {ok:false,reason:'floor_locked',gem:{mood:'annoyed',text:item.unlockFloor+' 개방 후 구매할 수 있어.'}};
  }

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
        text: `강화 안정제 1개 확보! (보유 ${state.stabilizers}개) +6부터 균열 1회를 막아 줘♡`,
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
    state.inventoryGear.push(createGear(nextUid(state, 'g'), item.targetId));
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

export function equipGear(state, data, gearUid, preferredSlot = null, hero='gemchan') {
  if (state.party) {
    const m=state.party.find(x=>x.id===hero);
    const kind=data.gearsById[state.inventoryGear.find(g=>g.uid===gearUid)?.id]?.slot;
    if (!m || !kind) return {ok:false,reason:'invalid_gear'};
    const worn=ownerOf(state,gearUid);
    const slot=kind==='acc' ? preferredSlot || (m.equipped.acc1?'acc2':'acc1') : kind;
    if (worn?.hero===hero && kind==='acc') return equip(state,data,hero,worn.slot,null);
    return equip(state,data,hero,slot,gearUid);
  }
  const gear = state.inventoryGear.find((x) => x.uid === gearUid);
  if (!gear) return { ok: false, reason: 'not_found' };

  const db = data.gearsById[gear.id];
  if (!db) return { ok: false, reason: 'invalid_gear' };
  if (!canWear(state,gear)) return {ok:false,reason:'level_requirement',gem:{mood:'annoyed',text:'장착하려면 Lv.'+normalizeGearTraits(gear).reqLv+'이 필요해.'}};

  const next = { ...state.equipped };
  if (db.slot === 'acc') {
    if (next.acc1 === gearUid) next.acc1 = null;
    else if (next.acc2 === gearUid) next.acc2 = null;
    else if (preferredSlot === 'acc1' || preferredSlot === 'acc2') next[preferredSlot] = gearUid;
    else if (!next.acc1) next.acc1 = gearUid;
    else next.acc2 = gearUid;
  } else {
    next[db.slot] = gearUid;
  }

  if (forbiddenCount(state,next)>MAX_FORBIDDEN) return forbiddenLimit();
  state.equipped = next;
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

  if (isForbidden(state.engravingsBag[idx])) {
    const count = (state.party ? ownerOf(state,gearUid) : Object.values(state.equipped).includes(gearUid)) ? forbiddenCount(state) : gear.engravings.filter(isForbidden).length;
    if (count >= MAX_FORBIDDEN) return forbiddenLimit();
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
  const cost = workshopPrice(state,20,10,'purify');
  if (state.gold < cost.gold || state.shards < cost.shards) {
    return {
      ok: false,
      reason: 'insufficient_funds',
      gem: { mood: 'annoyed', text: `강제 정화엔 골드 ${cost.gold} + 파편 ${cost.shards}이 필요해!` },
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

  if (!target || isForbidden(target) || target.state !== 'active') return { ok: false, reason: 'not_purifiable' };
  const edb = data.engravingsById[target.id];
  if (edb?.mutated) return { ok: false, reason: 'mutated' };
  if (!isActiveCurse(target, data)) return { ok: false, reason: 'not_purifiable' };

  state.gold -= cost.gold;
  state.shards -= cost.shards;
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
  if (data.gearsById[gear.id]?.partyOnly) return {ok:false,reason:'fixed_slots'};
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
  if (db.slot==='core') return {ok:false,canEnhance:false,reason:'fixed_core'};
  const currentLevel = getEnhanceLevel(gear);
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
      targetLevel: currentLevel + 1,
      fractured: true,
      cost: null,
      rates: null,
      canUseStabilizer: false,
      useStabilizer: false,
      currentBonus: getEnhanceBonus(db, gear),
      nextBonus: null,
    };
  }
  const targetLevel = currentLevel + 1;
  if (!Number.isSafeInteger(targetLevel)) {
    return { ok: false, canEnhance: false, reason: 'invalid_level', currentLevel };
  }
  const row = enhancementStep(targetLevel);
  const {stones} = row;
  const {gold} = workshopPrice(state,row.gold,row.shards,'enhance');
  const e=townEffects(state,'workshop');
  const crackPct=30-(e.enhanceFractureChanceReducePct || 0);
  const failGain=5+(e.enhanceFailStabilityBonusPct || 0);
  if (![gold,row.shards].every(Number.isSafeInteger)) return { ok:false, canEnhance:false, reason:'invalid_level' };
  const stability = normalizeGearTraits(gear).stability;
  const success = Math.min(100,row.success+stability);
  const canUseStabilizer = targetLevel >= 6 && success < 100;
  const useStabilizer = Boolean(canUseStabilizer && options.useStabilizer);
  const missingMaterials = row.materials.filter((mKey) => (state.materials?.[mKey] || 0) < 1);

  let reason = null;
  if ((state.gold || 0) < gold) reason = 'insufficient_gold';
  else if ((state.shards || 0) < row.shards) reason = 'insufficient_shards';
  else if ((state.stones || 0) < stones) reason = 'insufficient_stones';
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
      gold, stones,
      shards: row.shards,
      catalysts: row.catalysts,
      materials: [...row.materials],
      stabilizer: useStabilizer ? 1 : 0,
    },
    missingMaterials,
    stability,crackPct,failGain,
    rates: { success, fracture: useStabilizer ? 0 : (100-success)*crackPct/100,
      protected: useStabilizer ? (100-success)*crackPct/100 : 0, unchanged:(100-success)*(100-crackPct)/100 },
    canUseStabilizer,
    useStabilizer,
    currentBonus: getEnhanceBonus(db, gear),
    nextBonus: getEnhanceBonus(db, {...gear,enhance:targetLevel}),
  };
}

export function enhanceGear(state, data, uid, options = {}, rng = Math.random) {
  if (state.inDungeon) return inDungeonFail();
  const quote = getEnhanceQuote(state, data, uid, options);
  if (!quote.ok || !quote.canEnhance) {
    const msgs = {
      level_mismatch: '장비 단계 정보가 바뀌었어! 다시 확인하고 시도해 줘.',
      fractured: '과부하 균열이 생긴 장비야! 과부하 억제제로 먼저 수리해야 재조율할 수 있어.',
      invalid_level: '강화 단계가 숫자로 정확히 표현할 수 있는 범위를 벗어났어.',
      insufficient_gold: `술식 조율에 골드 ${quote.cost?.gold || 0}G가 필요해!`,
      insufficient_shards: `술식 조율에 마력 파편 ${quote.cost?.shards || 0}개가 필요해!`,
      insufficient_stones: '강화석이 부족해! 전투에서 이기거나 장비를 분해해 봐.',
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
  const { currentLevel, targetLevel, cost, rates, useStabilizer } = quote;

  // Deduct all costs once after validation succeeds.
  state.gold -= cost.gold;
  addProficiencyXp(state, 'alchemy', 5);
  state.shards -= cost.shards;
  state.stones = (state.stones || 0) - cost.stones;
  const won = rates.success >= 100 || rng()*100 < rates.success;
  const crack = !won && rng() < quote.crackPct/100;
  const usedStabilizer = crack && useStabilizer;
  if (usedStabilizer) state.stabilizers--;
  gear.fractured = crack && !usedStabilizer;
  gear.stability = won ? 0 : quote.stability + quote.failGain;
  if (won) {
    gear.enhance = targetLevel;
    for (const key of cost.materials) state.materials[key]--;
  }
  const outcome = won ? 'success' : gear.fractured ? 'fracture' : usedStabilizer ? 'protected' : 'failure';
  const labels={atk:'출력',def:'내구',agi:'민첩',calc:'연산',maxHp:'최대 HP',maxMp:'최대 MP'};
  const gains=won?Object.entries(labels).flatMap(([key,label])=>{
    const n=quote.nextBonus[key]-quote.currentBonus[key];
    return n?[label+' +'+n]:[];
  }):[];
  const result = won ? ['+'+targetLevel+' 강화 성공',...gains].join(' · ') :
    (gear.fractured ? '균열 발생! 수리 후 재시도해.' : usedStabilizer ? '안정제가 균열을 막았어!' : '조율 실패!') +
    ' +' + currentLevel + ' 유지 · 안정도 +' + gear.stability + '%p';
  clampVitals(state, data);
  return {ok:true, outcome, fromLevel:currentLevel, toLevel:gear.enhance, fractured:gear.fractured,
    usedStabilizer, cost:{...cost,materials:won ? cost.materials : [],stabilizer:Number(usedStabilizer)},
    gem:{mood:won ? 'happy':'annoyed',text:won?result+' · '+db.name:'[' + db.name + '] ' + result}};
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

export function synthesizeMutation(state, data, recipeIdx, ingredientUids=null) {
  if (state.inDungeon) return inDungeonFail();
  const rec = data.mutationRecipes[recipeIdx];
  if (!rec) return { ok: false, reason: 'unknown_recipe' };
  if (isCommonEngraving(rec.a, data) || isCommonEngraving(rec.b, data)) {
    return { ok: false, reason: 'invalid_recipe' };
  }

  const usable = usableEngravings(state).sort((a,b)=>rankOf(a)-rankOf(b));
  const locate = (id,index) => state.engravingsBag.indexOf(usable.find(e => e.id === id &&
    (!ingredientUids || e.uid === ingredientUids[index])));
  const iA = locate(rec.a,0), iB = locate(rec.b,1);
  if (iA === -1 || iB === -1) {
    return {
      ok: false,
      reason: 'missing_ingredients',
      gem: { mood: 'annoyed', text: '재료 각인 둘 다 보관함에 빼 놓아야 변이 합성할 수 있어!' },
    };
  }

  const price = workshopPrice(state,rec.cost?.gold || 0,rec.cost?.shards || 0,'mutation');
  if (state.gold < price.gold || state.shards < price.shards) return {ok:false,reason:'insufficient_funds'};
  state.gold -= price.gold;
  state.shards -= price.shards;
  const [hi, lo] = iA > iB ? [iA, iB] : [iB, iA];
  state.engravingsBag.splice(hi, 1);
  state.engravingsBag.splice(lo, 1);
  state.engravingsBag.push({
    uid: nextUid(state, 'e'),
    id: rec.result,
    rank: 1,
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

  awardAlchemyXp(state,10);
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
  if (!Number.isInteger(index) || index < 0 || index >= presetCount(state)) return { ok: false, reason: 'invalid_index' };
  return null;
}

export function savePreset(state, index, name) {
  if (state.party) return savePartyPreset(state,index,name);
  const error = presetError(state, index);
  if (error) return error;
  if (!validPresetName(name)) return { ok: false, reason: 'invalid_name' };
  const skills = state.equippedSkills;
  if (!Array.isArray(skills) || skills.length !== 4 || new Set(skills).size !== 4 ||
      ![...skills].every((id) => validId(id) && state.unlockedSkills?.includes(id))) {
    return { ok: false, reason: 'invalid_loadout' };
  }
  if (forbiddenCount(state)>MAX_FORBIDDEN) return forbiddenLimit();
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
  if (state.party) return applyPartyPreset(state,data,index);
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
    if (!canWear(state,gear)) return 'level_requirement';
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

  if (forbiddenCount(state,equipped)>MAX_FORBIDDEN) return forbiddenLimit();
  state.equipped = equipped;
  state.equippedSkills = equippedSkills;
  clampVitals(state, data);
  return { ok: true, index, equipped: { ...equipped }, equippedSkills: [...equippedSkills], skippedGear, skippedSkills };
}

export const CRAFT_COST = Object.freeze({metal:1,shards:15,gold:40});

export function craftTargetedRelic(state, data, slot, floorId, rng = Math.random) {
  if (state.inDungeon) return inDungeonFail();
  if (!['weapon', 'armor', 'acc'].includes(slot)) return { ok: false, reason: 'invalid_slot' };
  if (!FLOOR_IDS.includes(floorId)) return { ok: false, reason: 'invalid_floor' };
  if (!isFloorUnlocked(state, floorId)) return { ok: false, reason: 'floor_locked' };
  const cost = {...CRAFT_COST,...workshopPrice(state,CRAFT_COST.gold,CRAFT_COST.shards,'craft')};
  if (!(state.metal >= cost.metal)) return {ok:false,reason:'insufficient_metal'};
  if (!(state.shards >= cost.shards)) return { ok: false, reason: 'insufficient_shards' };
  if (!(state.gold >= cost.gold)) return { ok: false, reason: 'insufficient_gold' };

  const label = `${floorId} 연성 ${({ weapon: '무기', armor: '방어구', acc: '장신구' })[slot]} 유물`;
  const relic = grantUnidentifiedRelic(state, { kind: 'gear', source: 'event', floorId, targetSlot: slot, label }, rng, data);
  if (!relic) return { ok: false, reason: 'empty_pool' };
  state.metal -= cost.metal;
  state.shards -= cost.shards;
  state.gold -= cost.gold;
  return { ok: true, relic, cost };
}
