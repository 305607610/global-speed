import { MAX_RULES, MSG, STORAGE_KEYS } from './shared/constants.js';
import {
  findRule,
  hostFromUrl,
  normalizeDomainInput,
  resolveEffective,
} from './shared/domain.js';
import { formatBadge, clampSpeed } from './shared/speed.js';
import {
  deleteRule,
  ensureDefaults,
  getRules,
  getSettings,
  getState,
  updateSettings,
  upsertRule,
} from './shared/storage.js';

/* ------------------------------------------------------------------ */
/* Lifecycle                                                           */
/* ------------------------------------------------------------------ */

chrome.runtime.onInstalled.addListener(() => {
  ensureDefaults()
    .then(() => refreshAllTabs())
    .catch((error) => console.error('[Global Speed] init failed', error));
});

chrome.runtime.onStartup.addListener(() => {
  refreshAllTabs().catch((error) => console.error('[Global Speed] startup refresh failed', error));
});

/* ------------------------------------------------------------------ */
/* Tab / storage listeners                                             */
/* ------------------------------------------------------------------ */

chrome.tabs.onActivated.addListener(({ tabId }) => {
  refreshTab(tabId).catch(() => {});
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.url) {
    refreshTab(tabId, { broadcast: true }).catch(() => {});
    return;
  }
  if (changeInfo.status === 'loading' || changeInfo.status === 'complete') {
    refreshTab(tabId).catch(() => {});
  }
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'sync') return;
  if (!(STORAGE_KEYS.SETTINGS in changes) && !(STORAGE_KEYS.RULES in changes)) return;
  refreshAllTabs().catch((error) => console.error('[Global Speed] refresh failed', error));
});

/* ------------------------------------------------------------------ */
/* Messages                                                            */
/* ------------------------------------------------------------------ */

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || typeof message.type !== 'string') return false;

  handleMessage(message, sender)
    .then((result) => sendResponse({ ok: true, ...result }))
    .catch((error) => {
      console.error('[Global Speed]', message.type, error);
      sendResponse({ ok: false, error: error?.message || String(error) });
    });

  return true;
});

async function handleMessage(message, sender) {
  switch (message.type) {
    case MSG.GET_TAB_STATE:
    case MSG.GET_FRAME_STATE: {
      const tab = await resolveTab(message, sender);
      return { state: await stateForTab(tab) };
    }

    case MSG.PREVIEW_SPEED: {
      const tab = await resolveTab(message, sender);
      const speed = requireSpeed(message.speed);
      const host = hostFromUrl(tab.url || tab.pendingUrl || '');
      if (host && tab.id != null) {
        await sendToTab(tab.id, {
          type: MSG.EFFECTIVE_SPEED,
          speed,
          enforce: true,
          force: true,
          host,
        });
      }
      return {};
    }

    case MSG.SET_SITE_SPEED: {
      const tab = await resolveTab(message, sender);
      const host = hostFromUrl(tab.url || tab.pendingUrl || '');
      if (!host) throw new Error('此页面不支持调速');
      const speed = requireSpeed(message.speed);

      const { rules } = await getState();
      const matched = findRule(rules, host);
      const domain = matched ? matched.domain : host;
      await upsertRule(domain, speed);

      const fresh = await getState();
      const state = buildState(tab, fresh.settings, fresh.rules);
      await applyStateToTab(tab.id, state);
      return { state };
    }

    case MSG.CLEAR_SITE_RULE: {
      const tab = await resolveTab(message, sender);
      const host = hostFromUrl(tab.url || tab.pendingUrl || '');
      if (!host) throw new Error('此页面不支持调速');

      const { rules } = await getState();
      const matched = findRule(rules, host);
      if (matched) await deleteRule(matched.domain);

      const fresh = await getState();
      const state = buildState(tab, fresh.settings, fresh.rules);
      await applyStateToTab(tab.id, state);
      return { state };
    }

    case MSG.SET_DEFAULT_SPEED: {
      const settings = await updateSettings({ defaultSpeed: requireSpeed(message.speed) });
      const state = await stateForTabIfPossible(message, sender, settings);
      return { settings, state };
    }

    case MSG.SET_ENABLED: {
      if (typeof message.enabled !== 'boolean') throw new Error('无效的开关状态');
      const settings = await updateSettings({ enabled: message.enabled });
      const state = await stateForTabIfPossible(message, sender, settings);
      return { settings, state };
    }

    case MSG.SET_FORCE_QUALITY: {
      if (typeof message.forceQuality !== 'boolean') throw new Error('无效的画质开关状态');
      const settings = await updateSettings({ forceQuality: message.forceQuality });
      const state = await stateForTabIfPossible(message, sender, settings);
      return { settings, state };
    }

    case MSG.GET_ALL_RULES: {
      const { settings, rules } = await getState();
      return { settings, rules, maxRules: MAX_RULES };
    }

    case MSG.UPSERT_RULE: {
      const domain = normalizeDomainInput(message.domain);
      if (!domain) throw new Error('请输入有效的域名');
      const speed = requireSpeed(message.speed);
      const rules = await upsertRule(domain, speed);
      return { rules, domain };
    }

    case MSG.DELETE_RULE: {
      const domain = normalizeDomainInput(message.domain);
      if (!domain) throw new Error('请输入有效的域名');
      const rules = await deleteRule(domain);
      return { rules, domain };
    }

    default:
      throw new Error('未知的消息类型');
  }
}

