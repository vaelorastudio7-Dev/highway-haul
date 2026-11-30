// Loads the real GLB with the real GLTFLoader (images are stubbed: no GPU / DOM in Node) and checks the rig.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';

// --- minimal browser shims so GLTFLoader can "decode" embedded textures in Node
globalThis.self = globalThis;
globalThis.document = {
  createElementNS: () => {
    const l = {};
    const img = {
      addEventListener: (t, f) => (l[t] = f),
      removeEventListener() {},
      set src(_v) {
        setTimeout(() => l.load && l.load({}), 0);
      },
      width: 4,
      height: 4,
    };
    return img;
  },
};

const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
const { rigTruck, updateTruck, loadGlbTruck } = await import('../src/vehicle/GlbTruck.js');
const { STARTER_TRUCK } = await import('../src/vehicle/VehiclePhysics.js');

const glbUrl = new URL('../src/assets/models/highway_haul_truck.glb', import.meta.url);
const buf = readFileSync(glbUrl);
const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
const gltf = await new GLTFLoader().parseAsync(ab, '');
const originalMeshCount = (() => {
  let n = 0;
  gltf.scene.traverse((o) => o.isMesh && n++);
  return n;
})();
const model = rigTruck(gltf.scene, STARTER_TRUCK);

const baseState = (o = {}) => ({
  x: 0, y: 0, z: 0, heading: 0, pitch: 0, roll: 0, steer: 0, wheelAngle: 0, brake: 0, handbrake: false,
  gear: 1, rearLocked: false, speedKmh: 0, rpm: 850, ...o,
});
const worldPos = (o) => o.getWorldPosition(new THREE.Vector3());

test('rig exposes the model interface the game uses', () => {
  assert.equal(model.wheels.length, 4);
  assert.deepEqual(model.wheels.map((w) => w.front), [true, true, false, false]);
  for (const k of ['root', 'body', 'tailMat', 'reverseMat', 'susp', 'setFirstPerson', 'applyQuality']) assert.ok(model[k], k);
  assert.equal(model.root.rotation.order, 'YXZ');
});

test('wheelbase is centred on the origin and matches the physics spec; tyres touch the ground', () => {
  updateTruck(model, baseState());
  model.root.updateMatrixWorld(true);
  const [fl, fr, rl, rr] = model.wheels.map((w) => worldPos(w.spin));
  assert.ok(Math.abs(fl.z - STARTER_TRUCK.wheelBase / 2) < 0.01, `front axle z ${fl.z}`);
  assert.ok(Math.abs(rl.z + STARTER_TRUCK.wheelBase / 2) < 0.01, `rear axle z ${rl.z}`);
  assert.ok(Math.abs(fl.x - 0.8) < 0.01 && Math.abs(fr.x + 0.8) < 0.01 && Math.abs(rl.x - 0.8) < 0.01 && Math.abs(rr.x + 0.8) < 0.01);
  assert.ok(Math.abs(fl.y - 0.385) < 0.002, 'wheel centre height = GLB wheel radius (tyre bottom on the ground)');
});

test('truck dimensions are the approved design (no scaling)', () => {
  const box = new THREE.Box3().setFromObject(model.root);
  const size = box.getSize(new THREE.Vector3());
  // approved design spans z -3.50..+2.56 in the GLB; recentred on mid-wheelbase that is -3.70..+2.36
  assert.ok(Math.abs(box.min.z + 3.7) < 0.08 && Math.abs(box.max.z - 2.36) < 0.08, `z extent ${box.min.z}..${box.max.z}`);
  assert.ok(Math.abs(box.min.y) < 0.01, `lowest point sits on the ground: ${box.min.y}`);
  assert.ok(size.z > 5.8 && size.z < 6.4, `length ${size.z}`);
  assert.ok(size.y > 2.9 && size.y < 3.2, `height ${size.y}`);
  assert.ok(size.x > 2.0 && size.x < 3.0, `width incl. mirrors ${size.x}`);
});

test('right-hand wheels keep their 180 deg orientation while spinning the same way as the left', () => {
  const theta = 1.0;
  updateTruck(model, baseState({ wheelAngle: theta }));
  model.root.updateMatrixWorld(true);
  const ratio = model.spinRatio;
  const axes = model.wheels.map((w) => {
    const wheelNode = w.spin.children[0];
    const q = wheelNode.getWorldQuaternion(new THREE.Quaternion());
    return { x: new THREE.Vector3(1, 0, 0).applyQuaternion(q), y: new THREE.Vector3(0, 1, 0).applyQuaternion(q) };
  });
  // wheel-local +X is the outboard side: +X on the left wheels, -X on the right wheels
  assert.ok(axes[0].x.x > 0.99 && axes[2].x.x > 0.99, 'left wheels face +X');
  assert.ok(axes[1].x.x < -0.99 && axes[3].x.x < -0.99, 'right wheels face -X');
  // forward roll: top of the wheel moves towards +Z, identical on both sides
  for (const a of axes) {
    assert.ok(Math.abs(a.y.z - Math.sin(theta * ratio)) < 1e-6, `y.z ${a.y.z}`);
    assert.ok(Math.abs(a.y.y - Math.cos(theta * ratio)) < 1e-6);
  }
  // the visual spin keeps pace with the physics wheel radius (0.4 m vs the model's 0.385 m)
  assert.ok(Math.abs(ratio - 0.4 / 0.385) < 1e-6);
});

