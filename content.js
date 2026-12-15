(() => {
  const MSG = {
    GET_FRAME_STATE: 'GET_FRAME_STATE',
    SET_SITE_SPEED: 'SET_SITE_SPEED',
    CLEAR_SITE_RULE: 'CLEAR_SITE_RULE',
    EFFECTIVE_SPEED: 'EFFECTIVE_SPEED',
  };
  const SPEED_MIN = 0.1;
  const SPEED_MAX = 16;
  const SCAN_DELAY = 120;
  const QUALITY_CHANNEL = '__global_speed_quality__';

  const state = {
    supported: false,
    enabled: true,
    speed: 1,
    defaultSpeed: 1,
    forceQuality: false,
    enforce: false,
    ruleDomain: null,
    host: '',
  };

  const boundVideos = new WeakSet();
  let stateLoaded = false;
  let scanTimer = null;
  let toastHost = null;
  let toastText = null;
  let toastTimer = null;
  let initAttempts = 0;

  /* ---------------------------------------------------------------- */
  /* Video control                                                     */
  /* ---------------------------------------------------------------- */

  function clampSpeed(value) {
    const n = Number(value);
    if (!Number.isFinite(n)) return null;
    return Math.round(Math.min(SPEED_MAX, Math.max(SPEED_MIN, n)) * 100) / 100;
  }

  function formatSpeed(value) {
    return String(Math.round((clampSpeed(value) ?? 1) * 100) / 100);
  }

  function adaptiveStep(value) {
    if (value < 1) return 0.1;
    if (value < 3) return 0.25;
    if (value < 8) return 0.5;
    return 1;
  }

  function applyToVideo(video, force = false) {
    if (!force && !state.enforce) return;
    if (!(video instanceof HTMLVideoElement)) return;
    const target = state.speed;
    if (!Number.isFinite(target)) return;
    if (Math.abs(video.playbackRate - target) < 0.001) return;
    try {
      video.playbackRate = target;
    } catch {
      // Some players reject rate changes until metadata is ready.
    }
  }

  function bindVideo(video) {
    if (boundVideos.has(video)) return;
    boundVideos.add(video);
    const reinforce = () => {
      if (state.enforce) applyToVideo(video);
    };
    for (const eventName of ['loadedmetadata', 'play', 'playing', 'seeked', 'ratechange', 'loadstart']) {
      video.addEventListener(eventName, reinforce, { passive: true });
    }
  }

  function scanVideos({ apply = true, force = false } = {}) {
    const videos = document.querySelectorAll('video');
    for (const video of videos) {
      bindVideo(video);
      if (apply) applyToVideo(video, force);
    }
  }

  function scheduleScan() {
    if (scanTimer !== null) return;
    scanTimer = window.setTimeout(() => {
      scanTimer = null;
      scanVideos({ apply: state.enforce });
    }, SCAN_DELAY);
  }

  function applyState(message, { force = false } = {}) {
    if (!message || typeof message !== 'object') return;
    if (message.supported === false) {
      state.supported = false;
      return;
    }

    const previousEnforce = state.enforce;
    const nextSpeed = clampSpeed(message.speed);

    if (message.supported === true) state.supported = true;
    if (nextSpeed !== null) state.speed = nextSpeed;
    if (typeof message.enforce === 'boolean') state.enforce = message.enforce;
    if (typeof message.enabled === 'boolean') state.enabled = message.enabled;
    if (typeof message.defaultSpeed === 'number') {
      state.defaultSpeed = clampSpeed(message.defaultSpeed) ?? 1;
    }
    if (typeof message.forceQuality === 'boolean') state.forceQuality = message.forceQuality;
    if ('ruleDomain' in message) state.ruleDomain = message.ruleDomain;
    if (typeof message.host === 'string') state.host = message.host;

    syncQualityToPage();

    if (state.enforce || previousEnforce || force) {
      // When enforcement turns off, push the new (default) speed once so
      // existing videos do not stay stuck at the previous rate.
      const forceOnce = !state.enforce && (previousEnforce || force);
      scanVideos({ apply: true, force: forceOnce });
    }
  }

  function syncQualityToPage() {
    try {
      window.postMessage(
        {
          channel: QUALITY_CHANNEL,
          type: 'STATE',
          enabled: Boolean(state.enabled && state.forceQuality),
        },
        '*',
      );
    } catch {
      // postMessage can fail in a detached frame; nothing to do.
    }
  }

  function observedBaseSpeed() {
    if (state.enforce) return state.speed;
    const video = document.querySelector('video');
    return clampSpeed(video?.playbackRate) ?? state.speed;
  }

  /* ---------------------------------------------------------------- */
  /* Keyboard shortcuts                                                */
  /* ---------------------------------------------------------------- */

  function isEditable(target) {
    if (!(target instanceof Element)) return false;
    if (target.isContentEditable) return true;
    const tag = target.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
    return Boolean(target.closest?.('[contenteditable="true"], [contenteditable=""]'));
  }

  function handleKeyDown(event) {
    if (event.defaultPrevented) return;
    if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (isEditable(event.target)) return;

    let action = null;
    if (event.key === 'ArrowUp') action = 'up';
    else if (event.key === 'ArrowDown') action = 'down';
    else if (event.key === '0' || event.code === 'Digit0' || event.code === 'Numpad0') action = 'reset';
    if (!action) return;
    if (!state.supported) return;

    event.preventDefault();
    event.stopPropagation();
    if (event.repeat) return;

    if (!state.enabled) {
      showToast('已暂停');
      return;
    }

    if (action === 'reset') {
      resetSiteRule();
      return;
    }

    const base = observedBaseSpeed();
    const direction = action === 'up' ? 1 : -1;
    const next = clampSpeed(base + direction * adaptiveStep(base));
    if (next === null) return;

    const previous = { ...state };
    state.speed = next;
    state.enforce = true;
    scanVideos({ apply: true });
    showToast(`${formatSpeed(next)}× · 已保存`);

    chrome.runtime
      .sendMessage({ type: MSG.SET_SITE_SPEED, speed: next })
      .then((response) => {
        if (!response?.ok) {
          Object.assign(state, previous);
          scanVideos({ apply: state.enforce });
          showToast(response?.error ? `保存失败：${response.error}` : '保存失败');
          return;
        }
        if (response.state) applyState(response.state);
      })
      .catch(() => {
        Object.assign(state, previous);
        showToast('扩展已更新，请刷新页面');
      });
  }

  function resetSiteRule() {
    chrome.runtime
      .sendMessage({ type: MSG.CLEAR_SITE_RULE })
      .then((response) => {
        if (!response?.ok) {
          showToast(response?.error ? `操作失败：${response.error}` : '操作失败');
          return;
        }
        if (response.state) {
          applyState(response.state);
          showToast(`已跟随默认 · ${formatSpeed(response.state.speed)}×`);
        } else {
          showToast('已跟随默认');
        }
      })
      .catch(() => showToast('扩展已更新，请刷新页面'));
  }

  /* ---------------------------------------------------------------- */
  /* Toast                                                             */
  /* ---------------------------------------------------------------- */

  function ensureToast() {
    if (toastHost && toastHost.isConnected) return;
    toastHost = document.createElement('div');
    Object.assign(toastHost.style, {
      position: 'fixed',
      left: '50%',
      bottom: '36px',
      transform: 'translate(-50%, 8px)',
      zIndex: '2147483647',
      pointerEvents: 'none',
      opacity: '0',
      transition: 'opacity 160ms ease, transform 160ms ease',
      margin: '0',
      padding: '0',
      border: '0',
      background: 'transparent',
    });

    const shadow = toastHost.attachShadow({ mode: 'open' });
    toastText = document.createElement('div');
    Object.assign(toastText.style, {
      background: 'rgba(15, 23, 42, 0.92)',
      color: '#ffffff',
      fontFamily:
        'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, "PingFang SC", "Microsoft YaHei", sans-serif',
      fontSize: '15px',
      fontWeight: '600',
      lineHeight: '1.2',
      fontVariantNumeric: 'tabular-nums',
      whiteSpace: 'normal',
      textAlign: 'center',
      maxWidth: '86vw',
      padding: '10px 18px',
      borderRadius: '999px',
      boxShadow: '0 10px 30px rgba(0, 0, 0, 0.35)',
      backdropFilter: 'blur(8px)',
    });
    shadow.appendChild(toastText);
    (document.body || document.documentElement).appendChild(toastHost);
  }

  function showToast(text) {
    ensureToast();
    toastText.textContent = text;
    toastHost.style.opacity = '1';
    toastHost.style.transform = 'translate(-50%, 0)';
    clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => {
      toastHost.style.opacity = '0';
      toastHost.style.transform = 'translate(-50%, 8px)';
    }, 900);
  }

  /* ---------------------------------------------------------------- */
  /* Init                                                              */
  /* ---------------------------------------------------------------- */

  function init() {
    try {
      const observer = new MutationObserver(scheduleScan);
      observer.observe(document.documentElement || document, { childList: true, subtree: true });
    } catch {
      // DOM may not be ready yet; the load handlers below retry the scan.
    }

    window.addEventListener('keydown', handleKeyDown, true);
    document.addEventListener('DOMContentLoaded', () => scanVideos({ apply: state.enforce }), { once: true });
    window.addEventListener('load', () => scanVideos({ apply: state.enforce }), { once: true });
    window.addEventListener('pageshow', () => {
      if (state.enforce) scanVideos({ apply: true });
    });

    chrome.runtime.onMessage.addListener((message) => {
      if (message?.type !== MSG.EFFECTIVE_SPEED) return;
      stateLoaded = true;
      applyState(message, { force: Boolean(message.force) });
    });

    window.addEventListener('message', (event) => {
      const data = event?.data;
      if (!data || data.channel !== QUALITY_CHANNEL || data.type !== 'QUERY') return;
      if (stateLoaded) syncQualityToPage();
    });

    requestState();
  }

  async function requestState() {
    try {
      const response = await chrome.runtime.sendMessage({ type: MSG.GET_FRAME_STATE });
      if (!response?.ok) throw new Error(response?.error || '状态读取失败');
      stateLoaded = true;
      applyState(response.state);
    } catch {
      if (initAttempts < 4) {
        initAttempts += 1;
        window.setTimeout(requestState, 400 + initAttempts * 200);
      }
    }
  }

  init();
})();