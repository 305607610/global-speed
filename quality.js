(() => {
  'use strict';

  const CHANNEL = '__global_speed_quality__';
  const POLL_MS = 1000;

  // YouTube quality identifiers, highest first.
  const YT_QUALITY_ORDER = [
    'highres',
    'hd2880',
    'hd2160',
    'hd1440',
    'hd1080',
    'hd720',
    'large',
    'medium',
    'small',
    'tiny',
  ];

  function pickYouTubeQuality(levels) {
    if (!Array.isArray(levels) || levels.length === 0) return null;
    let best = null;
    let bestRank = Infinity;
    for (const level of levels) {
      if (typeof level !== 'string') continue;
      const rank = YT_QUALITY_ORDER.indexOf(level);
      if (rank >= 0 && rank < bestRank) {
        bestRank = rank;
        best = level;
      }
    }
    if (best) return best;
    return levels.find((level) => typeof level === 'string' && level && level !== 'auto') || null;
  }

  // Bilibili quality codes (qn): bigger is better (e.g. 80=1080p, 120=4K, 127=8K).
  function pickBilibiliQuality(data) {
    if (!data || typeof data !== 'object') return 0;
    let best = 0;
    const consider = (value) => {
      const n = Number(value);
      if (Number.isFinite(n) && n > best) best = n;
    };
    if (Array.isArray(data.accept_quality)) {
      for (const qn of data.accept_quality) consider(qn);
    }
    if (Array.isArray(data.dash?.video)) {
      for (const stream of data.dash.video) consider(stream?.id);
    }
    return best;
  }

  function levelScore(level) {
    if (!level || typeof level !== 'object') return -1;
    const height = Number(level.height) || 0;
    const bitrate = Number(level.bitrate ?? level.bandwidth) || 0;
    return height * 1e9 + bitrate;
  }

  function pickHighestLevelIndex(levels) {
    if (!Array.isArray(levels) || levels.length === 0) return -1;
    let best = 0;
    let bestScore = levelScore(levels[0]);
    for (let i = 1; i < levels.length; i++) {
      const score = levelScore(levels[i]);
      if (score > bestScore) {
        bestScore = score;
        best = i;
      }
    }
    if (bestScore <= 0 && levels.length > 1) return levels.length - 1;
    return best;
  }

  const state = { enabled: false, known: false };
  let readyResolve = null;
  const readyPromise = new Promise((resolve) => {
    readyResolve = resolve;
  });
  function waitForQualityState(timeoutMs = 1500) {
    if (state.known) return Promise.resolve();
    return Promise.race([
      readyPromise,
      new Promise((resolve) => setTimeout(resolve, timeoutMs)),
    ]);
  }
  const appliers = new Set();
  const disablers = new Set();
  const hookedObjects = new WeakSet();
  const wrappedGlobals = new WeakMap();
  let pollTimer = null;

  function registerApplier(apply, disable) {
    if (typeof apply !== 'function') return;
    appliers.add(apply);
    if (typeof disable === 'function') disablers.add(disable);
  }

  function runAppliers() {
    if (!state.enabled) return;
    for (const apply of appliers) {
      try {
        apply();
      } catch {
        // A player can be mid-teardown; ignore and retry on the next tick.
      }
    }
  }

  const hostname = (() => {
    try {
      return location.hostname.toLowerCase();
    } catch {
      return '';
    }
  })();
  const isYouTube =
    hostname === 'youtu.be' ||
    hostname === 'youtube.com' ||
    hostname.endsWith('.youtube.com') ||
    hostname.endsWith('.youtube-nocookie.com');
  const isBilibili = hostname === 'bilibili.com' || hostname.endsWith('.bilibili.com');
  const isDouyin =
    hostname === 'douyin.com' ||
    hostname.endsWith('.douyin.com') ||
    hostname === 'iesdouyin.com' ||
    hostname.endsWith('.iesdouyin.com');

  /* ---------------------------------------------------------------- */
  /* YouTube                                                           */
  /* ---------------------------------------------------------------- */

  function applyYouTube() {
    if (!isYouTube) return;
    const player = document.querySelector('#movie_player, .html5-video-player');
    if (!player || typeof player.getAvailableQualityLevels !== 'function') return;

    let levels;
    try {
      levels = player.getAvailableQualityLevels();
    } catch {
      return;
    }
    const target = pickYouTubeQuality(levels);
    if (!target) return;

    let current = null;
    try {
      if (typeof player.getPlaybackQuality === 'function') current = player.getPlaybackQuality();
    } catch {
      // Ignore and force the quality anyway.
    }
    if (current === target) return;

    try {
      if (typeof player.setPlaybackQualityRange === 'function') {
        player.setPlaybackQualityRange(target, target);
      }
    } catch {
      // Fall through to setPlaybackQuality.
    }
    try {
      if (typeof player.setPlaybackQuality === 'function') player.setPlaybackQuality(target);
    } catch {
      // Player may still be initializing; the poll will retry.
    }
  }

  /* ---------------------------------------------------------------- */
  /* Bilibili                                                          */
  /* ---------------------------------------------------------------- */

  let bilibiliTargetQn = 0;

  function hookXhrForBilibili() {
    if (!isBilibili) return;
    if (typeof XMLHttpRequest === 'undefined' || !XMLHttpRequest.prototype) return;
    const proto = XMLHttpRequest.prototype;
    if (typeof proto.open !== 'function') return;
    const originalOpen = proto.open;

    proto.open = function (method, url, ...rest) {
      if (typeof url === 'string' && /\/x\/player\/(?:wbi\/)?playurl/.test(url)) {
        this.addEventListener(
          'load',
          function () {
            try {
              let payload = null;
              if (this.responseType === 'json') payload = this.response;
              else if (this.responseType === '' || this.responseType === 'text') {
                payload = JSON.parse(this.responseText);
              }
              const qn = pickBilibiliQuality(payload?.data);
              if (qn > bilibiliTargetQn) bilibiliTargetQn = qn;
            } catch {
              // Ignore malformed or non-JSON responses.
            }
          },
          { once: true },
        );
      }
      return originalOpen.call(this, method, url, ...rest);
    };
  }

  function applyBilibili() {
    if (!isBilibili) return;

    let infoData = null;
    try {
      infoData = window.__playinfo__?.data;
    } catch {
      // Ignore inaccessible page state.
    }
    const fromInfo = pickBilibiliQuality(infoData);
    if (fromInfo > bilibiliTargetQn) bilibiliTargetQn = fromInfo;
    if (!bilibiliTargetQn) return;

    const player = window.player;
    if (!player || typeof player.setQuality !== 'function') return;

    let current = null;
    try {
      if (typeof player.getQuality === 'function') current = Number(player.getQuality());
    } catch {
      // Ignore; try to set quality anyway.
    }
    if (current === bilibiliTargetQn) return;

    try {
      player.setQuality(bilibiliTargetQn);
    } catch {
      // Player may not be ready; the poll will retry.
    }
  }

  /* ---------------------------------------------------------------- */
  /* Douyin (xgplayer clarity menu)                                    */
  /* ---------------------------------------------------------------- */

  const DOUYIN_GEAR_KEY_RESOLUTION = {
    '2': 480,
    '3': 540,
    '4': 720,
    '5': 1080,
    '10': 1440,
    '20': 2160,
    '30': 2160, // HDR 4K
  };
  const DOUYIN_MENU_SELECTORS = [
    '.xgplayer-playclarity-setting',
    '.douyin-player-playclarity-setting',
  ];
  const DOUYIN_SWITCH_TIMEOUT = 8000;

  const debug = { douyinQuality: '' };
  const douyinAuto = {
    player: null,
    vid: '',
    applied: false,
    failed: new Set(),
    pending: null,
  };

  function normalizeLabel(text) {
    return String(text ?? '').replace(/\s+/g, '');
  }

  function douyinParseLabelResolution(text) {
    const normalized = normalizeLabel(text);
    let resolution = 0;
    const match = normalized.match(/(\d{3,4})[Pp]/);
    if (match) resolution = Number(match[1]);
    if (/8K/i.test(normalized)) resolution = Math.max(resolution, 4320);
    else if (/4K/i.test(normalized)) resolution = Math.max(resolution, 2160);
    else if (/2K/i.test(normalized)) resolution = Math.max(resolution, 1440);
    return resolution;
  }

  function pickHighestDouyinGear(gearList) {
    if (!Array.isArray(gearList)) return null;
    let best = null;
    let bestKey = -1;
    for (const gear of gearList) {
      if (!gear || typeof gear !== 'object') continue;
      const key = Number(gear.key);
      if (!Number.isFinite(key) || key <= 0) continue;
      const label = String(gear.label ?? '');
      if (!label || label.includes('智能') || !gear.gearName) continue;
      if (key > bestKey) {
        bestKey = key;
        best = gear;
      }
    }
    return best;
  }

  function douyinMenuRoots(player) {
    const queryMenus = (scope) => {
      const found = [];
      for (const selector of DOUYIN_MENU_SELECTORS) {
        try {
          for (const menu of scope.querySelectorAll(selector)) {
            if (!found.includes(menu)) found.push(menu);
          }
        } catch {
          // Try the other menu implementation.
        }
      }
      return found;
    };
    try {
      const root = player?.root || player?.config?.el;
      if (root && typeof root.querySelectorAll === 'function') {
        const menus = queryMenus(root);
        if (menus.length > 0) return menus;
      }
    } catch {
      // Fall back to the document below.
    }
    try {
      return queryMenus(document);
    } catch {
      return [];
    }
  }

  function douyinLoginState(player) {
    try {
      const info = player?.plugins?.playclaritysettingplugin?.config?.userInfo;
      if (info && typeof info.isLogin === 'boolean') return info.isLogin;
    } catch {
      // Fall through.
    }
    return null;
  }

  function collectDouyinQualityCandidates(player) {
    const gears = Array.isArray(player?.gearList) ? player.gearList : [];
    const isLoggedIn = douyinLoginState(player);
    const candidates = [];
    for (const menu of douyinMenuRoots(player)) {
      let items = [];
      try {
        items = [...menu.querySelectorAll('.item')];
      } catch {
        continue;
      }
      for (const item of items) {
        const text = String(item.textContent || '').trim();
        const normalized = normalizeLabel(text);
        if (!normalized || normalized === '智能') continue;
        const loginOnly =
          Boolean(item.querySelector && item.querySelector('.loginV2')) || /登录即享/.test(text);
        if ((loginOnly && isLoggedIn !== true) || /会员专享|开通会员/.test(text)) {
          continue;
        }
        let gear = null;
        for (const entry of gears) {
          if (!entry || typeof entry !== 'object') continue;
          const label = normalizeLabel(entry.label);
          if (!label) continue;
          if (normalized === label || normalized.startsWith(label) || normalized.includes(label)) {
            if (!gear || label.length > normalizeLabel(gear.label).length) gear = entry;
          }
        }
        const key = gear && gear.key != null ? String(gear.key) : '';
        if (gear && Number(gear.key) === 0) continue;
        if (gear && !gear.gearName) continue;
        const keyNum = Number(key) || 0;
        const keyResolution = DOUYIN_GEAR_KEY_RESOLUTION[key] || 0;
        const resolution = Math.max(douyinParseLabelResolution(text), keyResolution);
        candidates.push({
          key,
          label: normalized,
          resolution,
          score: resolution * 1000 + keyNum,
          item,
        });
      }
    }
    return candidates;
  }

  function clickDouyinItem(item) {
    if (!item) return false;
    try {
      item.click();
      return true;
    } catch {
      try {
        item.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
        return true;
      } catch {
        return false;
      }
    }
  }

  function douyinVideoId(player) {
    try {
      if (player?.curDefinition?.vid) return String(player.curDefinition.vid);
      const list = player?.config?.definition?.list;
      if (Array.isArray(list) && list[0]?.vid) return String(list[0].vid);
    } catch {
      // Fall through to URL-based identity.
    }
    try {
      return location.pathname + (location.search || '');
    } catch {
      return '';
    }
  }

  function douyinSelectedMatches(player, target) {
    if (target.key && String(player?.curClarity) === String(target.key)) return true;
    for (const menu of douyinMenuRoots(player)) {
      let selected = null;
      try {
        selected = menu.querySelector('.item.selected');
      } catch {
        selected = null;
      }
      if (selected && normalizeLabel(selected.textContent).includes(target.label)) return true;
    }
    return false;
  }

  function douyinCurrentResolution(player) {
    let width = 0;
    let height = 0;
    try {
      width = Number(player?.curDefinition?.width) || 0;
      height = Number(player?.curDefinition?.height) || 0;
    } catch {
      // Fall back to the video element below.
    }
    if (!width || !height) {
      try {
        const video = document.querySelector('video');
        width = width || Number(video?.videoWidth) || 0;
        height = height || Number(video?.videoHeight) || 0;
      } catch {
        // Ignore; no measurable current resolution.
      }
    }
    if (width > 0 && height > 0) return Math.min(width, height);
    return height || width || 0;
  }

  function applyDouyin() {
    if (!isDouyin) return;
    const player = window.player;
    if (!player || typeof player !== 'object') return;
    const vid = douyinVideoId(player);
    if (!vid) return;

    if (douyinAuto.player !== player || douyinAuto.vid !== vid) {
      douyinAuto.player = player;
      douyinAuto.vid = vid;
      douyinAuto.applied = false;
      douyinAuto.failed = new Set();
      douyinAuto.pending = null;
    }

    if (douyinAuto.pending) {
      const pending = douyinAuto.pending;
      const elapsed = Date.now() - pending.at;
      if (douyinSelectedMatches(player, pending)) {
        // Newer Douyin builds update player.curClarity as soon as the menu
        // item is clicked, before changeDefinition() finishes (and even when
        // it fails). Confirm the real stream resolution actually improved
        // before declaring success; otherwise fall back after a grace period.
        const currentResolution = douyinCurrentResolution(player);
        const reached =
          !pending.resolution ||
          currentResolution <= 0 ||
          currentResolution >= pending.resolution;
        if (reached) {
          douyinAuto.applied = true;
          douyinAuto.pending = null;
          debug.douyinQuality = pending.label;
          return;
        }
        if (elapsed < DOUYIN_SWITCH_TIMEOUT) return;
        douyinAuto.failed.add(pending.key || pending.label);
        douyinAuto.pending = null;
      } else {
        if (elapsed < 700) return;
        // The click did not register (usually a locked quality); try the next one.
        douyinAuto.failed.add(pending.key || pending.label);
        douyinAuto.pending = null;
      }
    }

    if (douyinAuto.applied) return;

    const candidates = collectDouyinQualityCandidates(player);
    if (candidates.length === 0) return;
    candidates.sort((a, b) => b.score - a.score);
    const target = candidates.find((candidate) => !douyinAuto.failed.has(candidate.key || candidate.label));
    if (!target) {
      douyinAuto.applied = true;
      return;
    }
    if (douyinSelectedMatches(player, target)) {
      douyinAuto.applied = true;
      debug.douyinQuality = target.label;
      return;
    }
    // Newer Douyin builds expose adaptive playback that can already deliver
    // 4K/2K while the manual menu marks those tiers as "登录即享" and only
    // leaves lower tiers selectable. Locking the highest selectable tier would
    // then downgrade a better auto stream, so keep the current stream instead.
    const currentResolution = douyinCurrentResolution(player);
    if (target.resolution > 0 && currentResolution > 0 && target.resolution < currentResolution) {
      debug.douyinQuality = `保持当前 ${currentResolution}P`;
      return;
    }
    if (clickDouyinItem(target.item)) {
      douyinAuto.pending = { ...target, at: Date.now() };
    } else {
      douyinAuto.failed.add(target.key || target.label);
    }
  }

  /* ---------------------------------------------------------------- */
  /* Generic player hooks (hls.js / dash.js / Shaka / video.js / JW)  */
  /* ---------------------------------------------------------------- */

  function interceptGlobal(name, wrap) {
    try {
      let hasValue = false;
      let wrapped;
      Object.defineProperty(window, name, {
        configurable: true,
        enumerable: false,
        get() {
          return hasValue ? wrapped : undefined;
        },
        set(value) {
          try {
            wrapped = wrap(value);
          } catch {
            wrapped = value;
          }
          hasValue = true;
        },
      });
    } catch {
      // Site locked the global down; skip this adapter.
    }
  }

  function wrapOnce(orig, factory) {
    if (orig === null || orig === undefined) return orig;
    if (typeof orig !== 'function' && typeof orig !== 'object') return orig;
    const cached = wrappedGlobals.get(orig);
    if (cached) return cached;
    const wrapped = factory(orig);
    if (wrapped && wrapped !== orig) wrappedGlobals.set(orig, wrapped);
    return wrapped;
  }

  function wrapHls(Orig) {
    if (typeof Orig !== 'function') return Orig;
    return wrapOnce(
      Orig,
      (Target) =>
        new Proxy(Target, {
          construct(TargetClass, args) {
            const instance = Reflect.construct(TargetClass, args);
            try {
              hookHlsInstance(instance, TargetClass);
            } catch {
              // Ignore hook failures.
            }
            return instance;
          },
        }),
    );
  }

  function hookHlsInstance(hls, HlsCtor) {
    if (!hls || typeof hls.on !== 'function' || hookedObjects.has(hls)) return;
    hookedObjects.add(hls);
    let forced = false;

    const apply = () => {
      if (!state.enabled) return;
      let levels;
      try {
        levels = hls.levels;
      } catch {
        return;
      }
      if (!Array.isArray(levels) || levels.length === 0) return;
      const best = pickHighestLevelIndex(levels);
      if (best < 0) return;
      try {
        if (hls.config && hls.config.capLevelToPlayerSize) hls.config.capLevelToPlayerSize = false;
      } catch {
        // Ignore read-only configs.
      }
      try {
        if (hls.autoLevelEnabled || hls.currentLevel !== best) {
          hls.currentLevel = best;
          forced = true;
        }
      } catch {
        // Ignore transient state errors.
      }
    };

    const events = HlsCtor?.Events || {};
    const on = (name) => {
      try {
        hls.on(name, apply);
      } catch {
        // Ignore unknown events.
      }
    };
    on(events.MANIFEST_PARSED || 'hlsManifestParsed');
    on(events.LEVELS_UPDATED || 'hlsLevelsUpdated');
    registerApplier(apply, () => {
      if (!forced) return;
      forced = false;
      try {
        hls.currentLevel = -1;
      } catch {
        // Ignore; hls may already be destroyed.
      }
    });
  }

  function wrapDashjs(lib) {
    if (!lib || typeof lib !== 'object' || typeof lib.MediaPlayer !== 'function') return lib;
    return wrapOnce(
      lib,
      (Source) => {
        const proxyFactory = new Proxy(Source.MediaPlayer, {
          apply(Target, thisArg, args) {
            const mediaPlayer = Reflect.apply(Target, thisArg, args);
            try {
              hookDashMediaPlayer(mediaPlayer, Source);
            } catch {
              // Ignore hook failures.
            }
            return mediaPlayer;
          },
        });
        return new Proxy(Source, {
          get(Target, prop, receiver) {
            if (prop === 'MediaPlayer') return proxyFactory;
            return Reflect.get(Target, prop, receiver);
          },
        });
      },
    );
  }

  function hookDashMediaPlayer(mediaPlayer, lib) {
    if (!mediaPlayer || typeof mediaPlayer !== 'object') return;
    const wrapMethod = (name, onResult) => {
      if (typeof mediaPlayer[name] !== 'function') return;
      const original = mediaPlayer[name];
      mediaPlayer[name] = function (...args) {
        const result = original.apply(this, args);
        try {
          onResult(result);
        } catch {
          // Ignore hook failures.
        }
        return result;
      };
    };
    wrapMethod('create', (player) => hookDashPlayer(player, lib));
    wrapMethod('initialize', () => hookDashPlayer(mediaPlayer, lib));
  }

  function hookDashPlayer(player, lib) {
    if (!player || hookedObjects.has(player)) return;
    if (typeof player.getBitrateInfoListFor !== 'function' || typeof player.setQualityFor !== 'function') {
      return;
    }
    hookedObjects.add(player);
    const events = lib?.MediaPlayer?.events || {};
    let forced = false;

    const apply = () => {
      if (!state.enabled) return;
      let list;
      try {
        list = player.getBitrateInfoListFor('video');
      } catch {
        return;
      }
      if (!Array.isArray(list) || list.length === 0) return;
      const best = pickHighestLevelIndex(list);
      if (best < 0) return;
      const info = list[best];
      const qualityIndex = Number.isFinite(Number(info?.qualityIndex)) ? Number(info.qualityIndex) : best;
      let current = null;
      try {
        if (typeof player.getQualityFor === 'function') current = Number(player.getQualityFor('video'));
      } catch {
        // Ignore.
      }
      if (forced && current === qualityIndex) return;
      try {
        player.updateSettings({ streaming: { abr: { autoSwitchBitrate: { video: false } } } });
      } catch {
        // Ignore; still try to select the level.
      }
      try {
        player.setQualityFor('video', qualityIndex);
        forced = true;
      } catch {
        // Player may still be initializing.
      }
    };

    const on = (name) => {
      try {
        player.on(name, apply);
      } catch {
        // Ignore unknown events.
      }
    };
    on(events.STREAM_INITIALIZED || 'streamInitialized');
    on(events.PERIOD_SWITCH_COMPLETED || 'periodSwitchCompleted');
    on(events.MANIFEST_LOADED || 'manifestLoaded');
    registerApplier(apply, () => {
      if (!forced) return;
      forced = false;
      try {
        player.updateSettings({ streaming: { abr: { autoSwitchBitrate: { video: true } } } });
      } catch {
        // Ignore; player may already be torn down.
      }
    });
  }

  function wrapShaka(ns) {
    if (!ns || typeof ns !== 'object' || typeof ns.Player !== 'function') return ns;
    return wrapOnce(
      ns,
      (Source) => {
        const PlayerProxy = new Proxy(Source.Player, {
          construct(Target, args) {
            const player = Reflect.construct(Target, args);
            try {
              hookShakaPlayer(player);
            } catch {
              // Ignore hook failures.
            }
            return player;
          },
        });
        return new Proxy(Source, {
          get(Target, prop, receiver) {
            if (prop === 'Player') return PlayerProxy;
            return Reflect.get(Target, prop, receiver);
          },
        });
      },
    );
  }

  function hookShakaPlayer(player) {
    if (!player || hookedObjects.has(player)) return;
    if (typeof player.getVariantTracks !== 'function' || typeof player.selectVariantTrack !== 'function') {
      return;
    }
    hookedObjects.add(player);
    let forced = false;

    const apply = () => {
      if (!state.enabled) return;
      let tracks;
      try {
        tracks = player.getVariantTracks();
      } catch {
        return;
      }
      if (!Array.isArray(tracks) || tracks.length === 0) return;
      const bestIndex = pickHighestLevelIndex(
        tracks.map((track) => ({ height: track.height, bitrate: track.bandwidth })),
      );
      if (bestIndex < 0) return;
      const best = tracks[bestIndex];
      if (!best) return;
      try {
        if (!forced) {
          player.configure({ abr: { enabled: false } });
          forced = true;
        }
      } catch {
        // Configure may fail before load; the poll retries.
      }
      if (best.active) return;
      try {
        player.selectVariantTrack(best, true);
      } catch {
        // Selection can fail while a load is in flight.
      }
    };

    try {
      for (const name of ['loaded', 'trackschanged', 'adaptation', 'streaming']) {
        player.addEventListener(name, apply);
      }
    } catch {
      // Ignore event listener failures.
    }
    registerApplier(apply, () => {
      if (!forced) return;
      forced = false;
      try {
        player.configure({ abr: { enabled: true } });
      } catch {
        // Ignore; player may already be destroyed.
      }
    });
  }

  function wrapVideojs(orig) {
    if (typeof orig !== 'function') return orig;
    return wrapOnce(
      orig,
      (Target) =>
        new Proxy(Target, {
          apply(TargetFn, thisArg, args) {
            const result = Reflect.apply(TargetFn, thisArg, args);
            try {
              hookVideojsPlayer(result);
            } catch {
              // Ignore hook failures.
            }
            return result;
          },
          construct(TargetFn, args) {
            const result = Reflect.construct(TargetFn, args);
            try {
              hookVideojsPlayer(result);
            } catch {
              // Ignore hook failures.
            }
            return result;
          },
        }),
    );
  }

  function hookVideojsPlayer(player) {
    if (!player || typeof player !== 'object' || hookedObjects.has(player)) return;
    if (typeof player.qualityLevels !== 'function' && typeof player.on !== 'function') return;
    hookedObjects.add(player);

    const apply = () => {
      if (!state.enabled) return;
      if (typeof player.qualityLevels !== 'function') return;
      let levels;
      try {
        levels = player.qualityLevels();
      } catch {
        return;
      }
      const count = Number(levels?.length) || 0;
      if (count === 0) return;
      const items = [];
      for (let i = 0; i < count; i++) {
        if (levels[i]) items.push({ index: i, level: levels[i] });
      }
      if (items.length === 0) return;
      const bestPos = pickHighestLevelIndex(
        items.map((item) => ({ height: item.level.height, bitrate: item.level.bitrate ?? item.level.bandwidth })),
      );
      if (bestPos < 0) return;
      const targetIndex = items[bestPos].index;
      for (const item of items) {
        const shouldEnable = item.index === targetIndex;
        if (Boolean(item.level.enabled) === shouldEnable) continue;
        try {
          item.level.enabled = shouldEnable;
        } catch {
          // Read-only quality level; skip.
        }
      }
    };

    try {
      if (typeof player.on === 'function') {
        for (const name of ['loadedmetadata', 'play', 'playing', 'addqualitylevel']) {
          player.on(name, apply);
        }
      }
    } catch {
      // Ignore event listener failures.
    }
    registerApplier(apply);
  }

  function wrapJwplayer(orig) {
    if (typeof orig !== 'function') return orig;
    return wrapOnce(
      orig,
      (Target) =>
        new Proxy(Target, {
          apply(TargetFn, thisArg, args) {
            const player = Reflect.apply(TargetFn, thisArg, args);
            try {
              hookJwPlayer(player);
            } catch {
              // Ignore hook failures.
            }
            return player;
          },
        }),
    );
  }

  function hookJwPlayer(player) {
    if (!player || typeof player !== 'object' || hookedObjects.has(player)) return;
    if (typeof player.on !== 'function') return;
    hookedObjects.add(player);

    const apply = () => {
      if (!state.enabled) return;
      if (typeof player.getQualityLevels !== 'function' || typeof player.setCurrentQuality !== 'function') {
        return;
      }
      let levels;
      try {
        levels = player.getQualityLevels();
      } catch {
        return;
      }
      if (!Array.isArray(levels) || levels.length === 0) return;
      let bestPos = pickHighestLevelIndex(
        levels.map((level) => ({ height: level.height, bitrate: level.bitrate ?? level.bandwidth })),
      );
      if (bestPos < 0) bestPos = levels.length - 1;
      const target = levels[bestPos];
      const index = Number.isFinite(Number(target?.index)) ? Number(target.index) : bestPos;
      let current = null;
      try {
        if (typeof player.getCurrentQuality === 'function') current = Number(player.getCurrentQuality());
      } catch {
        // Ignore.
      }
      if (current === index) return;
      try {
        player.setCurrentQuality(index);
      } catch {
        // Player may not be ready.
      }
    };

    try {
      for (const name of ['ready', 'levels', 'play', 'playing']) {
        player.on(name, apply);
      }
    } catch {
      // Ignore event listener failures.
    }
    registerApplier(apply);
  }

  /* ---------------------------------------------------------------- */
  /* Wiring                                                            */
  /* ---------------------------------------------------------------- */

  function poll() {
    if (!state.enabled) return;
    try {
      applyYouTube();
    } catch {
      // Ignore.
    }
    try {
      applyBilibili();
    } catch {
      // Ignore.
    }
    try {
      applyDouyin();
    } catch {
      // Ignore.
    }
    runAppliers();
  }

  function setEnabled(enabled) {
    if (state.enabled === enabled) return;
    state.enabled = enabled;
    if (enabled) {
      poll();
      if (pollTimer === null) pollTimer = setInterval(poll, POLL_MS);
    } else {
      if (pollTimer !== null) {
        clearInterval(pollTimer);
        pollTimer = null;
      }
      for (const disable of disablers) {
        try {
          disable();
        } catch {
          // Ignore teardown errors.
        }
      }
    }
  }

  // Install traps before page scripts load their player libraries.
  const installs = [
    hookXhrForBilibili,
    () => interceptGlobal('Hls', wrapHls),
    () => interceptGlobal('dashjs', wrapDashjs),
    () => interceptGlobal('shaka', wrapShaka),
    () => interceptGlobal('videojs', wrapVideojs),
    () => interceptGlobal('jwplayer', wrapJwplayer),
  ];
  for (const install of installs) {
    try {
      install();
    } catch {
      // One adapter failing must not disable the others.
    }
  }

  window.addEventListener('message', (event) => {
    const data = event?.data;
    if (!data || data.channel !== CHANNEL) return;
    if (data.type === 'STATE') {
      state.known = true;
      if (readyResolve) {
        const resolve = readyResolve;
        readyResolve = null;
        resolve();
      }
      setEnabled(Boolean(data.enabled));
    }
    // Never answer a QUERY here: this script posts the initial QUERY itself,
    // and same-window messages are delivered back to this listener. Replying
    // to QUERY with another QUERY caused an endless postMessage loop that
    // flooded the event loop on every page (high CPU/memory use and delayed or
    // missing lazy-mounted UI, e.g. GitLab's "Invite members" button).
  });

  window.postMessage({ channel: CHANNEL, type: 'QUERY' }, '*');

  // Expose pure helpers for unit tests without polluting normal property access.
  try {
    Object.defineProperty(window, '__globalSpeedQuality', {
      configurable: true,
      enumerable: false,
      value: {
        YT_QUALITY_ORDER,
        pickYouTubeQuality,
        pickBilibiliQuality,
        pickHighestLevelIndex,
        douyinParseLabelResolution,
        pickHighestDouyinGear,
        collectDouyinQualityCandidates,
        getState: () => ({
          enabled: state.enabled,
          known: state.known,
          hostname,
          douyinQuality: debug.douyinQuality,
        }),
      },
    });
  } catch {
    // Ignore; tests are the only consumer.
  }
})();