test('front wheels steer, rear wheels do not; locked rear wheels stop spinning', () => {
  updateTruck(model, baseState({ steer: 0.3, wheelAngle: 2 }));
  assert.ok(Math.abs(model.wheels[0].pivot.rotation.y - 0.3) < 1e-9);
  assert.ok(Math.abs(model.wheels[1].pivot.rotation.y - 0.3) < 1e-9);
  assert.equal(model.wheels[2].pivot.rotation.y, 0);
  const rearBefore = model.wheels[2].spin.rotation.x;
  updateTruck(model, baseState({ steer: 0, wheelAngle: 5, rearLocked: true }));
  assert.equal(model.wheels[2].spin.rotation.x, rearBefore, 'locked rear wheel keeps its angle');
  assert.notEqual(model.wheels[0].spin.rotation.x, rearBefore, 'front wheel still spins');
});

test('brake and reverse lights drive the cloned rear-lamp materials only', () => {
  updateTruck(model, baseState());
  assert.equal(model.tailMat.emissiveIntensity, 0.25);
  assert.equal(model.reverseMat.emissiveIntensity, 0);
  updateTruck(model, baseState({ brake: 1, gear: -1 }));
  assert.equal(model.tailMat.emissiveIntensity, 2.2);
  assert.equal(model.reverseMat.emissiveIntensity, 1.6);
  const shared = [];
  model.root.traverse((o) => o.isMesh && o.material !== model.tailMat && o.material.name === 'lamp_red' && shared.push(o));
  assert.ok(shared.length > 0, 'other red parts (bumper reflectors) keep the original material');
});

test('gauge needles and steering wheel follow the vehicle state', () => {
  for (let i = 0; i < 60; i++) updateTruck(model, baseState({ speedKmh: 70, rpm: 2500, steer: 0.2 }), 1 / 60);
  const [speed, rpm] = model.needles;
  assert.ok(Math.abs(speed.node.rotation.z) < 0.01, `70 km/h is mid-scale: ${speed.node.rotation.z}`);
  assert.ok(Math.abs(rpm.node.rotation.z) < 0.01, 'RPM 2500 is mid-scale');
  for (let i = 0; i < 60; i++) updateTruck(model, baseState({ speedKmh: 0, rpm: 0 }), 1 / 60);
  assert.ok(Math.abs(speed.node.rotation.z - (135 * Math.PI) / 180) < 0.02, 'needle rests at the zero mark');
  for (let i = 0; i < 90; i++) updateTruck(model, baseState({ speedKmh: 200, rpm: 9000 }), 1 / 60);
  assert.ok(Math.abs(speed.node.rotation.z + (135 * Math.PI) / 180) < 0.02, 'needle clamps at full scale');
  updateTruck(model, baseState({ steer: 0.4 }));
  assert.ok(model.steeringWheel.quaternion.angleTo(model.steerBase) > 1.5, 'steering wheel turned');
  updateTruck(model, baseState({ steer: 0 }));
  assert.ok(model.steeringWheel.quaternion.angleTo(model.steerBase) < 1e-6, 'steering wheel back to centre');
});

test('static parts are merged: far fewer meshes than the GLB primitives', () => {
  let n = 0;
  model.root.traverse((o) => o.isMesh && n++);
  assert.ok(originalMeshCount > 150, `source primitives ${originalMeshCount}`);
  assert.ok(n < originalMeshCount * 0.6, `draw calls ${n} vs ${originalMeshCount}`);
  console.log(`  draw calls: ${originalMeshCount} GLB primitives -> ${n} meshes (${model.stats.mergedMeshes} merged static)`);
});

test('Low preset hides the polish layer, other presets show it; textures follow anisotropy', () => {
  const detailCount = () => {
    let n = 0;
    model.root.traverse((o) => o.isMesh && o.visible && n++);
    return n;
  };
  model.applyQuality({ truckDetail: true, anisotropy: 8 });
  const high = (() => {
    let n = 0;
    model.root.traverse((o) => {
      let v = o.isMesh;
      for (let p = o; p && v; p = p.parent) if (!p.visible) v = false;
      if (v) n++;
    });
    return n;
  })();
  model.applyQuality({ truckDetail: false, truckClearcoat: false, anisotropy: 1 });
  const low = (() => {
    let n = 0;
    model.root.traverse((o) => {
      let v = o.isMesh;
      for (let p = o; p && v; p = p.parent) if (!p.visible) v = false;
      if (v) n++;
    });
    return n;
  })();
  assert.ok(low < high * 0.8, `visible meshes low ${low} vs high ${high}`);
  assert.equal(model.drawGroups.detail.visible, false);
  for (const m of model.materials) if (m.isMeshPhysicalMaterial) assert.equal(m.clearcoat, 0);
  model.applyQuality({ truckDetail: true, anisotropy: 8 });
  assert.equal(model.drawGroups.detail.visible, true);
  console.log(`  visible meshes: high ${high}, low ${low}`);
  void detailCount;
});

test('only the big parts cast shadows; glass and interior never do', () => {
  let casters = 0;
  model.root.traverse((o) => {
    if (!o.isMesh) return;
    if (o.castShadow) {
      casters++;
      assert.ok(!o.material.transparent, 'transparent mesh casts');
      assert.ok(!o.name.includes('detail') && !o.name.includes('interior'));
    }
  });
  assert.ok(casters > 5 && casters < 60, `shadow casters ${casters}`);
});

test('suspension + pose still come from physics state', () => {
  updateTruck(model, baseState({ x: 12, y: 3, z: -7, heading: 1, pitch: 0.05, roll: 0.02 }));
  assert.deepEqual(model.root.position.toArray(), [12, 3, -7]);
  assert.equal(model.root.rotation.y, 1);
});

test('loadGlbTruck rejects cleanly when the file is missing (game falls back to the built-in truck)', async () => {
  await assert.rejects(loadGlbTruck(STARTER_TRUCK, { url: 'file:///nonexistent/truck.glb', timeoutMs: 3000 }));
});
