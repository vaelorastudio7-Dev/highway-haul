import test from 'node:test';
import assert from 'node:assert/strict';
import { RollingStats, diagnose } from '../src/core/PerfMonitor.js';
import { QUALITY, QUALITY_ORDER, pixelRatioFor, MAX_PIXEL_RATIO } from '../src/core/quality.js';

test('RollingStats keeps a rolling window', () => {
  const s = new RollingStats(4);
  [10, 10, 10, 10, 20, 20, 20, 20].forEach((v) => s.push(v));
  assert.equal(s.mean(), 20);
  assert.equal(s.max(), 20);
  assert.equal(s.n, 4);
});

test('diagnose classifies bottlenecks', () => {
  assert.equal(diagnose({ frameMs: 33, cpuMs: 5, gpuMs: 30 }), 'GPU-bound');
  assert.equal(diagnose({ frameMs: 33, cpuMs: 30, gpuMs: 8 }), 'CPU-bound');
  assert.match(diagnose({ frameMs: 16.6, cpuMs: 4, gpuMs: 9 }), /^OK/);
  assert.match(diagnose({ frameMs: 33, cpuMs: 4, gpuMs: null }), /GPU-bound/);
  assert.equal(diagnose({ frameMs: 33, cpuMs: 31, gpuMs: null }), 'CPU-bound');
});

test('four presets are ordered by cost and capped at pixel ratio 1.5', () => {
  assert.deepEqual(QUALITY_ORDER, ['low', 'medium', 'high', 'ultra']);
  const qs = QUALITY_ORDER.map((k) => QUALITY[k]);
  for (let i = 1; i < qs.length; i++) {
    const a = qs[i - 1];
    const b = qs[i];
    assert.ok(a.treeFraction <= b.treeFraction, 'tree density grows');
    assert.ok(a.shadowMapSize <= b.shadowMapSize, 'shadow resolution grows');
    assert.ok(a.viewDistance < b.viewDistance, 'view distance grows');
    assert.ok(a.minimapHz <= b.minimapHz, 'minimap rate grows');
  }
  for (const q of qs) for (const dpr of [1, 1.5, 2, 3]) assert.ok(pixelRatioFor(q, dpr) <= MAX_PIXEL_RATIO);
  assert.equal(QUALITY.low.shadows, false, 'Low has no shadow map');
  assert.ok(pixelRatioFor(QUALITY.low, 1) < 1, 'Low renders below native resolution at 1080p');
  assert.equal(pixelRatioFor(QUALITY.high, 1), 1);
  assert.equal(pixelRatioFor(QUALITY.low, 1, 0.5), 0.5, 'scale override wins');
});
