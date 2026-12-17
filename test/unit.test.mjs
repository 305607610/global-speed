import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

import {
  findRule,
  hostFromUrl,
  normalizeDomainInput,
  normalizeHost,
  resolveEffective,
} from '../shared/domain.js';
import {
  adaptiveStep,
  clampSpeed,
  formatBadge,
  formatSpeed,
  nudgeSpeed,
  sliderToSpeed,
  speedToSlider,
} from '../shared/speed.js';

test('normalizeHost lowercases and strips a trailing dot', () => {
  assert.equal(normalizeHost('  WWW.Example.COM. '), 'www.example.com');
  assert.equal(normalizeHost(null), '');
});

test('hostFromUrl only accepts http(s)', () => {
  assert.equal(hostFromUrl('https://www.example.com/watch?v=1'), 'www.example.com');
  assert.equal(hostFromUrl('http://localhost:8000/test/demo.html'), 'localhost');
  assert.equal(hostFromUrl('chrome://extensions'), '');
  assert.equal(hostFromUrl('file:///C:/video.mp4'), '');
  assert.equal(hostFromUrl('not a url'), '');
});

test('normalizeDomainInput accepts bare hosts, URLs, and wildcard prefixes', () => {
  assert.equal(normalizeDomainInput('Example.com'), 'example.com');
  assert.equal(normalizeDomainInput('https://www.Example.com/path?q=1'), 'www.example.com');
  assert.equal(normalizeDomainInput('*.example.com'), 'example.com');
  assert.equal(normalizeDomainInput('example.com:8080'), 'example.com');
  assert.equal(normalizeDomainInput('chrome://extensions'), '');
  assert.equal(normalizeDomainInput('hello world'), '');
  assert.equal(normalizeDomainInput(''), '');
});

test('findRule matches the exact host and subdomains, longest wins', () => {
  const rules = {
    'example.com': 1.5,
    'm.example.com': 2,
    'badexample.com': 3,
  };

  assert.equal(findRule(rules, 'example.com')?.domain, 'example.com');
  assert.equal(findRule(rules, 'www.example.com')?.domain, 'example.com');
  assert.equal(findRule(rules, 'm.example.com')?.domain, 'm.example.com');
  assert.equal(findRule(rules, 'www.m.example.com')?.domain, 'm.example.com');
  assert.equal(findRule(rules, 'badexample.com')?.domain, 'badexample.com');
  assert.equal(findRule(rules, 'notexample.com'), null);
  assert.equal(findRule(rules, 'example.com.evil.test'), null);
});

test('findRule ignores malformed and out-of-range values', () => {
  const rules = { 'example.com': 'nope', 'ok.test': 2 };
  assert.equal(findRule(rules, 'example.com'), null);
  assert.equal(findRule(rules, 'ok.test')?.speed, 2);
});

test('resolveEffective handles passive, default, rule, and disabled states', () => {
  const rules = { 'example.com': 1.5 };

  let result = resolveEffective('unmarked.test', { enabled: true, defaultSpeed: 1 }, rules);
  assert.equal(result.speed, 1);
  assert.equal(result.enforce, false);
  assert.equal(result.ruleDomain, null);

  result = resolveEffective('unmarked.test', { enabled: true, defaultSpeed: 2 }, rules);
  assert.equal(result.speed, 2);
  assert.equal(result.enforce, true);

  result = resolveEffective('www.example.com', { enabled: true, defaultSpeed: 1 }, rules);
  assert.equal(result.speed, 1.5);
  assert.equal(result.enforce, true);
  assert.equal(result.ruleDomain, 'example.com');

  result = resolveEffective('www.example.com', { enabled: false, defaultSpeed: 2 }, rules);
  assert.equal(result.speed, 1);
  assert.equal(result.enforce, false);
  assert.equal(result.enabled, false);
});

test('a rule at exactly 1x still enables enforcement so the badge can show', () => {
  const result = resolveEffective('example.com', { enabled: true, defaultSpeed: 1 }, { 'example.com': 1 });
  assert.equal(result.enforce, true);
  assert.equal(result.speed, 1);
});

