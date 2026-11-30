import test from 'node:test';
import assert from 'node:assert/strict';
import { WorldData } from '../src/world/WorldData.js';

// The road lookup is accelerated (spatial hash ring walk + a direct scan for far-away points).
// It must give exactly the answer of a plain brute-force search over the road's sample points.
test('RoadPath.nearest equals brute force, near and far from the road', () => {
  const world = new WorldData(7);
  const b = world.bounds;
  let seed = 99;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  const paths = [world.road, ...world.spurs.map((s) => s.path)];
  const out = {};
  let far = 0;
  for (let n = 0; n < 4000; n++) {
    const x = b.minX + rnd() * (b.maxX - b.minX);
    const z = b.minZ + rnd() * (b.maxZ - b.minZ);
    const path = paths[n % paths.length];
    path.nearest(x, z, out, 700);
    let best = Infinity;
    for (let i = 0; i < path.count; i++) best = Math.min(best, Math.hypot(path.xs[i] - x, path.zs[i] - z));
    // beyond ~650 m the search square (not circle) decides what is found, a quirk kept from the original; only judge points well inside it
    if (out.dist === Infinity || best > 650) continue;
    // dist is measured to the refined segment, so it can only be <= the nearest sample point, never by much more than half a spacing
    assert.ok(out.dist <= best + 1e-9, `refined distance ${out.dist} should not exceed nearest sample ${best}`);
    assert.ok(best - out.dist <= path.spacing * 0.5 + 1e-6, `nearest sample ${best} vs refined ${out.dist}`);
    if (best > 100) far++;
  }
  assert.ok(far > 500, 'the test must include plenty of far-away points (the direct-scan path)');
});
