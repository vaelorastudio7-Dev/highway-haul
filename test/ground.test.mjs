import test from 'node:test';
import assert from 'node:assert/strict';
import { splatWeights, normalizeChannel, photoToDetail, makeDetailPack } from '../src/world/GroundSurface.js';
import { QUALITY, QUALITY_ORDER } from '../src/core/quality.js';

test('splat weights always sum to 1 and never go negative', () => {
  const cases = [{}, { soil: 0.3 }, { soil: 1, rock: 1, gravel: 1 }, { soil: 2, rock: -1, gravel: 0.5 }, { rock: 0.4, gravel: 0.4 }];
  for (const c of cases) {
    const w = splatWeights(c);
    assert.ok(Math.abs(w[0] + w[1] + w[2] + w[3] - 1) < 1e-9, JSON.stringify(c));
    for (const v of w) assert.ok(v >= 0 && v <= 1);
  }
  assert.deepEqual(splatWeights({}), [1, 0, 0, 0], 'plain meadow is all grass');
  assert.ok(splatWeights({ rock: 0.9 })[2] > 0.85, 'steep rock is mostly rock');
});

test('detail channels are normalised to mean 0.5 inside 0..1', () => {
  const v = new Float32Array(4096).map((_, i) => Math.sin(i * 0.37) * 3 + 10);
  normalizeChannel(v, 0.16);
  let mean = 0;
  for (const x of v) {
    assert.ok(x >= 0 && x <= 1);
    mean += x;
  }
  assert.ok(Math.abs(mean / v.length - 0.5) < 0.02);
});

test('a photo becomes a greyscale detail map with its large-scale lighting removed', () => {
  const size = 128; // big enough that the blur window is a small fraction of the lighting wavelength
  const rgba = new Uint8ClampedArray(size * size * 4);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const o = (y * size + x) * 4;
      const v = 128 + 70 * Math.sin((x / size) * Math.PI * 2) + ((x * 7 + y * 13) % 9) * 4; // tileable lighting gradient + grain
      rgba[o] = rgba[o + 1] = rgba[o + 2] = v;
      rgba[o + 3] = 255;
    }
  const d = photoToDetail(rgba, size);
  const colMean = (x0, x1) => {
    let sum = 0;
    let n = 0;
    for (let i = 0; i < d.length; i++) {
      const x = i % size;
      if (x >= x0 && x < x1) {
        sum += d[i];
        n++;
      }
    }
    return sum / n;
  };
  assert.ok(Math.abs(colMean(16, 48) - colMean(80, 112)) < 0.06, 'the bright and dark halves end up the same brightness');
});

test('procedural detail pack: 4 distinct channels, mean ~0.5, deterministic', () => {
  const a = makeDetailPack(64, 5).image.data;
  const b = makeDetailPack(64, 5).image.data;
  assert.deepEqual(Array.from(a.slice(0, 256)), Array.from(b.slice(0, 256)));
  for (let c = 0; c < 4; c++) {
    let mean = 0;
    for (let i = c; i < a.length; i += 4) mean += a[i];
    mean /= (a.length / 4) * 255;
    assert.ok(Math.abs(mean - 0.5) < 0.06, `channel ${c} mean ${mean}`);
  }
  let same = 0;
  for (let i = 0; i < a.length; i += 4) if (a[i] === a[i + 1] && a[i + 1] === a[i + 2]) same++;
  assert.ok(same < a.length / 4 / 3, 'channels are not copies of each other');
});

test('presets scale terrain detail and road materials monotonically', () => {
  let prev = { terrainDetail: 0, detailTex: 0, roadPBR: 0 };
  for (const k of QUALITY_ORDER) {
    const q = QUALITY[k];
    assert.ok(q.terrainDetail >= prev.terrainDetail && q.detailTex >= prev.detailTex && q.roadPBR >= prev.roadPBR, k);
    prev = q;
  }
  assert.equal(QUALITY.low.roadPBR, 0, 'Low keeps cheap Lambert roads');
  assert.equal(QUALITY.low.terrainDetail, 1, 'Low uses one detail fetch');
});
