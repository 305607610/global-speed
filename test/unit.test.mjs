import test from 'node:test';
import assert from 'node:assert/strict';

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