import { createTownParty } from './partyFixture.js';
import test from 'node:test';
import assert from 'node:assert/strict';

import { loadGameData } from '../src/engine/dataLoader.js';
import { getEffectiveStats } from '../src/engine/stats.js';
import {
  createCombatSession,
  endPlayerTurn,
  previewEndTurnDots,
  previewPlayerSkillEffect,
  useCombatSkill,
} from '../src/engine/combat.js';
import { icon } from '../src/ui/icons.js';
import { renderCombatView } from '../src/ui/renderCombat.js';

const baseData = await loadGameData();

function deepFreeze(obj, seen = new WeakSet()) {
  if (obj === null || typeof obj !== 'object' || seen.has(obj)) return obj;
  seen.add(obj);
  for (const key of Object.keys(obj)) {
    deepFreeze(obj[key], seen);
  }
  return Object.freeze(obj);
}

function snapshotEngravings(state) {
  return state.inventoryGear.map((g) => ({
    uid: g.uid,
    id: g.id,
    engravings: (g.engravings || []).map((e) => ({ ...e })),
  }));
}

function withRngTrap(ctx, fn) {
  const origCtxRng = ctx.rng;
  const origMathRandom = Math.random;
  ctx.rng = () => {
    throw new Error('Preview must not call ctx.rng()');
  };
  Math.random = () => {
    throw new Error('Preview must not call Math.random()');
  };
  try {
    return fn();
  } finally {
    ctx.rng = origCtxRng;
    Math.random = origMathRandom;
  }
}

function createHarness(configureFn, { rngFn = () => 0.999 } = {}) {
  const data = structuredClone(baseData);
  const state = createTownParty(data, {});
  const counters = { onWin: 0, onGem: 0, rngCalls: 0 };
  const cfg = configureFn({ state, data }) || {};

  const st = getEffectiveStats(state, data);
  if (cfg.hp !== undefined) state.hp = cfg.hp;
  else state.hp = st.maxHp;
  if (cfg.mp !== undefined) state.mp = cfg.mp;
  else state.mp = st.maxMp;

  const countingRng = () => {
    counters.rngCalls += 1;
    return rngFn();
  };

  const ctx = createCombatSession({
    state,
    data,
    mobId: cfg.mobId || 'goblin_raider',
    floorId: cfg.floorId || 'B1F',
    onWin: () => {
      counters.onWin += 1;
    },
    onGem: () => {
      counters.onGem += 1;
    },
    rng: countingRng,
  });

  // Reset rng call count after session creation so we measure only preview / execution calls
  counters.rngCalls = 0;

  // Normalize enemy to spec baseline
  Object.assign(ctx.combat.enemy, {
    hp: 500,
    maxHp: 500,
    def: 0,
    shield: 0,
    reflect: false,
    poison: 0,
    burn: 0,
    calcGauge: 0,
    iceShell: 0,
    passive: null,
    pattern: [{ type: 'charge', label: 'test' }],
    turnIdx: 0,
    noRelicDrop: true,
    exp: 0,
  });

  if (cfg.afterSession) cfg.afterSession({ state, combat: ctx.combat, ctx, data });

  return { state, combat: ctx.combat, ctx, data, counters };
}

