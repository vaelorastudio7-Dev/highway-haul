import test from 'node:test';
import assert from 'node:assert/strict';
import { WorldData, ROAD } from '../src/world/WorldData.js';
import { generateScatter } from '../src/world/scatter.js';
import { Navigation } from '../src/world/Navigation.js';
import { VehiclePhysics, STARTER_TRUCK } from '../src/vehicle/VehiclePhysics.js';
import { BUILDING_TYPES } from '../src/world/Sites.js';

const world = new WorldData(7);
const nav = new Navigation(world);
const scatter = generateScatter(world, { seed: 11 });

test('four spur roads branch off the main loop at real junctions', () => {
  assert.equal(world.spurs.length, 4);
  assert.equal(world.junctions.length, 4);
  const tmp = {};
  for (const sp of world.spurs) {
    const p = sp.path;
    // spur starts flush with the main road's asphalt edge
    world.road.nearest(p.xs[0], p.zs[0], tmp);
    assert.ok(Math.abs(tmp.dist - (ROAD.halfWidth - 0.05)) < 0.2, `${sp.id} start ${tmp.dist}`);
    assert.ok(Math.abs(p.ys[0] - tmp.y) < 0.05, 'spur meets main road level');
    // leaves the main road at right angles
    assert.ok(Math.abs(p.tx[0] * tmp.tx + p.tz[0] * tmp.tz) < 0.2, `${sp.id} junction is not square`);
    let maxGrade = 0;
    for (let i = 1; i < p.count; i++) maxGrade = Math.max(maxGrade, Math.abs(p.ys[i] - p.ys[i - 1]) / p.spacing);
    assert.ok(maxGrade < 0.08, `${sp.id} grade ${maxGrade}`);
    assert.ok(p.length > 80 && p.length < 400, `${sp.id} length ${p.length}`);
  }
});

test('terrain and physics see the spur roads', () => {
  const info = {};
  for (const sp of world.spurs) {
    const i = Math.floor(sp.path.count / 2);
    world.surfaceInfo(sp.path.xs[i], sp.path.zs[i], info);
    assert.equal(info.type, 'road', `${sp.id} centre line is road`);
    assert.ok(Math.abs(world.surfaceHeight(sp.path.xs[i], sp.path.zs[i]) - (sp.path.ys[i] + ROAD.lift)) < 1e-6);
    // the site yard is gravel and flat
    world.surfaceInfo(sp.site.x + sp.site.tz * 8, sp.site.z - sp.site.tx * 8, info);
    assert.ok(info.type === 'gravel' || info.type === 'grass', info.type);
    const h = world.terrainHeight(sp.site.x + 15, sp.site.z + 15);
    assert.ok(Math.abs(h - (sp.site.y - 0.05)) < 0.6 || sp.site.kind === 'town', `${sp.id} pad flat: ${h} vs ${sp.site.y}`);
  }
});

test('no trees, rocks or buildings sit on any road', () => {
  const tmp = {};
  const clear = ROAD.halfWidth + ROAD.walk + 3.4;
  for (const t of scatter.trees) {
    world.nearestRoad(t.x, t.z, tmp);
    assert.ok(tmp.dist >= clear, `tree ${tmp.dist.toFixed(1)} m from a road`);
  }
  assert.ok(world.buildings.length > 25, `buildings ${world.buildings.length}`);
  for (const b of world.buildings) {
    assert.ok(BUILDING_TYPES.includes(b.type));
    // distance from every corner / edge midpoint of the rotated footprint to the nearest road
    const ax = Math.cos(b.rot);
    const az = -Math.sin(b.rot);
    const bx = Math.sin(b.rot);
    const bz = Math.cos(b.rot);
    let minD = Infinity;
    for (const [u, v] of [[-1, -1], [1, -1], [-1, 1], [1, 1], [0, -1], [0, 1], [-1, 0], [1, 0]]) {
      const px = b.x + ax * u * b.sx + bx * v * b.sz;
      const pz = b.z + az * u * b.sx + bz * v * b.sz;
      world.nearestRoad(px, pz, tmp, 300);
      minD = Math.min(minD, tmp.dist);
    }
    assert.ok(minD > ROAD.halfWidth + ROAD.walk - 0.5, `${b.type} at ${world.sites.find((s) => s.id === b.site).id}: ${minD.toFixed(1)} m from a road`);
  }
});

