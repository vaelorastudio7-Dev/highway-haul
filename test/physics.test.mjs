import test from 'node:test';
import assert from 'node:assert/strict';
import { VehiclePhysics, STARTER_TRUCK } from '../src/vehicle/VehiclePhysics.js';
import { WorldData, ROAD, ColliderGrid } from '../src/world/WorldData.js';
import { generateScatter } from '../src/world/scatter.js';
import { angleDiff, clamp } from '../src/util/math.js';

const DT = 1 / 120;

// A perfectly flat, grippy world for isolating the vehicle model.
function flatEnv() {
  return {
    surfaceHeight: () => 0,
    surfaceInfo: (x, z, out) => Object.assign(out, { type: 'road', grip: 1, roll: 1, d: 0, lateral: 0, s: 0 }),
    colliders: null,
  };
}

function makeTruck(env = flatEnv(), cargo = 0) {
  const t = new VehiclePhysics(STARTER_TRUCK, env);
  t.setCargoMass(cargo);
  t.reset(0, 0, 0);
  return t;
}

function run(truck, seconds, input) {
  const n = Math.round(seconds / DT);
  for (let i = 0; i < n; i++) truck.update(DT, typeof input === 'function' ? input(i * DT, truck.state) : input);
}

test('accelerates like a pickup: 0-100 km/h in a believable time', () => {
  const t = makeTruck();
  let time = 0;
  const kmh100 = 100 / 3.6;
  while (t.state.vf < kmh100 && time < 40) {
    t.update(DT, { throttle: 1 });
    time += DT;
  }
  console.log(`    0-100 km/h: ${time.toFixed(1)} s (empty)`);
  assert.ok(time > 6 && time < 16, `0-100 in ${time}`);
});

test('top speed is governed and stable', () => {
  const t = makeTruck();
  run(t, 60, { throttle: 1 });
  const kmh = t.state.speedKmh;
  console.log(`    top speed: ${kmh.toFixed(1)} km/h, gear ${t.state.gear}, rpm ${t.state.rpm.toFixed(0)}`);
  assert.ok(kmh > 105 && kmh < 125, `top speed ${kmh}`);
  assert.ok(t.state.rpm <= STARTER_TRUCK.maxRpm);
});

test('brakes stop the truck in a sensible distance; cargo lengthens it', () => {
  const stopDist = (cargo) => {
    const t = makeTruck(flatEnv(), cargo);
    t.state.vx = 0;
    t.state.vz = 25;
    t.state.vf = 25;
    let d = 0;
    let time = 0;
    while (t.state.vf > 0.05 && time < 20) {
      const z0 = t.state.z;
      t.update(DT, { brake: 1 });
      d += t.state.z - z0;
      time += DT;
    }
    return { d, time };
  };
  const empty = stopDist(0);
  const loaded = stopDist(1200);
  console.log(`    25 m/s -> 0: ${empty.d.toFixed(1)} m empty, ${loaded.d.toFixed(1)} m with 1200 kg`);
  assert.ok(empty.d > 25 && empty.d < 60, `empty stop ${empty.d}`);
  assert.ok(loaded.d >= empty.d, 'cargo should not shorten braking distance');
});

test('cargo makes the truck accelerate slower', () => {
  const timeTo = (cargo) => {
    const t = makeTruck(flatEnv(), cargo);
    let time = 0;
    while (t.state.vf < 20 && time < 60) {
      t.update(DT, { throttle: 1 });
      time += DT;
    }
    return time;
  };
  const a = timeTo(0);
  const b = timeTo(1200);
  console.log(`    0-72 km/h: ${a.toFixed(1)} s empty, ${b.toFixed(1)} s loaded`);
  assert.ok(b > a * 1.25);
});

test('S brakes while rolling forward, then reverses from standstill', () => {
  const t = makeTruck();
  run(t, 4, { throttle: 1 });
  assert.ok(t.state.vf > 8);
  let stopped = -1;
  for (let i = 0; i < 6 / DT && stopped < 0; i++) {
    t.update(DT, { brake: 1 });
    if (t.state.vf < 0.2) stopped = i * DT;
  }
  assert.ok(stopped > 0 && stopped < 4, 'should brake to a stop first, took ' + stopped);
  run(t, 4, { brake: 1 });
  assert.ok(t.state.vf < -4 && t.state.vf > -8, `reverse speed ${t.state.vf}`);
  assert.equal(t.state.gear, -1);
});

test('steering turns the truck the right way (A/left = positive heading)', () => {
  const t = makeTruck();
  run(t, 3, { throttle: 1 });
  const h0 = t.state.heading;
  run(t, 1.5, { throttle: 0.3, steer: 1 });
  assert.ok(angleDiff(h0, t.state.heading) > 0.15, 'turning left should increase heading');
  assert.ok(t.state.roll > 0, 'left turn should roll the body left-side-up');
  const t2 = makeTruck();
  run(t2, 3, { throttle: 1 });
  const h1 = t2.state.heading;
  run(t2, 1.5, { throttle: 0.3, steer: -1 });
  assert.ok(angleDiff(h1, t2.state.heading) < -0.15);
});