function verifySkillPreview({ configureFn, skillId, assertPreview, assertLive }) {
  const previewEnv = createHarness(configureFn);
  const liveEnv = createHarness(configureFn);

  const skillObj = previewEnv.data.skillsById[skillId];
  const prevLogLen = previewEnv.combat.log.length;
  const prevHistoryLen = previewEnv.ctx.bus.emitHistory.length;
  const prevEngs = snapshotEngravings(previewEnv.state);
  const prevOnWin = previewEnv.counters.onWin;
  const prevOnGem = previewEnv.counters.onGem;

  deepFreeze(previewEnv.state);
  deepFreeze(previewEnv.combat);
  deepFreeze(skillObj);
  deepFreeze(previewEnv.data);

  let p1;
  let p2;
  withRngTrap(previewEnv.ctx, () => {
    p1 = previewPlayerSkillEffect(previewEnv.state, previewEnv.combat, skillObj, previewEnv.data);
    p2 = previewPlayerSkillEffect(previewEnv.state, previewEnv.combat, skillObj, previewEnv.data);
  });

  assert.deepEqual(p1, p2, 'Repeated preview calls must be deterministic and identical');
  assert.equal(previewEnv.counters.rngCalls, 0, 'Preview must consume 0 RNG');
  assert.equal(previewEnv.counters.onWin, prevOnWin, 'Preview must not invoke onWin');
  assert.equal(previewEnv.counters.onGem, prevOnGem, 'Preview must not invoke onGem');
  assert.equal(previewEnv.combat.log.length, prevLogLen, 'Preview must not mutate combat log');
  assert.equal(
    previewEnv.ctx.bus.emitHistory.length,
    prevHistoryLen,
    'Preview must not pollute EventBus history'
  );
  assert.deepEqual(
    snapshotEngravings(previewEnv.state),
    prevEngs,
    'Preview must not mutate gear engravings'
  );

  if (assertPreview) assertPreview(p1, previewEnv);

  const liveHpBefore = liveEnv.state.hp;
  const liveMpBefore = liveEnv.state.mp;
  const liveShieldBefore = liveEnv.combat.shield;
  const liveEnemyHpBefore = liveEnv.combat.enemy.hp;
  const liveEnemyShieldBefore = liveEnv.combat.enemy.shield;

  const liveRes = useCombatSkill(liveEnv.ctx, skillId);
  assert.equal(liveRes.ok, p1.ok);

  if (p1.ok) {
    assert.equal(
      liveEnemyHpBefore - liveEnv.combat.enemy.hp,
      p1.totalDamage,
      'Enemy HP loss must match preview totalDamage'
    );
    assert.equal(
      liveEnv.combat.enemy.shield,
      p1.enemyShieldAfter,
      'Enemy remaining shield must match preview'
    );
    assert.equal(
      liveEnv.combat.shield - liveShieldBefore,
      p1.shieldAfter - liveShieldBefore,
      'Player shield after cast must match preview'
    );
    assert.equal(
      liveEnv.combat.calcGauge,
      p1.calcAfter,
      'Calc gauge after cast must match preview'
    );
    assert.equal(liveEnv.state.mp - liveMpBefore, p1.mpDelta, 'Player MP delta must match preview');
    assert.equal(liveEnv.state.hp, p1.playerHpAfter, 'Player HP after cast must match preview');
    assert.equal(
      liveEnv.combat.enemy.poison,
      p1.enemyPoisonAfter,
      'Enemy poison stacks must match preview'
    );
    assert.deepEqual(liveRes.combo, p1.combo);
    assert.equal(liveEnv.combat.enemy.chill, p1.enemyChillAfter);
    assert.equal(
      liveEnv.combat.enemy.burn,
      p1.enemyBurnAfter,
      'Enemy burn stacks must match preview'
    );
    assert.equal(
      liveEnemyShieldBefore - liveEnv.combat.enemy.shield,
      p1.shieldAbsorbed > 0 ? Math.min(liveEnemyShieldBefore, p1.shieldAbsorbed) : 0
    );
    if (p1.reflected > 0) {
      assert.equal(liveHpBefore - liveEnv.state.hp, p1.reflected, 'Reflected HP loss must match');
    }
  }

  if (assertLive) assertLive(liveRes, liveEnv, p1);
  return { preview: p1, live: liveEnv, liveRes };
}