test('routes join the real roads', () => {
  for (const site of world.sites) {
    const start = world.startPose(30);
    const r = nav.routeTo(start.x, start.z, start.heading, site.id);
    assert.ok(r.valid && r.count > 20, site.id);
    assert.ok(Math.hypot(r.pts[0] - start.x, r.pts[1] - start.z) < 8, 'starts at the player');
    const last = r.count - 1;
    assert.ok(Math.hypot(r.pts[last * 2] - site.x, r.pts[last * 2 + 1] - site.z) < 1, 'ends at the site');
    let maxGap = 0;
    for (let i = 1; i < r.count; i++) maxGap = Math.max(maxGap, Math.hypot(r.pts[i * 2] - r.pts[i * 2 - 2], r.pts[i * 2 + 1] - r.pts[i * 2 - 1]));
    assert.ok(maxGap < 6.5, `${site.id} gap ${maxGap}`);
    assert.ok(r.length < world.road.length * 0.6 + 400, `${site.id} route length ${r.length}`);
    assert.equal(r.instruction.kind, 'turn');
  }
  // from a spur: head back to the highway first
  const sp = world.spurs[0];
  const mid = Math.floor(sp.path.count / 2);
  const r = nav.routeTo(sp.path.xs[mid], sp.path.zs[mid], 0, world.sites[1].id);
  assert.equal(r.instruction.kind, 'return');
  // already on the destination spur
  const r2 = nav.routeTo(sp.path.xs[mid], sp.path.zs[mid], 0, sp.id);
  assert.equal(r2.instruction.kind, 'arrive');
});

test('the truck can drive the route through a junction to a site (real physics)', () => {
  const site = world.sites.find((s) => s.id === 'warehouse');
  const v = new VehiclePhysics(STARTER_TRUCK, world);
  const p = world.startPose(30);
  v.reset(p.x, p.z, p.heading);
  let impacts = 0;
  v.onImpact = () => impacts++;
  const dt = 1 / 120;
  let t = 0;
  let arrived = false;
  let routeAge = 99;
  let route = null;
  const jct = world.junctions.find((j) => j.id === site.id);
  let pts = null;
  let n = 0;
  while (t < 240 && !arrived) {
    const s = v.state;
    if ((routeAge += dt) > 0.5) {
      const r = nav.routeTo(s.x, s.z, s.heading, site.id);
      pts = Float32Array.from(r.pts.subarray(0, r.count * 2));
      n = r.count;
      routeAge = 0;
    }
    // pure pursuit on the route polyline: pick the first point >= 16 m ahead of the nearest
    let ni = 0;
    let nd = Infinity;
    for (let i = 0; i < n; i++) {
      const d = Math.hypot(pts[i * 2] - s.x, pts[i * 2 + 1] - s.z);
      if (d < nd) {
        nd = d;
        ni = i;
      }
    }
    let ti = ni;
    while (ti < n - 1 && Math.hypot(pts[ti * 2] - s.x, pts[ti * 2 + 1] - s.z) < 16) ti++;
    const want = Math.atan2(pts[ti * 2] - s.x, pts[ti * 2 + 1] - s.z);
    let e = want - s.heading;
    while (e > Math.PI) e -= 2 * Math.PI;
    while (e < -Math.PI) e += 2 * Math.PI;
    const dj = Math.hypot(jct.x - s.x, jct.z - s.z);
    const target = dj < 55 ? 5 : Math.hypot(site.x - s.x, site.z - s.z) < 40 ? 4 : 15;
    v.update(dt, { throttle: s.vf < target ? 1 : 0, brake: s.vf > target + 2 ? 1 : 0, steer: Math.max(-1, Math.min(1, e * 2.2)), handbrake: false });
    t += dt;
    if (Math.hypot(site.x - s.x, site.z - s.z) < 15) arrived = true;
  }
  assert.ok(arrived, `did not arrive within 240 s (at ${v.state.x.toFixed(0)}, ${v.state.z.toFixed(0)} surface ${v.state.surface})`);
  assert.equal(impacts, 0, 'no collisions on the way');
  console.log(`    drove to ${site.name} in ${t.toFixed(0)} s`);
});
