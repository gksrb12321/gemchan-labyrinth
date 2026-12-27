import { benefit, curse, convertsMagic, rankInfo } from './engravingEffects.js';
import { registerForbiddenHooks } from './engravingCombat.js';
/**
 * Registers all Stage 1~4 engravings (24 base + 8 hidden mutations = 32),
 * gear passives (36 items), and B1F~B8F + 5 Ambush monster hooks onto EventBus.
 */

import {
  getAllEquippedEngravings,
  findEquippedEngraving,
  hasActiveCursePenalty,
  hasGear,
  healingMultiplier,
  isActiveCurse,
  isCursePenaltyActive,
  nextUid,
} from './state.js';
import { damageTarget } from './waves.js';
import { getRelicEyeMultiplier } from './appraiser.js';
import { clampVitals, getEffectiveStats } from './stats.js';
import { pickDialogue } from './dataLoader.js';

export const TELEGRAPH_INTENTS = new Set([
  'heavy',
  'poison_detonate',
  'venoma_bloom',
  'proto_beam',
  'self_destruct',
  'frost_gaze',
  'freeze_slot',
  'pierce_beam',
  'gravity_strike',
  'inferno_overheat',
  'sever_calc',
  'silence_cast',
  'axiom_judgment',
  'omega_beam',
  'omega_mirror',
]);

export function partyEngravingHooks(state, data, hook) {
  const entries = [];
  for (const piece of getAllEquippedEngravings(state)) {
    const db = data.engravingsById[piece.id];
    if (!db?.partyOnly || !db.hooks.includes(hook)) continue;
    const info = rankInfo(data,piece);
    const bonus = {};
    for (const key of Object.keys(info.benefit)) bonus[key] = Math.round(benefit(data,piece,key));
    const cost = isCursePenaltyActive(state,data,piece) ? info.penalty : {};
    entries.push({piece,db,bonus,cost});
  }
  return entries;
}

export function progressEngraving(ctx, engId, amount = 1, uid = null) {
  const { state, data, combat, addLog, emitGem } = ctx;
  for (const eng of getAllEquippedEngravings(state)) {
    const db = data.engravingsById[eng.id];
    if (!db || db.forbidden || db.mutated || db.tier === 'common' || !db.target || db.target <= 0) continue;
    if (eng.id === engId && (uid === null || uid === eng.uid) && eng.state === 'active') {
      eng.progress = (eng.progress || 0) + amount;
      if (eng.progress >= rankInfo(data,eng).target) {
        eng.state = 'overcome';
        clampVitals(state, data);
        addLog(combat, `🌟 [${db.name}] 실전 극복 완료! 저주 소멸 + 강화 옵션 100% 유지!`, 'c-gold');
        if (!ctx.isPreview) {
          emitGem(
            'happy',
            pickDialogue(data, 'engrave_overcome', {
              fallback: `후훗, [${db.name}] 저주 완벽하게 길들였어♡ 역시 이 천재 젬쨩님이지~`,
            })
          );
        }
      }
    }
  }
}