/* ------------------------------------------------------------------ */
/* State resolution                                                    */
/* ------------------------------------------------------------------ */

async function resolveTab(message, sender) {
  const tabId = Number.isInteger(message?.tabId) ? message.tabId : sender?.tab?.id;
  if (!Number.isInteger(tabId)) throw new Error('无法确定当前标签页');
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (!tab) throw new Error('标签页已关闭');
  return tab;
}

async function stateForTabIfPossible(message, sender, knownSettings) {
  try {
    const tab = await resolveTab(message, sender);
    const settings = knownSettings ?? (await getSettings());
    const rules = await getRules();
    const state = buildState(tab, settings, rules);
    // Settings pages live in tabs too; don't report/apply their unsupported
    // chrome-extension:// state back to them.
    if (!state.supported) return null;
    await applyStateToTab(tab.id, state);
    return state;
  } catch {
    return null;
  }
}

async function stateForTab(tab) {
  const { settings, rules } = await getState();
  return buildState(tab, settings, rules);
}

function buildState(tab, settings, rules) {
  const host = hostFromUrl(tab?.url || tab?.pendingUrl || '');
  const rulesCount = Object.keys(rules).length;
  const base = {
    supported: false,
    host: '',
    speed: 1,
    enforce: false,
    ruleDomain: null,
    rulesCount,
    enabled: settings.enabled,
    defaultSpeed: settings.defaultSpeed,
    forceQuality: settings.enabled && settings.forceQuality === true,
    settings,
  };

  if (!host) return base;

  const effective = resolveEffective(host, settings, rules);
  return {
    supported: true,
    host,
    speed: effective.speed,
    enforce: effective.enforce,
    ruleDomain: effective.ruleDomain,
    rulesCount,
    enabled: effective.enabled,
    defaultSpeed: effective.defaultSpeed,
    forceQuality: effective.forceQuality,
    settings,
  };
}

function effectiveMessage(state) {
  return {
    type: MSG.EFFECTIVE_SPEED,
    speed: state.speed,
    enforce: state.enforce,
    enabled: state.enabled,
    defaultSpeed: state.defaultSpeed,
    forceQuality: state.forceQuality,
    ruleDomain: state.ruleDomain,
    host: state.host,
  };
}

/* ------------------------------------------------------------------ */
/* Broadcast / badge helpers                                           */
/* ------------------------------------------------------------------ */

async function applyStateToTab(tabId, state) {
  if (tabId == null) return;
  await setBadge(tabId, state);
  if (state.supported) {
    await sendToTab(tabId, effectiveMessage(state));
  }
}

async function sendToTab(tabId, message) {
  try {
    await chrome.tabs.sendMessage(tabId, message);
    return true;
  } catch {
    return false;
  }
}

async function setBadge(tabId, state) {
  try {
    if (!state?.supported || !state.enforce) {
      await chrome.action.setBadgeText({ tabId, text: '' });
      return;
    }
    await chrome.action.setBadgeText({ tabId, text: formatBadge(state.speed) });
    await chrome.action.setBadgeBackgroundColor({ tabId, color: badgeColor(state.speed) });
    if (typeof chrome.action.setBadgeTextColor === 'function') {
      await chrome.action.setBadgeTextColor({ tabId, color: '#FFFFFF' });
    }
  } catch {
    // Tab closed or not available for badges.
  }
}

function badgeColor(speed) {
  if (speed < 1) return '#B45309';
  if (speed <= 1) return '#475569';
  return '#1D4ED8';
}

async function refreshTab(tabId, { broadcast = false } = {}) {
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (!tab) return;
  const { settings, rules } = await getState();
  const state = buildState(tab, settings, rules);
  await setBadge(tabId, state);
  if (broadcast && state.supported) {
    await sendToTab(tabId, effectiveMessage(state));
  }
}

async function refreshAllTabs() {
  const { settings, rules } = await getState();
  const tabs = await chrome.tabs.query({});
  await Promise.all(
    tabs.map((tab) => {
      if (tab.id == null) return Promise.resolve();
      const state = buildState(tab, settings, rules);
      return applyStateToTab(tab.id, state);
    }),
  );
}

/* ------------------------------------------------------------------ */
/* Validation                                                          */
/* ------------------------------------------------------------------ */

function requireSpeed(value) {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) throw new Error('速度必须是数字');
  const speed = clampSpeed(n);
  if (speed === null) throw new Error('无效的速度');
  return speed;
}