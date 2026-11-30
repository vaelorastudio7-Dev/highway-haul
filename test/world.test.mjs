import test from 'node:test';
import assert from 'node:assert/strict';
import { WorldData, ROAD } from '../src/world/WorldData.js';
import { generateScatter } from '../src/world/scatter.js';

const world = new WorldData(7);
const road = world.road;

test('road is a closed loop of sensible length', () => {
  assert.ok(road.length > 2000 && road.length < 5000, `length ${road.length}`);
  const dx = road.xs[road.count - 1] - road.xs[0];
  const dz = road.zs[road.count - 1] - road.zs[0];
  assert.ok(Math.hypot(dx, dz) < road.spacing * 1.5, 'last sample should be one step from the first');
});

test('nearest() finds the road and reports the correct side', () => {
  const i = 100;
  const hit = road.nearest(road.xs[i], road.zs[i]);
  assert.ok(hit.dist < 0.01, `dist ${hit.dist}`);
  const leftX = road.xs[i] + road.tz[i] * 3;
  const leftZ = road.zs[i] - road.tx[i] * 3;
  const left = road.nearest(leftX, leftZ);
  assert.ok(Math.abs(left.dist - 3) < 0.05);
  assert.ok(Math.abs(left.lateral - 3) < 0.05, `lateral ${left.lateral}`);
  const right = road.nearest(road.xs[i] - road.tz[i] * 3, road.zs[i] + road.tx[i] * 3);
  assert.ok(Math.abs(right.lateral + 3) < 0.05);
  const far = road.nearest(road.xs[i] + 300, road.zs[i] + 300);
  assert.ok(far.dist > 50 && Number.isFinite(far.dist));
});

test('curves are drivable: minimum radius and maximum grade', () => {
  let minR = Infinity;
  const n = road.count;
  for (let i = 0; i < n; i++) {
    const a = (i + n - 4) % n;
    const b = (i + 4) % n;
    const dth = Math.abs(Math.atan2(road.tx[a] * road.tz[b] - road.tz[a] * road.tx[b], road.tx[a] * road.tx[b] + road.tz[a] * road.tz[b]));
    const arc = 8 * road.spacing;
    if (dth > 1e-6) minR = Math.min(minR, arc / dth);
  }
  assert.ok(minR > 70, `min curve radius ${minR.toFixed(1)} m`);
  let maxGrade = 0;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    maxGrade = Math.max(maxGrade, Math.abs(road.ys[j] - road.ys[i]) / road.spacing);
  }
  assert.ok(maxGrade < 0.09, `max grade ${(maxGrade * 100).toFixed(1)} %`);
  console.log(`    road length ${road.length.toFixed(0)} m, min radius ${minR.toFixed(0)} m, max grade ${(maxGrade * 100).toFixed(1)} %`);
});

test('terrain meets the road and varies smoothly across it', () => {
  const i = 300;
  const roadY = road.ys[i];
  const tmp = {};
  world.sampleTerrain(road.xs[i], road.zs[i], tmp);
  assert.ok(Math.abs(tmp.h - (roadY - ROAD.drop)) < 1e-6);
  assert.ok(Math.abs(world.surfaceHeight(road.xs[i], road.zs[i]) - (roadY + ROAD.lift)) < 1e-6);
  // walk 150 m away from the road, check no cliffs between 1 m samples
  let prev = world.surfaceHeight(road.xs[i], road.zs[i]);
  let maxStep = 0;
  for (let d = 1; d <= 150; d++) {
    const h = world.surfaceHeight(road.xs[i] + road.tz[i] * d, road.zs[i] - road.tx[i] * d);
    maxStep = Math.max(maxStep, Math.abs(h - prev));
    prev = h;
  }
  assert.ok(maxStep < 0.7, `max 1 m height step ${maxStep.toFixed(2)}`);
});

test('surface types follow the road profile', () => {
  const i = 50;
  const info = {};
  world.surfaceInfo(road.xs[i], road.zs[i], info);
  assert.equal(info.type, 'road');
  world.surfaceInfo(road.xs[i] + road.tz[i] * 6, road.zs[i] - road.tx[i] * 6, info);
  assert.equal(info.type, 'walk');
  world.surfaceInfo(road.xs[i] + road.tz[i] * 14, road.zs[i] - road.tx[i] * 14, info);
  assert.equal(info.type, 'grass');
});

test('scatter produces a forest with an open verge and solid trunks', () => {
  const t0 = performance.now();
  const sc = generateScatter(world, { seed: 11 });
  const ms = performance.now() - t0;
  console.log(`    scatter: ${sc.trees.length} trees, ${sc.bushes.length} bushes, ${sc.rocks.length} rocks, ${sc.posts.length} posts, ${world.colliders.count} colliders in ${ms.toFixed(0)} ms`);
  assert.ok(sc.trees.length > 3000, `trees ${sc.trees.length}`);
  assert.ok(sc.bushes.length > 300);
  assert.ok(sc.rocks.length > 50);
  const tmp = {};
  const clear = ROAD.halfWidth + ROAD.walk + 3.4;
  for (const t of sc.trees) {
    world.road.nearest(t.x, t.z, tmp);
    assert.ok(tmp.dist >= clear, `tree at ${tmp.dist} m from road`);
  }
  assert.ok(world.colliders.count > 200);
  // determinism
  const world2 = new WorldData(7);
  const sc2 = generateScatter(world2, { seed: 11 });
  assert.equal(sc2.trees.length, sc.trees.length);
});
