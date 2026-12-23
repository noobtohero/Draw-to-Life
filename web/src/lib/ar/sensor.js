import { deviceOrientationToQuaternion } from './orientation.js';

const SENSOR_TIMEOUT_MS = 1500;

function currentScreenAngle() {
  if (typeof window === 'undefined') return 0;
  if (typeof window.screen?.orientation?.angle === 'number') return window.screen.orientation.angle;
  if (typeof window.orientation === 'number') return window.orientation;
  return 0;
}

/**
 * Subscribes to deviceorientation and reports a smoothed camera-to-world quaternion.
 * Falls back gracefully on devices without a gravity/magnetometer sensor.
 */
export function createOrientationSensor({ onQuaternion, onStatus }) {
  let listening = false;
  let active = false;
  let stopped = false;
  let timeoutId = 0;

  function handleOrientation(event) {
    if (event.alpha == null && event.beta == null && event.gamma == null) return;
    const quat = deviceOrientationToQuaternion({
      alpha: event.alpha ?? 0,
      beta: event.beta ?? 0,
      gamma: event.gamma ?? 0,
      screenAngle: currentScreenAngle(),
    });
    if (!active) {
      active = true;
      onStatus?.('active');
    }
    onQuaternion?.(quat);
  }

  async function start() {
    if (listening) return;
    stopped = false;
    if (typeof window === 'undefined' || typeof window.DeviceOrientationEvent === 'undefined') {
      onStatus?.('fallback');
      return;
    }

    // iOS 13+ requires an explicit permission request from a user gesture.
    if (typeof window.DeviceOrientationEvent.requestPermission === 'function') {
      try {
        const permission = await window.DeviceOrientationEvent.requestPermission();
        if (stopped) return;
        if (permission !== 'granted') {
          onStatus?.('denied');
          return;
        }
      } catch {
        if (!stopped) onStatus?.('denied');
        return;
      }
    }

    if (stopped) return;
    listening = true;
    window.addEventListener('deviceorientation', handleOrientation, { passive: true });
    timeoutId = window.setTimeout(() => {
      if (!active && !stopped) onStatus?.('fallback');
    }, SENSOR_TIMEOUT_MS);
  }

  function stop() {
    stopped = true;
    if (timeoutId) window.clearTimeout(timeoutId);
    timeoutId = 0;
    if (listening) {
      window.removeEventListener('deviceorientation', handleOrientation);
      listening = false;
    }
  }

  return { start, stop };
}