function verifyEndTurnPreview({ configureFn, assertPreview, assertLive }) {
  const previewEnv = createHarness(configureFn);
  const liveEnv = createHarness(configureFn);

  const prevLogLen = previewEnv.combat.log.length;
  const prevHistoryLen = previewEnv.ctx.bus.emitHistory.length;
  const prevEngs = snapshotEngravings(previewEnv.state);
  const prevOnWin = previewEnv.counters.onWin;
  const prevOnGem = previewEnv.counters.onGem;

  deepFreeze(previewEnv.state);
  deepFreeze(previewEnv.combat);
  deepFreeze(previewEnv.data);

  let d1;
  let d2;
  withRngTrap(previewEnv.ctx, () => {
    d1 = previewEndTurnDots(previewEnv.state, previewEnv.combat, previewEnv.data);
    d2 = previewEndTurnDots(previewEnv.state, previewEnv.combat, previewEnv.data);
  });

  assert.deepEqual(d1, d2, 'Repeated DoT preview calls must be deterministic and identical');
  assert.equal(previewEnv.counters.rngCalls, 0, 'DoT preview must consume 0 RNG');
  assert.equal(previewEnv.counters.onWin, prevOnWin, 'DoT preview must not invoke onWin');
  assert.equal(previewEnv.counters.onGem, prevOnGem, 'DoT preview must not invoke onGem');
  assert.equal(previewEnv.combat.log.length, prevLogLen, 'DoT preview must not mutate combat log');
  assert.equal(
    previewEnv.ctx.bus.emitHistory.length,
    prevHistoryLen,
    'DoT preview must not pollute EventBus history'
  );
  assert.deepEqual(
    snapshotEngravings(previewEnv.state),
    prevEngs,
    'DoT preview must not mutate gear engravings'
  );

  if (assertPreview) assertPreview(d1, previewEnv);

  const liveHpBefore = liveEnv.state.hp;
  const liveEnemyHpBefore = liveEnv.combat.enemy.hp;
  const liveRes = endPlayerTurn(liveEnv.ctx);

  if (d1.preEnemyOutcome === 'defeat') {
    assert.equal(liveRes.ended, true);
    assert.equal(liveRes.outcome, 'defeat');
    assert.equal(d1.isLethal, true);
  } else if (d1.preEnemyOutcome === 'victory') {
    assert.equal(liveRes.ended, true);
    assert.equal(liveRes.outcome, 'victory');
    assert.equal(
      liveEnemyHpBefore - liveEnv.combat.enemy.hp,
      d1.enemy.hpLoss,
      'Enemy DoT HP loss must match preview on victory'
    );
    // Victory clamps dead player HP to 1 in checkCombatEnd
    const expectedLiveHp = d1.player.hpAfter <= 0 ? 1 : d1.player.hpAfter;
    assert.equal(liveEnv.state.hp, expectedLiveHp, 'Player HP after victory clamp must match');
  } else {
    assert.equal(
      liveHpBefore - liveEnv.state.hp,
      d1.player.hpLoss,
      'Actual player end-turn HP loss must match preview (with charge intent)'
    );
    assert.equal(
      liveEnemyHpBefore - liveEnv.combat.enemy.hp,
      d1.enemy.hpLoss,
      'Actual enemy end-turn HP loss must match preview'
    );
  }

  if (assertLive) assertLive(liveRes, liveEnv, d1);
  return { preview: d1, live: liveEnv, liveRes };
}

test('1. Burst preview (6 conditions): basic / weakness forced crit / reflect / B8F even / automaton odd / non-OC 40', () => {
  const baseBurst = (extraAfter, extraSetup) => ({ state }) => {
    state.equippedSkills = ['burst'];
    if (extraSetup) extraSetup(state);
    return {
      afterSession: ({ combat }) => {
        combat.calcGauge = 100;
        combat.enemy.def = 10;
        combat.enemy.shield = 7;
        if (extraAfter) extraAfter(combat);
      },
    };
  };

  // (1) Basic OC burst: raw 86.625, OC x1.6 -> 116 mitigated - 7 shield = 109
  verifySkillPreview({
    configureFn: baseBurst(),
    skillId: 'burst',
    assertPreview: (p) => {
      assert.equal(p.ok, true);
      assert.equal(p.isOverclock, true);
      assert.equal(p.totalDamage, 109);
      assert.equal(p.mainDamage, 109);
      assert.equal(p.extraDamage, 0);
      assert.equal(p.shieldAbsorbed, 7);
      assert.equal(p.calcAfter, 0);
      assert.ok(p.critCase !== null);
    },
  });

  // (2) weakness_sight + heavy telegraph -> forced crit 173 - 7 = 166, critCase === null
  const c2 = verifySkillPreview({
    configureFn: baseBurst(
      (combat) => {
        combat.enemy.pattern = [{ type: 'heavy', label: '강타' }];
      },
      (state) => {
        state.inventoryGear[0].engravings.push({
          uid: 'ws1',
          id: 'weakness_sight',
          state: 'active',
          progress: 0,
        });
      }
    ),
    skillId: 'burst',
    assertPreview: (p) => {
      assert.equal(p.totalDamage, 166);
      assert.equal(p.shieldAbsorbed, 7);
      assert.equal(p.hits[0].forced, true);
      assert.equal(p.hits[0].isCrit, true);
      assert.equal(p.critCase, null);
    },
  });
  assert.equal(c2.live.counters.rngCalls, 0, 'Forced crit must consume 0 RNG in live cast');

  // (3) Reflect -> 0 enemy dmg, shield 7 kept, player HP 80 -> 24 (reflected 56)
  verifySkillPreview({
    configureFn: baseBurst((combat) => {
      combat.enemy.reflect = true;
    }),
    skillId: 'burst',
    assertPreview: (p) => {
      assert.equal(p.totalDamage, 0);
      assert.equal(p.enemyShieldAfter, 7);
      assert.equal(p.reflected, 56);
      assert.equal(p.playerHpAfter, 24);
      assert.equal(p.hits[0].reason, 'reflected');
    },
  });

  // (4) B8F even turn pure magic -50% -> 51
  verifySkillPreview({
    configureFn: baseBurst((combat) => {
      combat.silenceFieldActive = true;
      combat.turn = 2;
    }),
    skillId: 'burst',
    assertPreview: (p) => {
      assert.equal(p.totalDamage, 51);
      assert.equal(p.shieldAbsorbed, 7);
    },
  });

  // (5) Gold Automaton odd turn pure magic -85% -> 10
  verifySkillPreview({
    configureFn: baseBurst((combat) => {
      combat.enemy.passive = 'immunity_switch';
      combat.turn = 1;
    }),
    skillId: 'burst',
    assertPreview: (p) => {
      assert.equal(p.totalDamage, 10);
      assert.equal(p.shieldAbsorbed, 7);
    },
  });

  // (6) Gauge 40 -> non-OC, dmg 48, calc 40 -> 55
  verifySkillPreview({
    configureFn: baseBurst((combat) => {
      combat.calcGauge = 40;
    }),
    skillId: 'burst',
    assertPreview: (p) => {
      assert.equal(p.isOverclock, false);
      assert.equal(p.totalDamage, 48);
      assert.equal(p.calcGain, 15);
      assert.equal(p.calcAfter, 55);
    },
  });
});

