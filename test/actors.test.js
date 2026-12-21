import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CHARACTER_STATE,
  GREETING_DURATION_MS,
  actorPosition,
  createActor,
  updateActors,
} from '../web/src/play/actors.js';

const GREET_DISTANCE_MM = 60;

function createActorAt(position) {
  return createActor({
    markerId: 1,
    characterId: 'character-1',
    displayName: 'มังกรน้อย',
    trackedPosition: position,
  });
}

test('a character waits on its card while there is no meeting point', () => {
  const actor = createActorAt([0, 0, 0]);
  updateActors([actor], { meetingPoint: null, greetDistanceMm: GREET_DISTANCE_MM, deltaSeconds: 0.1 });

  assert.equal(actor.state, CHARACTER_STATE.idleOnCard);
  assert.deepEqual(actorPosition(actor), [0, 0, 0]);
});

test('a character walks towards the meeting point and greets', () => {
  const first = createActorAt([0, 0, 0]);
  const second = createActorAt([400, 0, 0]);
  const actors = [first, second];

  updateActors(actors, {
    meetingPoint: [200, 0, 0],
    greetDistanceMm: GREET_DISTANCE_MM,
    deltaSeconds: 0.5,
  });

  assert.equal(first.state, CHARACTER_STATE.walking);
  assert.ok(first.offset[0] > 0, 'the character should have moved towards the meeting point');

  // Keep walking until the characters reach the greeting distance.
  for (let step = 0; step < 40; step += 1) {
    updateActors(actors, {
      meetingPoint: [200, 0, 0],
      greetDistanceMm: GREET_DISTANCE_MM,
      deltaSeconds: 0.1,
    });
  }

  assert.ok(
    [CHARACTER_STATE.greeting, CHARACTER_STATE.idleAtMeeting].includes(first.state),
    `unexpected state ${first.state}`,
  );
  assert.ok(
    Math.abs(first.offset[0] - second.offset[0] - 400) < GREET_DISTANCE_MM,
    'the characters should have met each other',
  );
});

test('the greeting ends in the idle state at the meeting point', () => {
  const first = createActorAt([0, 0, 0]);
  const second = createActorAt([20, 0, 0]);
  const actors = [first, second];
  const options = { meetingPoint: [10, 0, 0], greetDistanceMm: GREET_DISTANCE_MM, deltaSeconds: 0.05 };

  for (let step = 0; step < 30; step += 1) {
    updateActors(actors, options);
  }

  assert.equal(first.state, CHARACTER_STATE.idleAtMeeting);
  assert.ok(first.greetingElapsedMs >= GREETING_DURATION_MS);
});

test('the greeting is triggered only once', () => {
  const first = createActorAt([0, 0, 0]);
  const second = createActorAt([20, 0, 0]);
  const actors = [first, second];
  const options = { meetingPoint: [10, 0, 0], greetDistanceMm: GREET_DISTANCE_MM, deltaSeconds: 0.05 };

  let greetings = 0;
  for (let step = 0; step < 40; step += 1) {
    const events = updateActors(actors, options);
    greetings += events.filter((event) => event.type === 'greeting_started').length;
  }

  assert.equal(greetings, 2, 'both characters start the greeting once');
});

test('a single character waits for a second card', () => {
  const actor = createActorAt([0, 0, 0]);
  const options = { meetingPoint: [10, 0, 0], greetDistanceMm: GREET_DISTANCE_MM, deltaSeconds: 0.05 };

  for (let step = 0; step < 40; step += 1) {
    updateActors([actor], options);
  }

  assert.equal(actor.state, CHARACTER_STATE.walking);
});
