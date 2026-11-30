import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { updateTruckModel } from './TruckModel.js';

// Highway Haul box truck (approved v2 design + detail polish), loaded from a GLB and rigged to the
// same model interface the game already uses (see createTruckModel in TruckModel.js):
//
//   { root, body, wheels:[{pivot, spin, front}], tailMat, reverseMat, susp, setFirstPerson(), ... }
//
// Frame: origin on the ground at MID-WHEELBASE, +Z forward, +X to the vehicle's left. The GLB is authored
// with its origin 0.2 m off mid-wheelbase, so the rig shifts it; physics, wheelbase, track and wheel
// positions are therefore untouched.
//
// Performance: the GLB has ~170 primitives. Everything that never moves relative to the body is merged
// at load time into one mesh per material (and per category: main / detail / interior), which cuts the
// draw calls to roughly a third. The "detail" layer (the polish pass) is hidden on the Low preset.

export const TRUCK_GLB_URL = new URL('../assets/models/highway_haul_truck.glb', import.meta.url).href;

const DEG = Math.PI / 180;
const STEER_WHEEL_RATIO = 4.5; // steering-wheel angle per road-wheel angle
const SPEED_FULL_KMH = 140; // gauge face: 0..140 km/h over 270 deg
const RPM_FULL = 5000; //          0..5 (x1000) over 270 deg
const KEEP = new Set(['position', 'normal', 'uv']);
const _Y = new THREE.Vector3(0, 1, 0);
const _q = new THREE.Quaternion();

/** GLTFLoader may suffix names to keep them unique; the original glTF node name is kept in userData. */
const nameOf = (o) => (o.userData && o.userData.name) || o.name;

function index(root) {
  const map = new Map();
  root.traverse((o) => {
    const n = nameOf(o);
    if (n && !map.has(n)) map.set(n, o);
  });
  return map;
}

function hasAncestor(o, stopAt, test) {
  for (let p = o; p && p !== stopAt; p = p.parent) if (test(nameOf(p), p)) return true;
  return false;
}

