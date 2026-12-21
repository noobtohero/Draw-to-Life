import test from 'node:test';
import assert from 'node:assert/strict';
import { createCharacterAnimator, DEFAULT_ANIMATION } from '../public/js/animation.js';

const approx = (actual, expected, tolerance = 1e-6) => {
  assert.ok(Math.abs(actual - expected) <= tolerance, `expected ${actual} to be within ${tolerance} of ${expected}`);
};

test('idle pose bobs between ground and idle height and never distorts', () => {
  const animator = createCharacterAnimator();
  const start = animator.getPose();
  approx(start.offsetY, 0);
  assert.equal(start.scaleX, 1);
  assert.equal(start.scaleY, 1);

  let maxOffset = 0;
  for (let i = 0; i < 200; i += 1) {
    animator.update(DEFAULT_ANIMATION.idlePeriod / 100);
    const pose = animator.getPose();
    maxOffset = Math.max(maxOffset, pose.offsetY);
    assert.ok(pose.offsetY >= 0 && pose.offsetY <= DEFAULT_ANIMATION.idleBobHeight + 1e-9);
    assert.equal(pose.scaleX, 1);
    assert.equal(pose.scaleY, 1);
  }
  approx(maxOffset, DEFAULT_ANIMATION.idleBobHeight, 1e-4);
});

test('jump rises to the configured height and returns to idle', () => {
  const animator = createCharacterAnimator();
  assert.equal(animator.triggerJump(), true);
  assert.equal(animator.isJumping(), true);

  const steps = 100;
  let peak = 0;
  for (let i = 0; i < steps; i += 1) {
    animator.update(DEFAULT_ANIMATION.jumpDuration / steps);
    peak = Math.max(peak, animator.getPose().offsetY);
  }
  animator.update(DEFAULT_ANIMATION.jumpDuration / steps); // settle float rounding
  approx(peak, DEFAULT_ANIMATION.jumpHeight, 0.02);
  assert.equal(animator.isJumping(), false);
  assert.equal(animator.getState(), 'idle');
});

test('taps during a jump are ignored', () => {
  const animator = createCharacterAnimator();
  assert.equal(animator.triggerJump(), true);
  animator.update(0.05);
  assert.equal(animator.triggerJump(), false);
});

test('long frame gaps are clamped so the jump is not skipped', () => {
  const animator = createCharacterAnimator({ jumpDuration: 1, crouchFraction: 0.05, landFraction: 0.1 });
  animator.triggerJump();
  animator.update(30); // e.g. returning from a background tab
  assert.equal(animator.isJumping(), true);
  const pose = animator.getPose();
  // Only maxDeltaSeconds (0.1s) of the 1s jump has elapsed, so the dinosaur is barely off the ground.
  assert.ok(pose.offsetY > 0.03 && pose.offsetY < 0.1, `unexpected offset after clamped frame gap: ${pose.offsetY}`);
});

test('reset returns to the idle start pose', () => {
  const animator = createCharacterAnimator();
  animator.triggerJump();
  animator.update(0.2);
  animator.reset();
  assert.equal(animator.getState(), 'idle');
  approx(animator.getPose().offsetY, 0);
});

test('invalid squash/landing shares are rejected', () => {
  assert.throws(() => createCharacterAnimator({ crouchFraction: 0.6, landFraction: 0.5 }), /must leave time/);
});
