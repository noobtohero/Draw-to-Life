// Pure character animation state machine: no DOM, no three.js.
// All outputs are expressed as fractions of the character's height so the
// renderer can apply them to any plane size, and Node tests can run them as-is.

export const DEFAULT_ANIMATION = Object.freeze({
  idlePeriod: 1.6, // seconds per full idle bob
  idleBobHeight: 0.035, // lift of the idle bob, fraction of character height
  jumpDuration: 0.62, // seconds for take-off, hang time and landing
  jumpHeight: 0.32, // peak lift of the jump, fraction of character height
  crouchFraction: 0.16, // share of the jump spent squashing before lift-off
  landFraction: 0.14, // share of the jump spent squashing after landing
  squashAmount: 0.16, // vertical compression at full squash
  stretchAmount: 0.07, // vertical stretch at the top of the jump
  maxDeltaSeconds: 0.1, // ignore long frame gaps (background tab, debugger)
});

const IDLE = 'idle';
const JUMPING = 'jumping';

function clamp01(value) {
  return Math.min(1, Math.max(0, value));
}

export function createCharacterAnimator(overrides = {}) {
  const config = { ...DEFAULT_ANIMATION, ...overrides };
  if (config.crouchFraction + config.landFraction >= 1) {
    throw new Error('crouchFraction + landFraction must leave time for airborne motion');
  }

  let mode = IDLE;
  let idleElapsed = 0;
  let jumpElapsed = 0;

  function computeJumpPose(progress) {
    const airborneStart = config.crouchFraction;
    const airborneEnd = 1 - config.landFraction;
    const airborneProgress = clamp01((progress - airborneStart) / (airborneEnd - airborneStart));
    const offsetY = config.jumpHeight * Math.sin(Math.PI * airborneProgress);

    let squash = 0;
    if (progress < airborneStart) {
      squash = Math.sin(Math.PI * (progress / airborneStart));
    } else if (progress > airborneEnd) {
      squash = Math.sin(Math.PI * ((progress - airborneEnd) / config.landFraction));
    }
    const stretch = airborneProgress > 0 && airborneProgress < 1
      ? Math.sin(Math.PI * airborneProgress)
      : 0;

    const scaleY = 1 - config.squashAmount * squash + config.stretchAmount * stretch;
    // Compensating horizontal scale keeps the squash from looking like a shrink.
    const scaleX = 1 + (1 - scaleY) * 0.6;
    return { offsetY, scaleX, scaleY };
  }

  function computeIdlePose() {
    const phase = (idleElapsed / config.idlePeriod) * Math.PI * 2;
    const offsetY = config.idleBobHeight * (0.5 - 0.5 * Math.cos(phase));
    return { offsetY, scaleX: 1, scaleY: 1 };
  }

  return {
    update(dtSeconds) {
      if (!Number.isFinite(dtSeconds) || dtSeconds <= 0) return;
      const dt = Math.min(dtSeconds, config.maxDeltaSeconds);
      if (mode === JUMPING) {
        jumpElapsed += dt;
        if (jumpElapsed >= config.jumpDuration) {
          mode = IDLE;
          jumpElapsed = 0;
          idleElapsed = 0;
        }
      } else {
        idleElapsed = (idleElapsed + dt) % config.idlePeriod;
      }
    },

    // Returns false when a jump is already running (taps during a jump are not queued).
    triggerJump() {
      if (mode === JUMPING) return false;
      mode = JUMPING;
      jumpElapsed = 0;
      return true;
    },

    reset() {
      mode = IDLE;
      idleElapsed = 0;
      jumpElapsed = 0;
    },

    isJumping() {
      return mode === JUMPING;
    },

    getState() {
      return mode;
    },

    getPose() {
      if (mode === JUMPING) {
        return computeJumpPose(clamp01(jumpElapsed / config.jumpDuration));
      }
      return computeIdlePose();
    },
  };
}