export function registerCombatHooks(bus, actions) {
  registerForbiddenHooks(bus,actions);
  const {
    applyPlayerDamage,
    dealEnemyDamage,
    grantBonusAp,
    chooseCombatBranch,
    recordPreviewEffect,
  } = actions;
  const decideBranch = chooseCombatBranch || ((ctx, _key, chance) => ctx.rng() < chance);
  const recordPreview = recordPreviewEffect || (() => {});

  // 1. onTurnStart (AP start bonuses/penalties & flag resets are centralized in combat.js beginPlayerTurn)
  bus.on(
    'onTurnStart',
    (payload) => {
      const { ctx, turn } = payload;
      const { state, data, combat, addLog } = ctx;
      const st = getEffectiveStats(state, data);

      // ★ Zero Point Burst: HP <= 15 starts turn at 100% Overclock!
      if (findEquippedEngraving(state, 'mut_zero_point') && state.hp <= 15) {
        combat.calcGauge = 100;
        addLog(combat, '★ [제로 포인트 버스트] 빈사 임계! 즉시 연산 100% 오버클럭!!', 'c-gold');
      }

      // B6F Flooded Reservoir Curse Resonance (+5 calc per active curse)
      if (combat.reservoirFieldActive && st.activeCurses > 0) {
        const bonus = st.activeCurses * 5;
        combat.calcGauge = Math.min(100, combat.calcGauge + bonus);
        addLog(combat, `🌊 [B6F 저주 공명] 활성 저주 ${st.activeCurses}개 → 연산 +${bonus}!`, 'c-purple');
      }

      if (turn === 1) {
        if (hasActiveCursePenalty(state, data, 'status_converter')) {
          const added = curse(state,data,'status_converter','startSelfPoison');
          combat.playerPoison += added;
          addLog(combat, `💜 [상태이상 변환기] 저주 활성 — 본인 독 +${added}중첩 (화력 연료화!)`, 'c-purple');
        }
        if (hasGear(state, 'grimoire_blank')) {
          addLog(combat, '📖 [디버거의 백지 마도서] 첫 턴 모든 스킬 MP 0 + 약점 노출!', 'c-gold');
        }
        return;
      }

      // Staff Hourglass saved AP payoff (max 2 units)
      if (combat.hourglassSavedAp > 0 && hasGear(state, 'staff_hourglass')) {
        const units = Math.min(2, combat.hourglassSavedAp);
        const calcGain = units * 25;
        const shGain = units * 14;
        combat.calcGauge = Math.min(100, combat.calcGauge + calcGain);
        combat.shield += shGain;
        addLog(combat, `⏳ [시간 역행의 모래지팡이] 잔여 AP ${units} → 연산 +${calcGain}, 보호막 +${shGain}!`, 'c-gold');
        combat.hourglassSavedAp = 0;
      }

      // MP Regeneration
      let mpRegen = data.statsConfig.combatConstants.mpRegenPerTurn;
      if (hasGear(state, 'tome_overload')) mpRegen += 3;
      if ((combat.chantElixirTurns || 0) > 0) {
        combat.chantElixirTurns -= 1;
        mpRegen += 6;
        addLog(
          combat,
          `✨ [영창 가속 엘릭서] MP 자연 회복 +6 추가! (잔여 ${combat.chantElixirTurns}턴)`,
          'c-cyan'
        );
      }

      if (hasActiveCursePenalty(state, data, 'mana_siphon') || curse(state,data,'ff_phantom_siphon','naturalMpRegenBlocked')) {
        mpRegen = 0;
        addLog(combat, '💜 [마나 착취] 저주 활성 — 자연 MP 회복 차단!', 'c-purple');
      }

      mpRegen -= curse(state,data,'blade_flash','startTurnMpLoss');

      if (mpRegen !== 0) {
        state.mp = Math.max(0, Math.min(st.maxMp, state.mp + mpRegen));
      }
      payload.mpRegenApplied = mpRegen;
    },
    { id: 'eng_turn_start', priority: 10 }
  );

  // 2. onSkillCast (skillsCastThisTurn, paidSkillsCastThisTurn, lastSkillId/BaseAp, mpSpent are updated once in useCombatSkill)
  bus.on(
    'onSkillCast',
    (payload, meta) => {
      const { ctx, skill, isOverclock, mpSpent = 0 } = payload;
      const { state, data, combat, addLog, emitGem } = ctx;
      const st = getEffectiveStats(state, data);

      // B8F Boss Grand Inquisitor: 2 consecutive pure magic spells trigger Silence Counter!
      const convertedToPhys = Boolean(convertsMagic(state));
      if (skill.kind === 'magic' && !convertedToPhys) {
        combat.magicCastCountThisTurn = (combat.magicCastCountThisTurn || 0) + 1;
        if (
          combat.enemy.passive === 'inquisitor_anti_magic' &&
          combat.magicCastCountThisTurn >= 2 &&
          combat.enemy.hp > 0
        ) {
          addLog(combat, '🔕 [무음의 대심문관] 마법 2연속 감지! 즉시 침묵 반격(30)!', 'c-red');
          if (!st.silenceImmune) combat.playerSilenced = true;
          emitGem('panic', '으악! 마법 두 번 연속 썼다고 침묵 반격이 날아오잖아?! 물리 스킬 섞어 써!!');
          applyPlayerDamage(ctx, 30, 'external_attack', meta.nextDepth, {
            effectId: 'inquisitor_counter',
            label: '무음 대심문관 침묵 반격',
          });
        }
      }

      // Mad Chain: after 2 paid casts, 3rd AP-1 skill costs AP 0 (once/turn). Progress on 3+ casts (once/turn).
      const mc = findEquippedEngraving(state, 'mad_chain');
      if (mc) {
        if (
          !combat.blockChantRefund &&
          combat.skillsCastThisTurn === 2 &&
          combat.paidSkillsCastThisTurn === 2 &&
          !combat.chainFreeUsedThisTurn
        ) {
          combat.chainFreeReady = true;
          recordPreview(ctx, { type: 'note', text: '다음 AP1 스킬 무료' });
          addLog(combat, '⚡ [광기의 연쇄] 유료 2회 시전! 다음 원가 AP 1 스킬 AP 0!', 'c-gold');
        }
        if (combat.skillsCastThisTurn >= 3 && !combat.madChainProgressedThisTurn) {
          combat.madChainProgressedThisTurn = true;
          progressEngraving(ctx, 'mad_chain', 1);
        }
      }

      // Akashic Accel: 3+ casts reserve next turn AP +1 (blocked if this turn's +1 came from reserve only)
      const ak = findEquippedEngraving(state, 'mut_akashic_accel');
      if (
        ak && !combat.blockChantRefund &&
        combat.skillsCastThisTurn >= 3 &&
        !combat.akashicStartFromReserveOnly &&
        !combat.akashicBonusApNextTurn
      ) {
        combat.akashicBonusApNextTurn = true;
        recordPreview(ctx, { type: 'note', text: '아카식 다음 턴 AP +1 예약' });
        addLog(combat, '★ [아카식 가속] 1턴 3회 시전 달성! 다음 턴 AP +1 예약!', 'c-gold');
      }

      if (mpSpent >= 14 && hasGear(state, 'spring_perpetual')) {
        const beforeCalc = combat.calcGauge;
        combat.calcGauge = Math.min(100, beforeCalc + 20);
        recordPreview(ctx, {
          type: 'calc_gain',
          source: 'spring_perpetual',
          appliedGain: combat.calcGauge - beforeCalc,
        });
        addLog(combat, '⏱️ [역류하는 영구 태엽] 고마나 소모 역류! 연산 +20!', 'c-cyan');
      }

      if ((skill.kind === 'physical' || convertedToPhys) && hasGear(state, 'brooch_spellblade')) {
        combat.nextMagicBonus = (combat.nextMagicBonus || 0) + 0.25;
        recordPreview(ctx, {
          type: 'next_magic_bonus',
          source: 'brooch_spellblade',
          amount: 0.25,
        });
        addLog(combat, '🗡️ [마검사의 칼집 브로치] 다음 마법 위력 +25%!', 'c-cyan');
      }

      if (isOverclock) {
        // Gem-chan's Spare Ribbon: 1/combat keeps calcGauge at 100 after Overclock!
        if (hasGear(state, 'ribbon_gemchan') && !combat.ribbonKeepUsed) {
          combat.ribbonKeepUsed = true;
          combat.calcGauge = 100;
          recordPreview(ctx, { type: 'note', text: '예비 리본 연산 100 유지' });
          addLog(combat, '🎀 [젬쨩의 예비 리본] 오버클럭 발동 후 연산 게이지 100 유지!!', 'c-gold');
        }
        if (
          hasActiveCursePenalty(state, data, 'runaway_chant') &&
          !findEquippedEngraving(state, 'mut_infinite_core')
        ) {
          combat.overclockExhaustNextTurn = true;
          recordPreview(ctx, { type: 'note', text: '오버클럭 탈진 (다음 턴 AP -1)' });
        }

        if (hasGear(state, 'capacitor_overvolt') && combat.enemy.hp > 0) {
          addLog(combat, '⚡ [과전류 축전기] 오버클럭 추가 번개 방전!', 'c-gold');
          dealEnemyDamage(
            ctx,
            Math.max(1, Math.round(st.atk * 0.6)),
            {
              kind: 'physical',
              label: '과전류 번개',
              isFollowUp: true,
              source: 'capacitor_overvolt',
            },
            meta.nextDepth
          );
        }
      }
    },
    { id: 'core_and_eng_skill_cast', priority: 10 }
  );

  // 3. onHit
  bus.on(
    'onHit',
    (payload) => {
      const { ctx, dealt, isCrit, isFollowUp, appliedPoison, isTelegraphed } = payload;
      const { state, data, combat, addLog, emitGem } = ctx;
      const st = getEffectiveStats(state, data);

      if (!isCrit && !isFollowUp) {
        if (hasActiveCursePenalty(state, data, 'unstable_amp')) {
          const before = state.mp;
          state.mp = Math.max(0, state.mp - curse(state,data,'unstable_amp','nonCritMpLoss'));
          const lost = before - state.mp;
          if (lost > 0) {
            recordPreview(ctx, { type: 'note', text: `불안정한 증폭 비치명 MP -${lost}` });
            addLog(combat, `💜 [불안정한 증폭] 비치명타 반동! MP -${lost}`, 'c-purple');
          }
        }
      }

      if (isTelegraphed && !isFollowUp) progressEngraving(ctx, 'weakness_sight', 1);

      // Frost Shackle: 30% chance weakens enemy next attack by -30%
      const fs = findEquippedEngraving(state, 'frost_shackle');
      if (fs && !isFollowUp && !combat.enemyWeakened && combat.enemy.hp > 0) {
        const chance = benefit(data,fs,'weakenChancePct')/100;
        if (decideBranch(ctx, 'frost_shackle', chance, { label: '서리의 족쇄' })) {
          combat.enemyWeakened = true;
          combat.weakenPct = benefit(data,fs,'enemyAtkReducePct');
          addLog(combat, `❄️ [서리의 족쇄] 적의 다음 턴 공격력 -${combat.weakenPct}% 약화!`, 'c-cyan');
        }
      }

      let totalPoisonApplied = appliedPoison || 0;
      const ti = findEquippedEngraving(state, 'toxin_inject');
      if (ti && !isFollowUp && combat.enemy.hp > 0) {
        const stacks = Math.round(benefit(data,ti,'enemyPoisonAdd'));
        combat.enemy.poison = (combat.enemy.poison || 0) + stacks;
        totalPoisonApplied += stacks;
        recordPreview(ctx, { type: 'enemy_poison_added', source: 'toxin_inject', stacks });
        addLog(combat, `☠️ [독소 주입] 적에게 독 +${stacks}중첩!`, 'c-green');
      }

      if (totalPoisonApplied > 0 && hasGear(state, 'wand_venom') && !isFollowUp && combat.enemy.hp > 0) {
        const bonusDmg = Math.max(1, Math.round(st.atk * 0.3));
        const hpLoss = damageTarget(ctx, bonusDmg);
        recordPreview(ctx, {
          type: 'enemy_hit',
          source: 'wand_venom',
          kind: 'status',
          critRate: 0,
          isCrit: false,
          forced: false,
          hpDamage: hpLoss,
          absorbed: 0,
          reflected: 0,
          reason: 'wand_venom',
          label: '독액 응축 완드',
        });
        addLog(combat, `🧪 [독액 응축 완드] 상태이상 추가 피해 -${bonusDmg}!`, 'c-green');
      }

      if (dealt > 0 && (combat.enemy.poison > 0 || combat.enemy.burn > 0) && hasGear(state, 'bracelet_leech')) {
        let healMult = 1 - curse(state,data,'pain_circuit','healPenaltyPct')/100;
        if (combat.furnaceFieldActive) healMult *= 0.6;
        const heal = Math.max(1, Math.round(dealt * 0.1 * healMult * healingMultiplier(state, combat)));
        const beforeHp = state.hp;
        state.hp = Math.min(st.maxHp, beforeHp + heal);
        const actualHeal = Math.max(0, state.hp - beforeHp);
        recordPreview(ctx, {
          type: 'player_heal',
          source: 'bracelet_leech',
          amount: actualHeal,
          raw: heal,
        });
        addLog(combat, `🩸 [흡혈 가시 팔찌] 상태이상 대상 흡혈 HP +${heal}`, 'c-green');
      }

      // B2F: spore_vine reflects poison
      if (combat.enemy.passive === 'spore_reflect_poison' && !isFollowUp && combat.enemy.hp > 0) {
        combat.playerPoison += 1;
        recordPreview(ctx, { type: 'note', text: '포자 반사 내 독 +1' });
        addLog(combat, '🍄 [포자 반사] 덩굴이 독 포자 +1중첩을 뿜었다!', 'c-purple');
      }

      // B2F: vial_chimera berserk at <= 50% HP
      if (
        combat.enemy.passive === 'chimera_berserk' &&
        !combat.enemy.berserk &&
        combat.enemy.hp > 0 &&
        combat.enemy.hp <= combat.enemy.maxHp * 0.5
      ) {
        combat.enemy.berserk = true;
        combat.enemy.poison = 0;
        recordPreview(ctx, { type: 'note', text: '시험관 키메라 폭주 (적 독 제거)' });
        addLog(combat, '🔥 [시험관 키메라] 독을 흡수하고 폭주 돌입! 공격력 1.75배!', 'c-red');
        emitGem('panic', '어, 어라?! 시험관 깨뜨렸더니 독 빨아먹고 폭주했잖아?! 결계 단단히 쳐!');
      }

      // B3F Boss Prototype-03 & B10F Final Boss Omega Bug: concentration break on Crit
      if (
        (combat.enemy.passive === 'boss_overclock_mirror' || combat.enemy.passive === 'omega_3phase') &&
        isCrit &&
        combat.enemy.calcGauge > 0
      ) {
        const drop = Math.min(combat.enemy.calcGauge, 30);
        combat.enemy.calcGauge = Math.max(0, combat.enemy.calcGauge - 30);
        addLog(combat, `⚡ [거울전 교란!] 치명타 직격으로 ${combat.enemy.name} 연산 게이지 -${drop}!`, 'c-cyan');
      }

      // B4F: Frost Skeleton gaze interrupted by Crit
      if (combat.enemy.passive === 'frost_gaze_interrupt' && isCrit && isTelegraphed) {
        combat.enemyGazeInterrupted = true;
        addLog(combat, '💥 [시선 차단!] 치명타로 서리 해골의 동결 시선을 끊었다!', 'c-cyan');
      }

      // B6F Boss Mirage: summons 2 clones at <= 50% HP, Crit breaks 1 clone!
      if (combat.enemy.passive === 'mirage_clones' && combat.enemy.hp > 0) {
        if (!combat.enemy.clonesTriggered && combat.enemy.hp <= combat.enemy.maxHp * 0.5) {
          combat.enemy.clonesTriggered = true;
          combat.enemy.mirageClones = 2;
          addLog(combat, '🌊 [미라주: 기억 분신 2체 소환!] 분신이 남은 동안 받는 피해 -50%! 치명타로 간파하라!', 'c-purple');
          emitGem('panic', '분신이 둘이나 튀어나왔어?! 치명타 꽂아서 가짜 환영부터 찢어 버려!');
        } else if (combat.enemy.mirageClones > 0 && isCrit) {
          combat.enemy.mirageClones -= 1;
          addLog(
            combat,
            `💥 [환영 간파!] 치명타로 미라주 분신 1체 붕괴! (잔여 분신 ${combat.enemy.mirageClones})`,
            'c-gold'
          );
        }
      }

      // B7F Elite Furnace Guard: Crit shatters DEF 45 armor for 2 turns (takes 2x damage!)
      if (combat.enemy.passive === 'armor_shatter_on_crit' && isCrit && combat.enemy.hp > 0) {
        combat.enemy.armorShatteredTurns = 2;
        addLog(combat, '💥 [장갑 파괴!!] 치명타 직격으로 용광로 수호병 철갑 붕괴 — 2턴간 피해 2배!', 'c-gold');
      }

      // Ambush: gremlin_thief hit loot
      if (combat.enemy.passive === 'gremlin_loot_flee' && dealt > 0) {
        state.gold += 3;
        state.shards += 1;
        addLog(combat, '🪙 [술식 도둑 그렘린] 전리품 짤랑! 골드 +3, 파편 +1!', 'c-gold');
      }
    },
    { id: 'eng_and_mob_on_hit', priority: 10 }
  );

  // 4. onCrit
  bus.on(
    'onCrit',
    (payload, meta) => {
      const { ctx, critRefundAp, isFollowUp } = payload;
      const { state, data, combat, addLog, rng } = ctx;
      const st = getEffectiveStats(state, data);

      combat.critsThisCombat = (combat.critsThisCombat || 0) + 1;

      const ua = findEquippedEngraving(state, 'unstable_amp');
      if (ua && ua.state === 'active') {
        ua.progress = combat.critsThisCombat;
        if (ua.progress >= rankInfo(data,ua).target) {
          ua.state = 'overcome';
          clampVitals(state, data);
          addLog(combat, `🌟 [불안정한 증폭] 한 전투 치명타 ${ua.progress}회 달성! 실전 극복 완료!`, 'c-gold');
          ctx.emitGem('happy', `크큭, 치명타 ${ua.progress}방 꽂아서 [불안정한 증폭]까지 길들여 버렸네♡`);
        }
      }

      // Blade priority first, then Rapier Flash — capped at +1 per cast and +2 total bonus AP/turn
      if (critRefundAp > 0 && !isFollowUp && !combat.bladeCritApUsedThisTurn) {
        const gained = grantBonusAp(
          ctx,
          'blade',
          '✨ 치명타 보너스! AP +1 페이백!'
        );
        if (gained > 0) {
          combat.bladeCritApUsedThisTurn = true;
          recordPreview(ctx, { type: 'note', text: '치명타 AP +1' });
        }
      }

      if (hasGear(state, 'rapier_flash') && !isFollowUp && !combat.rapierCritApUsedThisTurn) {
        const gained = grantBonusAp(
          ctx,
          'rapier_flash',
          '⚔️ [섬광의 마검사 세검] 치명타 발동! AP +1!'
        );
        if (gained > 0) {
          combat.rapierCritApUsedThisTurn = true;
          recordPreview(ctx, { type: 'note', text: '치명타 AP +1' });
        }
      }

      const fe = findEquippedEngraving(state, 'flame_engrave');
      if (fe && combat.enemy.hp > 0) {
        const stacks = Math.round(benefit(data,fe,'critEnemyBurnAdd'));
        combat.enemy.burn = (combat.enemy.burn || 0) + stacks;
        recordPreview(ctx, { type: 'enemy_burn_added', source: 'flame_engrave', stacks });
        addLog(combat, `🔥 [화염 각인] 치명타 점화! 적 화상 +${stacks}중첩!`, 'c-amber');
      }

      const bf = findEquippedEngraving(state, 'blade_flash');
      if (bf && !isFollowUp && combat.enemy.hp > 0) {
        const ratio = benefit(data,bf,'critLightningAtkPct')/100;
        progressEngraving(ctx, 'blade_flash', 1);
        const triggers =
          hasGear(state, 'book_bug_notes') &&
          decideBranch(ctx, 'book_bug_notes', 0.25, { label: '결함의 주석서' })
            ? 2
            : 1;
        if (triggers === 2) addLog(combat, '📕 [금서: 결함의 주석서] 각인 트리거 2회 연쇄 발동!!', 'c-gold');
        for (let t = 0; t < triggers; t += 1) {
          if (combat.enemy.hp <= 0) break;
          addLog(combat, '⚡ [칼날의 섬광] 치명타 번개 추가타 발동!', 'c-gold');
          dealEnemyDamage(
            ctx,
            Math.max(1, Math.round(st.atk * ratio)),
            { kind: 'physical', label: '번개 추가타', isFollowUp: true, source: 'blade_flash' },
            meta.nextDepth
          );
        }
      }
    },
    { id: 'eng_on_crit', priority: 10 }
  );

  // 5. onDodge
  bus.on(
    'onDodge',
    (payload, meta) => {
      const { ctx } = payload;
      const { state, data, combat, addLog } = ctx;
      const st = getEffectiveStats(state, data);

      if (hasGear(state, 'cloak_shadow')) {
        combat.calcGauge = Math.min(100, combat.calcGauge + 15);
        state.mp = Math.min(st.maxMp, state.mp + 6);
        addLog(combat, '🌑 [그림자 춤꾼의 망토] 회피 성공! 연산 +15, MP +6!', 'c-cyan');
      }

      const ws = findEquippedEngraving(state, 'wraith_step');
      if (ws && combat.enemy.hp > 0) {
        const mult = benefit(data,ws,'dodgeCounterAtkPct')/100;
        progressEngraving(ctx, 'wraith_step', 1);
        dealEnemyDamage(
          ctx,
          Math.max(1, Math.round(st.atk * mult)),
          { kind: 'physical', label: '망령 반격', isFollowUp: true },
          meta.nextDepth
        );
      }

      const ap = findEquippedEngraving(state, 'mut_abyss_phantom');
      if (ap && combat.enemy.hp > 0) {
        const mult = Math.max(1, st.activeCurses) * benefit(data,ap,'dodgeCounterAtkPct')/100;
        dealEnemyDamage(
          ctx,
          Math.max(1, Math.round(st.atk * mult)),
          { kind: 'physical', label: '심연 환영 반격', isFollowUp: true },
          meta.nextDepth
        );
      }
    },
    { id: 'eng_on_dodge', priority: 10 }
  );

  // 6. onSelfDamage
  bus.on(
    'onSelfDamage',
    (payload) => {
      const { ctx, amount } = payload;
      const { state, combat, addLog } = ctx;
      triggerPainCircuit(ctx, recordPreview);
      progressEngraving(ctx, 'overload', 1);

      if (hasGear(state, 'vestment_blood') && amount > 0) {
        const gain = Math.max(1, Math.round(amount * 1.5));
        combat.shield += gain;
        recordPreview(ctx, {
          type: 'other_event',
          id: 'vestment_blood',
          kind: 'shield',
          label: '피의 계약 예복',
          shieldGain: gain,
          text: `피의 계약 예복 보호막 +${gain}`,
        });
        addLog(combat, `🩸 [피의 계약 예복] 자해 피해 전환 → 보호막 +${gain}!`, 'c-cyan');
      }
    },
    { id: 'eng_on_self_damage', priority: 10 }
  );

  // 7. onTakeDamage
  bus.on(
    'onTakeDamage',
    (payload, meta) => {
      const { ctx, sourceType, blocked = 0 } = payload;
      const { state, combat, addLog, emitGem } = ctx;

      if (blocked > 0) {
        combat.shieldBlockedThisCombat = (combat.shieldBlockedThisCombat || 0) + blocked;
        if (combat.shieldBlockedThisCombat >= 80 && !combat.ironPriceCredited) {
          combat.ironPriceCredited = true;
          progressEngraving(ctx, 'iron_price', 1);
        }
        if (combat.enemyWeakenedThisHit) progressEngraving(ctx, 'frost_shackle', 1);

        if (findEquippedEngraving(state, 'mut_reflect_citadel') && combat.enemy.hp > 0) {
          const reflected = Math.round(blocked * benefit(ctx.data,findEquippedEngraving(state,'mut_reflect_citadel'),'reflectPct') / 100);
          addLog(combat, `🏰 ★[반사 성채] 보호막 완방 반사! 적 고정 피해 ${reflected}!`, 'c-gold');
          dealEnemyDamage(
            ctx,
            reflected,
            {
              kind: 'physical',
              label: '반사 성채 고정 반사',
              isFollowUp: true,
              ignoreDef: true,
              source: 'mut_reflect_citadel',
            },
            meta.nextDepth
          );
        } else if (hasGear(state, 'plate_mirror') && combat.enemy.hp > 0) {
          const ref = Math.max(1, Math.round(blocked * 0.5));
          addLog(combat, `🪞 [거울 파편 흉갑] 보호막 완방 50% 반사! 적 고정 피해 ${ref}!`, 'c-cyan');
          dealEnemyDamage(
            ctx,
            ref,
            {
              kind: 'physical',
              label: '거울 흉갑 반사',
              isFollowUp: true,
              ignoreDef: true,
              source: 'plate_mirror',
            },
            meta.nextDepth
          );
        }
      }

      if (sourceType !== 'self_curse' && payload.amount > 0) {
        triggerPainCircuit(ctx, recordPreview);
      }

      if (state.hp <= 0 && !combat.charmReviveUsed && hasGear(state, 'charm_phase')) {
        combat.charmReviveUsed = true;
        state.hp = 1;
        combat.shield += 25;
        recordPreview(ctx, { type: 'charm_revive', shieldGain: 25 });
        addLog(combat, '✨ [응급 위상 부적] 치명 피해 생존! HP 1 유지 + 보호막 25!', 'c-gold');
        emitGem('panic', '히익! 죽을 뻔했는데 응급 위상 부적이 살려 줬어!! 지금 반격해!!');
      }
    },
    { id: 'eng_on_take_damage', priority: 10 }
  );

  // 8. onShieldBreak
  bus.on(
    'onShieldBreak',
    (payload, meta) => {
      const { ctx, target } = payload;
      const { state, data, combat, addLog, emitGem } = ctx;
      const st = getEffectiveStats(state, data);

      if (target === 'enemy') {
        progressEngraving(ctx, 'breaker_wedge', 1);

        if (combat.enemy.passive === 'venoma_mist' && combat.venomaMistLevel > 0) {
          combat.venomaMistLevel = 0;
          addLog(combat, '🌬️ [온실 환기 성공!] 베노마의 결계 파쇄로 독안개 농도 0 초기화!', 'c-cyan');
          emitGem('happy', '푸흡! 유리 결계 깨서 환기시켰어♡ 맹독 개화 불발이지롱~');
        }

        if (
          (combat.enemy.passive === 'boss_overclock_mirror' || combat.enemy.passive === 'omega_3phase') &&
          combat.enemy.calcGauge > 0
        ) {
          const drop = Math.min(combat.enemy.calcGauge, 35);
          combat.enemy.calcGauge = Math.max(0, combat.enemy.calcGauge - 35);
          addLog(combat, `⚡ [동력핵 파쇄!] ${combat.enemy.name} 연산 게이지 -${drop}!`, 'c-cyan');
        }

        const mfb = findEquippedEngraving(state, 'mut_flash_break');
        if (mfb && combat.enemy.hp > 0) {
          if (!payload.isFollowUp && !combat.flashBreakApUsedThisTurn) {
            const gained = grantBonusAp(
              ctx,
              'mut_flash_break',
              '⚡ ★[섬광 파쇄식] 결계 파쇄 AP +1!'
            );
            if (gained > 0) combat.flashBreakApUsedThisTurn = true;
          }
          addLog(combat, '⚡ ★[섬광 파쇄식] 확정 치명 번개 2연타!', 'c-gold');
          dealEnemyDamage(
            ctx,
            Math.max(1, Math.round(st.atk * benefit(data,mfb,'lightningAtkPct')/100)),
            {
              kind: 'physical',
              forceCrit: true,
              label: '섬광 번개 1타',
              isFollowUp: true,
              source: 'mut_flash_break',
            },
            meta.nextDepth
          );
          if (combat.enemy.hp > 0) {
            dealEnemyDamage(
              ctx,
              Math.max(1, Math.round(st.atk * benefit(data,mfb,'lightningAtkPct')/100)),
              {
                kind: 'physical',
                forceCrit: true,
                label: '섬광 번개 2타',
                isFollowUp: true,
                source: 'mut_flash_break',
              },
              meta.nextDepth
            );
          }
        }
      } else if (target === 'player') {
        const cb = findEquippedEngraving(state, 'counter_barrier');
        if (cb && combat.enemy.hp > 0) {
          const calcGain = Math.round(benefit(data,cb,'calcGain'));
          const beforeCalc = combat.calcGauge;
          combat.calcGauge = Math.min(100, beforeCalc + calcGain);
          recordPreview(ctx, {
            type: 'calc_gain',
            source: 'counter_barrier',
            appliedGain: combat.calcGauge - beforeCalc,
          });
          addLog(combat, `🛡️⚡ [역류의 방벽] 보호막 파괴 반격! 연산 +${calcGain}`, 'c-cyan');
          progressEngraving(ctx, 'counter_barrier', 1);
          dealEnemyDamage(
            ctx,
            Math.max(1, Math.round(st.atk * benefit(data,cb,'breakCounterAtkPct')/100)),
            {
              kind: 'physical',
              label: '역류 방벽 반격',
              isFollowUp: true,
              source: 'counter_barrier',
            },
            meta.nextDepth
          );
        }
      }
    },
    { id: 'eng_on_shield_break', priority: 10 }
  );

  // 9. onKill
  bus.on(
    'onKill',
    (payload) => {
      const { ctx, killedByDot, droppedRelic } = payload;
      const { state, data, combat, addLog, emitGem } = ctx;
      const st = getEffectiveStats(state, data);

      const siphon = findEquippedEngraving(state, 'mana_siphon');
      if (siphon) {
        const mpGain = Math.round(benefit(data,siphon,'killMpGain'));
        const hpGain = Math.round(benefit(data,siphon,'killHpGain') * healingMultiplier(state, combat));
        state.mp = Math.min(st.maxMp, state.mp + mpGain);
        state.hp = Math.min(st.maxHp, state.hp + hpGain);
        addLog(combat, `✨ [마나 착취] 적 처치 흡수! MP +${mpGain}, HP +${hpGain}`, 'c-green');
      }

      if (findEquippedEngraving(state, 'mut_infinite_core') && combat.lastHitWasOverclock) {
        state.mp = st.maxMp;
        state.carryCalcGauge = Math.round(benefit(data,findEquippedEngraving(state,'mut_infinite_core'),'carryCalc'));
        addLog(combat, `★ [무한 루프 코어] 오버클럭 마무리! MP 100% 환급 + 다음 전투 연산 ${state.carryCalcGauge} 유지!`, 'c-gold');
      }

      if (combat.lastHitWasOverclock) progressEngraving(ctx, 'runaway_chant', 1);
      if (combat.mpSpentThisCombat >= 40) progressEngraving(ctx, 'mana_compress', 1);
      if (combat.enemy.tier === '정예' || combat.enemy.tier === '수문장') {
        progressEngraving(ctx, 'executioner_verdict', 1);
        if (state.hp <= st.maxHp * 0.25) progressEngraving(ctx, 'deaths_edge', 1);
      }
      if ((combat.enemy.burn || 0) >= 5) progressEngraving(ctx, 'flame_engrave', 1);
      if (combat.turn <= 2) progressEngraving(ctx, 'blitz_tempo', 1);
      if (combat.floorId === 'B8F' || combat.enemy.id.includes('mirror')) {
        progressEngraving(ctx, 'phys_convert', 1);
      }
      if (droppedRelic) progressEngraving(ctx, 'relic_eye', 1);

      if (state.hp <= 30) progressEngraving(ctx, 'pain_circuit', 1);
      if (st.activeCurses >= 2) progressEngraving(ctx, 'taboo_greed', 1);
      if (combat.externalHpDamageTaken === 0) progressEngraving(ctx, 'glass_cannon', 1);
      if (killedByDot) progressEngraving(ctx, 'toxin_inject', 1);
      if (combat.poisonedTurnsSurvived > 0) progressEngraving(ctx, 'status_converter', combat.poisonedTurnsSurvived);

      if (siphon && siphon.state === 'active') {
        siphon.progress = state.winStreak;
        if (siphon.progress >= rankInfo(data,siphon).target) {
          siphon.state = 'overcome';
          clampVitals(state, data);
          addLog(combat, `🌟 [마나 착취] 휴식 없이 ${siphon.progress}연전 승리! 실전 극복 완료!`, 'c-gold');
          if (!ctx.isPreview) {
            emitGem(
              'happy',
              pickDialogue(data, 'engrave_overcome', {
                fallback: `휴식 없이 ${siphon.progress}연전 컷! [마나 착취] 저주도 완벽히 찢어 버렸지♡`,
              })
            );
          }
        }
      }

      // Special ambush rewards (relic drops are unified in combat.js checkCombatEnd via 'ambush' primary table)
      if (combat.enemy.passive === 'curse_overcome_reward') {
        const cursed = getAllEquippedEngravings(state).find((e) => isActiveCurse(e, data) && !data.engravingsById[e.id].forbidden);
        if (cursed) {
          cursed.state = 'overcome';
          cursed.progress = rankInfo(data,cursed).target;
          clampVitals(state, data);
          const name = data.engravingsById[cursed.id].name;
          addLog(combat, `🌟 [저주 덩어리 처치] [${name}] 실전 극복 즉시 완료!!`, 'c-gold');
          emitGem('overclock', `대박!! 저주 덩어리 터뜨려서 [${name}] 바로 해저주 끝냈어♡`);
        }
      }

      if (combat.enemy.passive === 'mimic_ambush') {
        addLog(combat, '🎁 [탐욕의 미믹] 격파! 특수 난입 전리품 판정 완료!', 'c-gold');
      }

      if (combat.enemy.passive === 'gremlin_loot_flee') {
        const catalystChance = Math.min(1, 0.45 * getRelicEyeMultiplier(state,data));
        if (ctx.rng() < catalystChance) {
          state.catalysts += 1;
          addLog(combat, '❖ [그렘린 처치 대박!] 심연의 촉매 +1 획득!', 'c-gold');
        }
      }

      if (combat.enemy.passive === 'gold_slime_fixed1') {
        addLog(combat, '✨ [황금 슬라임 격파!] 거액 골드 획득!', 'c-gold');
      }

      if (combat.enemy.passive === 'doppel_mirror_gem') {
        state.catalysts += 1;
        addLog(combat, '🪞 [거울 속 젬쨩 격파!] 심연의 촉매 +1 획득!', 'c-gold');
        emitGem('happy', '흥! 가짜 주제에 이 천재 젬쨩님 흉내를 내?! 본체가 훨씬 세거든♡');
      }
    },
    { id: 'eng_and_ambush_on_kill', priority: 10 }
  );

  // 10. onTurnEnd
  bus.on(
    'onTurnEnd',
    (payload, meta) => {
      const { ctx } = payload;
      const { state, data, combat, addLog } = ctx;
      const st = getEffectiveStats(state, data);
      const endingAp = payload.endingAp ?? combat.ap;

      if (combat.playerPoison > 0) {
        combat.poisonedTurnsSurvived = (combat.poisonedTurnsSurvived || 0) + 1;
      }

      // Hourglass staff saves unused AP (max 2 units)
      if (hasGear(state, 'staff_hourglass') && endingAp > 0) {
        combat.hourglassSavedAp = Math.min(2, endingAp);
      }

      // Cryo coat end-of-turn shield
      if (hasGear(state, 'coat_cryo') && state.mp >= 10) {
        const bonusSh = Math.floor(state.mp / 10) * 2;
        combat.shield += bonusSh;
        recordPreview(ctx, {
          type: 'other_event',
          id: 'coat_cryo',
          kind: 'shield',
          label: '냉동 서고의 외투',
          shieldGain: bonusSh,
          text: `냉동 서고의 외투 보호막 +${bonusSh}`,
        });
        addLog(combat, `❄️ [냉동 서고의 외투] 잔여 마력 결빙 → 보호막 +${bonusSh}!`, 'c-cyan');
      }

      // B7F Ash Pyro heals from player's burn stacks!
      if (combat.enemy.passive === 'burn_siphon_heal' && combat.playerBurn > 0 && combat.enemy.hp > 0) {
        const heal = combat.playerBurn * 8;
        const beforeEhp = combat.enemy.hp;
        combat.enemy.hp = Math.min(combat.enemy.maxHp, beforeEhp + heal);
        const actualHeal = Math.max(0, combat.enemy.hp - beforeEhp);
        recordPreview(ctx, {
          type: 'other_event',
          id: 'burn_siphon_heal',
          kind: 'enemy_heal',
          label: '재의 방화마 회복',
          enemyHeal: actualHeal,
          rawHeal: heal,
          text: `재의 방화마 회복 HP +${actualHeal}`,
        });
        addLog(combat, `🔥 [재의 방화마] 내 화상을 흡수해 HP +${heal} 회복!`, 'c-amber');
      }

      const pa = findEquippedEngraving(state, 'mut_plague_alchemist');
      if (pa && combat.playerPoison > 0 && combat.enemy.hp > 0) {
        const copied = Math.round(combat.playerPoison * benefit(data,pa,'poisonCopyPct')/100);
        combat.enemy.poison = (combat.enemy.poison || 0) + copied;
        recordPreview(ctx, {
          type: 'other_event',
          id: 'mut_plague_alchemist',
          kind: 'poison_copy',
          label: '역병의 연금술사',
          poisonCopied: copied,
          text: `내 독 ${copied}중첩 적에게 복사`,
        });
        addLog(combat, `★ [역병의 연금술사] 내 독 ${copied}중첩을 적에게 복사 전염!`, 'c-gold');
      }

      if (hasActiveCursePenalty(state, data, 'overload') && state.hp > 0) {
        const selfDmg = Math.max(1, Math.round(st.maxHp * curse(state,data,'overload','endTurnSelfHpPct')/100));
        applyPlayerDamage(ctx, selfDmg, 'self_curse', meta.nextDepth, {
          effectId: 'overload',
          label: '과부하',
        });
      }

      if (hasActiveCursePenalty(state, data, 'mad_chain') && state.mp < 12 && state.hp > 0) {
        addLog(combat, '💜 [광기의 연쇄] MP 12 미만 — 반동 자해!', 'c-purple');
        applyPlayerDamage(ctx, curse(state,data,'mad_chain','lowMpEndTurnSelfHp'), 'self_curse', meta.nextDepth, {
          effectId: 'mad_chain',
          label: '광기의 연쇄',
        });
      }

      if (hasActiveCursePenalty(state, data, 'flame_engrave') && combat.turn % 2 === 0 && state.hp > 0) {
        const stacks = curse(state,data,'flame_engrave','selfBurnEvery2Turns');
        combat.playerBurn += stacks;
        recordPreview(ctx, { type: 'flame_engrave_burn', stacks });
        addLog(combat, `🔥 [화염 각인] 저주 발동 — 본인 화상 +${stacks}중첩!`, 'c-amber');
      }

      const mpMut = findEquippedEngraving(state, 'mut_perpetual');
      if (mpMut && state.hp > 0) {
        const selfDmg = Math.max(1, Math.round(st.maxHp * 0.04));
        applyPlayerDamage(ctx, selfDmg, 'self_curse', meta.nextDepth, {
          effectId: 'mut_perpetual',
          label: '영구기관',
        });
        const mp = Math.round(benefit(data,mpMut,'mpGain')), calc = Math.round(benefit(data,mpMut,'calcGain'));
        state.mp = Math.min(st.maxMp, state.mp + mp);
        combat.calcGauge = Math.min(100, combat.calcGauge + calc);
        recordPreview(ctx, {
          type: 'other_event',
          id: 'mut_perpetual_fuel',
          kind: 'fuel',
          label: '영구기관 연료화',
          text: `폭주하는 영구기관 MP +${mp} · 연산 +${calc}`,
        });
        addLog(combat, `★ [폭주하는 영구기관] 자해 연료화! MP +${mp}, 연산 +${calc}!`, 'c-gold');
      }
    },
    { id: 'eng_on_turn_end', priority: 10 }
  );
}

function triggerPainCircuit(ctx, recordPreview = null) {
  const { state, data, combat, addLog } = ctx;
  const pc = findEquippedEngraving(state, 'pain_circuit');
  if (!pc) return;
  const st = getEffectiveStats(state, data);
  const mpGain = Math.round(benefit(data,pc,'mpGain'));
  const calcGain = Math.round(benefit(data,pc,'calcGain'));
  state.mp = Math.min(st.maxMp, state.mp + mpGain);
  const beforeCalc = combat.calcGauge;
  combat.calcGauge = Math.min(100, beforeCalc + calcGain);
  if (recordPreview) {
    recordPreview(ctx, {
      type: 'calc_gain',
      source: 'pain_circuit',
      appliedGain: combat.calcGauge - beforeCalc,
    });
  }
  addLog(combat, `💜 [고통의 회로] 역이용 발동! MP +${mpGain}, 연산 +${calcGain}`, 'c-purple');
}
