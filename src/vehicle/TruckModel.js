import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

// Original compact cab-over flatbed truck, built from optimised procedural geometry
// (no external assets). All static parts are merged per material, so the whole truck is about
// twenty draw calls (wheels are separate so they can spin and steer).
//
// Local frame: origin on the ground at mid-wheelbase, +Z forward, +X to the vehicle's left.
// Overall size ~ 2.1 m wide, 6.4 m long, 2.4 m tall (cab roof).

const RED = 0xc4402f; // signature red
const RED_DARK = 0x8f2d21;
const WOOD = 0xb08a5e;

// ------------------------------------------------------------------ geometry batching

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _p = new THREE.Vector3();
const _one = new THREE.Vector3(1, 1, 1);
const KEEP = new Set(['position', 'normal', 'uv']);

class Batch {
  constructor() {
    this.lists = new Map();
  }

  add(geo, key, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) {
    const g = geo.index ? geo.toNonIndexed() : geo.clone();
    geo.dispose();
    for (const name of Object.keys(g.attributes)) if (!KEEP.has(name)) g.deleteAttribute(name);
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array((g.attributes.position.count) * 2), 2));
    g.clearGroups();
    _e.set(rx, ry, rz);
    _q.setFromEuler(_e);
    _m.compose(_p.set(x, y, z), _q, _one);
    g.applyMatrix4(_m);
    let list = this.lists.get(key);
    if (!list) this.lists.set(key, (list = []));
    list.push(g);
  }

  box(w, h, d, key, x, y, z, rx, ry, rz) {
    this.add(new THREE.BoxGeometry(w, h, d), key, x, y, z, rx, ry, rz);
  }

  /** Cylinder along Y (default) or, with axis 'x' / 'z', along that axis. */
  cyl(rTop, rBottom, h, seg, key, x, y, z, axis = 'y') {
    const g = new THREE.CylinderGeometry(rTop, rBottom, h, seg);
    if (axis === 'x') g.rotateZ(Math.PI / 2);
    else if (axis === 'z') g.rotateX(Math.PI / 2);
    this.add(g, key, x, y, z);
  }

  /** Flat quad from four corner points, wound so it is visible from both sides. */
  quad(a, b, c, d, key) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([...a, ...b, ...c, ...a, ...c, ...d], 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(new Array(12).fill(0), 2));
    g.computeVertexNormals();
    this.add(g, key);
  }

  build(materials, parent, { cast = true } = {}) {
    for (const [key, list] of this.lists) {
      const merged = mergeGeometries(list, false);
      for (const g of list) g.dispose();
      const mesh = new THREE.Mesh(merged, materials[key]);
      mesh.castShadow = cast && !materials[key].transparent;
      mesh.receiveShadow = true;
      mesh.name = `truck-${key}`;
      parent.add(mesh);
    }
    this.lists.clear();
  }
}

/** Side-profile polygon [z, y] extruded across the truck width with a small bevel. */
function extrudeProfile(points, width, bevel) {
  const shape = new THREE.Shape();
  points.forEach(([z, y], i) => (i ? shape.lineTo(z, y) : shape.moveTo(z, y)));
  const depth = width - 2 * bevel;
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 2,
    curveSegments: 4,
  });
  geo.translate(0, 0, -depth / 2);
  geo.rotateY(-Math.PI / 2); // shape x -> world +Z, extrusion -> across X
  return geo;
}