test('2. Multi-hit triple_dart preview (3 conditions): (0,0) / (1,5) / (3,5)', () => {
  const setupDart = (iceShell, shield) => ({ state }) => {
    state.equippedSkills = ['triple_dart'];
    return {
      afterSession: ({ combat }) => {
        combat.enemy.iceShell = iceShell;
        combat.enemy.shield = shield;
      },
    };
  };

  // (0, 0) -> [9, 9, 9], sum 27, shield 0
  verifySkillPreview({
    configureFn: setupDart(0, 0),
    skillId: 'triple_dart',
    assertPreview: (p) => {
      assert.deepEqual(
        p.hits.map((h) => h.hpDamage),
        [9, 9, 9]
      );
      assert.equal(p.totalDamage, 27);
      assert.equal(p.enemyShieldAfter, 0);
    },
  });

  // (1, 5) -> [1, 4, 9], sum 14, shield 0; critCase -> [1, 9, 14], sum 24
  verifySkillPreview({
    configureFn: setupDart(1, 5),
    skillId: 'triple_dart',
    assertPreview: (p) => {
      assert.deepEqual(
        p.hits.map((h) => h.hpDamage),
        [1, 4, 9]
      );
      assert.equal(p.totalDamage, 14);
      assert.equal(p.enemyShieldAfter, 0);
      assert.equal(p.shieldAbsorbed, 5);
      assert.ok(p.critCase);
      assert.equal(p.critCase.label, '전타 치명 시');
      assert.deepEqual(
        p.critCase.hits.map((h) => h.hpDamage),
        [1, 9, 14]
      );
      assert.equal(p.critCase.totalDamage, 24);
    },
  });

  // (3, 5) -> [1, 1, 1], sum 3, shield 5 kept
  verifySkillPreview({
    configureFn: setupDart(3, 5),
    skillId: 'triple_dart',
    assertPreview: (p) => {
      assert.deepEqual(
        p.hits.map((h) => h.hpDamage),
        [1, 1, 1]
      );
      assert.equal(p.totalDamage, 3);
      assert.equal(p.enemyShieldAfter, 5);
      assert.equal(p.shieldAbsorbed, 0);
      assert.equal(p.critCase, null);
    },
  });
});

