import test from 'node:test';
import assert from 'node:assert/strict';

import { loadGameData } from '../src/engine/dataLoader.js';
import { FLOOR_IDS, createInitialState, getFloorState, nextUid } from '../src/engine/state.js';
import { getEffectiveStats } from '../src/engine/stats.js';
import {
  APPRAISAL_BUCKETS,
  APPRAISAL_TABLES,
  RARITY_ORDER,
  appraiseRelic,
  getAppraisalDistribution,
  getRelicCandidates,
  grantUnidentifiedRelic,
  rollAppraisalBucket,
} from '../src/engine/appraiser.js';
import { createCombatSession } from '../src/engine/combat.js';
import { getTileChar, resolveFloorTileEvent } from '../src/engine/dungeon.js';
import { resolveDungeonEvent } from '../src/engine/events.js';
import { SKILL_BOOK_DROP_RULES } from '../src/engine/library.js';
import { generateFloorLayout } from '../src/engine/mapGenerator.js';

const data = await loadGameData();

const NEW_EVENT_IDS = Object.freeze([
  'evt_field_anvil',
  'evt_heat_press',
  'evt_engraving_broker',
  'evt_academy_rival',
  'evt_exam_trap',
  'evt_copycat_senior',
  'evt_overcharge_circle',
  'evt_alarm_bell',
  'evt_toxic_valve',
  'evt_wandering_peddler',
  'evt_ghost_librarian',
  'evt_tithe_altar',
  'evt_blood_vault',
  'evt_cursed_reliquary',
  'evt_relic_roulette',
]);

function seqRng(values, fallback = 0.5) {
  let idx = 0;
  return () => {
    if (idx < values.length) return values[idx++];
    return fallback;
  };
}

function makeRichState(overrides = {}) {
  const s = createInitialState(data, {});
  s.gold = 1000;
  s.shards = 500;
  s.catalysts = 10;
  s.potions = 5;
  s.antidotes = 5;
  s.stabilizers = 0;
  s.suppressants = 0;
  const st = getEffectiveStats(s, data);
  s.hp = st.maxHp;
  s.mp = st.maxMp;
  Object.assign(s, overrides);
  return s;
}

function equipGearById(state, gearId, { enhance = 0, fractured = false, extraSlots = 0, engravings = [] } = {}) {
  const db = data.gearsById[gearId];
  assert.ok(db, `Gear must exist: ${gearId}`);
  const uid = nextUid(state, 'g');
  const gear = { uid, id: gearId, extraSlots, enhance, fractured, engravings };
  state.inventoryGear.push(gear);
  if (db.slot === 'acc') {
    if (!state.equipped.acc1) state.equipped.acc1 = uid;
    else state.equipped.acc2 = uid;
  } else {
    state.equipped[db.slot] = uid;
  }
  return gear;
}

function findEventTile(floorState) {
  const { map, eventMap } = floorState.layout;
  const [key] = Object.keys(eventMap || {});
  assert.ok(key, `Floor ${floorState.floorId} must have at least one event tile`);
  const [x, y] = key.split(',').map(Number);
  return { key, x, y, tileChar: map[y][x] };
}

test('Pack 2 §1: 40 unique events, event:gear 10k table & floor locks, no mythic, map pool distribution', () => {
  assert.equal(data.events.length, 40, 'Total events catalog should be 40');
  const ids = data.events.map((e) => e.id);
  assert.equal(new Set(ids).size, 40, 'All 40 event IDs must be unique');
  const origIds = new Set(ids.slice(0, 25));
  assert.equal(origIds.size, 25);
  for (const id of NEW_EVENT_IDS) {
    assert.equal(origIds.has(id), false, `New event ${id} must not collide with original 25`);
    assert.ok(data.eventsById[id], `New event ${id} must exist in data.eventsById`);
  }

  // event:gear appraisal row exact sum and 10k midpoints
  const expectedEventGear = {
    commonGear: 5500,
    uncommonGear: 4100,
    rareGear: 320,
    epicGear: 70,
    legendaryGear: 10,
    commonEng: 0,
    cursedEng: 0,
    mythicGear: 0,
  };
  assert.deepEqual(APPRAISAL_TABLES['event:gear'], expectedEventGear);
  const sum = APPRAISAL_BUCKETS.reduce((acc, b) => acc + expectedEventGear[b], 0);
  assert.equal(sum, 10000);

  for (const fId of FLOOR_IDS) {
    const dist = getAppraisalDistribution('event', 'gear', fId, { mobId: 'boss_omega_bug', dropDepth: 5 });
    assert.equal(dist.effectiveSource, 'event', `event:gear must resolve to event on ${fId}`);
    assert.equal(dist.weights.mythicGear, 0, `event:gear must never drop mythic on ${fId}`);
  }

  const b1 = getAppraisalDistribution('event', 'gear', 'B1F').weights;
  assert.deepEqual(b1, { ...expectedEventGear, uncommonGear: 4180, epicGear: 0, legendaryGear: 0 });
  const b3 = getAppraisalDistribution('event', 'gear', 'B3F').weights;
  assert.deepEqual(b3, { ...expectedEventGear, uncommonGear: 4110, epicGear: 70, legendaryGear: 0 });
  const b5 = getAppraisalDistribution('event', 'gear', 'B5F').weights;
  assert.deepEqual(b5, expectedEventGear);

  const b10Dist = getAppraisalDistribution('event', 'gear', 'B10F').weights;
  const counts = Object.fromEntries(APPRAISAL_BUCKETS.map((b) => [b, 0]));
  for (let i = 0; i < 10000; i += 1) {
    counts[rollAppraisalBucket(b10Dist, () => (i + 0.5) / 10000)] += 1;
  }
  assert.deepEqual(counts, expectedEventGear);

  // Seeded map generation check across all 11 floors
  const seenNew = new Set();
  for (const fId of FLOOR_IDS) {
    const allowedOnFloor = new Set(
      data.events.filter((e) => e.floors.includes(fId)).map((e) => e.id)
    );
    for (let seed = 1001; seed <= 1060; seed += 1) {
      const layout = generateFloorLayout(fId, seed);
      for (const evtId of Object.values(layout.eventMap || {})) {
        assert.ok(data.eventsById[evtId], `Generated event ${evtId} on ${fId} must exist in catalog`);
        if (NEW_EVENT_IDS.includes(evtId)) {
          assert.ok(allowedOnFloor.has(evtId), `New event ${evtId} appeared on unconfigured floor ${fId}`);
          seenNew.add(evtId);
        }
      }
    }
  }
  for (const id of NEW_EVENT_IDS) {
    assert.ok(seenNew.has(id), `New event ${id} must appear on its configured floors in seeded maps`);
  }
});