test('resolveEffective carries forceQuality and respects the master switch', () => {
  assert.equal(
    resolveEffective('example.com', { enabled: true, defaultSpeed: 1, forceQuality: true }, {}).forceQuality,
    true,
  );
  assert.equal(
    resolveEffective('example.com', { enabled: true, defaultSpeed: 1, forceQuality: false }, {}).forceQuality,
    false,
  );
  assert.equal(
    resolveEffective('example.com', { enabled: true, defaultSpeed: 1 }, {}).forceQuality,
    false,
  );
  assert.equal(
    resolveEffective('example.com', { enabled: false, defaultSpeed: 1, forceQuality: true }, {}).forceQuality,
    false,
  );
});

test('quality helpers pick the best available stream', () => {
  const code = readFileSync(new URL('../quality.js', import.meta.url), 'utf8');
  const windowStub = {
    addEventListener() {},
    postMessage() {},
    setInterval,
    clearInterval,
  };
  const context = vm.createContext({
    window: windowStub,
    document: { querySelector: () => null },
    location: { hostname: 'example.test' },
    setInterval,
    clearInterval,
    console,
  });
  vm.runInContext(code, context);
  const api = windowStub.__globalSpeedQuality;
  assert.ok(api);

  assert.equal(api.pickYouTubeQuality([]), null);
  assert.equal(api.pickYouTubeQuality(['hd720', 'hd2160', 'hd1080']), 'hd2160');
  assert.equal(api.pickYouTubeQuality(['hd2160', 'highres']), 'highres');
  assert.equal(api.pickYouTubeQuality(['unknown-first', 'hd1080']), 'hd1080');
  assert.equal(api.pickYouTubeQuality(['auto']), null);

  assert.equal(api.pickBilibiliQuality(null), 0);
  assert.equal(api.pickBilibiliQuality({ accept_quality: [80, 64, 32] }), 80);
  assert.equal(api.pickBilibiliQuality({ accept_quality: [80, 120] }), 120);
  assert.equal(api.pickBilibiliQuality({ dash: { video: [{ id: 32 }, { id: 116 }] } }), 116);
  assert.equal(api.pickBilibiliQuality({ accept_quality: ['x', 0] }), 0);

  assert.equal(api.pickHighestLevelIndex([]), -1);
  assert.equal(api.pickHighestLevelIndex([{ height: 1080 }, { height: 2160 }, { height: 720 }]), 1);
  assert.equal(
    api.pickHighestLevelIndex([
      { height: 1080, bitrate: 5_000_000 },
      { height: 1080, bitrate: 8_000_000 },
      { height: 720, bitrate: 2_000_000 },
    ]),
    1,
  );
  assert.equal(api.pickHighestLevelIndex([{ label: 'low' }, { label: 'high' }]), 1);
});

test('quality.js forces the highest YouTube quality when enabled', () => {
  const code = readFileSync(new URL('../quality.js', import.meta.url), 'utf8');
  const listeners = {};
  const calls = [];
  const player = {
    getAvailableQualityLevels: () => ['hd720', 'hd1080', 'hd2160'],
    getPlaybackQuality: () => 'hd720',
    setPlaybackQualityRange: (min, max) => calls.push(['range', min, max]),
    setPlaybackQuality: (quality) => calls.push(['quality', quality]),
  };
  const windowStub = {
    addEventListener(type, fn) {
      (listeners[type] ||= []).push(fn);
    },
    postMessage() {},
  };
  const context = vm.createContext({
    window: windowStub,
    document: { querySelector: (selector) => (selector.includes('movie_player') ? player : null) },
    location: { hostname: 'www.youtube.com' },
    setInterval: () => 1,
    clearInterval() {},
    console,
  });
  vm.runInContext(code, context);

  const onMessage = listeners.message[0];
  assert.ok(onMessage);
  onMessage({ data: { channel: '__global_speed_quality__', type: 'STATE', enabled: true } });
  assert.deepEqual(calls, [
    ['range', 'hd2160', 'hd2160'],
    ['quality', 'hd2160'],
  ]);

  calls.length = 0;
  onMessage({ data: { channel: '__global_speed_quality__', type: 'STATE', enabled: false } });
  onMessage({ data: { channel: '__global_speed_quality__', type: 'STATE', enabled: false } });
  assert.equal(calls.length, 0);
});