test('3. Defense & resource preview (3 conditions): shield / focus_pulse / spark_tap', () => {
  const setupCrystal = (skillId) => ({ state }) => {
    state.inventoryGear.push({
      uid: 'wcry',
      id: 'staff_crystal',
      extraSlots: 1,
      enhance: 0,
      fractured: false,
      engravings: [
        { uid: 'ip1', id: 'iron_price', state: 'overcome', progress: 0 },
        { uid: 'cs1', id: 'c_shield_1', state: 'active', progress: 0 },
      ],
    });
    state.equipped.weapon = 'wcry';
    state.equippedSkills = [skillId];
    return {
      mp: 52,
      afterSession: ({ combat }) => {
        combat.gravityFieldActive = true;
        combat.turn = 1;
        combat.shield = 7;
        combat.calcGauge = 90;
      },
    };
  };

  // Crystal staff ATK = 18 + 10 + 7 (rare). Shield = round(35 × .9 + 12 × 1.5)
  // = 50 -> 73 (iron) -> 80 (common) -> 40 (gravity). Add the initial 7.
  verifySkillPreview({
    configureFn: setupCrystal('shield'),
    skillId: 'shield',
    assertPreview: (p) => {
      assert.equal(p.shieldGain, 40);
      assert.equal(p.shieldAfter, 47);
      assert.equal(p.calcGain, 10);
      assert.equal(p.calcAfter, 100);
      assert.ok(p.notes.includes('집중 보호'));
    },
  });

  // focus_pulse: nextCrit +25%, MP 49, calc +10 -> 100
  verifySkillPreview({
    configureFn: setupCrystal('focus_pulse'),
    skillId: 'focus_pulse',
    assertPreview: (p) => {
      assert.equal(p.mpAfter, 49);
      assert.equal(p.mpDelta, -3);
      assert.equal(p.calcGain, 10);
      assert.equal(p.calcAfter, 100);
      assert.ok(p.notes.some((n) => n.includes('다음 치명 +25%')));
    },
    assertLive: (_res, liveEnv) => {
      assert.equal(liveEnv.combat.nextCritBonus, 0.25);
    },
  });

  // spark_tap: MP 52 + 3, damage round(35 × .65 × 1.2), calc +10 -> 100
  verifySkillPreview({
    configureFn: setupCrystal('spark_tap'),
    skillId: 'spark_tap',
    assertPreview: (p) => {
      assert.equal(p.mpRestore, 3);
      assert.equal(p.mpDelta, 3);
      assert.equal(p.mpAfter, 55);
      assert.equal(p.totalDamage, 27);
      assert.equal(p.calcGain, 10);
      assert.equal(p.calcAfter, 100);
    },
  });
});

test('4. Toxic mist & self-curse DoT preview (5 conditions): basic / sealed / pain_circuit / MP 12 / HP 5 lethal', () => {
  const setupToxic = ({ seal = false, painCircuit = false, mp = 11, hp = 90 } = {}) => ({ state }) => {
    state.inventoryGear[0].engravings.push({
      uid: 'ov1',
      id: 'overload',
      state: 'active',
      progress: 0,
    });
    const capeEngs = [{ uid: 'mc1', id: 'mad_chain', state: 'active', progress: 0 }];
    if (painCircuit) {
      capeEngs.push({ uid: 'pc1', id: 'pain_circuit', state: 'active', progress: 0 });
    }
    state.inventoryGear.push({
      uid: 'cape1',
      id: 'cape_alchemist',
      extraSlots: 1,
      enhance: 0,
      fractured: false,
      engravings: capeEngs,
    });
    state.equipped.armor = 'cape1';
    if (seal) {
      state.inventoryGear.push({
        uid: 'ring1',
        id: 'ring_abyss_seal',
        extraSlots: 0,
        enhance: 0,
        fractured: false,
        engravings: [],
      });
      state.equipped.acc1 = 'ring1';
    }
    return {
      hp,
      mp,
      afterSession: ({ combat }) => {
        combat.shield = 40;
        combat.toxicFieldActive = true;
        combat.playerPoison = 1;
        combat.playerBurn = 1;
        combat.enemy.poison = 1;
      },
    };
  };

  // (1) The cape adds 10 base HP and 10 rare HP. Overload costs 6% of 100
  // max HP, even at 90 current HP. 6 + 6 + 5 + 2 = 19.
  verifyEndTurnPreview({
    configureFn: setupToxic(),
    assertPreview: (d) => {
      assert.deepEqual(
        d.player.parts.map((p) => p.amount),
        [6, 6, 5, 2]
      );
      assert.equal(d.player.total, 19);
      assert.equal(d.player.hpAfter, 71);
      assert.equal(d.player.parts[2].mistAdded, 2);
      assert.equal(d.player.parts[2].baseStacks, 1);
      assert.equal(d.enemy.total, 4);
      assert.equal(d.isLethal, false);
    },
  });

  // (2) With ring_abyss_seal: overload sealed -> 6 + 5 + 2 = 13, enemy 4
  verifyEndTurnPreview({
    configureFn: setupToxic({ seal: true }),
    assertPreview: (d) => {
      assert.equal(d.player.total, 13);
      assert.equal(d.enemy.total, 4);
      assert.equal(d.isLethal, false);
    },
  });

  // (3) With pain_circuit on cape: MP 11 -> 19 skips mad_chain -> 6 + 5 + 2 = 13, enemy 4
  verifyEndTurnPreview({
    configureFn: setupToxic({ painCircuit: true }),
    assertPreview: (d) => {
      assert.equal(d.player.total, 13);
      assert.equal(d.enemy.total, 4);
      assert.equal(d.isLethal, false);
    },
  });

  // (4) MP 12 skips mad_chain -> 6 + 5 + 2 = 13, enemy 4
  verifyEndTurnPreview({
    configureFn: setupToxic({ mp: 12 }),
    assertPreview: (d) => {
      assert.equal(d.player.total, 13);
      assert.equal(d.enemy.total, 4);
      assert.equal(d.isLethal, false);
    },
  });

  // (5) HP 5: overload deals 6, but only 5 HP can be lost before enemy DoT.
  verifyEndTurnPreview({
    configureFn: setupToxic({ hp: 5 }),
    assertPreview: (d) => {
      assert.equal(d.player.total, 6);
      assert.equal(d.player.hpLoss, 5);
      assert.equal(d.player.hpAfter, 0);
      assert.equal(d.enemy.total, 0);
      assert.equal(d.isLethal, true);
      assert.equal(d.willKillEnemy, false);
      assert.equal(d.preEnemyOutcome, 'defeat');
      assert.equal(d.lethalReason, '자해 저주');
    },
  });
});