test('full steering at highway speed stays within the grip limit (no instant spin-out)', () => {
  const t = makeTruck();
  run(t, 15, { throttle: 1 });
  let maxSlip = 0;
  run(t, 3, (time, s) => {
    maxSlip = Math.max(maxSlip, s.slip);
    return { throttle: 0.2, steer: 1 };
  });
  console.log(`    max slip in full-lock turn at ${t.state.speedKmh.toFixed(0)} km/h: ${maxSlip.toFixed(2)}`);
  assert.ok(maxSlip < 0.6);
});

test('handbrake at speed induces a slide and sheds speed', () => {
  const t = makeTruck();
  run(t, 8, { throttle: 1 });
  const v0 = t.state.vf;
  let maxSlip = 0;
  run(t, 1.5, (time, s) => {
    maxSlip = Math.max(maxSlip, s.slip);
    return { handbrake: true, steer: 1 };
  });
  console.log(`    handbrake turn: slip ${maxSlip.toFixed(2)}, speed ${v0.toFixed(1)} -> ${t.state.vf.toFixed(1)} m/s`);
  assert.ok(maxSlip > 0.35, 'handbrake should break traction');
  assert.ok(t.state.vf < v0 - 3);
});

test('low-grip grass slows the truck far more than asphalt', () => {
  const grassEnv = flatEnv();
  grassEnv.surfaceInfo = (x, z, out) => Object.assign(out, { type: 'grass', grip: 0.62, roll: 4.5, d: 20, lateral: 0, s: 0 });
  const road = makeTruck();
  const grass = makeTruck(grassEnv);
  run(road, 20, { throttle: 1 });
  run(grass, 20, { throttle: 1 });
  assert.ok(grass.state.vf < road.state.vf);
});

test('a tree trunk stops the truck and reports the impact', () => {
  const env = flatEnv();
  env.colliders = new ColliderGrid(16);
  env.colliders.add(0, 40, 0.5);
  const t = makeTruck(env);
  let impact = 0;
  t.onImpact = (v) => (impact = Math.max(impact, v));
  run(t, 6, { throttle: 1 });
  console.log(`    crash: impact ${impact.toFixed(1)} m/s, final z ${t.state.z.toFixed(2)}`);
  assert.ok(impact > 3, `impact ${impact}`);
  assert.ok(t.state.z < 40 - 0.5, 'truck must not pass through the trunk');
});

test('autopilot completes a full lap of the real road without leaving it', () => {
  const world = new WorldData(7);
  generateScatter(world, { seed: 11 });
  const t = new VehiclePhysics(STARTER_TRUCK, world);
  const pose = world.startPose(30);
  t.reset(pose.x, pose.z, pose.heading);
  t.setCargoMass(600);
  let impacts = 0;
  t.onImpact = () => impacts++;

  const road = world.road;
  const look = {};
  const info = {};
  let travelled = 0;
  let lastS = road.nearest(t.state.x, t.state.z, info).s;
  let maxOff = 0;
  let steps = 0;
  const maxSteps = Math.round(400 / DT);
  const targetSpeed = 22;
  while (travelled < road.length && steps < maxSteps) {
    road.nearest(t.state.x, t.state.z, info);
    // pure pursuit towards a point 22 m ahead in the right lane
    road.pointAt(info.s + 14 + t.state.vf * 0.5, look);
    const tx = look.x + -look.tz * (ROAD.halfWidth / 2);
    const tz = look.z + look.tx * (ROAD.halfWidth / 2);
    const want = Math.atan2(tx - t.state.x, tz - t.state.z);
    const err = angleDiff(t.state.heading, want);
    const steer = clamp(err * 2.2, -1, 1);
    const throttle = t.state.vf < targetSpeed ? 1 : 0;
    const brake = t.state.vf > targetSpeed + 3 ? 0.4 : 0;
    t.update(DT, { throttle, brake, steer });
    let ds = info.s - lastS;
    if (ds < -road.length / 2) ds += road.length;
    if (ds > road.length / 2) ds -= road.length;
    travelled += ds;
    lastS = info.s;
    maxOff = Math.max(maxOff, Math.abs(info.lateral));
    steps++;
  }
  const lapTime = steps * DT;
  console.log(`    lap: ${travelled.toFixed(0)} m in ${lapTime.toFixed(0)} s (avg ${(travelled / lapTime * 3.6).toFixed(0)} km/h), max lateral offset ${maxOff.toFixed(2)} m, impacts ${impacts}`);
  assert.ok(travelled >= road.length, 'did not complete the lap');
  assert.ok(maxOff < ROAD.halfWidth + 0.5, `drifted ${maxOff} m from centre line`);
  assert.equal(impacts, 0);
});

test('pitch follows the slope of the road', () => {
  const world = new WorldData(7);
  const t = new VehiclePhysics(STARTER_TRUCK, world);
  // find the steepest spot and park there facing uphill
  const road = world.road;
  let best = 0;
  let bestGrade = 0;
  for (let i = 0; i < road.count; i++) {
    const j = (i + 1) % road.count;
    const g = (road.ys[j] - road.ys[i]) / road.spacing;
    if (Math.abs(g) > Math.abs(bestGrade)) {
      bestGrade = g;
      best = i;
    }
  }
  t.reset(road.xs[best], road.zs[best], Math.atan2(road.tx[best], road.tz[best]));
  const expected = Math.atan(bestGrade);
  assert.ok(Math.abs(t.state.pitch - expected) < 0.03, `pitch ${t.state.pitch} vs ${expected}`);
  assert.ok(Number.isFinite(t.state.y));
});
