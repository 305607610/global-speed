import { DEFAULT_SETTINGS, SPEED } from './constants.js';
import { clampSpeed } from './speed.js';

export function normalizeHost(host) {
  if (typeof host !== 'string') return '';
  return host.trim().toLowerCase().replace(/\.$/, '');
}

function isValidHost(host) {
  if (!host || host.length > 253) return false;
  if (host.startsWith('.') || host.includes('..')) return false;
  if (/^[a-z0-9.-]+$/.test(host)) return true;
  return /^\[[0-9a-f:.]+\]$/.test(host); // IPv6 literal, e.g. [::1]
}

/** Extract a normalized hostname from an http(s) URL. Other schemes return "". */
export function hostFromUrl(url) {
  if (typeof url !== 'string' || !url) return '';
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    const host = normalizeHost(parsed.hostname);
    return isValidHost(host) ? host : '';
  } catch {
    return '';
  }
}

/** Accepts "example.com", "https://www.example.com/path", "*.example.com", etc. */
export function normalizeDomainInput(input) {
  let raw = String(input ?? '').trim();
  if (!raw) return '';
  raw = raw.replace(/^\*\./, '');
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) raw = `http://${raw}`;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    const host = normalizeHost(parsed.hostname);
    return isValidHost(host) ? host : '';
  } catch {
    return '';
  }
}

/**
 * Find the most specific rule matching a host.
 * A rule for example.com matches example.com and all of its subdomains.
 */
export function findRule(rules, host) {
  const normalized = normalizeHost(host);
  if (!normalized || !rules || typeof rules !== 'object') return null;
  let best = null;
  for (const [key, value] of Object.entries(rules)) {
    const domain = normalizeHost(key);
    if (!domain) continue;
    if (normalized !== domain && !normalized.endsWith(`.${domain}`)) continue;
    const speed = clampSpeed(value);
    if (speed === null) continue;
    if (!best || domain.length > best.domain.length) {
      best = { key, domain, speed };
    }
  }
  return best;
}

/**
 * Resolve the effective speed for a host.
 * Passive mode (speed 1, no rule, enabled) deliberately leaves videos untouched.
 */
export function resolveEffective(host, settings, rules) {
  const enabled = settings?.enabled !== false;
  const defaultSpeed = clampSpeed(settings?.defaultSpeed) ?? DEFAULT_SETTINGS.defaultSpeed;
  const rule = findRule(rules, host);

  if (!enabled) {
    return {
      speed: SPEED.DEFAULT,
      enforce: false,
      enabled: false,
      defaultSpeed,
      forceQuality: false,
      ruleDomain: rule?.domain ?? null,
    };
  }

  const speed = rule ? rule.speed : defaultSpeed;
  return {
    speed,
    enforce: Boolean(rule) || defaultSpeed !== SPEED.DEFAULT,
    enabled: true,
    defaultSpeed,
    forceQuality: settings?.forceQuality === true,
    ruleDomain: rule?.domain ?? null,
  };
}