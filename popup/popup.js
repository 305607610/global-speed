import { MSG, PRESETS, SPEED, STORAGE_KEYS } from '../shared/constants.js';
import {
  clampSpeed,
  formatSpeed,
  nudgeSpeed,
  sliderPercent,
  sliderToSpeed,
  speedToSlider,
} from '../shared/speed.js';

const els = {
  app: document.getElementById('app'),
  enabled: document.getElementById('enabled'),
  loading: document.getElementById('loading'),
  unsupported: document.getElementById('unsupported'),
  unsupportedText: document.getElementById('unsupportedText'),
  main: document.getElementById('main'),
  host: document.getElementById('host'),
  scopeTag: document.getElementById('scopeTag'),
  speedValue: document.getElementById('speedValue'),
  minus: document.getElementById('minus'),
  plus: document.getElementById('plus'),
  presets: document.getElementById('presets'),
  range: document.getElementById('speedRange'),
  forceQuality: document.getElementById('forceQuality'),
  clearRule: document.getElementById('clearRule'),
  error: document.getElementById('error'),
  openOptions: document.getElementById('openOptions'),
  openOptionsUnsupported: document.getElementById('openOptionsUnsupported'),
};

let tabId = null;
let state = null;
let displayedSpeed = SPEED.DEFAULT;
let previewTimer = null;
let previewPending = null;
let saveTimer = null;
let savePending = null;
let errorTimer = null;
let refreshTimer = null;
let interacting = false;

buildPresets();
wireEvents();
init();

/* ------------------------------------------------------------------ */
/* Boot                                                                */
/* ------------------------------------------------------------------ */

async function init() {
  chrome.storage.onChanged.addListener(onStorageChanged);
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab || tab.id == null) throw new Error('无法获取当前标签页');
    tabId = tab.id;
    await refreshState();
  } catch (error) {
    showFatal(error?.message || '读取状态失败');
  }
}

async function refreshState() {
  const response = await send(MSG.GET_TAB_STATE);
  if (!response.state) return;
  state = response.state;
  displayedSpeed = state.speed;
  render();
}

async function send(type, payload = {}) {
  const response = await chrome.runtime.sendMessage({ type, tabId, ...payload });
  if (!response?.ok) throw new Error(response?.error || '操作失败');
  return response;
}

/* ------------------------------------------------------------------ */
/* Rendering                                                           */
/* ------------------------------------------------------------------ */

function render() {
  if (!state) return;
  const settings = state.settings || { enabled: true, defaultSpeed: SPEED.DEFAULT, forceQuality: false };
  const paused = !settings.enabled;

  els.loading.classList.add('hidden');
  els.enabled.checked = Boolean(settings.enabled);
  els.app.classList.toggle('is-paused', paused);

  if (!state.supported) {
    els.main.classList.add('hidden');
    els.unsupported.classList.remove('hidden');
    els.unsupportedText.textContent = '此页面不支持调速。';
    return;
  }

  els.unsupported.classList.add('hidden');
  els.main.classList.remove('hidden');
  els.host.textContent = state.host || '当前网站';

  if (state.ruleDomain && state.ruleDomain !== state.host) {
    els.scopeTag.classList.remove('hidden');
  } else {
    els.scopeTag.classList.add('hidden');
  }

  setDisplayedSpeed(state.speed);
  els.forceQuality.checked = Boolean(settings.forceQuality);
  setControlsDisabled(paused);
  els.clearRule.classList.toggle('hidden', paused || !state.ruleDomain);
}

function setDisplayedSpeed(speed, { syncSlider = true } = {}) {
  const next = clampSpeed(speed);
  if (next === null) return;
  displayedSpeed = next;

  els.speedValue.textContent = formatSpeed(next);
  if (syncSlider) {
    els.range.value = String(speedToSlider(next));
  }
  const percent = sliderPercent(Number(els.range.value));
  els.range.style.setProperty('--fill', `${percent}%`);
  els.range.setAttribute('aria-valuetext', `${formatSpeed(next)} 倍速`);

  for (const button of els.presets.querySelectorAll('button')) {
    button.classList.toggle('active', Math.abs(Number(button.dataset.speed) - next) < 0.001);
  }
}

function setControlsDisabled(disabled) {
  els.minus.disabled = disabled;
  els.plus.disabled = disabled;
  els.range.disabled = disabled;
  els.forceQuality.disabled = disabled;
  els.clearRule.disabled = disabled;
  for (const button of els.presets.querySelectorAll('button')) {
    button.disabled = disabled;
  }
}

function showError(message) {
  els.error.textContent = message;
  els.error.classList.remove('hidden');
  clearTimeout(errorTimer);
  errorTimer = window.setTimeout(() => els.error.classList.add('hidden'), 4000);
}

function showFatal(message) {
  els.loading.classList.add('hidden');
  els.main.classList.add('hidden');
  els.unsupported.classList.remove('hidden');
  els.unsupportedText.textContent = message;
  els.enabled.disabled = true;
}

/* ------------------------------------------------------------------ */
/* Controls                                                            */
/* ------------------------------------------------------------------ */