test('5. Furnace & win/loss priority DoT preview (5 conditions)', () => {
  const setupFurnace = ({ hp = 10, enemyHp = 9, charm = false, playerPoison = 0 } = {}) => ({
    state,
  }) => {
    if (charm) {
      state.inventoryGear.push({
        uid: 'charm1',
        id: 'charm_phase',
        extraSlots: 0,
        enhance: 0,
        fractured: false,
        engravings: [],
      });
      state.equipped.acc1 = 'charm1';
    }
    return {
      hp,
      afterSession: ({ combat }) => {
        combat.furnaceFieldActive = true;
        combat.playerBurn = 1;
        combat.playerPoison = playerPoison;
        combat.enemy.hp = enemyHp;
        combat.enemy.maxHp = 500;
        combat.enemy.poison = 1;
        combat.enemy.burn = 1;
        combat.enemy.shield = 30;
      },
    };
  };

  // (1) Basic: player 4 (+ next turn burn +1), enemy 4 + 5 = 9
  verifyEndTurnPreview({
    configureFn: setupFurnace(),
    assertPreview: (d) => {
      assert.equal(d.player.total, 4);
      assert.equal(d.player.hpAfter, 6);
      assert.ok(d.nextEffects.includes('다음 턴 화상 +1'));
      assert.equal(d.enemy.total, 9);
      assert.equal(d.willKillEnemy, true);
      assert.equal(d.isLethal, false);
      assert.equal(d.wouldReachZero, false);
      assert.equal(d.reviveUsed, false);
    },
  });

  // (2) HP 4 + unused charm_phase -> revive HP 1 + furnace burn +1
  verifyEndTurnPreview({
    configureFn: setupFurnace({ hp: 4, charm: true }),
    assertPreview: (d) => {
      assert.equal(d.player.total, 4);
      assert.equal(d.player.hpAfter, 1);
      assert.equal(d.wouldReachZero, true);
      assert.equal(d.reviveUsed, true);
      assert.ok(d.nextEffects.includes('다음 턴 화상 +1'));
      assert.equal(d.willKillEnemy, true);
      assert.equal(d.isLethal, false);
    },
  });

  // (3) HP 4 (no charm) -> simultaneous 0 victory, furnace burn skipped
  verifyEndTurnPreview({
    configureFn: setupFurnace({ hp: 4 }),
    assertPreview: (d) => {
      assert.equal(d.player.total, 4);
      assert.equal(d.player.hpAfter, 0);
      assert.equal(d.wouldReachZero, true);
      assert.equal(d.reviveUsed, false);
      assert.equal(d.nextEffects.length, 0);
      assert.equal(d.willKillEnemy, true);
      assert.equal(d.isLethal, false);
    },
  });

  // (4) Enemy HP 3 -> enemy poison raw 4 / actual 3, burn skipped
  verifyEndTurnPreview({
    configureFn: setupFurnace({ enemyHp: 3 }),
    assertPreview: (d) => {
      assert.equal(d.enemy.parts.length, 1);
      assert.equal(d.enemy.total, 4);
      assert.equal(d.enemy.hpLoss, 3);
      assert.equal(d.willKillEnemy, true);
      assert.equal(d.isLethal, false);
    },
  });

  // (5) HP 3 + charm + playerPoison 1 -> poison 3 triggers charm (HP 1), burn 4 drops to 0, simultaneous 0 victory
  verifyEndTurnPreview({
    configureFn: setupFurnace({ hp: 3, charm: true, playerPoison: 1 }),
    assertPreview: (d) => {
      assert.equal(d.player.total, 7);
      assert.equal(d.player.hpLoss, 4);
      assert.equal(d.player.hpAfter, 0);
      assert.equal(d.wouldReachZero, true);
      assert.equal(d.reviveUsed, true);
      assert.equal(d.willKillEnemy, true);
      assert.equal(d.isLethal, false);
    },
  });
});

