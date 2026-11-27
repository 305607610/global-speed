import { SLIDER_STEPS, SPEED } from './constants.js';

/** Clamp an arbitrary value to the supported speed range. Returns null for non-numeric input. */
export function clampSpeed(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string' && value.trim() === '') return null;
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return null;
  const clamped = Math.min(SPEED.MAX, Math.max(SPEED.MIN, n));
  return Math.round(clamped * 100) / 100;
}

export function isApproxEqual(a, b, epsilon = 0.001) {
  return Math.abs(Number(a) - Number(b)) < epsilon;
}

/** Human-readable number without a unit, e.g. 1 -> "1", 1.25 -> "1.25". */
export function formatSpeed(value) {
  const speed = clampSpeed(value) ?? SPEED.DEFAULT;
  return String(Math.round(speed * 100) / 100);
}

/** Toolbar badge text, kept to roughly five characters. */
export function formatBadge(value) {
  const speed = clampSpeed(value) ?? SPEED.DEFAULT;
  let text = `${formatSpeed(speed)}×`;
  if (text.length > 5) text = `${Math.round(speed * 10) / 10}×`;
  return text;
}

/** Step size used by the keyboard shortcuts and the +/- buttons. */
export function adaptiveStep(speed) {
  const s = clampSpeed(speed) ?? SPEED.DEFAULT;
  if (s < 1) return 0.1;
  if (s < 3) return 0.25;
  if (s < 8) return 0.5;
  return 1;
}

export function nudgeSpeed(current, direction) {
  const base = clampSpeed(current) ?? SPEED.DEFAULT;
  return clampSpeed(base + Math.sign(direction) * adaptiveStep(base));
}

/** Maps a speed onto the logarithmic 0..100 slider. */
export function speedToSlider(value) {
  const speed = clampSpeed(value) ?? SPEED.DEFAULT;
  const ratio = Math.log(speed / SPEED.MIN) / Math.log(SPEED.MAX / SPEED.MIN);
  return Math.round(Math.min(1, Math.max(0, ratio)) * SLIDER_STEPS);
}

/** Maps the logarithmic 0..100 slider back onto a speed. */
export function sliderToSpeed(value) {
  const n = Number(value);
  const t = Math.min(SLIDER_STEPS, Math.max(0, Number.isFinite(n) ? n : 0)) / SLIDER_STEPS;
  const raw = SPEED.MIN * Math.pow(SPEED.MAX / SPEED.MIN, t);
  return Math.round(raw * 100) / 100;
}

export function sliderPercent(value) {
  const n = Number(value);
  const clamped = Math.min(SLIDER_STEPS, Math.max(0, Number.isFinite(n) ? n : 0));
  return (clamped / SLIDER_STEPS) * 100;
}