test('quality.js never answers QUERY with another QUERY (no message ping-pong)', () => {
  const code = readFileSync(new URL('../quality.js', import.meta.url), 'utf8');
  const CHANNEL = '__global_speed_quality__';
  const listeners = [];
  const queue = [];
  const posted = [];
  const windowStub = {
    addEventListener(type, fn) {
      if (type === 'message') listeners.push(fn);
    },
    postMessage(data) {
      posted.push(data);
      queue.push({ data });
    },
  };
  const context = vm.createContext({
    window: windowStub,
    document: { querySelector: () => null, querySelectorAll: () => [] },
    location: { hostname: 'gitlab.example.test' },
    setInterval: () => 1,
    clearInterval() {},
    console,
  });
  vm.runInContext(code, context);

  // Simulate the browser's same-window message bus plus content.js replying
  // to QUERY with STATE. The old echo handler kept producing QUERY forever.
  let delivered = 0;
  while (queue.length > 0 && delivered < 50) {
    const event = queue.shift();
    delivered += 1;
    for (const listener of [...listeners]) listener(event);
    if (event.data?.type === 'QUERY') {
      windowStub.postMessage({ channel: CHANNEL, type: 'STATE', enabled: false }, '*');
    }
  }

  assert.equal(queue.length, 0, 'message queue should settle');
  assert.deepEqual(
    posted.map((message) => message.type),
    ['QUERY', 'STATE'],
    'the initial QUERY should receive exactly one STATE and no echoed QUERY',
  );
  assert.equal(windowStub.__globalSpeedQuality.getState().known, true);
  assert.equal(windowStub.__globalSpeedQuality.getState().enabled, false);
});

test('quality.js parses Douyin quality labels and picks the highest gear', () => {
  const code = readFileSync(new URL('../quality.js', import.meta.url), 'utf8');
  const windowStub = { addEventListener() {}, postMessage() {} };
  const context = vm.createContext({
    window: windowStub,
    document: { querySelector: () => null, querySelectorAll: () => [] },
    location: { hostname: 'www.douyin.com' },
    setInterval: () => 1,
    clearInterval() {},
    console,
  });
  vm.runInContext(code, context);
  const api = windowStub.__globalSpeedQuality;

  assert.equal(api.douyinParseLabelResolution('标清 540P'), 540);
  assert.equal(api.douyinParseLabelResolution('高清 1080P'), 1080);
  assert.equal(api.douyinParseLabelResolution('高清 2K'), 1440);
  assert.equal(api.douyinParseLabelResolution('超高清 4K'), 2160);
  assert.equal(api.douyinParseLabelResolution('智能'), 0);

  const best = api.pickHighestDouyinGear([
    { key: '5', label: '高清 1080P', gearName: 'normal_1080_0' },
    { key: '20', label: '超高清 4K', gearName: 'normal_4k_0' },
    { key: '0', label: '智能', gearName: '' },
  ]);
  assert.equal(best.key, '20');
  assert.equal(api.pickHighestDouyinGear([{ key: '0', label: '智能', gearName: '' }]), null);
});

