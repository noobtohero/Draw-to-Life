import assert from 'node:assert/strict';
import test from 'node:test';
import {
  billboardBasis,
  billboardQuaternion,
  deviceOrientationToQuaternion,
  fallbackUpFromMarkerMatrix,
  quatFromAxisAngle,
  quatFromBasis,
  quatInvert,
  quatMultiply,
  quatNormalize,
  quatRotate,
  worldUpInCamera,
} from '../web/src/lib/ar/orientation.js';
import { BattleEngine } from '../web/src/lib/ar/battle.js';

function approx(actual, expected, epsilon = 1e-6, message = '') {
  assert.ok(Math.abs(actual - expected) <= epsilon, `${message} expected ${expected}, got ${actual}`);
}

function approxVec(actual, expected, epsilon = 1e-6, message = '') {
  assert.equal(actual.length, expected.length, message);
  for (let i = 0; i < actual.length; i++) approx(actual[i], expected[i], epsilon, `${message}[${i}]`);
}

function dot(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function length(v) {
  return Math.hypot(v[0], v[1], v[2]);
}

function normalize3(v) {
  const len = length(v) || 1;
  return [v[0] / len, v[1] / len, v[2] / len];
}

test('quaternion helpers compose and invert rotations', () => {
  const q = quatFromAxisAngle([0, 1, 0], Math.PI / 2);
  approxVec(quatRotate(q, [1, 0, 0]), [0, 0, -1], 1e-6);
  approxVec(quatRotate(quatInvert(q), [0, 0, -1]), [1, 0, 0], 1e-6);
  approxVec(quatRotate(quatMultiply(q, quatInvert(q)), [0.3, -0.4, 0.5]), [0.3, -0.4, 0.5], 1e-6);
  approxVec(quatRotate(quatNormalize([0, 0, 0, 2]), [1, 0, 0]), [1, 0, 0], 1e-6);
});

test('deviceorientation portrait and flat poses yield the expected gravity direction', () => {
  // Phone held upright in portrait, screen facing the user, back camera looking forward.
  const portrait = deviceOrientationToQuaternion({ alpha: 0, beta: 90, gamma: 0 });
  approxVec(worldUpInCamera(portrait), [0, 1, 0], 1e-6, 'portrait up');

  // Phone lying flat on a table, screen up: world up points behind the camera (+Z in GL space).
  const flat = deviceOrientationToQuaternion({ alpha: 0, beta: 0, gamma: 0 });
  approxVec(worldUpInCamera(flat), [0, 0, 1], 1e-6, 'flat up');

  // Yawing (alpha) while upright does not change gravity in camera space.
  const yawed = deviceOrientationToQuaternion({ alpha: 73, beta: 90, gamma: 0 });
  approxVec(worldUpInCamera(yawed), [0, 1, 0], 1e-6, 'yawed up');

  // Rotating the screen to landscape rotates the projected up vector around the view axis.
  const landscape = deviceOrientationToQuaternion({ alpha: 0, beta: 90, gamma: 0, screenAngle: 90 });
  const up = worldUpInCamera(landscape);
  approxVec(up, [-1, 0, 0], 1e-6, 'landscape up');
  approx(length(up), 1);
});

test('fallback up uses the marker/card up axis (-Y column) in camera space', () => {
  approxVec(fallbackUpFromMarkerMatrix([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]), [0, -1, 0], 1e-6);
  // Card tilted 90 degrees: marker Y column points along camera -Z, so card-up is +Z.
  const tilted = [1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, 0, 0, 0, 1];
  approxVec(fallbackUpFromMarkerMatrix(tilted), [0, 0, 1], 1e-6);
  const zero = fallbackUpFromMarkerMatrix([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  approxVec(zero, [0, -1, 0], 1e-6);
});

test('billboard basis is upright, orthogonal and faces the camera horizontally', () => {
  const upCam = [0.15, 0.95, 0.25];
  const markerPos = [1.1, -0.4, -2.8];
  const basis = billboardBasis(upCam, markerPos);
  const normalizedUp = normalize3(upCam);

  approx(length(basis.right), 1);
  approx(length(basis.up), 1);
  approx(length(basis.forward), 1);
  approx(dot(basis.right, basis.up), 0);
  approx(dot(basis.right, basis.forward), 0);
  approx(dot(basis.up, basis.forward), 0);
  // Character stays upright relative to gravity.
  approxVec(basis.up, normalizedUp, 1e-6);
  // Character faces the player horizontally: forward is perpendicular to gravity and points to camera.
  approx(dot(basis.forward, normalizedUp), 0);
  const toCamera = markerPos.map((value) => -value);
  assert.ok(dot(basis.forward, toCamera) > 0);
  // Right-handed basis.
  const cross = [
    basis.up[1] * basis.forward[2] - basis.up[2] * basis.forward[1],
    basis.up[2] * basis.forward[0] - basis.up[0] * basis.forward[2],
    basis.up[0] * basis.forward[1] - basis.up[1] * basis.forward[0],
  ];
  approxVec(cross, basis.right, 1e-6);
});

test('billboard quaternion reproduces the basis columns and handles degenerate up', () => {
  const basis = billboardBasis([0, 1, 0], [0.5, 0.1, -3]);
  const q = quatFromBasis(basis);
  approxVec(quatRotate(q, [1, 0, 0]), basis.right, 1e-6);
  approxVec(quatRotate(q, [0, 1, 0]), basis.up, 1e-6);
  approxVec(quatRotate(q, [0, 0, 1]), basis.forward, 1e-6);

  // Marker directly along the up axis: still returns a finite, unit basis facing the camera.
  const degenerate = billboardBasis([0, 1, 0], [0, -3, 0]);
  approx(length(degenerate.forward), 1);
  approx(length(degenerate.right), 1);
  approx(length(degenerate.up), 1);
  const degenerateQuat = billboardQuaternion([0, 1, 0], [0, -3, 0]);
  for (const value of degenerateQuat) assert.ok(Number.isFinite(value));
});

function makeBattle(overrides = {}) {
  return new BattleEngine({
    attackIntervalMs: 1000,
    firstAttackDelayMs: 500,
    lostGraceMs: 300,
    removeAfterLostMs: 2000,
    autoRestartMs: 0,
    ...overrides,
  });
}

/** Marks all listed cards as currently visible (what the AR engine does on every detection frame). */
function see(battle, ids, now) {
  for (const id of ids) battle.markSeen(id, now);
}

test('battle waits for two tracked cards before fighting', () => {
  const battle = makeBattle();
  battle.addEntity({ id: '1', name: 'A', hp: 100, atk: 20, now: 0 });
  battle.drainEvents();
  assert.deepEqual(battle.tick(100, 100), []);
  assert.equal(battle.state, 'waiting');
  assert.equal(battle.entities.get('1').hp, 100);

  battle.addEntity({ id: '2', name: 'B', hp: 100, atk: 20, now: 100 });
  battle.drainEvents();
  see(battle, ['1', '2'], 600);
  const events = battle.tick(500, 600);
  assert.equal(battle.state, 'fighting');
  const attacks = events.filter((event) => event.type === 'attack');
  assert.equal(attacks.length, 2);
  assert.deepEqual(
    attacks.map((event) => [event.attackerId, event.targetId, event.damage, event.hp]),
    [
      ['1', '2', 20, 80],
      ['2', '1', 20, 80],
    ],
  );
});

test('attacks cycle targets in join order and respect cooldowns', () => {
  const battle = makeBattle({ firstAttackDelayMs: 100, attackIntervalMs: 1000 });
  battle.addEntity({ id: '1', name: 'A', hp: 100, atk: 10, now: 0 });
  battle.addEntity({ id: '2', name: 'B', hp: 100, atk: 10, now: 0 });
  battle.addEntity({ id: '3', name: 'C', hp: 100, atk: 10, now: 0 });
  battle.drainEvents();

  see(battle, ['1', '2', '3'], 100);
  let events = battle.tick(100, 100);
  assert.deepEqual(
    events.filter((event) => event.type === 'attack').map((event) => [event.attackerId, event.targetId]),
    [
      ['1', '2'],
      ['2', '3'],
      ['3', '1'],
    ],
  );
  // No cooldown has elapsed yet: no attacks on the next short tick.
  see(battle, ['1', '2', '3'], 300);
  events = battle.tick(200, 300);
  assert.equal(events.filter((event) => event.type === 'attack').length, 0);
  // Cooldowns finish after 1000ms; the next target is still the next alive card in join order.
  see(battle, ['1', '2', '3'], 1100);
  events = battle.tick(800, 1100);
  assert.deepEqual(
    events.filter((event) => event.type === 'attack').map((event) => [event.attackerId, event.targetId]),
    [
      ['1', '2'],
      ['2', '3'],
      ['3', '1'],
    ],
  );
});

test('tick delta is capped at one second to avoid huge catch-up bursts', () => {
  const battle = makeBattle({ firstAttackDelayMs: 100, attackIntervalMs: 1000 });
  battle.addEntity({ id: '1', name: 'A', hp: 100, atk: 10, now: 0 });
  battle.addEntity({ id: '2', name: 'B', hp: 100, atk: 10, now: 0 });
  battle.drainEvents();
  see(battle, ['1', '2'], 60_000);
  const events = battle.tick(60_000, 60_000);
  const attacks = events.filter((event) => event.type === 'attack');
  assert.equal(attacks.length, 2);
  assert.equal(battle.entities.get('1').cooldownMs, 100);
});

test('a fainted card emits faint + victory and the round can restart', () => {
  const battle = makeBattle({ autoRestartMs: 3000 });
  battle.addEntity({ id: '1', name: 'นักรบ', hp: 30, atk: 20, now: 0 });
  battle.addEntity({ id: '2', name: 'มังกร', hp: 20, atk: 15, now: 0 });
  battle.drainEvents();
  see(battle, ['1', '2'], 500);

  const events = battle.tick(500, 500);
  const faint = events.find((event) => event.type === 'faint');
  assert.equal(faint.id, '2');
  const victory = events.find((event) => event.type === 'victory');
  assert.equal(victory.winnerId, '1');
  assert.equal(victory.winnerName, 'นักรบ');
  assert.equal(battle.state, 'finished');
  assert.equal(battle.entities.get('2').alive, false);
  assert.equal(battle.entities.get('2').hp, 0);
  // No more attacks while the victory banner is showing.
  see(battle, ['1', '2'], 1500);
  const beforeRestart = battle.tick(1000, 1500);
  assert.equal(beforeRestart.filter((event) => event.type === 'attack').length, 0);
  assert.equal(battle.state, 'finished');

  see(battle, ['1', '2'], 4000);
  const restartEvents = battle.tick(16, 4000);
  assert.ok(restartEvents.some((event) => event.type === 'restart'));
  assert.equal(battle.winnerId, null);
  assert.equal(battle.entities.get('2').hp, 20);
  assert.equal(battle.entities.get('2').alive, true);
  assert.equal(battle.state, 'fighting');
  assert.equal(restartEvents.filter((event) => event.type === 'attack').length, 0, 'first attack waits for the delay');
});

test('marker loss pauses the battle, resumes on return, and removes the card after 5 seconds', () => {
  const battle = makeBattle();
  battle.addEntity({ id: '1', name: 'A', hp: 100, atk: 20, now: 0 });
  battle.addEntity({ id: '2', name: 'B', hp: 100, atk: 20, now: 0 });
  battle.drainEvents();

  see(battle, ['1', '2'], 500);
  // Lose card 2: after the 300ms grace period the battle pauses.
  see(battle, ['1'], 900);
  let events = battle.tick(100, 900);
  assert.equal(battle.state, 'paused');
  const lost = events.find((event) => event.type === 'markerLost');
  assert.ok(lost);
  assert.equal(lost.id, '2');
  assert.equal(lost.removeAt, 500 + 300 + 2000);
  assert.equal(battle.entities.get('2').tracked, false);
  assert.equal(battle.entities.get('1').hp, 100, 'no attacks while paused');
  assert.equal(battle.entities.get('2').hp, 100);

  // Returning within the grace period resumes fighting.
  see(battle, ['1', '2'], 1100);
  events = battle.tick(100, 1100);
  assert.ok(events.some((event) => event.type === 'markerResumed' && event.id === '2'));
  assert.equal(battle.state, 'fighting');

  // Lose card 2 again and keep it out of view for more than 5 seconds in total.
  see(battle, ['1'], 2000);
  battle.markSeen('2', 1200);
  events = battle.tick(100, 2000);
  const lostAgain = events.find((event) => event.type === 'markerLost');
  assert.ok(lostAgain);
  const lostSince = lostAgain.removeAt - 2000;
  assert.equal(lostSince, 1500);
  assert.equal(battle.state, 'paused');

  see(battle, ['1'], 3400);
  events = battle.tick(100, 3400);
  assert.equal(events.filter((event) => event.type === 'entityRemoved').length, 0);
  assert.equal(battle.state, 'paused');
  assert.equal(battle.getSnapshot(3400).entities.find((item) => item.id === '2').removeInMs, 100);

  see(battle, ['1'], 3600);
  events = battle.tick(200, 3600);
  assert.ok(events.some((event) => event.type === 'entityRemoved' && event.id === '2'));
  assert.equal(battle.entities.has('2'), false);
  assert.equal(battle.state, 'waiting');
  assert.deepEqual(battle.order, ['1']);
});

test('a lost card that already fainted does not pause the battle', () => {
  const battle = makeBattle();
  battle.addEntity({ id: '1', name: 'A', hp: 100, atk: 50, now: 0 });
  battle.addEntity({ id: '2', name: 'B', hp: 40, atk: 5, now: 0 });
  battle.drainEvents();
  see(battle, ['1', '2'], 500);
  battle.tick(500, 500);
  assert.equal(battle.entities.get('2').alive, false);
  assert.equal(battle.state, 'finished');
  // Card 2 stops being seen; the round is already over so it must not flip to paused.
  see(battle, ['1'], 2000);
  battle.tick(100, 2000);
  assert.equal(battle.state, 'finished');
  assert.equal(battle.entities.get('2').tracked, false);
});

test('getSnapshot reports HP, tracking and removal countdown', () => {
  const battle = makeBattle();
  battle.addEntity({ id: '7', name: 'B', hp: 90, atk: 13, now: 0 });
  see(battle, ['7'], 1000);
  battle.tick(100, 1000);
  see(battle, ['7'], 5000);
  battle.tick(100, 5100);
  assert.equal(battle.state, 'waiting');
  const snapshot = battle.getSnapshot(5100);
  assert.equal(snapshot.entities.length, 1);
  const [entity] = snapshot.entities;
  assert.equal(entity.id, '7');
  assert.equal(entity.hp, 90);
  assert.equal(entity.maxHp, 90);
  assert.equal(entity.tracked, true);
  assert.equal(entity.removeInMs, null);
  // Losing a single tracked card still counts down its removal even without an opponent.
  battle.tick(100, 5500);
  const lostSnapshot = battle.getSnapshot(5500);
  assert.equal(lostSnapshot.entities[0].tracked, false);
  assert.equal(lostSnapshot.entities[0].removeInMs, 1800);
});
