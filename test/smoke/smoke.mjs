// Runs the real game code (main.js, loop, input, presets, camera, perf monitor) against a stand-in for
// Three.js and the DOM. Catches runtime errors in our own code; it cannot judge how anything looks.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeProxy } from './proxy.mjs';

const listeners = {};
let rafCb = null;
globalThis.window = new Proxy({ innerWidth: 1920, innerHeight: 1080, devicePixelRatio: 1,
  addEventListener(t, f) { (listeners[t] ||= []).push(f); } }, { get: (t, k) => (k in t ? t[k] : makeProxy(String(k))) });
const els = {};
const handlers = {};
function el(id) {
  if (!els[id]) {
    const p = makeProxy('el:' + id);
    els[id] = new Proxy({}, {
      get: (_, k) => (k === 'addEventListener' ? (t, f) => (handlers[id + ':' + t] = f) : k === 'dataset' ? { q: id } : p[k]),
      set: (_, k, v) => { p[k] = v; return true; },
    });
  }
  return els[id];
}
globalThis.document = {
  hidden: false,
  createElement: () => makeProxy('el'),
  getElementById: el,
  querySelectorAll: () => [],
  addEventListener() {},
};
globalThis.Path2D = class { moveTo() {} lineTo() {} closePath() {} };
globalThis.requestAnimationFrame = (f) => { rafCb = f; };

let now = 1000;
const key = (code, type = 'keydown') => { for (const f of listeners[type] || []) f({ code, repeat: false, preventDefault() {} }); };
const frames = (n, dt = 16.7) => { for (let i = 0; i < n; i++) { now += dt; const cb = rafCb; rafCb = null; cb(now); } };

await import('../../src/main.js');
const hh = window.__hh;

test('boots and builds the world without errors', () => {
  frames(2);
  assert.ok(hh.vehicle, 'vehicle created');
  assert.ok(hh.model.wheels.length === 4, 'truck has four wheels');
});

test('accelerates, steers, brakes and reverses', () => {
  handlers['overlay-btn:click']();
  const v = hh.vehicle;
  frames(5);
  assert.equal(v.state.surface, 'road', 'spawns on the road');
  const h0 = v.state.heading;
  key('KeyW');
  frames(360);
  assert.ok(v.state.speedKmh > 25, `speed after 6 s: ${v.state.speedKmh}`);
  key('KeyA'); frames(60); key('KeyA', 'keyup');
  assert.notEqual(v.state.heading.toFixed(3), h0.toFixed(3), 'steering changes heading');
  key('KeyW', 'keyup'); key('KeyS');
  frames(240);
  assert.ok(v.state.speedKmh < 1 || v.state.vf < 0, 'brakes to a stop (and starts reversing)');
  frames(240);
  assert.ok(v.state.vf < -1, `reverses: ${v.state.vf}`);
  key('KeyS', 'keyup'); key('Space'); frames(240); key('Space', 'keyup');
  assert.ok(Math.abs(v.state.vf) < 1, 'handbrake holds');
});

test('wheels spin and front wheels steer', () => {
  const v = hh.vehicle;
  v.reset(...Object.values((({ x, z, heading }) => ({ x, z, heading }))(v.state)));
  key('KeyW'); key('KeyD'); frames(120);
  const [fl] = hh.model.wheels;
  assert.ok(fl.front);
  assert.notEqual(v.state.wheelAngle, 0, 'wheel angle advances');
  assert.notEqual(v.state.steer, 0, 'road wheel steer angle set');
  key('KeyW', 'keyup'); key('KeyD', 'keyup');
});

test('camera cycles through all modes and keeps following', () => {
  const names = [];
  for (let i = 0; i < 3; i++) { key('KeyC'); frames(5); names.push(hh.chase.modeName); }
  assert.deepEqual(names, ['Far', 'Cab', 'Chase']);
});

test('pause / resume', () => {
  key('Escape'); frames(2);
  key('Escape'); frames(2);
});

test('presets switch live and pixel ratio never exceeds 1.5', async () => {
  const { QUALITY, pixelRatioFor, MAX_PIXEL_RATIO } = await import('../../src/core/quality.js');
  for (const k of Object.keys(QUALITY)) {
    hh.applyQuality(k);
    frames(3);
    for (const dpr of [1, 1.25, 1.5, 2, 3]) assert.ok(pixelRatioFor(QUALITY[k], dpr) <= MAX_PIXEL_RATIO + 1e-9);
  }
  key('KeyG'); frames(2); key('KeyG', 'keyup');
});

test('perf monitor records a 10 s benchmark', () => {
  key('F4'); frames(2);
  frames(700, 16.7); // ~11.7 s
  assert.equal(hh.perf.results.length, 1);
  assert.ok(hh.perf.results[0].avgFps > 0);
});

test('perf monitor toggles', () => {
  const v = hh.perf.visible;
  key('F3'); frames(1);
  assert.equal(hh.perf.visible, !v);
});

test('minimap draws, zooms, expands and sets a destination', () => {
  const mm = hh.minimap;
  handlers['overlay-btn:click']?.();
  frames(30);
  assert.ok(hh.nav.route.valid, 'route to the default destination exists');
  assert.ok(hh.nav.route.count > 2);
  mm.zoom(1); mm.zoom(-1); mm.setHeadingUp(false); mm.setHeadingUp(true);
  mm.setExpanded(true); frames(20); mm.zoom(1); mm.zoom(-1); mm.setExpanded(false); frames(5);
  const before = mm.destId;
  key('KeyN'); frames(10);
  assert.notEqual(mm.destId, before, 'N cycles destination');
  assert.ok(hh.nav.route.valid);
});
