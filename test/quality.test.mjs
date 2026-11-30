import test from 'node:test';
import assert from 'node:assert/strict';
import { QUALITY, QUALITY_ORDER, pixelRatioFor, MAX_PIXEL_RATIO } from '../src/core/quality.js';
import { classifyGpu, pickPreset } from '../src/core/hardware.js';
import { AdaptiveQuality } from '../src/core/AdaptiveQuality.js';

test('four presets, ordered by cost, never above pixel ratio 1.5', () => {
  assert.deepEqual(QUALITY_ORDER, ['low', 'medium', 'high', 'ultra']);
  const q = QUALITY_ORDER.map((k) => QUALITY[k]);
  for (const key of ['treeFraction', 'bushFraction', 'viewDistance', 'lodDistance', 'shadowMapSize', 'tuftDistance', 'textureScale']) {
    for (let i = 1; i < q.length; i++) assert.ok(q[i][key] >= q[i - 1][key], `${key} should not decrease from ${QUALITY_ORDER[i - 1]} to ${QUALITY_ORDER[i]}`);
  }
  for (const p of q) for (const dpr of [1, 1.5, 2, 3]) assert.ok(pixelRatioFor(p, dpr) <= MAX_PIXEL_RATIO);
  assert.equal(QUALITY.low.shadows, false, 'Low uses no shadow map');
  assert.equal(QUALITY.low.tuftDistance, 0);
  assert.ok(pixelRatioFor(QUALITY.low, 1) < 1, 'Low renders below native resolution');
});

test('GPU classification', () => {
  assert.equal(classifyGpu('ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)), SwiftShader driver)').preset, 'low');
  assert.equal(classifyGpu('ANGLE (Intel, Intel(R) UHD Graphics 620 Direct3D11 vs_5_0 ps_5_0, D3D11)').preset, 'low');
  assert.equal(classifyGpu('ANGLE (Intel, Intel(R) Iris(R) Xe Graphics Direct3D11)').preset, 'medium');
  assert.equal(classifyGpu('ANGLE (AMD, AMD Radeon RX 5600 XT Direct3D11 vs_5_0 ps_5_0, D3D11)').preset, 'high');
  assert.equal(classifyGpu('ANGLE (AMD, AMD Radeon(TM) Graphics Direct3D11)').preset, 'low');
  assert.equal(classifyGpu('ANGLE (NVIDIA, NVIDIA GeForce GTX 1050 Direct3D11)').preset, 'medium');
  assert.equal(classifyGpu('ANGLE (NVIDIA, NVIDIA GeForce RTX 4080 Direct3D11)').preset, 'ultra');
  assert.equal(classifyGpu('').preset, 'medium');
});

test('weak CPU / RAM / mobile / 4K cap the preset', () => {
  const rx = 'AMD Radeon RX 5600 XT';
  assert.equal(pickPreset({ gpu: rx, cores: 12, memory: 16 }).preset, 'high');
  assert.equal(pickPreset({ gpu: rx, cores: 2, memory: 8 }).preset, 'low');
  assert.equal(pickPreset({ gpu: rx, cores: 4, memory: 8 }).preset, 'medium');
  assert.equal(pickPreset({ gpu: rx, cores: 12, memory: 16, mobile: true }).preset, 'low');
  assert.equal(pickPreset({ gpu: rx, cores: 12, memory: 16, screenPixels: 3840 * 2160 }).preset, 'medium');
});

test('governor lowers resolution first, then the preset, and restores resolution when there is headroom', () => {
  const g = new AdaptiveQuality();
  let now = 0;
  let state = { presetIndex: 2, scale: 1, presetScale: 1 };
  const run = (ms, seconds) => {
    const actions = [];
    for (let t = 0; t < seconds * 1000; t += ms) {
      now += ms;
      const a = g.push(ms, now, state);
      if (a) {
        actions.push(a);
        if (a.type === 'scale' || a.type === 'scale-up') state = { ...state, scale: a.value };
        if (a.type === 'preset-down') state = { ...state, presetIndex: state.presetIndex - 1, scale: 1 };
      }
    }
    return actions;
  };
  assert.deepEqual(run(10, 20), [], 'a fast game is left alone');
  const slow = run(40, 60); // 25 fps
  assert.equal(slow[0].type, 'scale');
  assert.ok(slow.some((a) => a.type === 'preset-down'), 'eventually drops a preset');
  assert.ok(state.presetIndex < 2);
  const g2 = new AdaptiveQuality();
  g2.reset(0);
  const st = { presetIndex: 1, scale: 0.7, presetScale: 1 };
  let up = null;
  for (let t = 5000; t < 40000 && !up; t += 8) up = g2.push(8, t, st);
  assert.equal(up.type, 'scale-up');
  assert.equal(new AdaptiveQuality().push(900, 5000, { presetIndex: 0, scale: 1, presetScale: 1 }), null, 'hitches from hidden tabs are ignored');
});

test('post-processing: off on Low, one grade pass on Medium, bloom only on High and Ultra', async () => {
  const { QUALITY, postModeFor } = await import('../src/core/quality.js');
  assert.equal(postModeFor(QUALITY.low), 'off');
  assert.equal(postModeFor(QUALITY.medium), 'grade');
  assert.equal(postModeFor(QUALITY.high), 'full');
  assert.equal(postModeFor(QUALITY.ultra), 'full');
  assert.equal(QUALITY.low.bloom, 0);
  assert.equal(QUALITY.medium.bloom, 0);
  assert.equal(QUALITY.medium.vignette, 0);
  assert.ok(QUALITY.high.vignette <= 0.1 && QUALITY.ultra.vignette <= 0.1, 'vignette stays subtle');
  assert.equal(postModeFor(QUALITY.low, 'full'), 'full', '?post= override wins (debug only)');
});