test('Pack 2 §2: All 15 new events execute branches cleanly and align with Stage 6-1 state schema', () => {
  // 26. evt_field_anvil: success, failure, temp temper success/fail
  {
    const s = makeRichState();
    const f = getFloorState(s, 'B1F');
    const g0 = s.inventoryGear[0];
    const mOk = resolveDungeonEvent({ eventId: 'evt_field_anvil', state: s, data, floorState: f, tileKey: 'a1', rng: () => 0.1 });
    assert.equal(mOk.type, 'modal');
    const subOk = mOk.choices[0].action();
    assert.equal(subOk.type, 'modal');
    const resOk = subOk.choices[0].action();
    assert.equal(resOk.type, 'message');
    assert.equal(g0.enhance, 1);

    const sFail = makeRichState();
    const fFail = getFloorState(sFail, 'B1F');
    const hpBefore = sFail.hp;
    const mFail = resolveDungeonEvent({ eventId: 'evt_field_anvil', state: sFail, data, floorState: fFail, tileKey: 'a2', rng: () => 0.99 });
    const resFail = mFail.choices[0].action().choices[0].action();
    assert.equal(resFail.type, 'message');
    assert.equal(sFail.inventoryGear[0].enhance, 0);
    assert.ok(sFail.hp < hpBefore && sFail.hp >= 1);

    const sTmp = makeRichState();
    const mTmp = resolveDungeonEvent({ eventId: 'evt_field_anvil', state: sTmp, data, floorState: getFloorState(sTmp, 'B2F'), tileKey: 'a3', rng: () => 0.1 });
    mTmp.choices[1].action();
    assert.equal(sTmp.carryCalcGauge, 25);
    assert.equal(sTmp.carryShield, 18);

    const sTmpFail = makeRichState();
    const hpTmpBefore = sTmpFail.hp;
    const mTmpFail = resolveDungeonEvent({ eventId: 'evt_field_anvil', state: sTmpFail, data, floorState: getFloorState(sTmpFail, 'B2F'), tileKey: 'a4', rng: () => 0.99 });
    mTmpFail.choices[1].action();
    assert.ok(sTmpFail.hp < hpTmpBefore && sTmpFail.hp >= 1);
  }

  // 27. evt_heat_press: +5 -> +6 success, failure fractures, and repair removes fracture
  {
    const s = makeRichState();
    const w = s.inventoryGear.find((g) => g.uid === s.equipped.weapon);
    w.enhance = 5;
    const mOk = resolveDungeonEvent({ eventId: 'evt_heat_press', state: s, data, floorState: getFloorState(s, 'B7F'), tileKey: 'h1', rng: () => 0.1 });
    mOk.choices[0].action().choices[0].action();
    assert.equal(w.enhance, 6);
    assert.equal(w.fractured, false);
    assert.equal(s.catalysts, 9);

    const mFail = resolveDungeonEvent({ eventId: 'evt_heat_press', state: s, data, floorState: getFloorState(s, 'B7F'), tileKey: 'h2', rng: () => 0.99 });
    mFail.choices[0].action().choices[0].action();
    assert.equal(w.enhance, 6);
    assert.equal(w.fractured, true);
    assert.equal(s.catalysts, 8);

    const stNow = getEffectiveStats(s, data);
    s.hp = stNow.maxHp;
    const mRep = resolveDungeonEvent({ eventId: 'evt_heat_press', state: s, data, floorState: getFloorState(s, 'B8F'), tileKey: 'h3', rng: () => 0.5 });
    assert.equal(mRep.choices[1].disabled, false);
    mRep.choices[1].action();
    assert.equal(w.fractured, false);
    assert.ok(s.hp >= 1 && s.hp < stNow.maxHp);
  }

  // 28. evt_engraving_broker: trade unsocketed active curse for relic or shards
  {
    const s = makeRichState();
    s.engravingsBag.push({ uid: 'curse_test', id: 'glass_cannon', state: 'active', progress: 0 });
    const m = resolveDungeonEvent({ eventId: 'evt_engraving_broker', state: s, data, floorState: getFloorState(s, 'B4F'), tileKey: 'b1', rng: () => 0.99 });
    assert.equal(m.choices[0].disabled, false);
    const pick = m.choices[0].action();
    const targetChoice = pick.choices.find((c) => c.label.includes(data.engravingsById.glass_cannon.name));
    assert.ok(targetChoice, 'broker modal must list pushed glass_cannon curse');
    targetChoice.action();
    assert.ok(!s.engravingsBag.some((e) => e.uid === 'curse_test'));
    assert.equal(s.unidentifiedRelics.length, 1);
    assert.equal(s.unidentifiedRelics[0].source, 'event');

    const s2 = makeRichState({ shards: 0 });
    s2.engravingsBag.push({ uid: 'curse_test2', id: 'mana_siphon', state: 'active', progress: 0 });
    const m2 = resolveDungeonEvent({ eventId: 'evt_engraving_broker', state: s2, data, floorState: getFloorState(s2, 'B6F'), tileKey: 'b2', rng: () => 0.5 });
    const pick2 = m2.choices[1].action();
    const targetChoice2 = pick2.choices.find((c) => c.label.includes(data.engravingsById.mana_siphon.name));
    assert.ok(targetChoice2, 'broker modal must list pushed mana_siphon curse');
    targetChoice2.action();
    assert.equal(s2.shards, 14);
    assert.ok(!s2.engravingsBag.some((e) => e.uid === 'curse_test2'));
  }

  // 29. evt_academy_rival: ribbon guaranteed win, loss deducts 30G, physical duel combat
  {
    const s = makeRichState({ gold: 100 });
    equipGearById(s, 'ribbon_gemchan');
    const mWin = resolveDungeonEvent({ eventId: 'evt_academy_rival', state: s, data, floorState: getFloorState(s, 'B5F'), tileKey: 'r1', rng: () => 0.9999 });
    mWin.choices[0].action();
    assert.equal(s.carryCalcGauge, 20);
    assert.equal(s.unidentifiedRelics.length, 1);
    assert.equal(s.unidentifiedRelics[0].source, 'event');

    const sLose = makeRichState({ gold: 100 });
    const mLose = resolveDungeonEvent({ eventId: 'evt_academy_rival', state: sLose, data, floorState: getFloorState(sLose, 'B9F'), tileKey: 'r2', rng: () => 0.9999 });
    mLose.choices[0].action();
    assert.equal(sLose.gold, 70);

    const sFight = makeRichState();
    const mFight = resolveDungeonEvent({ eventId: 'evt_academy_rival', state: sFight, data, floorState: getFloorState(sFight, 'B3F'), tileKey: 'r3', rng: () => 0.5 });
    assert.equal(mFight.choices[1].disabled, false);
    const out = mFight.choices[1].action();
    assert.equal(out.type, 'combat');
    const ctx = createCombatSession({ state: sFight, data, mobId: out.mobId, floorId: out.floorId });
    assert.ok(ctx.combat.enemy.id === out.mobId);
    out.onWin();
    assert.equal(sFight.unidentifiedRelics.length, 1);
    assert.equal(sFight.unidentifiedRelics[0].source, 'event');

    const sIgnore = makeRichState();
    const mIgnore = resolveDungeonEvent({ eventId: 'evt_academy_rival', state: sIgnore, data, floorState: getFloorState(sIgnore, 'B1F'), tileKey: 'r4' });
    assert.equal(mIgnore.choices[2].action().type, 'message');
  }

  // 30. evt_exam_trap: right answer, wrong answer, cheat success & fail combat
  {
    const s = makeRichState();
    resolveDungeonEvent({ eventId: 'evt_exam_trap', state: s, data, floorState: getFloorState(s, 'B1F'), tileKey: 'e1' }).choices[0].action();
    assert.equal(s.carryCalcGauge, 30);

    resolveDungeonEvent({ eventId: 'evt_exam_trap', state: s, data, floorState: getFloorState(s, 'B4F'), tileKey: 'e2' }).choices[1].action();
    assert.equal(s.carryCalcGauge, 0);
    assert.ok(s.hp >= 1 && s.hp < getEffectiveStats(s, data).maxHp);

    const sCheatOk = makeRichState();
    resolveDungeonEvent({ eventId: 'evt_exam_trap', state: sCheatOk, data, floorState: getFloorState(sCheatOk, 'B7F'), tileKey: 'e3', rng: () => 0.01 }).choices[2].action();
    assert.equal(sCheatOk.unidentifiedRelics.length, 1);
    assert.equal(sCheatOk.unidentifiedRelics[0].kind, 'engraving');
    assert.equal(sCheatOk.unidentifiedRelics[0].source, 'event');

    const sCheatFail = makeRichState();
    const out = resolveDungeonEvent({ eventId: 'evt_exam_trap', state: sCheatFail, data, floorState: getFloorState(sCheatFail, 'B10F'), tileKey: 'e4', rng: () => 0.99 }).choices[2].action();
    assert.equal(out.type, 'combat');
    assert.equal(out.mobId, 'gremlin_thief');
    assert.ok(createCombatSession({ state: sCheatFail, data, mobId: out.mobId, floorId: out.floorId }).combat);
  }

  // 31. evt_copycat_senior: combat win unlocks recipe + relic, shard purchase syncs codex
  {
    const s = makeRichState();
    const out = resolveDungeonEvent({ eventId: 'evt_copycat_senior', state: s, data, floorState: getFloorState(s, 'B2F'), tileKey: 'c1', rng: () => 0.5 }).choices[0].action();
    assert.equal(out.type, 'combat');
    assert.ok(createCombatSession({ state: s, data, mobId: out.mobId, floorId: out.floorId }).combat);
    out.onWin();
    assert.equal(s.discoveredRecipes.length, 1);
    assert.deepEqual(s.codex.discoveredMutations, s.discoveredRecipes);
    assert.equal(s.unidentifiedRelics.length, 1);
    assert.equal(s.unidentifiedRelics[0].source, 'event');

    const sBuy = makeRichState({ shards: 40 });
    resolveDungeonEvent({ eventId: 'evt_copycat_senior', state: sBuy, data, floorState: getFloorState(sBuy, 'B6F'), tileKey: 'c2' }).choices[1].action();
    assert.equal(sBuy.shards, 10);
    assert.equal(sBuy.discoveredRecipes.length, 1);
    assert.deepEqual(sBuy.codex.discoveredMutations, sBuy.discoveredRecipes);
  }

  // 32. evt_overcharge_circle: +50 and +100 calc, HP stays >= 1
  {
    const s = makeRichState();
    const hp0 = s.hp;
    resolveDungeonEvent({ eventId: 'evt_overcharge_circle', state: s, data, floorState: getFloorState(s, 'B1F'), tileKey: 'o1' }).choices[0].action();
    assert.equal(s.carryCalcGauge, 50);
    assert.ok(s.hp < hp0 && s.hp >= 1);

    const sFull = makeRichState();
    resolveDungeonEvent({ eventId: 'evt_overcharge_circle', state: sFull, data, floorState: getFloorState(sFull, 'B9F'), tileKey: 'o2' }).choices[1].action();
    assert.equal(sFull.carryCalcGauge, 100);
    assert.ok(sFull.hp >= 1);

    const mMax = resolveDungeonEvent({ eventId: 'evt_overcharge_circle', state: sFull, data, floorState: getFloorState(sFull, 'EX'), tileKey: 'o3' });
    assert.equal(mMax.choices[0].disabled, true);
    assert.equal(mMax.choices[1].disabled, true);
  }

  // 33. evt_alarm_bell: elite fight + 4-roll relic, steal success/fail, B1F disabled
  {
    const s = makeRichState();
    const out = resolveDungeonEvent({ eventId: 'evt_alarm_bell', state: s, data, floorState: getFloorState(s, 'B5F'), tileKey: 'al1', rng: () => 0.5 }).choices[0].action();
    assert.equal(out.type, 'combat');
    assert.ok(createCombatSession({ state: s, data, mobId: out.mobId, floorId: out.floorId }).combat);
    out.onWin();
    assert.equal(s.unidentifiedRelics.length, 1);
    assert.equal(s.unidentifiedRelics[0].source, 'event');

    const sSteal = makeRichState();
    resolveDungeonEvent({ eventId: 'evt_alarm_bell', state: sSteal, data, floorState: getFloorState(sSteal, 'B7F'), tileKey: 'al2', rng: () => 0.01 }).choices[1].action();
    assert.equal(sSteal.materials.ash_ember, 1);

    const sFail = makeRichState();
    const amb = resolveDungeonEvent({ eventId: 'evt_alarm_bell', state: sFail, data, floorState: getFloorState(sFail, 'EX'), tileKey: 'al3', rng: () => 0.99 }).choices[1].action();
    assert.equal(amb.type, 'combat');
    assert.ok(createCombatSession({ state: sFail, data, mobId: amb.mobId, floorId: amb.floorId }).combat);

    const sB1 = makeRichState();
    const mB1 = resolveDungeonEvent({ eventId: 'evt_alarm_bell', state: sB1, data, floorState: getFloorState(sB1, 'B1F'), tileKey: 'al4' });
    assert.equal(mB1.choices[1].disabled, true);
  }

  // 34. evt_toxic_valve: inToxicMist on B4F/B7F activates combat.toxicFieldActive; cape synergy; antidote option
  {
    const s = makeRichState();
    equipGearById(s, 'cape_alchemist');
    const m = resolveDungeonEvent({ eventId: 'evt_toxic_valve', state: s, data, floorState: getFloorState(s, 'B4F'), tileKey: 'tv1', rng: () => 0.5 });
    assert.ok(m.body.includes('방독 케이프'));
    const out = m.choices[0].action();
    assert.equal(out.type, 'combat');
    assert.equal(out.inToxicMist, true);
    const ctx = createCombatSession({ state: s, data, mobId: out.mobId, floorId: out.floorId, inToxicMist: out.inToxicMist });
    assert.equal(ctx.combat.toxicFieldActive, true);
    out.onWin();
    assert.equal(s.unidentifiedRelics.length, 1);
    assert.equal(s.unidentifiedRelics[0].kind, 'engraving');
    assert.equal(s.unidentifiedRelics[0].source, 'event');

    const sAnt = makeRichState({ antidotes: 1 });
    resolveDungeonEvent({ eventId: 'evt_toxic_valve', state: sAnt, data, floorState: getFloorState(sAnt, 'B7F'), tileKey: 'tv2' }).choices[1].action();
    assert.equal(sAnt.antidotes, 0);
    assert.equal(sAnt.carryShield, 28);
    assert.equal(sAnt.carryCalcGauge, 15);
  }

  // 35. evt_wandering_peddler: floor material + runBlessing consumed in combat
  {
    const s = makeRichState({ gold: 200, shards: 50 });
    resolveDungeonEvent({ eventId: 'evt_wandering_peddler', state: s, data, floorState: getFloorState(s, 'B8F'), tileKey: 'wp1' }).choices[0].action();
    assert.equal(s.gold, 130);
    assert.equal(s.shards, 35);
    assert.equal(s.materials.silent_chime, 1);

    resolveDungeonEvent({ eventId: 'evt_wandering_peddler', state: s, data, floorState: getFloorState(s, 'B5F'), tileKey: 'wp2' }).choices[1].action();
    assert.deepEqual(s.runBlessing, { id: 'meal', remaining: 3 });
    const mBlocked = resolveDungeonEvent({ eventId: 'evt_wandering_peddler', state: s, data, floorState: getFloorState(s, 'B10F'), tileKey: 'wp3' });
    assert.equal(mBlocked.choices[1].disabled, true);
    const ctx = createCombatSession({ state: s, data, mobId: 'goblin_raider', floorId: 'B1F' });
    assert.equal(ctx.combat.appliedBlessingName, '특식 정찬');
    assert.equal(s.runBlessing.remaining, 2);
  }

  // 36. evt_ghost_librarian: skillbook grant (35%), clue (65%), and shard study
  {
    const sBook = makeRichState({ gold: 100 });
    resolveDungeonEvent({ eventId: 'evt_ghost_librarian', state: sBook, data, floorState: getFloorState(sBook, 'B3F'), tileKey: 'gl1', rng: () => 0.1 }).choices[0].action();
    assert.equal(sBook.gold, 30);
    assert.ok(sBook.skillBooks.includes('triple_dart'));

    const sClue = makeRichState({ gold: 100 });
    const clueRes = resolveDungeonEvent({ eventId: 'evt_ghost_librarian', state: sClue, data, floorState: getFloorState(sClue, 'B6F'), tileKey: 'gl2', rng: () => 0.9 }).choices[0].action();
    assert.equal(sClue.gold, 30);
    assert.equal(sClue.skillBooks.length, 0);
    assert.ok(clueRes.gem.text.includes(SKILL_BOOK_DROP_RULES.triple_dart.guaranteedPurpleFloors[0]));

    const sStudy = makeRichState({ shards: 30, mp: 10 });
    resolveDungeonEvent({ eventId: 'evt_ghost_librarian', state: sStudy, data, floorState: getFloorState(sStudy, 'B8F'), tileKey: 'gl3' }).choices[1].action();
    assert.equal(sStudy.shards, 12);
    assert.equal(sStudy.mp, 25);
    assert.equal(sStudy.carryCalcGauge, 30);
  }

  // 37. evt_tithe_altar: heal respects pain_circuit & deaths_edge, shard tithe gives stabilizer/antidote
  {
    const sHeal = makeRichState({ gold: 50, hp: 10 });
    sHeal.inventoryGear[0].extraSlots = 2;
    sHeal.inventoryGear[0].engravings.push(
      { uid: 'pc1', id: 'pain_circuit', state: 'active', progress: 0 },
      { uid: 'de1', id: 'deaths_edge', state: 'active', progress: 0 }
    );
    const st = getEffectiveStats(sHeal, data);
    const mCurse = resolveDungeonEvent({ eventId: 'evt_tithe_altar', state: sHeal, data, floorState: getFloorState(sHeal, 'B4F'), tileKey: 'ta1' });
    assert.ok(mCurse.body.includes('회복 효율 저하'));
    mCurse.choices[0].action();
    assert.equal(sHeal.hp, 10 + Math.round(st.maxHp * 0.35 * 0.25));

    const sStab = makeRichState({ shards: 40 });
    resolveDungeonEvent({ eventId: 'evt_tithe_altar', state: sStab, data, floorState: getFloorState(sStab, 'B6F'), tileKey: 'ta2', rng: () => 0.1 }).choices[1].action();
    assert.equal(sStab.stabilizers, 1);

    const sAnt = makeRichState({ shards: 40, antidotes: 0 });
    resolveDungeonEvent({ eventId: 'evt_tithe_altar', state: sAnt, data, floorState: getFloorState(sAnt, 'B9F'), tileKey: 'ta3', rng: () => 0.9 }).choices[1].action();
    assert.equal(sAnt.antidotes, 1);
  }

  // 38. evt_blood_vault: vestment_blood reduces HP cost by 40%
  {
    const sPlain = makeRichState();
    const stPlain = getEffectiveStats(sPlain, data);
    resolveDungeonEvent({ eventId: 'evt_blood_vault', state: sPlain, data, floorState: getFloorState(sPlain, 'B5F'), tileKey: 'bv1', rng: () => 0.1 }).choices[0].action();
    assert.equal(stPlain.maxHp - sPlain.hp, Math.round(stPlain.maxHp * 0.3));
    assert.equal(sPlain.unidentifiedRelics.length, 1);

    const sVest = makeRichState();
    equipGearById(sVest, 'vestment_blood');
    const stVest = getEffectiveStats(sVest, data);
    sVest.hp = stVest.maxHp;
    const mVest = resolveDungeonEvent({ eventId: 'evt_blood_vault', state: sVest, data, floorState: getFloorState(sVest, 'B7F'), tileKey: 'bv2', rng: () => 0.99 });
    assert.ok(mVest.body.includes('피의 계약 예복'));
    mVest.choices[1].action();
    assert.equal(stVest.maxHp - sVest.hp, Math.round(stVest.maxHp * 0.6 * 0.6));
    assert.equal(sVest.unidentifiedRelics.length, 1);
  }

  // 39. evt_cursed_reliquary: socket curse or fracture highest-enhanced gear
  {
    const s = makeRichState();
    s.inventoryGear[0].extraSlots = 1;
    s.inventoryGear[0].enhance = 3;
    resolveDungeonEvent({ eventId: 'evt_cursed_reliquary', state: s, data, floorState: getFloorState(s, 'B5F'), tileKey: 'cr1', rng: () => 0.1 }).choices[0].action();
    assert.equal(s.inventoryGear[0].engravings.length, 1);
    assert.equal(s.inventoryGear[0].engravings[0].state, 'active');
    assert.equal(s.unidentifiedRelics.length, 1);

    resolveDungeonEvent({ eventId: 'evt_cursed_reliquary', state: s, data, floorState: getFloorState(s, 'EX'), tileKey: 'cr2', rng: () => 0.99 }).choices[1].action();
    assert.equal(s.inventoryGear[0].fractured, true);
    assert.equal(s.unidentifiedRelics.length, 2);
  }

  // 40. evt_relic_roulette: dice synergy, explicit win reward, loss & dismantle mimic combats
  {
    const sWin = makeRichState({ gold: 100 });
    equipGearById(sWin, 'dice_gambler');
    const low = grantUnidentifiedRelic(sWin, { kind: 'gear', source: 'normal', floorId: 'B4F', label: '낮은 유물' }, () => 0.1);
    const high = grantUnidentifiedRelic(sWin, { kind: 'gear', source: 'final', floorId: 'B10F', label: '높은 유물' }, () => 0.97);
    const mWin = resolveDungeonEvent({ eventId: 'evt_relic_roulette', state: sWin, data, floorState: getFloorState(sWin, 'B6F'), tileKey: 'rr1', rng: seqRng([0.6, 0.999], 0.1) });
    assert.ok(mWin.body.includes('쌍두 주사위'));
    const outWin = mWin.choices[0].action();
    assert.equal(outWin.type, 'message');
    assert.ok(outWin.reward && outWin.reward.source === 'event');
    assert.equal(sWin.gold, 80);
    assert.equal(sWin.unidentifiedRelics.length, 2);
    assert.ok(!sWin.unidentifiedRelics.some((r) => r.uid === low.uid));
    assert.ok(sWin.unidentifiedRelics.some((r) => r.uid === high.uid));

    const sLose = makeRichState({ gold: 100 });
    const stake = grantUnidentifiedRelic(sLose, { kind: 'gear', source: 'normal', floorId: 'B4F', label: '제물' }, () => 0.1);
    const outLose = resolveDungeonEvent({ eventId: 'evt_relic_roulette', state: sLose, data, floorState: getFloorState(sLose, 'B8F'), tileKey: 'rr2', rng: () => 0.99 }).choices[0].action();
    assert.equal(outLose.type, 'combat');
    assert.equal(outLose.mobId, 'mimic_greed');
    assert.ok(!sLose.unidentifiedRelics.some((r) => r.uid === stake.uid));
    assert.ok(createCombatSession({ state: sLose, data, mobId: outLose.mobId, floorId: outLose.floorId }).combat);

    const sDis = makeRichState();
    const outDis = resolveDungeonEvent({ eventId: 'evt_relic_roulette', state: sDis, data, floorState: getFloorState(sDis, 'B10F'), tileKey: 'rr3', rng: () => 0.5 }).choices[1].action();
    assert.equal(outDis.type, 'combat');
    assert.equal(outDis.mobId, 'mimic_greed');
    outDis.onWin();
    assert.equal(sDis.unidentifiedRelics.length, 1);
    assert.equal(sDis.unidentifiedRelics[0].source, 'event');
  }
});

