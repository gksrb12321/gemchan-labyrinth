import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyAction, commandFor, getEffectiveStats, incoming, loadGameData, preview, quoteAction, targetsOf,
} from '../src/engine/stage10.js';
import { fixture, start } from '../scripts/party-bots.mjs';

const arena = fixture(await loadGameData(), 'B1F');
const { d } = arena;
const cast = (s, id, target) => commandFor(s, 'cast', id, target);
function use(s, cmd) {
  const result = applyAction(s, d, cmd);
  assert.ok(result.ok, result.reason);
  return s.run.battle;
}

test('A shield on GP can move the same intent to Gem before impact', () => {
  const s = start(arena, 'shard_mole', 1);
  use(s, cast(s, 'burst'));
  const before = use(s, commandFor(s, 'hold'));
  assert.equal(before.round, 2);
  assert.deepEqual([before.unit.gemchan.threat, before.unit.gptchan.threat], [15, 22]);

  const shield = cast(s, 'shield', 'gptchan');
  const p = preview(s, d, shield);
  assert.deepEqual(p.targetBefore, ['gptchan']);
  assert.deepEqual(p.targetAfter, ['gemchan']);
  assert.equal(p.incoming.gemchan.hpAfterHit, 0);
  assert.equal(p.incoming.gptchan.maxLoss, 0);
  assert.equal(p.incoming.gptchan.shieldAfter, 38);
  assert.deepEqual(targetsOf(s, before), p.targetBefore);

  const after = use(s, shield);
  assert.equal(after.intent.seq, p.intentSeq);
  assert.equal(after.unit.gemchan.threat, 23);
  assert.deepEqual(targetsOf(s, after), p.targetAfter);
  assert.deepEqual(incoming(s, d, after, 'gemchan'), p.incoming.gemchan);
});

test('The same incoming strike costs less HP after absorption, including a three-hit swarm', () => {
  for (const [mob, absorbed] of [['goblin_raider', [38]], ['rust_sentinel', [31, 7, 0]]]) {
    const s = start(arena, mob, 1);
    const before = incoming(s, d, s.run.battle, 'gptchan');
    const shield = cast(s, 'shield', 'gptchan');
    const after = preview(s, d, shield).incoming.gptchan;
    assert.deepEqual(after.hits.map(h => h.incoming), before.hits.map(h => h.incoming));
    assert.deepEqual(after.hits.map(h => h.absorbed), absorbed);
    assert.equal(before.maxLoss - after.maxLoss, 38);
    assert.deepEqual(incoming(s, d, use(s, shield), 'gptchan'), after);
  }
});

test('At the 60% cap a shield adds neither protection nor caster threat', () => {
  const s = start(arena, 'goblin_raider', 1);
  const b = s.run.battle;
  const cap = Math.floor(getEffectiveStats(s, d, 'gptchan').maxHp * .6);
  b.unit.gptchan.shield = cap;
  const before = incoming(s, d, b, 'gptchan');
  const shield = cast(s, 'shield', 'gptchan');
  assert.deepEqual(preview(s, d, shield).incoming.gptchan, before);
  const after = use(s, shield);
  assert.equal(after.unit.gptchan.shield, cap);
  assert.equal(after.unit.gemchan.threat, b.unit.gemchan.threat);
});

test('Full piercing leaves the new shield intact and does not reduce HP loss', () => {
  const s = start(arena, 'goblin_raider', 1);
  const b = s.run.battle;
  b.intent.snapshot.pierceShield = true;
  const before = incoming(s, d, b, 'gptchan');
  const p = preview(s, d, cast(s, 'shield', 'gptchan')).incoming.gptchan;
  assert.equal(p.pierceBP, 10000);
  assert.ok(before.maxLoss > 0);
  assert.equal(p.maxLoss, before.maxLoss);
  assert.equal(p.shieldAfter, 38);
  assert.equal(p.hits[0].absorbed, 0);
});

test('GP wins ties and can force a single target even with lower threat, but cannot taunt AoE', () => {
  const s = start(arena, 'shard_mole', 1);
  const b = use(s, commandFor(s, 'end'));
  b.unit.gemchan.threat = b.unit.gptchan.threat;
  assert.deepEqual(targetsOf(s, b), ['gptchan']);
  b.unit.gemchan.threat = 200;
  const call = cast(s, 'gp_call');
  const p = preview(s, d, call);
  assert.deepEqual(p.targetBefore, ['gemchan']);
  assert.deepEqual(p.targetAfter, ['gptchan']);
  b.intent.target = 'all';
  assert.equal(quoteAction(s, d, call).reason, 'cannot_taunt');
  assert.deepEqual(targetsOf(s, b), ['gemchan', 'gptchan']);
});

test('GP cooldown skips one full round after casting and never blocks the basic bash', () => {
  for (const [skill, target] of [['gp_wall', 'gemchan'], ['gp_call'], ['gp_finish']]) {
    const s = start(arena, 'shard_mole', 1);
    const b = use(s, commandFor(s, 'end'));
    // Leave AP for a second quote, including after the two-AP finisher.
    b.unit.gptchan.ap = 3;
    b.round = 2;
    const after = use(s, cast(s, skill, target));
    assert.equal(after.unit.gptchan.readyAt[skill], 4);
    for (const round of [2, 3, 4]) {
      after.round = round;
      after.unit.gptchan.ap = 2;
      const q = quoteAction(s, d, cast(s, skill, target));
      if (round < 4) assert.equal(q.reason, 'cooldown');
      else assert.ok(q.ok);
      assert.ok(quoteAction(s, d, cast(s, 'gp_bash')).ok);
    }
  }
});