function makeDeckTexture() {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 64;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#7d6a50';
  ctx.fillRect(0, 0, 256, 64);
  for (let i = 0; i < 10; i++) {
    ctx.fillStyle = i % 2 ? '#8a7558' : '#7a674d';
    ctx.fillRect(i * 25.6 + 1.5, 0, 22.5, 64);
    ctx.fillStyle = 'rgba(40,30,20,0.35)';
    ctx.fillRect(i * 25.6, 0, 1.5, 64);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function makeMaterials() {
  const std = (color, o = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.7, metalness: 0, ...o });
  return {
    paint: new THREE.MeshPhysicalMaterial({ color: RED, roughness: 0.42, metalness: 0.05, clearcoat: 0.6, clearcoatRoughness: 0.25 }),
    paintDark: std(RED_DARK, { roughness: 0.6 }),
    trim: std(0x24272b, { roughness: 0.8 }), // black plastic, bumpers, grille
    chassis: std(0x303338, { roughness: 0.85 }),
    metal: std(0xb9bec4, { roughness: 0.35, metalness: 0.65 }),
    steel: std(0x8c9298, { roughness: 0.5, metalness: 0.5 }),
    wood: std(WOOD, { roughness: 0.85 }),
    plate: std(0xf1f1ea, { roughness: 0.6 }),
    interior: std(0x3a3d40, { roughness: 0.9, side: THREE.DoubleSide }),
    glass: std(0x6f97a8, { roughness: 0.08, metalness: 0.2, transparent: true, opacity: 0.55, side: THREE.DoubleSide, depthWrite: false }),
    mirror: std(0xc9d6dc, { roughness: 0.05, metalness: 0.8 }),
    lamp: std(0xfff3c8, { emissive: 0xffe9a0, emissiveIntensity: 0.7, roughness: 0.2 }),
    amber: std(0xf0a020, { emissive: 0xff9a10, emissiveIntensity: 0.35, roughness: 0.3 }),
    tail: std(0x8a1212, { emissive: 0xff2020, emissiveIntensity: 0.25, roughness: 0.3 }),
    reverse: std(0xe8e8e8, { emissive: 0xffffff, emissiveIntensity: 0, roughness: 0.3 }),
    rubber: std(0x1b1d20, { roughness: 0.95, side: THREE.DoubleSide }),
    rimDark: std(0x3b4046, { roughness: 0.6, metalness: 0.3 }),
    rimLight: std(0xc4c9ce, { roughness: 0.3, metalness: 0.7 }),
  };
}

// ------------------------------------------------------------------ the truck

export function createTruckModel(spec) {
  const M = makeMaterials();
  const deckMap = makeDeckTexture();
  const root = new THREE.Group();
  root.name = 'truck';
  root.rotation.order = 'YXZ';
  const body = new THREE.Group(); // sprung mass: moves on its suspension
  body.name = 'body';
  root.add(body);

  const WHEEL_R = spec.wheelRadius;
  const hw = spec.wheelBase / 2; // 1.55
  const tw = spec.track / 2; // 0.825
  const cabShell = new THREE.Group();
  const cabInterior = new THREE.Group();
  cabInterior.visible = false;
  body.add(cabShell, cabInterior);

  // ---------------- cab (cab-over: windshield rakes back, short blunt nose)
  const cabProfile = [
    [0.45, 0.95], [0.45, 2.3], [2.0, 2.36], [2.5, 1.8], [2.58, 1.55], [2.58, 0.95],
  ];
  const cab = new Batch();
  cab.add(extrudeProfile(cabProfile, 2.0, 0.05), 'paint');
  // lower cab skirt in dark red for visual depth
  cab.box(2.01, 0.12, 2.1, 'paintDark', 0, 1.0, 1.5);

  // windshield (quad offset just outside the raked surface), side windows, rear window
  const glassOff = [0.052, 0.047];
  const zt = 2.04 + glassOff[0];
  const yt = 2.315 + glassOff[1];
  const zb = 2.46 + glassOff[0];
  const yb = 1.845 + glassOff[1];
  cab.quad([-0.84, yt, zt], [0.84, yt, zt], [0.88, yb, zb], [-0.88, yb, zb], 'glass');
  for (const sx of [-1, 1]) {
    const x = sx * 1.012;
    cab.quad([x, 1.6, 0.72], [x, 1.6, 2.3], [x, 2.24, 2.03], [x, 2.24, 0.72], 'glass');
    // door seams, handle, step and fuel-flap detail
    cab.box(0.012, 1.3, 0.016, 'trim', sx * 1.008, 1.62, 0.76);
    cab.box(0.012, 0.95, 0.016, 'trim', sx * 1.008, 1.5, 2.34);
    cab.box(0.012, 0.016, 1.58, 'trim', sx * 1.008, 1.0, 1.55);
    cab.box(0.035, 0.045, 0.17, 'metal', sx * 1.025, 1.48, 0.97);
    // cab step
    cab.box(0.2, 0.05, 0.5, 'trim', sx * 1.0, 0.62, 0.8);
    // corner marker / indicator on the cab side
    cab.box(0.02, 0.06, 0.14, 'amber', sx * 1.012, 1.12, 2.45);
  }
  cab.quad([-0.8, 1.7, 0.39], [0.8, 1.7, 0.39], [0.8, 2.2, 0.39], [-0.8, 2.2, 0.39], 'glass'); // rear window

  // front: grille, headlights, indicators, bumper, plate, wipers
  cab.box(1.1, 0.5, 0.05, 'trim', 0, 1.27, 2.645);
  for (const y of [1.1, 1.22, 1.34, 1.46]) cab.box(1.0, 0.035, 0.03, 'metal', 0, y, 2.68);
  cab.box(0.24, 0.08, 0.03, 'metal', 0, 1.62, 2.65); // badge bar
  for (const sx of [-1, 1]) {
    cab.box(0.38, 0.22, 0.05, 'trim', sx * 0.74, 1.32, 2.645); // headlight housing
    cab.box(0.32, 0.16, 0.04, 'lamp', sx * 0.74, 1.32, 2.675); // lens
    cab.box(0.18, 0.09, 0.05, 'amber', sx * 0.84, 1.08, 2.65); // indicator
    cab.box(0.14, 0.09, 0.04, 'lamp', sx * 0.55, 1.08, 2.65); // lower driving lamp
  }
  cab.box(2.08, 0.28, 0.3, 'trim', 0, 0.74, 2.66); // bumper
  cab.box(1.9, 0.05, 0.18, 'metal', 0, 0.9, 2.7); // chrome cap
  cab.box(0.52, 0.13, 0.02, 'plate', 0, 0.74, 2.815);
  cab.box(1.4, 0.18, 0.18, 'trim', 0, 0.5, 2.62); // valance / skid plate
  // wipers
  for (const x of [-0.4, 0.3]) cab.box(0.02, 0.02, 0.62, 'trim', x, 1.95, 2.46, 0.7, 0, 0);
  // roof marker lights + air deflector
  for (const x of [-0.45, 0, 0.45]) cab.box(0.12, 0.06, 0.08, 'amber', x, 2.45, 1.9);
  cab.box(1.9, 0.05, 0.3, 'paintDark', 0, 2.43, 2.15); // sun visor
  cab.build(M, cabShell);

  // mirrors stay visible in every camera
  const mir = new Batch();
  for (const sx of [-1, 1]) {
    mir.box(0.3, 0.035, 0.035, 'trim', sx * 1.15, 2.08, 2.22);
    mir.box(0.1, 0.4, 0.12, 'trim', sx * 1.3, 1.98, 2.2);
    mir.box(0.012, 0.34, 0.09, 'mirror', sx * 1.3, 1.98, 2.145);
    mir.box(0.07, 0.15, 0.1, 'trim', sx * 1.28, 1.7, 2.2); // lower wide-angle mirror
  }
  mir.build(M, body);

  // cab interior (only shown in the cab camera): dash, wheel, pillars, headliner
  const int = new Batch();
  int.box(1.9, 0.28, 0.55, 'interior', 0, 1.42, 2.15, -0.15, 0, 0); // dashboard
  int.box(1.9, 0.06, 0.4, 'interior', 0, 1.25, 2.4);
  int.add(new THREE.TorusGeometry(0.19, 0.022, 8, 20), 'trim', 0.45, 1.62, 1.82, -0.95, 0, 0); // steering wheel
  int.cyl(0.03, 0.03, 0.3, 8, 'trim', 0.45, 1.5, 1.95, 'z');
  int.box(0.5, 0.3, 0.12, 'trim', 0.45, 1.58, 2.02); // instrument hood
  const pa = Math.atan2(0.46, 0.42);
  for (const sx of [-1, 1]) int.box(0.07, 0.07, 0.72, 'interior', sx * 0.93, 2.08, 2.25, pa, 0, 0); // A-pillars
  int.box(2.0, 0.05, 1.6, 'interior', 0, 2.31, 1.3); // headliner
  int.box(1.9, 0.03, 0.34, 'interior', 0, 2.26, 2.05); // sun visor strip
  int.box(2.0, 0.5, 0.06, 'interior', 0, 1.55, 0.5); // rear cab wall
  int.build(M, cabInterior, { cast: false });

  // ---------------- chassis, axles, springs, tank
  const ch = new Batch();
  for (const sx of [-1, 1]) {
    ch.box(0.12, 0.2, 5.6, 'chassis', sx * 0.46, 0.78, -0.55); // ladder rails
    ch.box(0.07, 0.05, 1.3, 'steel', sx * 0.55, 0.6, -hw); // rear leaf spring
    ch.box(0.07, 0.05, 0.95, 'steel', sx * 0.55, 0.6, hw); // front leaf spring
    ch.box(0.28, 0.16, 0.32, 'chassis', sx * 0.55, 0.52, -hw); // spring perches
  }
  ch.cyl(0.055, 0.055, 1.7, 8, 'steel', 0, WHEEL_R, hw, 'x'); // front axle
  ch.cyl(0.06, 0.06, 1.7, 8, 'steel', 0, WHEEL_R, -hw, 'x'); // rear axle
  ch.add(new THREE.SphereGeometry(0.2, 10, 7), 'steel', 0, WHEEL_R + 0.02, -hw); // differential
  ch.cyl(0.22, 0.22, 0.85, 12, 'steel', 0.7, 0.66, -0.15, 'z'); // fuel tank
  ch.cyl(0.04, 0.04, 1.6, 6, 'steel', -0.2, 0.52, -0.6, 'z'); // drive shaft
  ch.box(2.05, 0.1, 0.1, 'chassis', 0, 0.76, -3.38); // rear cross member
  ch.box(1.95, 0.14, 0.16, 'trim', 0, 0.58, -3.52); // rear bumper (underride bar)
  for (const sx of [-1, 1]) ch.box(0.16, 0.12, 0.03, 'amber', sx * 0.5, 0.88, -3.465); // rear indicators
  for (const sx of [-1, 1]) {
    ch.box(0.2, 0.2, 0.05, 'tail', sx * 0.88, 0.88, -3.46); // tail lights
    ch.box(0.1, 0.1, 0.04, 'reverse', sx * 0.7, 0.88, -3.47);
    ch.box(0.3, 0.3, 0.02, 'rubber', sx * 0.825, 0.45, -hw - 0.52); // mud flaps
    ch.box(0.3, 0.3, 0.02, 'rubber', sx * 0.825, 0.45, hw - 0.52);
  }
  ch.box(0.5, 0.12, 0.02, 'plate', 0, 0.58, -3.6);
  ch.build(M, body);

  // wheel arches: dark liner + painted flare over every wheel (fixed to the body)
  const archGeo = (r, w) => {
    const g = new THREE.CylinderGeometry(r, r, w, 20, 1, true, 0, Math.PI);
    g.rotateZ(Math.PI / 2);
    return g;
  };
  const arch = new Batch();
  for (const sx of [-1, 1]) {
    for (const z of [hw, -hw]) {
      arch.add(archGeo(WHEEL_R + 0.1, 0.34), 'paint', sx * tw, WHEEL_R, z);
      arch.add(archGeo(WHEEL_R + 0.055, 0.3), 'trim', sx * tw, WHEEL_R, z);
    }
  }
  arch.build(M, body);

  // ---------------- cargo bed
  const bed = new Batch();
  const bedZ = -1.58; // centre
  const bedLen = 3.7;
  bed.box(2.06, 0.1, bedLen, 'chassis', 0, 0.97, bedZ); // floor frame
  for (const z of [0.2, -0.6, -1.4, -2.2, -3.0]) bed.box(1.9, 0.14, 0.08, 'chassis', 0, 0.84, z); // cross members
  for (const sx of [-1, 1]) {
    bed.box(0.06, 0.42, bedLen, 'paint', sx * 1.0, 1.23, bedZ); // drop sides
    bed.box(0.085, 0.045, bedLen + 0.04, 'metal', sx * 1.0, 1.47, bedZ); // top rail cap
    for (let i = 0; i < 7; i++) bed.box(0.035, 0.34, 0.07, 'paintDark', sx * 1.04, 1.23, bedZ + 1.5 - i * 0.5); // ribs
    // tie-down hooks
    for (const z of [-0.2, -1.3, -2.4, -3.2]) bed.box(0.06, 0.05, 0.05, 'steel', sx * 1.05, 1.37, z);
    // wooden stake posts + rail (matches the reference flatbed's slatted sides)
    for (const z of [0.18, -0.85, -1.9, -2.95, -3.35]) bed.box(0.07, 0.62, 0.09, 'wood', sx * 1.0, 1.82, z);
    bed.box(0.045, 0.1, bedLen - 0.1, 'wood', sx * 1.02, 1.9, bedZ);
    // wheel-arch bumps inside the bed
    bed.box(0.3, 0.26, 0.95, 'paintDark', sx * 0.8, 1.15, -hw);
  }
  bed.box(2.04, 0.42, 0.05, 'paint', 0, 1.23, -3.42); // tailgate
  bed.box(2.06, 0.045, 0.07, 'metal', 0, 1.47, -3.42);
  for (const sx of [-1, 1]) bed.box(0.1, 0.12, 0.08, 'steel', sx * 0.95, 1.25, -3.46); // hinges
  bed.box(0.14, 0.1, 0.06, 'steel', 0, 1.42, -3.47); // latch
  // headboard / cab guard
  for (const y of [1.25, 1.55, 1.85]) bed.box(2.0, 0.07, 0.06, 'steel', 0, y, 0.3);
  for (const x of [-0.97, 0, 0.97]) bed.box(0.07, 0.86, 0.07, 'steel', x, 1.47, 0.3);
  bed.build(M, body);

  const deck = new THREE.Mesh(
    new THREE.PlaneGeometry(2.0, bedLen - 0.1).rotateX(-Math.PI / 2),
    new THREE.MeshStandardMaterial({ map: deckMap, roughness: 0.85 })
  );
  deck.position.set(0, 1.025, bedZ);
  deck.receiveShadow = true;
  deck.name = 'truck-deck';
  body.add(deck);

  // ---------------- wheels (unsprung: separate so they steer and spin)
  const S = WHEEL_R / 0.4;
  const tyreProfile = [
    [0.25, -0.12], [0.3, -0.145], [0.37, -0.14], [0.398, -0.1], [0.405, 0], [0.398, 0.1], [0.37, 0.14], [0.3, 0.145], [0.25, 0.12],
  ].map(([r, a]) => new THREE.Vector2(r * S, a * S));
  const tyreGeo = new THREE.LatheGeometry(tyreProfile, 24);
  tyreGeo.rotateZ(Math.PI / 2);
  const wheels = [];
  for (const [x, z, front] of [
    [tw, hw, true],
    [-tw, hw, true],
    [tw, -hw, false],
    [-tw, -hw, false],
  ]) {
    const side = Math.sign(x);
    const pivot = new THREE.Group();
    pivot.position.set(x, WHEEL_R, z);
    const spin = new THREE.Group();
    const tyre = new THREE.Mesh(tyreGeo, M.rubber);
    tyre.castShadow = true;
    tyre.receiveShadow = true;
    const rim = new Batch();
    rim.cyl(0.27 * S, 0.27 * S, 0.23 * S, 20, 'rimDark', 0, 0, 0, 'x');
    rim.cyl(0.255 * S, 0.255 * S, 0.02 * S, 20, 'rimLight', side * 0.12 * S, 0, 0, 'x'); // rim lip
    rim.cyl(0.11 * S, 0.11 * S, 0.06 * S, 12, 'rimLight', side * 0.125 * S, 0, 0, 'x'); // hub cap
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      rim.cyl(0.022 * S, 0.022 * S, 0.05 * S, 6, 'rimLight', side * 0.125 * S, Math.cos(a) * 0.17 * S, Math.sin(a) * 0.17 * S, 'x'); // lug nuts
    }
    for (let i = 0; i < 5; i++) {
      const a = ((i + 0.5) / 5) * Math.PI * 2;
      rim.box(0.02 * S, 0.1 * S, 0.05 * S, 'rimLight', side * 0.12 * S, Math.cos(a) * 0.215 * S, Math.sin(a) * 0.215 * S, a, 0, 0); // vent slots
    }
    rim.build(M, spin, { cast: false });
    spin.add(tyre);
    pivot.add(spin);
    root.add(pivot);
    wheels.push({ pivot, spin, front });
  }

  const model = {
    root,
    body,
    wheels,
    cabShell,
    cabInterior,
    tailMat: M.tail,
    reverseMat: M.reverse,
    materials: M,
    susp: { y: 0, v: 0, prevY: 0, prevVy: 0, ready: false },
    /** Cab camera: hide the outer cab shell, show dash / wheel / pillars. */
    setFirstPerson(on) {
      cabShell.visible = !on;
      cabInterior.visible = on;
    },
  };
  return model;
}