test('6. Edge cases: unusable skills, inactive DoT, conditional branches, dice/evasion, live RNG counts & UI render', () => {
  // Unusable skill eligibility & inactive DoT
  const env = createHarness(({ state }) => {
    state.equippedSkills = ['bolt', 'blade'];
    return {
      mp: 1,
      afterSession: ({ combat }) => {
        combat.frozenSkillId = 'blade';
        combat.playerSilenced = true;
      },
    };
  });
  const frozenP = previewPlayerSkillEffect(env.state, env.combat, env.data.skillsById.blade, env.data);
  assert.equal(frozenP.ok, false);
  assert.equal(frozenP.reason, 'frozen');
  assert.deepEqual(frozenP.cost, { ap: 1, mp: 5, usedChainFree: false });

  const silencedP = previewPlayerSkillEffect(env.state, env.combat, env.data.skillsById.bolt, env.data);
  assert.equal(silencedP.ok, false);
  assert.equal(silencedP.reason, 'silenced');

  env.combat.playerSilenced = false;
  const costP = previewPlayerSkillEffect(env.state, env.combat, env.data.skillsById.bolt, env.data);
  assert.equal(costP.ok, false);
  assert.equal(costP.reason, 'cost');
  assert.equal(costP.lackMp, true);

  const notEqP = previewPlayerSkillEffect(env.state, env.combat, env.data.skillsById.burst, env.data);
  assert.equal(notEqP.ok, false);
  assert.equal(notEqP.reason, 'not_equipped');

  env.combat.resolved = true;
  env.combat.outcome = 'victory';
  const inactiveSkill = previewPlayerSkillEffect(env.state, env.combat, env.data.skillsById.bolt, env.data);
  assert.equal(inactiveSkill.ok, false);
  assert.equal(inactiveSkill.reason, 'inactive');
  const inactiveDot = previewEndTurnDots(env.state, env.combat, env.data);
  assert.equal(inactiveDot.player.total, 0);
  assert.equal(inactiveDot.enemy.total, 0);
  assert.equal(inactiveDot.isLethal, false);
  assert.equal(inactiveDot.willKillEnemy, false);

  // Conditional branch DFS: Scale Knight AP 0 consecutive counter + active taboo_greed (15% enemy crit)
  const branchEnv = createHarness(({ state }) => {
    state.inventoryGear[0].engravings.push({
      uid: 'tg1',
      id: 'taboo_greed',
      state: 'active',
      progress: 0,
    });
    return {
      hp: 16,
      afterSession: ({ combat }) => {
        combat.ap = 0;
        combat.shield = 0;
        combat.enemy.passive = 'ap_exhaust_counter';
        combat.knightEmptyTurns = 1;
      },
    };
  });
  const branchDots = previewEndTurnDots(branchEnv.state, branchEnv.combat, branchEnv.data);
  assert.equal(branchDots.branches.length, 2, 'Non-crit survives and crit kills -> 2 distinct branches');
  assert.equal(branchDots.isLethal, false);
  assert.equal(branchDots.mayBeLethal, true);
  assert.ok(branchDots.branches.some((b) => b.isLethal && b.lethalReason === '천칭 반격'));
  assert.ok(branchDots.conditional.some((c) => c.includes('천칭 반격') && c.includes('15%')));

  // Conditional exposures: Rift Hound even-turn 60% evasion + dice_gambler ×1.00 baseline
  const condEnv = createHarness(({ state }) => {
    state.inventoryGear.push({
      uid: 'dice1',
      id: 'dice_gambler',
      extraSlots: 0,
      enhance: 0,
      fractured: false,
      engravings: [],
    });
    state.equipped.acc1 = 'dice1';
    state.equippedSkills = ['bolt'];
    return {
      afterSession: ({ combat }) => {
        combat.enemy.passive = 'even_turn_evasion';
        combat.turn = 2;
      },
    };
  });
  const condSkill = previewPlayerSkillEffect(
    condEnv.state,
    condEnv.combat,
    condEnv.data.skillsById.bolt,
    condEnv.data
  );
  assert.ok(condSkill.conditional.some((c) => c.includes('사냥개 회피 60%')));
  assert.ok(condSkill.conditional.some((c) => c.includes('주사위 ×0.75~1.40 미만')));

  // Exact live RNG call count on single normal hit (1 call for crit)
  const rngCheck = verifySkillPreview({
    configureFn: ({ state }) => {
      state.equippedSkills = ['bolt'];
      return {};
    },
    skillId: 'bolt',
  });
  assert.equal(rngCheck.live.counters.rngCalls, 1, 'Normal single-hit attack should call rng once');

  // UI rendering smoke test: badges, overclock highlight, DoT pills appearing & clearing after antidote, victory cancel banner
  const uiEnv = createHarness(({ state }) => {
    state.equippedSkills = ['bolt', 'shield', 'burst'];
    state.antidotes = 1;
    return {
      afterSession: ({ combat }) => {
        combat.calcGauge = 100;
        combat.playerPoison = 2;
        combat.playerBurn = 1;
        combat.enemy.burn = 4;
        combat.enemy.hp = 15;
      },
    };
  });
  const box = { innerHTML: '', querySelectorAll: () => [] };
  renderCombatView(box, uiEnv.ctx);
  assert.ok(box.innerHTML.includes('skill-preview is-overclock'), 'Overclock skill should be highlighted');
  assert.ok(box.innerHTML.includes(`${icon('shield')} +`), 'Defense skill shield badge must render');
  assert.ok(box.innerHTML.includes('턴 종료 나 -10'), 'Player DoT pill must render when > 0');
  assert.ok(box.innerHTML.includes('턴 종료 적 -20 (화상 4중첩)'), 'Enemy DoT pill must render when > 0');
  assert.ok(box.innerHTML.includes('적 행동 전 승리 확정!'), 'Enemy turn cancel banner must show on guaranteed DoT kill');
  assert.ok(box.innerHTML.includes(`${icon('victory')} 처치 확정`), 'End-turn button must show kill badge');

  // After antidote, player DoT pill clears
  useCombatSkill(uiEnv.ctx, 'antidote');
  renderCombatView(box, uiEnv.ctx);
  assert.ok(!box.innerHTML.includes('턴 종료 나 -'), 'Player DoT pill must disappear when DoT is 0');

  // Reflect badge check
  uiEnv.combat.enemy.reflect = true;
  renderCombatView(box, uiEnv.ctx);
  assert.ok(box.innerHTML.includes(`${icon('warn')}반사 · 내 HP −`), 'Reflect warning badge must render on pure spells');
});


test('Repeated shatter halves both bonuses and consumes chill only during actual execution', () => {
  verifySkillPreview({
    skillId: 'blade',
    configureFn: () => ({
      afterSession: ({ combat }) => {
        combat.enemy.chill = 4;
        combat.enemy.def = 20;
        combat.lastSkillId = 'sk_sleet_shard';
        combat.lastComboId = 'ice_physical';
      },
    }),
    assertPreview: (p, { combat }) => {
      assert.equal(combat.enemy.chill, 4);
      assert.equal(p.enemyChillAfter, 0);
      assert.equal(p.combo.name, '파쇄');
      assert.equal(p.combo.half, true);
      assert.equal(p.combo.power, 1.30);
      assert.equal(p.combo.pierce, 0.15);
    },
  });
});
