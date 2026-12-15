import { MAX_RULES, MSG, STORAGE_KEYS } from '../shared/constants.js';
import { normalizeDomainInput } from '../shared/domain.js';
import { clampSpeed, formatSpeed } from '../shared/speed.js';

const els = {
  enabled: document.getElementById('enabled'),
  defaultSpeed: document.getElementById('defaultSpeed'),
  forceQuality: document.getElementById('forceQuality'),
  addForm: document.getElementById('addForm'),
  addDomain: document.getElementById('addDomain'),
  addSpeed: document.getElementById('addSpeed'),
  rulesBody: document.getElementById('rulesBody'),
  emptyState: document.getElementById('emptyState'),
  rulesCount: document.getElementById('rulesCount'),
  limitHint: document.getElementById('limitHint'),
  toast: document.getElementById('toast'),
};

let settings = { enabled: true, defaultSpeed: 1, forceQuality: false };
let rules = {};
let toastTimer = null;
let refreshTimer = null;
let refreshPending = false;
let loading = false;

init();

async function init() {
  wireEvents();
  chrome.storage.onChanged.addListener(onStorageChanged);
  document.addEventListener('focusout', () => {
    window.setTimeout(() => {
      if (refreshPending && !isEditing()) {
        refreshPending = false;
        queueRefresh();
      }
    }, 100);
  });
  try {
    await refresh();
  } catch (error) {
    showToast(error.message, 'error');
  }
}

function wireEvents() {
  els.enabled.addEventListener('change', () => setEnabled(els.enabled.checked));
  els.defaultSpeed.addEventListener('change', updateDefaultSpeed);
  els.forceQuality.addEventListener('change', () => setForceQuality(els.forceQuality.checked));
  els.addForm.addEventListener('submit', addRule);
}

/* ------------------------------------------------------------------ */
/* Data                                                                */
/* ------------------------------------------------------------------ */

async function refresh() {
  loading = true;
  try {
    const response = await send(MSG.GET_ALL_RULES);
    if (response.settings) settings = { ...settings, ...response.settings };
    rules = response.rules || {};
    render();
  } finally {
    loading = false;
  }
  // A storage change may have arrived while the initial fetch was in flight.
  if (refreshPending) {
    refreshPending = false;
    queueRefresh();
  }
}

async function send(type, payload = {}) {
  const response = await chrome.runtime.sendMessage({ type, ...payload });
  if (!response?.ok) throw new Error(response?.error || '操作失败');
  return response;
}

/* ------------------------------------------------------------------ */
/* Render                                                              */
/* ------------------------------------------------------------------ */

function render() {
  els.enabled.checked = Boolean(settings.enabled);
  els.forceQuality.checked = Boolean(settings.forceQuality);
  if (document.activeElement !== els.defaultSpeed) {
    els.defaultSpeed.value = formatSpeed(settings.defaultSpeed);
  }

  const domains = Object.keys(rules).sort((a, b) => a.localeCompare(b, 'en'));
  els.rulesBody.replaceChildren();

  if (domains.length === 0) {
    els.emptyState.classList.remove('hidden');
  } else {
    els.emptyState.classList.add('hidden');
    const fragment = document.createDocumentFragment();
    for (const domain of domains) {
      fragment.appendChild(createRuleRow(domain, rules[domain]));
    }
    els.rulesBody.appendChild(fragment);
  }

  updateCounts();
}

function createRuleRow(domain, speed) {
  const row = document.createElement('tr');

  const domainCell = document.createElement('td');
  const domainLabel = document.createElement('span');
  domainLabel.className = 'domain';
  domainLabel.textContent = domain;
  domainCell.appendChild(domainLabel);

  const speedCell = document.createElement('td');
  const wrap = document.createElement('div');
  wrap.className = 'number-wrap';
  const input = document.createElement('input');
  input.type = 'number';
  input.min = '0.1';
  input.max = '16';
  input.step = '0.01';
  input.value = formatSpeed(speed);
  input.setAttribute('aria-label', `${domain} 的播放速度`);
  input.addEventListener('change', () => updateRuleSpeed(domain, input));
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      input.blur();
    }
  });
  const suffix = document.createElement('span');
  suffix.className = 'suffix';
  suffix.textContent = '×';
  wrap.append(input, suffix);
  speedCell.appendChild(wrap);

  const actionCell = document.createElement('td');
  actionCell.className = 'actions-col';
  const remove = document.createElement('button');
  remove.type = 'button';
  remove.className = 'danger-link';
  remove.textContent = '删除';
  remove.setAttribute('aria-label', `删除 ${domain} 的规则`);
  remove.addEventListener('click', () => removeRule(domain));
  actionCell.appendChild(remove);

  row.append(domainCell, speedCell, actionCell);
  return row;
}