test('quality.js selects the highest Douyin quality once per video and keeps menu choices', () => {
  const code = readFileSync(new URL('../quality.js', import.meta.url), 'utf8');
  const listeners = {};
  let pollFn = null;
  let now = 1000;
  const clicks = [];
  const player = {
    curDefinition: { vid: 'vid-1' },
    curClarity: '0',
    gearList: [
      { key: '20', label: '超高清 4K', gearName: 'normal_4k_0' },
      { key: '10', label: '高清 2K', gearName: 'normal_2k_0' },
      { key: '5', label: '高清 1080P', gearName: 'normal_1080_0' },
      { key: '3', label: '标清 540P', gearName: 'lower_540_0' },
      { key: '0', label: '智能', gearName: '' },
    ],
  };
  const itemSpecs = [
    { text: '超高清 8K', locked: true, key: '40' },
    { text: '超高清 4K', key: '20' },
    { text: '高清 2K', key: '10' },
    { text: '高清 1080P', key: '5' },
    { text: '标清 540P', key: '3' },
    { text: '智能', key: '0' },
  ];
  const items = itemSpecs.map((spec) => {
    const item = {
      textContent: spec.text,
      key: spec.key,
      selected: spec.key === '0',
      querySelector(selector) {
        return spec.locked && selector === '.loginV2' ? {} : null;
      },
      click() {
        clicks.push(spec.text);
        if (spec.locked) return;
        player.curClarity = spec.key;
        for (const other of items) other.selected = other === item;
      },
    };
    return item;
  });
  const menu = {
    querySelectorAll(selector) {
      if (selector === '.item') return items;
      return [];
    },
    querySelector(selector) {
      if (selector === '.item.selected') return items.find((item) => item.selected) || null;
      return null;
    },
  };
  player.root = {
    querySelectorAll(selector) {
      return selector === '.xgplayer-playclarity-setting' ? [menu] : [];
    },
  };

  const windowStub = {
    addEventListener(type, fn) {
      (listeners[type] ||= []).push(fn);
    },
    postMessage() {},
    player,
  };
  const context = vm.createContext({
    window: windowStub,
    document: { querySelector: () => null, querySelectorAll: () => [] },
    location: { hostname: 'www.douyin.com', pathname: '/video/1', search: '' },
    setInterval(fn) {
      pollFn = fn;
      return 1;
    },
    clearInterval() {},
    Date: { now: () => now },
    MouseEvent: function () {},
    console,
  });
  vm.runInContext(code, context);

  const onMessage = listeners.message[0];
  onMessage({ data: { channel: '__global_speed_quality__', type: 'STATE', enabled: true } });
  // 8K is login-locked, so the unlocked 4K option is clicked.
  assert.deepEqual(clicks, ['超高清 4K']);

  now += 100;
  pollFn();
  assert.equal(windowStub.__globalSpeedQuality.getState().douyinQuality, '超高清4K');

  // Manual quality switch is respected on the same video.
  items.find((item) => item.textContent === '标清 540P').click();
  clicks.length = 0;
  now += 1200;
  pollFn();
  assert.deepEqual(clicks, []);

  // A new video auto-selects the highest quality again.
  player.curDefinition = { vid: 'vid-2' };
  player.curClarity = '0';
  for (const item of items) item.selected = item.textContent === '智能';
  pollFn();
  assert.deepEqual(clicks, ['超高清 4K']);
});


test('clampSpeed validates and clamps to 0.1–16', () => {
  assert.equal(clampSpeed(0), 0.1);
  assert.equal(clampSpeed(100), 16);
  assert.equal(clampSpeed('1.25'), 1.25);
  assert.equal(clampSpeed(NaN), null);
  assert.equal(clampSpeed(null), null);
  assert.equal(clampSpeed(''), null);
  assert.equal(clampSpeed('abc'), null);
});

test('formatting and badge text', () => {
  assert.equal(formatSpeed(1), '1');
  assert.equal(formatSpeed(1.25), '1.25');
  assert.equal(formatBadge(1.5), '1.5×');
  assert.equal(formatBadge(16), '16×');
  assert.ok(formatBadge(15.75).length <= 5);
});

test('adaptive steps follow the speed bands', () => {
  assert.equal(adaptiveStep(0.5), 0.1);
  assert.equal(adaptiveStep(1), 0.25);
  assert.equal(adaptiveStep(2.9), 0.25);
  assert.equal(adaptiveStep(3), 0.5);
  assert.equal(adaptiveStep(8), 1);
});

test('nudgeSpeed stays within bounds', () => {
  assert.equal(nudgeSpeed(1, 1), 1.25);
  assert.equal(nudgeSpeed(1, -1), 0.75);
  assert.equal(nudgeSpeed(16, 1), 16);
  assert.equal(nudgeSpeed(0.1, -1), 0.1);
});

test('slider mapping is logarithmic and round-trips', () => {
  assert.equal(sliderToSpeed(0), 0.1);
  assert.equal(sliderToSpeed(1000), 16);
  assert.ok(Math.abs(sliderToSpeed(500) - 1.26) < 0.01);
  for (const speed of [0.1, 0.25, 0.5, 1, 1.5, 2, 4, 8, 16]) {
    const roundTrip = sliderToSpeed(speedToSlider(speed));
    assert.ok(Math.abs(roundTrip - speed) <= 0.02, `${speed} -> ${roundTrip}`);
  }
});