function buildPresets() {
  const fragment = document.createDocumentFragment();
  for (const speed of PRESETS) {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.speed = String(speed);
    button.textContent = `${formatSpeed(speed)}×`;
    button.setAttribute('aria-label', `设置为 ${formatSpeed(speed)} 倍速`);
    fragment.appendChild(button);
  }
  els.presets.appendChild(fragment);
}

function wireEvents() {
  els.enabled.addEventListener('change', () => setEnabled(els.enabled.checked));

  els.minus.addEventListener('click', () => commitSpeed(nudgeSpeed(displayedSpeed, -1)));
  els.plus.addEventListener('click', () => commitSpeed(nudgeSpeed(displayedSpeed, 1)));

  els.presets.addEventListener('click', (event) => {
    const button = event.target.closest('button[data-speed]');
    if (!button || button.disabled) return;
    commitSpeed(Number(button.dataset.speed));
  });

  els.range.addEventListener('input', () => {
    const speed = sliderToSpeed(els.range.value);
    interacting = true;
    setDisplayedSpeed(speed, { syncSlider: false });
    queuePreview(speed);
    scheduleSave(speed);
  });

  els.range.addEventListener('change', () => {
    commitSpeed(sliderToSpeed(els.range.value));
  });

  els.forceQuality.addEventListener('change', () => setForceQuality(els.forceQuality.checked));
  els.clearRule.addEventListener('click', clearSiteRule);
  els.openOptions.addEventListener('click', openOptionsPage);
  els.openOptionsUnsupported.addEventListener('click', openOptionsPage);

  window.addEventListener('pagehide', () => {
    if (saveTimer !== null && savePending != null) {
      chrome.runtime
        .sendMessage({ type: MSG.SET_SITE_SPEED, tabId, speed: savePending })
        .catch(() => {});
    }
  });
}

/* ------------------------------------------------------------------ */
/* Mutations                                                           */
/* ------------------------------------------------------------------ */

async function commitSpeed(raw) {
  const speed = clampSpeed(raw);
  if (speed === null) return;

  clearPreview();
  clearSave();
  interacting = true;
  setDisplayedSpeed(speed);

  try {
    const response = await send(MSG.SET_SITE_SPEED, { speed });
    if (response.state) {
      state = response.state;
      displayedSpeed = state.speed;
      render();
    } else {
      await refreshState();
    }
  } catch (error) {
    showError(error.message);
    await refreshState().catch(() => {});
  } finally {
    interacting = false;
  }
}

async function clearSiteRule() {
  clearPreview();
  clearSave();
  try {
    const response = await send(MSG.CLEAR_SITE_RULE);
    if (response.state) {
      state = response.state;
      displayedSpeed = state.speed;
      interacting = false;
      render();
    }
  } catch (error) {
    showError(error.message);
  }
}

async function setEnabled(enabled) {
  try {
    const response = await send(MSG.SET_ENABLED, { enabled });
    if (response.state) {
      state = response.state;
      displayedSpeed = state.speed;
      interacting = false;
      render();
    } else {
      await refreshState();
    }
  } catch (error) {
    els.enabled.checked = !enabled;
    showError(error.message);
  }
}

async function setForceQuality(forceQuality) {
  try {
    const response = await send(MSG.SET_FORCE_QUALITY, { forceQuality });
    if (response.state) {
      state = response.state;
      interacting = false;
      render();
    } else {
      await refreshState();
    }
  } catch (error) {
    els.forceQuality.checked = !forceQuality;
    showError(error.message);
  }
}

function queuePreview(speed) {
  previewPending = speed;
  if (previewTimer !== null) return;
  previewTimer = window.setTimeout(() => {
    previewTimer = null;
    const pending = previewPending;
    previewPending = null;
    if (pending == null) return;
    chrome.runtime
      .sendMessage({ type: MSG.PREVIEW_SPEED, tabId, speed: pending })
      .catch(() => {});
  }, 90);
}

function scheduleSave(speed) {
  savePending = speed;
  if (saveTimer !== null) clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => {
    saveTimer = null;
    const pending = savePending;
    savePending = null;
    if (pending == null) return;
    persistPending(pending);
  }, 600);
}

async function persistPending(speed) {
  try {
    const response = await send(MSG.SET_SITE_SPEED, { speed });
    if (response.state) {
      state = response.state;
      if (!interacting) {
        displayedSpeed = state.speed;
        render();
      }
    }
  } catch (error) {
    showError(error.message);
  }
}

function clearPreview() {
  if (previewTimer !== null) {
    clearTimeout(previewTimer);
    previewTimer = null;
  }
  previewPending = null;
}

function clearSave() {
  if (saveTimer !== null) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  savePending = null;
}

function openOptionsPage() {
  chrome.runtime.openOptionsPage();
  window.close();
}

function onStorageChanged(changes, area) {
  if (area !== 'sync') return;
  if (!(STORAGE_KEYS.SETTINGS in changes) && !(STORAGE_KEYS.RULES in changes)) return;
  if (interacting) return;
  clearTimeout(refreshTimer);
  refreshTimer = window.setTimeout(() => {
    refreshTimer = null;
    refreshState().catch(() => {});
  }, 150);
}