test('Pack 2 §3: All relic grants use source="event", best-of-N keeps highest rarity, and appraise cleanly', () => {
  const cases = [
    {
      name: 'evt_engraving_broker (2 rolls)',
      floorId: 'B6F',
      setup: (s) => {
        s.engravingsBag.push({ uid: 'cb1', id: 'glass_cannon', state: 'active', progress: 0 });
      },
      run: (s, f, rng) =>
        resolveDungeonEvent({ eventId: 'evt_engraving_broker', state: s, data, floorState: f, tileKey: 'u1', rng })
          .choices[0].action().choices[0].action(),
      rng: seqRng([0.1, 0.97], 0.1), // 일반 vs 희귀 -> keep 희귀
      expectedRarity: '희귀',
    },
    {
      name: 'evt_academy_rival duel (1 roll)',
      floorId: 'B5F',
      setup: (s) => {
        equipGearById(s, 'ribbon_gemchan');
      },
      run: (s, f, rng) =>
        resolveDungeonEvent({ eventId: 'evt_academy_rival', state: s, data, floorState: f, tileKey: 'u2', rng })
          .choices[0].action(),
      rng: seqRng([0.9, 0.995], 0.1), // duel win + 영웅
      expectedRarity: '영웅',
    },
    {
      name: 'evt_academy_rival combat (2 rolls)',
      floorId: 'B5F',
      run: (s, f, rng) => {
        const out = resolveDungeonEvent({ eventId: 'evt_academy_rival', state: s, data, floorState: f, tileKey: 'u3', rng })
          .choices[1].action();
        out.onWin();
      },
      rng: seqRng([0.1, 0.9995], 0.1), // 일반 vs 전설 -> keep 전설
      expectedRarity: '전설',
    },
    {
      name: 'evt_exam_trap cheat (2 rolls)',
      floorId: 'B7F',
      run: (s, f, rng) =>
        resolveDungeonEvent({ eventId: 'evt_exam_trap', state: s, data, floorState: f, tileKey: 'u4', rng })
          .choices[2].action(),
      rng: seqRng([0.01, 0.1, 0.99], 0.1), // cheat pass + 고급 vs 희귀
      expectedRarity: '희귀',
    },
    {
      name: 'evt_copycat_senior combat (2 rolls)',
      floorId: 'B8F',
      run: (s, f, rng) => {
        const out = resolveDungeonEvent({ eventId: 'evt_copycat_senior', state: s, data, floorState: f, tileKey: 'u5', rng })
          .choices[0].action();
        out.onWin();
      },
      rng: seqRng([0.99, 0.1], 0.1), // 희귀 vs 고급 -> keep 희귀
      expectedRarity: '희귀',
    },
    {
      name: 'evt_alarm_bell elite (4 rolls)',
      floorId: 'EX',
      run: (s, f, rng) => {
        const out = resolveDungeonEvent({ eventId: 'evt_alarm_bell', state: s, data, floorState: f, tileKey: 'u6', rng })
          .choices[0].action();
        out.onWin();
      },
      rng: seqRng([0.1, 0.6, 0.9999, 0.2], 0.1), // best is 전설 (never 신화)
      expectedRarity: '전설',
    },
    {
      name: 'evt_toxic_valve combat (3 rolls)',
      floorId: 'B4F',
      run: (s, f, rng) => {
        const out = resolveDungeonEvent({ eventId: 'evt_toxic_valve', state: s, data, floorState: f, tileKey: 'u7', rng })
          .choices[0].action();
        out.onWin();
      },
      rng: seqRng([0.1, 0.99, 0.2], 0.1), // 희귀 (cursedEng)
      expectedRarity: '희귀',
    },
    {
      name: 'evt_blood_vault 3 rolls',
      floorId: 'B5F',
      run: (s, f, rng) =>
        resolveDungeonEvent({ eventId: 'evt_blood_vault', state: s, data, floorState: f, tileKey: 'u8', rng })
          .choices[0].action(),
      rng: seqRng([0.1, 0.97, 0.2], 0.1),
      expectedRarity: '희귀',
    },
    {
      name: 'evt_blood_vault 7 rolls',
      floorId: 'B10F',
      run: (s, f, rng) =>
        resolveDungeonEvent({ eventId: 'evt_blood_vault', state: s, data, floorState: f, tileKey: 'u9', rng })
          .choices[1].action(),
      rng: seqRng([0.1, 0.1, 0.6, 0.9999, 0.2, 0.3, 0.4], 0.1),
      expectedRarity: '전설',
    },
    {
      name: 'evt_cursed_reliquary curse (3 rolls)',
      floorId: 'B7F',
      setup: (s) => {
        s.inventoryGear[0].extraSlots = 1;
      },
      run: (s, f, rng) =>
        resolveDungeonEvent({ eventId: 'evt_cursed_reliquary', state: s, data, floorState: f, tileKey: 'u10', rng })
          .choices[0].action(),
      rng: seqRng([0.0, 0.1, 0.995, 0.2], 0.1), // curse pick + 일반/영웅/일반 -> keep 영웅
      expectedRarity: '영웅',
    },
    {
      name: 'evt_cursed_reliquary fracture (5 rolls)',
      floorId: 'B9F',
      run: (s, f, rng) =>
        resolveDungeonEvent({ eventId: 'evt_cursed_reliquary', state: s, data, floorState: f, tileKey: 'u11', rng })
          .choices[1].action(),
      rng: seqRng([0.1, 0.6, 0.1, 0.97, 0.2], 0.1),
      expectedRarity: '희귀',
    },
    {
      name: 'evt_relic_roulette win (5 rolls)',
      floorId: 'B10F',
      setup: (s) => {
        grantUnidentifiedRelic(s, { kind: 'gear', source: 'normal', floorId: 'B4F', label: '판돈' }, () => 0.1);
      },
      run: (s, f, rng) =>
        resolveDungeonEvent({ eventId: 'evt_relic_roulette', state: s, data, floorState: f, tileKey: 'u12', rng })
          .choices[0].action(),
      rng: seqRng([0.1, 0.1, 0.9999, 0.2, 0.3, 0.4], 0.1), // win + best 전설
      expectedRarity: '전설',
    },
    {
      name: 'evt_relic_roulette dismantle (1 roll)',
      floorId: 'EX',
      run: (s, f, rng) => {
        const out = resolveDungeonEvent({ eventId: 'evt_relic_roulette', state: s, data, floorState: f, tileKey: 'u13', rng })
          .choices[1].action();
        out.onWin();
      },
      rng: seqRng([0.9999], 0.1),
      expectedRarity: '전설',
    },
  ];

  for (const tc of cases) {
    const s = makeRichState({ inDungeon: false });
    if (tc.setup) tc.setup(s);
    const f = getFloorState(s, tc.floorId);
    tc.run(s, f, tc.rng);
    assert.equal(s.unidentifiedRelics.length, 1, `${tc.name} must leave exactly 1 relic`);
    const relic = s.unidentifiedRelics[0];
    assert.equal(relic.source, 'event', `${tc.name} must use source='event'`);
    assert.equal(relic.itemId, undefined, `${tc.name} must not pre-assign itemId`);
    assert.equal(relic.rolledRarity, tc.expectedRarity, `${tc.name} best-of-N rarity mismatch`);
    assert.ok(RARITY_ORDER.includes(relic.rolledRarity) && relic.rolledRarity !== '신화');
    assert.ok(getRelicCandidates(relic, data).length > 0, `${tc.name} must have non-empty appraisal pool`);
    const appRes = appraiseRelic(s, data, relic.uid, () => 0.1);
    assert.equal(appRes.ok, true, `${tc.name} must appraise cleanly`);
  }
});