export function rigTruck(sceneRoot, spec) {
  const nodes = index(sceneRoot);
  const need = (n) => {
    const o = nodes.get(n);
    if (!o) throw new Error(`truck GLB is missing node "${n}"`);
    return o;
  };
  const truck = nodes.get('HighwayHaul_Truck') || sceneRoot;
  truck.updateMatrixWorld(true);

  const wheelsGrp = need('Wheels');
  const steerFL = need('Steer_FL');
  const wheelRL = need('Wheel_RL');
  const zOffset = -(steerFL.position.z + wheelRL.position.z) / 2; // centre the wheelbase on z = 0
  const glbWheelR = steerFL.position.y;

  // ---- structure: root > body (sprung) > align > Chassis / Cab / CargoBox ;  root > wheelsAlign > Wheels
  const root = new THREE.Group();
  root.name = 'truck';
  root.rotation.order = 'YXZ';
  const body = new THREE.Group();
  body.name = 'body';
  const bodyAlign = new THREE.Group();
  bodyAlign.name = 'body-align';
  bodyAlign.position.z = zOffset;
  const wheelsAlign = new THREE.Group();
  wheelsAlign.name = 'wheels-align';
  wheelsAlign.position.z = zOffset;
  root.add(body, wheelsAlign);
  body.add(bodyAlign);
  // The GLB's top node is an identity transform, so a plain add() keeps every local transform
  // (attach() would preserve the *world* position and cancel the recentring offset above).
  const identity = new THREE.Matrix4();
  for (const n of ['Chassis', 'Cab', 'CargoBox', 'Wheels']) {
    const o = need(n);
    if (!o.parent.matrixWorld.equals(identity)) throw new Error(`truck GLB: parent of "${n}" is not an identity transform`);
  }
  for (const n of ['Chassis', 'Cab', 'CargoBox']) bodyAlign.add(need(n));
  wheelsAlign.add(wheelsGrp);
  root.updateMatrixWorld(true);

  // ---- brake / reverse lights: private material clones on the rear cluster only
  const tailMat = new THREE.MeshStandardMaterial();
  const reverseMat = new THREE.MeshStandardMaterial();
  let haveTail = false;
  let haveReverse = false;
  need('Lights_Rear').traverse((o) => {
    if (!o.isMesh) return;
    if (o.material.name === 'lamp_red') {
      if (!haveTail) {
        tailMat.copy(o.material);
        tailMat.emissive.set(0xff2020);
        haveTail = true;
      }
      o.material = tailMat;
    } else if (o.material.name === 'lamp_white') {
      if (!haveReverse) {
        reverseMat.copy(o.material);
        reverseMat.emissive.set(0xffffff);
        haveReverse = true;
      }
      o.material = reverseMat;
    }
  });
  if (!haveTail || !haveReverse) throw new Error('truck GLB rear lamps not found');
  tailMat.emissiveIntensity = 0.25;
  reverseMat.emissiveIntensity = 0;

  // ---- wheels: spin wrapper keeps each wheel node's own base rotation (right-hand wheels are turned 180 deg)
  const wheels = [];
  for (const [steerName, wheelName, front] of [
    ['Steer_FL', 'Wheel_FL', true],
    ['Steer_FR', 'Wheel_FR', true],
    [null, 'Wheel_RL', false],
    [null, 'Wheel_RR', false],
  ]) {
    const wheel = need(wheelName);
    const spin = new THREE.Group();
    spin.name = `spin-${wheelName}`;
    spin.position.copy(wheel.position);
    wheel.position.set(0, 0, 0);
    wheel.parent.add(spin);
    spin.add(wheel);
    wheels.push({ pivot: front ? need(steerName) : spin, spin, front });
  }

  // ---- animated cabin parts
  const steeringWheel = need('SteeringWheel');
  const needles = [
    { node: need('Needle_Speed'), value: 0, full: SPEED_FULL_KMH, key: 'speedKmh' },
    { node: need('Needle_RPM'), value: 0, full: RPM_FULL, key: 'rpm' },
  ];
  const steerBase = steeringWheel.quaternion.clone();

  // ---- merge everything static into one mesh per material and category
  const cluster = need('Cluster');
  const interior = need('Interior');
  const isAnimated = (n) => n === 'SteeringWheel' || n === 'Cluster';
  const detailGroup = new THREE.Group();
  detailGroup.name = 'truck-detail';
  const mainGroup = new THREE.Group();
  mainGroup.name = 'truck-main';
  const interiorGroup = new THREE.Group();
  interiorGroup.name = 'truck-interior';
  bodyAlign.add(mainGroup, detailGroup, interiorGroup);

  bodyAlign.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(bodyAlign.matrixWorld).invert();
  const buckets = { main: new Map(), detail: new Map(), interior: new Map() };
  const toRemove = [];
  bodyAlign.traverse((o) => {
    if (!o.isMesh || o.parent === undefined) return;
    if (hasAncestor(o, bodyAlign, isAnimated)) return;
    if (o.isSkinnedMesh) return;
    let cat = 'main';
    if (hasAncestor(o, bodyAlign, (n) => n.startsWith('DET_'))) cat = 'detail';
    else if (hasAncestor(o, bodyAlign, (n, p) => p === interior)) cat = 'interior';
    const g = o.geometry.clone();
    for (const k of Object.keys(g.attributes)) if (!KEEP.has(k)) g.deleteAttribute(k);
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    g.applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld));
    const mats = buckets[cat];
    if (!mats.has(o.material)) mats.set(o.material, []);
    mats.get(o.material).push(g);
    toRemove.push(o);
  });
  for (const o of toRemove) {
    o.geometry.dispose();
    o.parent.remove(o);
  }
  let mergedCount = 0;
  for (const [cat, group] of [['main', mainGroup], ['detail', detailGroup], ['interior', interiorGroup]]) {
    for (const [material, list] of buckets[cat]) {
      const merged = mergeGeometries(list, false);
      for (const g of list) g.dispose();
      const mesh = new THREE.Mesh(merged, material);
      mesh.name = `truck-${cat}-${material.name || 'mat'}`;
      mesh.castShadow = cat === 'main' && !material.transparent;
      mesh.receiveShadow = cat !== 'interior';
      group.add(mesh);
      mergedCount++;
    }
  }

  // ---- wheel detail nodes (lug nuts, calipers) live under the wheels: toggled with the detail layer
  const wheelDetail = [];
  wheelsAlign.traverse((o) => {
    if (nameOf(o).startsWith('DET_')) wheelDetail.push(o);
  });
  // shadows: tyres, rims and the big wheel parts cast; the small detail does not
  wheelsAlign.traverse((o) => {
    if (!o.isMesh) return;
    const isDet = hasAncestor(o, wheelsAlign, (n) => n.startsWith('DET_'));
    o.castShadow = !isDet && !o.material.transparent;
    o.receiveShadow = true;
  });

  // ---- materials: collected once for quality switching
  const mats = new Set();
  root.traverse((o) => {
    if (o.isMesh) mats.add(o.material);
  });
  const clearcoat = new Map();
  for (const m of mats) if (m.isMeshPhysicalMaterial) clearcoat.set(m, m.clearcoat);

  const cabBox = new THREE.Box3().setFromObject(root);
  const model = {
    glb: true,
    root,
    body,
    wheels,
    cabShell: bodyAlign,
    cabInterior: interiorGroup,
    tailMat,
    reverseMat,
    materials: mats,
    susp: { y: 0, v: 0, prevY: 0, prevVy: 0, ready: false },
    /** Driver's eye in truck-local metres (the chase camera uses this in cab view). */
    eye: { x: steeringWheel.position.x, y: 1.92, z: steeringWheel.position.z + zOffset - 0.56 },
    spinRatio: spec.wheelRadius / glbWheelR,
    firstPerson: false,
    drawGroups: { main: mainGroup, detail: detailGroup, interior: interiorGroup },
    stats: { mergedMeshes: mergedCount, size: cabBox.getSize(new THREE.Vector3()) },
    steeringWheel,
    steerBase,
    needles,
    setFirstPerson(on) {
      model.firstPerson = on;
    },
    /** Quality preset hook (see QUALITY in core/quality.js). */
    applyQuality(q) {
      const detail = q.truckDetail !== false;
      detailGroup.visible = detail;
      for (const o of wheelDetail) o.visible = detail;
      for (const [m, cc] of clearcoat) {
        const want = q.truckClearcoat === false ? 0 : cc;
        if (m.clearcoat !== want) {
          m.clearcoat = want;
          m.needsUpdate = true;
        }
      }
      const aniso = Math.max(1, q.anisotropy || 1);
      for (const m of mats) {
        for (const k of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap']) {
          const t = m[k];
          if (t && t.anisotropy !== aniso) {
            t.anisotropy = aniso;
            t.needsUpdate = true;
          }
        }
      }
    },
    dispose() {
      root.traverse((o) => {
        if (o.geometry) o.geometry.dispose();
      });
      for (const m of mats) {
        for (const k of Object.keys(m)) if (m[k] && m[k].isTexture) m[k].dispose();
        m.dispose();
      }
    },
  };
  return model;
}