const K = 140; // suspension stiffness (rad/s)^2
const C = 16; // damping

/** Copies physics state onto the model and runs the subtle body suspension. */
export function updateTruckModel(model, state, dt = 1 / 60) {
  const { root, body, wheels, tailMat, reverseMat, susp } = model;
  root.position.set(state.x, state.y, state.z);
  root.rotation.set(-state.pitch, state.heading, state.roll);

  // sprung body: relative displacement driven by the ground's vertical acceleration
  const h = Math.min(Math.max(dt, 1e-4), 0.05);
  if (!susp.ready || Math.abs(state.y - susp.prevY) > 1) {
    susp.y = susp.v = susp.prevVy = 0;
    susp.ready = true;
  } else {
    const vy = (state.y - susp.prevY) / h;
    const ay = Math.max(-40, Math.min(40, (vy - susp.prevVy) / h));
    susp.prevVy = vy;
    susp.v += (-K * susp.y - C * susp.v - ay) * h;
    susp.y += susp.v * h;
    susp.y = Math.max(-0.07, Math.min(0.07, susp.y));
  }
  susp.prevY = state.y;
  body.position.y = susp.y;

  for (const w of wheels) {
    if (w.front) {
      w.pivot.rotation.y = state.steer;
      w.spin.rotation.x = state.wheelAngle;
    } else if (!state.rearLocked) {
      w.spin.rotation.x = state.wheelAngle;
    }
  }
  tailMat.emissiveIntensity = state.brake > 0.1 || state.handbrake ? 2.2 : 0.25;
  reverseMat.emissiveIntensity = state.gear < 0 ? 1.6 : 0;
}
