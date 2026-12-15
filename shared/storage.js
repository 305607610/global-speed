import { DEFAULT_SETTINGS, MAX_RULES, STORAGE_KEYS } from './constants.js';
import { normalizeHost } from './domain.js';
import { clampSpeed } from './speed.js';

const RULES_SOFT_BYTES = 7900; // chrome.storage.sync QUOTA_BYTES_PER_ITEM is 8192

// Serialize read-modify-write operations so concurrent UI actions cannot lose rules.
let writeQueue = Promise.resolve();

function enqueue(task) {
  const run = writeQueue.then(task, task);
  writeQueue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

export async function getSettings() {
  const data = await chrome.storage.sync.get(STORAGE_KEYS.SETTINGS);
  const stored = data?.[STORAGE_KEYS.SETTINGS];
  return {
    enabled: typeof stored?.enabled === 'boolean' ? stored.enabled : DEFAULT_SETTINGS.enabled,
    defaultSpeed: clampSpeed(stored?.defaultSpeed) ?? DEFAULT_SETTINGS.defaultSpeed,
    forceQuality:
      typeof stored?.forceQuality === 'boolean' ? stored.forceQuality : DEFAULT_SETTINGS.forceQuality,
  };
}

export async function getRules() {
  const data = await chrome.storage.sync.get(STORAGE_KEYS.RULES);
  const raw = data?.[STORAGE_KEYS.RULES];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const rules = {};
  for (const [key, value] of Object.entries(raw)) {
    const domain = normalizeHost(key);
    const speed = clampSpeed(value);
    if (domain && speed !== null) rules[domain] = speed;
  }
  return rules;
}

export async function getState() {
  const [settings, rules] = await Promise.all([getSettings(), getRules()]);
  return { settings, rules };
}

export async function ensureDefaults() {
  const data = await chrome.storage.sync.get([STORAGE_KEYS.SETTINGS, STORAGE_KEYS.RULES]);
  const patch = {};
  if (!data?.[STORAGE_KEYS.SETTINGS]) {
    patch[STORAGE_KEYS.SETTINGS] = { ...DEFAULT_SETTINGS };
  }
  if (!data?.[STORAGE_KEYS.RULES]) {
    patch[STORAGE_KEYS.RULES] = {};
  }
  if (Object.keys(patch).length > 0) {
    await chrome.storage.sync.set(patch);
  }
}

export function updateSettings(patch) {
  return enqueue(async () => {
    const current = await getSettings();
    const next = { ...current };
    if (Object.prototype.hasOwnProperty.call(patch, 'enabled')) {
      next.enabled = Boolean(patch.enabled);
    }
    if (Object.prototype.hasOwnProperty.call(patch, 'defaultSpeed')) {
      const speed = clampSpeed(patch.defaultSpeed);
      if (speed === null) throw new Error('无效的速度');
      next.defaultSpeed = speed;
    }
    if (Object.prototype.hasOwnProperty.call(patch, 'forceQuality')) {
      next.forceQuality = Boolean(patch.forceQuality);
    }
    await chrome.storage.sync.set({ [STORAGE_KEYS.SETTINGS]: next });
    return next;
  });
}

export function upsertRule(domain, speed) {
  return enqueue(async () => {
    const normalized = normalizeHost(domain);
    if (!normalized) throw new Error('无效的域名');
    const clamped = clampSpeed(speed);
    if (clamped === null) throw new Error('无效的速度');

    const rules = await getRules();
    const isNew = !Object.prototype.hasOwnProperty.call(rules, normalized);
    if (isNew && Object.keys(rules).length >= MAX_RULES) {
      throw new Error(`规则数量已达上限（${MAX_RULES} 条）`);
    }

    rules[normalized] = clamped;
    if (JSON.stringify(rules).length > RULES_SOFT_BYTES) {
      throw new Error('规则数据接近浏览器同步存储上限，请先删除一些不常用的规则');
    }

    await chrome.storage.sync.set({ [STORAGE_KEYS.RULES]: rules });
    return rules;
  });
}

export function deleteRule(domain) {
  return enqueue(async () => {
    const normalized = normalizeHost(domain);
    const rules = await getRules();
    if (!normalized || !Object.prototype.hasOwnProperty.call(rules, normalized)) {
      return rules;
    }
    delete rules[normalized];
    await chrome.storage.sync.set({ [STORAGE_KEYS.RULES]: rules });
    return rules;
  });
}