/** Drive the model from physics state: suspension, steer, spin and lights (shared with the built-in truck),
 *  then what only the GLB has: correct wheel-spin ratio, steering wheel and gauge needles. */
export function updateTruck(model, state, dt = 1 / 60) {
  updateTruckModel(model, state, dt);
  if (!model.glb) return;
  const ang = state.wheelAngle * model.spinRatio;
  for (const w of model.wheels) {
    if (w.front || !state.rearLocked) w.spin.rotation.x = ang;
  }
  _q.setFromAxisAngle(_Y, state.steer * STEER_WHEEL_RATIO);
  model.steeringWheel.quaternion.copy(model.steerBase).multiply(_q);
  const k = Math.min(1, Math.max(dt, 1e-3) * 14);
  for (const n of model.needles) {
    const f = Math.min(1, Math.max(0, (state[n.key] || 0) / n.full));
    n.value += (f - n.value) * k;
    n.node.rotation.z = (135 - 270 * n.value) * DEG;
  }
}

/** Loads the GLB and returns a rigged model. Rejects on any failure so the caller can keep the built-in truck. */
export async function loadGlbTruck(spec, { url = TRUCK_GLB_URL, timeoutMs = 25000 } = {}) {
  const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
  const loader = new GLTFLoader();
  const load = loader.loadAsync(url);
  let timer;
  const timeout = new Promise((_, rej) => {
    timer = setTimeout(() => rej(new Error('truck GLB timed out')), timeoutMs);
  });
  try {
    const gltf = await Promise.race([load, timeout]);
    return rigTruck(gltf.scene, spec);
  } finally {
    clearTimeout(timer);
  }
}
