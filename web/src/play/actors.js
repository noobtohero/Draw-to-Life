/**
 * State machine of a character that walks from its card to the meeting point.
 *
 * The module is free of browser APIs so the interaction can be unit tested.
 */
import { distanceBetween } from './geometry.js';

export const CHARACTER_STATE = Object.freeze({
  idleOnCard: 'idle_on_card',
  walking: 'walking',
  greeting: 'greeting',
  idleAtMeeting: 'idle_at_meeting',
});

// The character walks a little slower than a person, so the movement reads as
// a playful stroll instead of a jump.
export const WALK_SPEED_MM_PER_SECOND = 140;
export const GREETING_DURATION_MS = 1200;

export function createActor({ markerId, characterId, displayName, trackedPosition }) {
  return {
    markerId,
    characterId,
    displayName,
    trackedPosition: [...trackedPosition],
    offset: [0, 0, 0],
    state: CHARACTER_STATE.idleOnCard,
    greetingElapsedMs: 0,
  };
}

/** Current position of the actor in the reference frame. */
export function actorPosition(actor) {
  return [
    actor.trackedPosition[0] + actor.offset[0],
    actor.trackedPosition[1] + actor.offset[1],
    actor.trackedPosition[2] + actor.offset[2],
  ];
}

function moveTowards(current, target, maxDistance) {
  const delta = [target[0] - current[0], target[1] - current[1], target[2] - current[2]];
  const distance = Math.hypot(delta[0], delta[1], delta[2]);
  if (distance <= maxDistance || distance === 0) return { position: [...target], reached: true };
  const ratio = maxDistance / distance;
  return {
    position: [current[0] + delta[0] * ratio, current[1] + delta[1] * ratio, current[2] + delta[2] * ratio],
    reached: false,
  };
}

/**
 * Advances every actor by one frame.
 *
 * `meetingPoint` is expressed in the reference frame and is only available
 * once at least two characters are on the table.
 */
export function updateActors(actors, { meetingPoint, greetDistanceMm, deltaSeconds }) {
  const events = [];

  for (const actor of actors) {
    if (!meetingPoint) {
      actor.state = CHARACTER_STATE.idleOnCard;
      actor.offset = [0, 0, 0];
      actor.greetingElapsedMs = 0;
      continue;
    }

    if (actor.state === CHARACTER_STATE.idleOnCard) {
      actor.state = CHARACTER_STATE.walking;
    }

    if (actor.state === CHARACTER_STATE.walking) {
      const targetOffset = [
        meetingPoint[0] - actor.trackedPosition[0],
        meetingPoint[1] - actor.trackedPosition[1],
        meetingPoint[2] - actor.trackedPosition[2],
      ];
      const result = moveTowards(actor.offset, targetOffset, WALK_SPEED_MM_PER_SECOND * deltaSeconds);
      actor.offset = result.position;
    } else if (actor.state === CHARACTER_STATE.greeting) {
      actor.greetingElapsedMs += deltaSeconds * 1000;
      if (actor.greetingElapsedMs >= GREETING_DURATION_MS) {
        actor.state = CHARACTER_STATE.idleAtMeeting;
        events.push({ type: 'greeting_finished', actor });
      }
    }
  }

  // The greeting starts when two characters actually meet, not when they reach
  // the meeting point of the tabletop.
  const positions = actors.map((actor) => actorPosition(actor));
  for (let first = 0; first < actors.length; first += 1) {
    for (let second = first + 1; second < actors.length; second += 1) {
      if (distanceBetween(positions[first], positions[second]) > greetDistanceMm) continue;
      for (const actor of [actors[first], actors[second]]) {
        if (actor.state !== CHARACTER_STATE.walking && actor.state !== CHARACTER_STATE.idleOnCard) continue;
        actor.state = CHARACTER_STATE.greeting;
        actor.greetingElapsedMs = 0;
        events.push({ type: 'greeting_started', actor });
      }
    }
  }

  return events;
}
