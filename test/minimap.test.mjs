import test from 'node:test';
import assert from 'node:assert/strict';

// Minimal DOM so the real Minimap class can be constructed and its screen transform checked.
const ctx = new Proxy({}, { get: (t, k) => (k in t ? t[k] : () => ({ addColorStop() {} })), set: (t, k, v) => ((t[k] = v), true) });
const mkEl = () => ({ width: 416, height: 416, style: {}, classList: { toggle() {} }, addEventListener() {}, getContext: () => ctx,
  getBoundingClientRect: () => ({ left: 0, top: 0, width: 208, height: 208 }), setPointerCapture() {}, textContent: '' });
const els = {};
globalThis.document = { getElementById: (id) => (els[id] ||= mkEl()), createElement: () => mkEl() };
globalThis.window = { innerWidth: 1280, innerHeight: 720, devicePixelRatio: 2 };
globalThis.Path2D = class { moveTo() {} lineTo() {} closePath() {} };
globalThis.ImageData = class {};
ctx.createImageData = (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) });

const { WorldData } = await import('../src/world/WorldData.js');
const { Navigation } = await import('../src/world/Navigation.js');
const { Minimap } = await import('../src/ui/Minimap.js');
const world = new WorldData(7);
const nav = new Navigation(world);
const mm = new Minimap(world, nav);

test('heading-up puts the point ahead of the truck above the map centre', () => {
  for (const h of [0, 1, 2.5, -1.3, Math.PI]) {
    mm._px = 100; mm._pz = -50; mm._hd = h;
    const ahead = mm._toScreen(100 + Math.sin(h) * 40, -50 + Math.cos(h) * 40);
    assert.ok(Math.abs(ahead.x - mm.canvas.width / 2) < 1e-6, `x centred for heading ${h}`);
    assert.ok(ahead.y < mm.canvas.height / 2, `ahead is up for heading ${h}`);
    const here = mm._toScreen(100, -50);
    assert.ok(Math.abs(here.x - 208) < 1e-6 && Math.abs(here.y - 208) < 1e-6, 'player at centre');
  }
});

test('north-up keeps world north (-z) pointing up', () => {
  mm.setHeadingUp(false);
  mm._px = 0; mm._pz = 0; mm._hd = 1.2;
  const north = mm._toScreen(0, -30);
  const east = mm._toScreen(30, 0);
  assert.ok(north.y < 208 && Math.abs(north.x - 208) < 1e-6);
  assert.ok(east.x > 208 && Math.abs(east.y - 208) < 1e-6);
  mm.setHeadingUp(true);
});

test('every site is reachable by a real route and the route ends at the site', () => {
  for (const s of nav.sites) {
    const p = world.startPose(30);
    const R = nav.routeTo(p.x, p.z, p.heading, s.id);
    assert.ok(R.valid && R.count > 2, s.id);
    const ex = R.pts[(R.count - 1) * 2];
    const ez = R.pts[(R.count - 1) * 2 + 1];
    assert.ok(Math.hypot(ex - s.x, ez - s.z) < s.r + 60, `${s.id} route ends near site`);
  }
});

test('draw runs without throwing at every zoom level, expanded and not', () => {
  mm.update(1, { x: 0, z: 0, heading: 0.5, speedKmh: 50 }, 10);
  for (const ex of [false, true]) {
    mm.setExpanded(ex);
    for (let i = 0; i < 6; i++) { mm.zoom(1); mm._draw(); }
    for (let i = 0; i < 6; i++) { mm.zoom(-1); mm._draw(); }
  }
  mm.setExpanded(false);
});