function updateCounts() {
  const count = Object.keys(rules).length;
  els.rulesCount.textContent = `共 ${count} 条规则`;
  const nearLimit = count >= Math.floor(MAX_RULES * 0.9);
  els.limitHint.classList.toggle('hidden', !nearLimit);
  if (nearLimit) {
    els.limitHint.textContent = `已保存 ${count} / ${MAX_RULES} 条规则，接近浏览器同步存储上限；建议删除一些不常用的规则。`;
  }
}

/* ------------------------------------------------------------------ */
/* Actions                                                             */
/* ------------------------------------------------------------------ */

async function addRule(event) {
  event.preventDefault();

  const domain = normalizeDomainInput(els.addDomain.value);
  if (!domain) {
    showToast('请输入有效的域名或网址', 'error');
    els.addDomain.focus();
    return;
  }

  const speed = clampSpeed(els.addSpeed.value);
  if (speed === null) {
    showToast('速度需在 0.1×–16× 之间', 'error');
    els.addSpeed.focus();
    return;
  }

  const existed = Object.prototype.hasOwnProperty.call(rules, domain);
  try {
    const response = await send(MSG.UPSERT_RULE, { domain, speed });
    rules = response.rules || rules;
    els.addDomain.value = '';
    render();
    els.addDomain.focus();
    showToast(
      existed
        ? `已更新 ${domain} · ${formatSpeed(speed)}×`
        : `已添加 ${domain} · ${formatSpeed(speed)}×`,
    );
  } catch (error) {
    showToast(error.message, 'error');
  }
}

async function updateRuleSpeed(domain, input) {
  const previous = rules[domain];
  const speed = clampSpeed(input.value);
  if (speed === null) {
    input.value = formatSpeed(previous ?? 1);
    showToast('速度需在 0.1×–16× 之间', 'error');
    return;
  }

  input.value = formatSpeed(speed);
  if (speed === previous) return;

  try {
    const response = await send(MSG.UPSERT_RULE, { domain, speed });
    rules = response.rules || rules;
    updateCounts();
    showToast(`已更新 ${domain} · ${formatSpeed(speed)}×`);
  } catch (error) {
    input.value = formatSpeed(previous ?? 1);
    showToast(error.message, 'error');
  }
}

async function removeRule(domain) {
  if (!window.confirm(`删除 ${domain} 的规则？`)) return;
  try {
    const response = await send(MSG.DELETE_RULE, { domain });
    rules = response.rules || rules;
    render();
    showToast(`已删除 ${domain}`);
  } catch (error) {
    showToast(error.message, 'error');
  }
}

async function updateDefaultSpeed() {
  const speed = clampSpeed(els.defaultSpeed.value);
  if (speed === null) {
    els.defaultSpeed.value = formatSpeed(settings.defaultSpeed);
    showToast('速度需在 0.1×–16× 之间', 'error');
    return;
  }

  try {
    const response = await send(MSG.SET_DEFAULT_SPEED, { speed });
    if (response.settings) settings = { ...settings, ...response.settings };
    els.defaultSpeed.value = formatSpeed(settings.defaultSpeed);
    showToast(`默认速度已设为 ${formatSpeed(settings.defaultSpeed)}×`);
  } catch (error) {
    els.defaultSpeed.value = formatSpeed(settings.defaultSpeed);
    showToast(error.message, 'error');
  }
}

async function setEnabled(enabled) {
  try {
    const response = await send(MSG.SET_ENABLED, { enabled });
    if (response.settings) settings = { ...settings, ...response.settings };
    els.enabled.checked = Boolean(settings.enabled);
    showToast(settings.enabled ? '扩展已启用' : '扩展已暂停');
  } catch (error) {
    els.enabled.checked = !enabled;
    showToast(error.message, 'error');
  }
}

async function setForceQuality(forceQuality) {
  try {
    const response = await send(MSG.SET_FORCE_QUALITY, { forceQuality });
    if (response.settings) settings = { ...settings, ...response.settings };
    els.forceQuality.checked = Boolean(settings.forceQuality);
    showToast(settings.forceQuality ? '已开启默认最高画质' : '已关闭默认最高画质');
  } catch (error) {
    els.forceQuality.checked = !forceQuality;
    showToast(error.message, 'error');
  }
}

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

function isEditing() {
  const active = document.activeElement;
  if (!active) return false;
  return ['INPUT', 'SELECT', 'TEXTAREA'].includes(active.tagName);
}

function onStorageChanged(changes, area) {
  if (area !== 'sync') return;
  if (!(STORAGE_KEYS.SETTINGS in changes) && !(STORAGE_KEYS.RULES in changes)) return;
  if (isEditing()) {
    refreshPending = true;
    return;
  }
  queueRefresh();
}

function queueRefresh() {
  if (loading) {
    refreshPending = true;
    return;
  }
  clearTimeout(refreshTimer);
  refreshTimer = window.setTimeout(() => {
    refreshTimer = null;
    refresh().catch((error) => showToast(error.message, 'error'));
  }, 180);
}

function showToast(message, kind = 'ok') {
  els.toast.textContent = message;
  els.toast.classList.toggle('error', kind === 'error');
  els.toast.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => els.toast.classList.add('hidden'), 2400);
}