test('Pack 2 §4: All 15 new events never re-trigger on revisit (via floor tile & direct call)', () => {
  for (const evtId of NEW_EVENT_IDS) {
    const meta = data.eventsById[evtId];
    const floorId = meta.floors.includes('B6F')
      ? 'B6F'
      : meta.floors.includes('B5F')
        ? 'B5F'
        : meta.floors[0];
    const s = makeRichState();
    s.hp = Math.max(2, getEffectiveStats(s, data).maxHp - 20);
    s.mp = 10;
    s.engravingsBag.push({ uid: `cur_${evtId}`, id: 'glass_cannon', state: 'active', progress: 0 });
    const w = s.inventoryGear.find((g) => g.uid === s.equipped.weapon);
    if (evtId === 'evt_heat_press') w.enhance = 5;
    if (evtId === 'evt_relic_roulette') {
      grantUnidentifiedRelic(s, { kind: 'gear', source: 'normal', floorId, label: '제물 유물' }, () => 0.1);
    }

    const fState = getFloorState(s, floorId);
    const { key, x, y, tileChar } = findEventTile(fState);
    fState.layout.eventMap[key] = evtId;

    const modal = resolveFloorTileEvent({
      state: s,
      data,
      floorId,
      tile: tileChar,
      x,
      y,
      rng: () => 0.1,
    });
    assert.equal(modal.type, 'modal', `${evtId} first visit must open modal`);

    // Execute first enabled choice (unwrapping nested modal when needed)
    const firstChoice = modal.choices.find((c) => !c.disabled);
    assert.ok(firstChoice, `${evtId} must have at least one enabled choice`);
    let next = firstChoice.action();
    if (next?.type === 'modal') {
      const innerChoice = next.choices.find((c) => !c.disabled);
      assert.ok(innerChoice, `${evtId} nested modal must have an enabled choice`);
      next = innerChoice.action();
    }
    if (next?.type === 'combat' && typeof next.onWin === 'function') {
      next.onWin();
    }

    assert.equal(fState.flags.clearedTiles[key], true, `${evtId} must mark tile cleared`);
    assert.notEqual(
      getTileChar(s, fState.layout, x, y),
      tileChar,
      `${evtId} cleared tile char must become base floor`
    );

    const snap = structuredClone({
      gold: s.gold,
      shards: s.shards,
      catalysts: s.catalysts,
      hp: s.hp,
      mp: s.mp,
      relics: s.unidentifiedRelics,
      bag: s.engravingsBag,
      books: s.skillBooks,
      materials: s.materials,
      carryCalcGauge: s.carryCalcGauge,
      carryShield: s.carryShield,
      runBlessing: s.runBlessing,
      stabilizers: s.stabilizers,
      antidotes: s.antidotes,
    });

    const revisitTile = resolveFloorTileEvent({
      state: s,
      data,
      floorId,
      tile: tileChar,
      x,
      y,
      rng: () => 0.1,
    });
    assert.deepEqual(revisitTile, { type: 'none' }, `${evtId} floor tile revisit must return none`);

    const revisitDirect = resolveDungeonEvent({
      eventId: evtId,
      state: s,
      data,
      floorState: fState,
      tileKey: key,
      rng: () => 0.1,
    });
    assert.deepEqual(revisitDirect, { type: 'none' }, `${evtId} direct revisit must return none`);

    assert.deepEqual(
      {
        gold: s.gold,
        shards: s.shards,
        catalysts: s.catalysts,
        hp: s.hp,
        mp: s.mp,
        relics: s.unidentifiedRelics,
        bag: s.engravingsBag,
        books: s.skillBooks,
        materials: s.materials,
        carryCalcGauge: s.carryCalcGauge,
        carryShield: s.carryShield,
        runBlessing: s.runBlessing,
        stabilizers: s.stabilizers,
        antidotes: s.antidotes,
      },
      snap,
      `${evtId} revisit must not mutate state`
    );
  }
});
