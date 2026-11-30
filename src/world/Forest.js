import * as THREE from 'three';
import { mulberry32, srgbToLinear, TAU } from '../util/math.js';

const CHUNK = 128; // metres; each chunk gets its own instanced meshes so culling works

const lin = (r, g, b) => [srgbToLinear(r), srgbToLinear(g), srgbToLinear(b)];
const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const scaleC = (c, k) => [c[0] * k, c[1] * k, c[2] * k];

// ---------------------------------------------------------------- geometry builders

class MeshData {
  constructor() {
    this.p = [];
    this.c = [];
  }
  tri(a, b, c, ca, cb, cc) {
    this.p.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    this.c.push(ca[0], ca[1], ca[2], cb[0], cb[1], cb[2], cc[0], cc[1], cc[2]);
  }
  toGeometry() {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    geo.computeVertexNormals(); // non-indexed => flat shading
    geo.computeBoundingSphere();
    return geo;
  }
}

function addCone(md, cy, radius, height, segs, rotOff, rng, jitter, colBottom, colTop, caps) {
  const ring = [];
  for (let i = 0; i < segs; i++) {
    const a = rotOff + (i / segs) * TAU;
    const rr = radius * (1 + (rng() - 0.5) * jitter);
    ring.push([Math.cos(a) * rr, cy + (rng() - 0.5) * 0.18, Math.sin(a) * rr]);
  }
  const apex = [0, cy + height, 0];
  const centre = [0, cy + 0.05, 0];
  const dark = scaleC(colBottom, 0.6);
  for (let i = 0; i < segs; i++) {
    const p0 = ring[i];
    const p1 = ring[(i + 1) % segs];
    md.tri(apex, p1, p0, colTop, colBottom, colBottom); // outward-facing
    if (caps) md.tri(centre, p0, p1, dark, dark, dark); // downward-facing
  }
}

function addTrunk(md, height, r0, r1, sides, col) {
  const colTop = scaleC(col, 0.8);
  for (let i = 0; i < sides; i++) {
    const a0 = (i / sides) * TAU;
    const a1 = ((i + 1) / sides) * TAU;
    const b0 = [Math.cos(a0) * r0, 0, Math.sin(a0) * r0];
    const b1 = [Math.cos(a1) * r0, 0, Math.sin(a1) * r0];
    const t0 = [Math.cos(a0) * r1, height, Math.sin(a0) * r1];
    const t1 = [Math.cos(a1) * r1, height, Math.sin(a1) * r1];
    md.tri(b0, t0, t1, col, colTop, colTop);
    md.tri(b0, t1, b1, col, colTop, col);
  }
}

/** Layered stylised pine, about 8 m tall at scale 1. */
export function buildPineGeometry({ tiers, segs, caps, trunkSides, seed, slim = 1, droop = 0 }) {
  const rng = mulberry32(seed);
  const md = new MeshData();
  const trunkCol = lin(0.34, 0.24, 0.16);
  if (trunkSides > 0) addTrunk(md, 2.6, 0.34, 0.2, trunkSides, trunkCol);
  const deep = lin(0.06, 0.22, 0.12);
  const bright = lin(0.3, 0.52, 0.2);
  for (let t = 0; t < tiers; t++) {
    const f = tiers === 1 ? 1 : t / (tiers - 1); // 0 bottom .. 1 top
    const baseY = 1.5 + f * (4.6 + droop * 1.4);
    const h = 3.1 - f * 1.0 + 0.4;
    const radius = (2.45 - f * 1.7) * slim;
    const bottom = mix(deep, mix(deep, bright, 0.35), f);
    const top = mix(mix(deep, bright, 0.5), bright, 0.4 + f * 0.6);
    addCone(md, baseY, radius, h, segs, t * 0.55, rng, 0.24, bottom, top, caps);
  }
  return md.toGeometry();
}

function hash3(x, y, z) {
  const v = Math.sin(x * 12.9898 + y * 78.233 + z * 37.719) * 43758.5453;
  return v - Math.floor(v);
}

/** Round bush; optionally studded with orange berries (as in the reference). */
/** Slender white-barked birch with two irregular crown blobs. */
export function buildBirchGeometry() {
  const md = new MeshData();
  const bark = lin(0.82, 0.8, 0.74);
  addTrunk(md, 4.2, 0.17, 0.09, 6, bark);
  const dark = lin(0.2, 0.38, 0.12);
  const light = lin(0.5, 0.66, 0.22);
  const blob = (cx, cy, cz, rx, ry, rz) => {
    const ico = new THREE.IcosahedronGeometry(1, 1);
    const pos = ico.attributes.position;
    const v = [];
    for (let i = 0; i < pos.count; i++) {
      const j = 1 + (hash3(pos.getX(i) + cx, pos.getY(i) + cy, pos.getZ(i) + cz) - 0.5) * 0.34;
      v.push([cx + pos.getX(i) * rx * j, cy + pos.getY(i) * ry * j, cz + pos.getZ(i) * rz * j]);
    }
    for (let i = 0; i < pos.count; i += 3) {
      const tri = [v[i], v[i + 1], v[i + 2]];
      const cols = tri.map((p) => mix(dark, light, Math.min(1, Math.max(0, (p[1] - (cy - ry)) / (2 * ry)))));
      md.tri(tri[0], tri[1], tri[2], cols[0], cols[1], cols[2]);
    }
    ico.dispose();
  };
  blob(0, 5.6, 0, 1.7, 2.1, 1.7);
  blob(0.5, 4.0, -0.3, 1.25, 1.1, 1.25);
  return md.toGeometry();
}

/** A clump of grass blades (single-sided triangles; rendered double-sided). */
export function buildTuftGeometry() {
  const md = new MeshData();
  const base = lin(0.22, 0.36, 0.12);
  const tip = lin(0.62, 0.7, 0.3);
  const rng = mulberry32(99);
  for (let i = 0; i < 7; i++) {
    const a = rng() * TAU;
    const r = 0.05 + rng() * 0.18;
    const cx = Math.cos(a) * r;
    const cz = Math.sin(a) * r;
    const h = 0.38 + rng() * 0.42;
    const lean = (rng() - 0.5) * 0.4;
    const w = 0.07 + rng() * 0.04;
    const ca = Math.cos(a + 1.57);
    const sa = Math.sin(a + 1.57);
    md.tri([cx - ca * w, 0, cz - sa * w], [cx + ca * w, 0, cz + sa * w], [cx + Math.cos(a) * lean, h, cz + Math.sin(a) * lean], base, base, tip);
  }
  return md.toGeometry();
}

export function buildBushGeometry(berries) {
  const ico = new THREE.IcosahedronGeometry(1, 1);
  const pos = ico.attributes.position;
  const md = new MeshData();
  const dark = lin(0.1, 0.26, 0.1);
  const light = lin(0.3, 0.5, 0.18);
  const v = [];
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);
    const j = 1 + (hash3(x, y, z) - 0.5) * 0.3; // same input -> same jitter, so no cracks
    x *= 1.15 * j;
    y = y * 0.78 * j + 0.5;
    z *= 1.15 * j;
    v.push([x, Math.max(y, 0.05), z]);
  }
  for (let i = 0; i < pos.count; i += 3) {
    const tri = [v[i], v[i + 1], v[i + 2]];
    const cols = tri.map((p) => mix(dark, light, Math.min(1, Math.max(0, p[1] / 1.2))));
    md.tri(tri[0], tri[1], tri[2], cols[0], cols[1], cols[2]);
  }
  if (berries) {
    const orange = lin(0.96, 0.4, 0.1);
    const oct = new THREE.OctahedronGeometry(0.12, 0);
    const op = oct.attributes.position;
    const golden = Math.PI * (3 - Math.sqrt(5));
    const count = 7;
    for (let b = 0; b < count; b++) {
      const yy = 0.15 + (b / count) * 0.8; // upper hemisphere
      const rr = Math.sqrt(1 - yy * yy);
      const th = b * golden * 2.1;
      const cx = Math.cos(th) * rr * 1.18;
      const cy = yy * 0.8 + 0.5;
      const cz = Math.sin(th) * rr * 1.18;
      for (let i = 0; i < op.count; i += 3) {
        const t = [0, 1, 2].map((k) => [op.getX(i + k) + cx, op.getY(i + k) + cy, op.getZ(i + k) + cz]);
        md.tri(t[0], t[1], t[2], orange, orange, orange);
      }
    }
    oct.dispose();
  }
  ico.dispose();
  return md.toGeometry();
}

export function buildRockGeometry() {
  const geo = new THREE.DodecahedronGeometry(1, 0);
  const pos = geo.attributes.position;
  const md = new MeshData();
  const v = [];
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const j = 1 + (hash3(x * 3.1, y * 3.1, z * 3.1) - 0.5) * 0.35;
    v.push([x * j * 1.1, Math.max(y * j * 0.7, -0.25) + 0.1, z * j]);
  }
  const lo = lin(0.36, 0.35, 0.33);
  const hi = lin(0.6, 0.58, 0.54);
  for (let i = 0; i < pos.count; i += 3) {
    const a = v[i];
    const b = v[i + 1];
    const c = v[i + 2];
    const ux = b[0] - a[0];
    const uy = b[1] - a[1];
    const uz = b[2] - a[2];
    const wx = c[0] - a[0];
    const wy = c[1] - a[1];
    const wz = c[2] - a[2];
    const nx = uy * wz - uz * wy;
    const ny = uz * wx - ux * wz;
    const nz = ux * wy - uy * wx;
    const ny01 = ny / (Math.hypot(nx, ny, nz) || 1);
    const col = mix(lo, hi, Math.min(1, Math.max(0, ny01 * 0.5 + 0.5)));
    md.tri(a, b, c, col, col, col);
  }
  geo.dispose();
  return md.toGeometry();
}

// ---------------------------------------------------------------- scene object

function hash2(x, z, k) {
  const v = Math.sin(x * 12.9898 + z * 78.233 + k * 37.719) * 43758.5453;
  return v - Math.floor(v);
}

const _obj = new THREE.Object3D();
const _col = new THREE.Color();

export class Forest {
  constructor(scatter, scene) {
    this.scatter = scatter;
    this.group = new THREE.Group();
    this.group.name = 'forest';
    scene.add(this.group);

    this.geo = {
      pineHigh: buildPineGeometry({ tiers: 5, segs: 8, caps: true, trunkSides: 6, seed: 5 }),
      pineLow: buildPineGeometry({ tiers: 3, segs: 5, caps: false, trunkSides: 0, seed: 6 }),
      // second species: slimmer, taller spruce with more tiers
      spruceHigh: buildPineGeometry({ tiers: 7, segs: 7, caps: true, trunkSides: 6, seed: 15, slim: 0.72, droop: 0.9 }),
      spruceLow: buildPineGeometry({ tiers: 4, segs: 5, caps: false, trunkSides: 0, seed: 16, slim: 0.72, droop: 0.9 }),
      birchHigh: buildBirchGeometry(),
      tuft: buildTuftGeometry(),
      bush: buildBushGeometry(false),
      bushBerry: buildBushGeometry(true),
      rock: buildRockGeometry(),
    };
    this.mat = new THREE.MeshLambertMaterial({ vertexColors: true });
    this.tuftMat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });

    // group items into spatial chunks
    this.chunks = new Map();
    const put = (list, key) => {
      for (const it of list) {
        const cx = Math.floor(it.x / CHUNK);
        const cz = Math.floor(it.z / CHUNK);
        const id = cx * 100003 + cz;
        let ch = this.chunks.get(id);
        if (!ch) {
          ch = {
            cx: (cx + 0.5) * CHUNK,
            cz: (cz + 0.5) * CHUNK,
            radius: CHUNK * 0.72 + 16,
            trees: [],
            bushes: [],
            rocks: [],
            tufts: [],
            meshes: [],
            treeHigh: null,
            treeLow: null,
            tuftMesh: null,
            bush: null,
            rock: null,
          };
          this.chunks.set(id, ch);
        }
        ch[key].push(it);
      }
    };
    put(scatter.trees, 'trees');
    put(scatter.bushes, 'bushes');
    put(scatter.rocks, 'rocks');
    put(scatter.tufts || [], 'tufts');

    this.timer = 1;
    this.quality = null;
  }

  get stats() {
    return { chunks: this.chunks.size };
  }

  setQuality(q) {
    this.quality = q;
    for (const ch of this.chunks.values()) {
      for (const m of ch.meshes) {
        this.group.remove(m);
        m.dispose();
      }
      ch.meshes = [];
      ch.treeHigh = ch.treeLow = ch.tuftMesh = null;
      ch.bushPlain = ch.bushBerry = ch.rock = null;

      // three species; near LOD has one instanced mesh per species, far LOD ONE mesh for everything
      const trees = ch.trees.filter((t) => t.r < q.treeFraction).map((t) => (t.sp === 2 && !q.birch ? { ...t, sp: 0 } : t));
      ch.treeHigh = [];
      ch.treeLow = null;
      const bySpecies = [[], [], []];
      for (const t of trees) bySpecies[t.sp || 0].push(t);
      const nearGeo = [this.geo.pineHigh, this.geo.spruceHigh, this.geo.birchHigh];
      for (let k = 0; k < 3; k++) if (bySpecies[k].length) ch.treeHigh.push(this._treeMesh(nearGeo[k], bySpecies[k], q.treesCastShadow, k));
      if (trees.length) ch.treeLow = this._treeMesh(this.geo.pineLow, trees, false, -1);
      ch.meshes.push(...ch.treeHigh);
      if (ch.treeLow) ch.meshes.push(ch.treeLow);
      ch.tuftMesh = null;
      if (q.tuftDistance > 0 && ch.tufts.length) {
        ch.tuftMesh = this._tuftMesh(ch.tufts);
        ch.meshes.push(ch.tuftMesh);
      }
      const bushes = ch.bushes.filter((b) => b.r < q.bushFraction);
      const plain = bushes.filter((b) => !b.berries);
      const berry = bushes.filter((b) => b.berries);
      if (plain.length) {
        ch.bushPlain = this._bushMesh(this.geo.bush, plain);
        ch.meshes.push(ch.bushPlain);
      }
      if (berry.length) {
        ch.bushBerry = this._bushMesh(this.geo.bushBerry, berry);
        ch.meshes.push(ch.bushBerry);
      }
      if (ch.rocks.length) {
        ch.rock = this._rockMesh(ch.rocks);
        ch.meshes.push(ch.rock);
      }
      for (const m of ch.meshes) this.group.add(m);
      for (const m of ch.meshes) m.visible = false; // update() decides, avoids a one-frame flash
    }
    this.timer = 1; // force an LOD refresh
  }

  _treeMesh(geo, trees, castShadow, species) {
    const mesh = new THREE.InstancedMesh(geo, this.mat, trees.length);
    trees.forEach((t, i) => {
      // deterministic per-tree variation: girth, height, colour temperature
      const h2 = hash2(t.x, t.z, 1.7);
      const h3 = hash2(t.x, t.z, 4.3);
      const h4 = hash2(t.x, t.z, 9.1);
      let w = t.s * 0.85 * (0.84 + h3 * 0.36);
      let hs = w * t.sy * (0.86 + h4 * 0.34);
      if (species === -1) {
        // far LOD shares one cone geometry: mimic each species' proportions
        if (t.sp === 1) w *= 0.74;
        else if (t.sp === 2) {
          w *= 0.7;
          hs *= 0.72;
        }
      }
      _obj.position.set(t.x, t.y, t.z);
      _obj.rotation.set(0, t.rot, 0);
      _obj.scale.set(w, hs, w);
      _obj.updateMatrix();
      mesh.setMatrixAt(i, _obj.matrix);
      const k = 0.8 + t.tint * 0.32;
      if (t.sp === 2) _col.setRGB(k * (0.95 + 0.2 * h2), k * (1.02 + 0.1 * h2), k * (1.05 - 0.3 * h2));
      else _col.setRGB(k * (0.88 + 0.24 * h2), k * (0.95 + 0.08 * h2), k * (1.12 - 0.32 * h2));
      if (species === -1 && t.sp === 2) _col.setRGB(_col.r * 1.55, _col.g * 1.45, _col.b * 0.9); // lighter foliage on the far cone
      mesh.setColorAt(i, _col);
    });
    mesh.castShadow = castShadow;
    mesh.receiveShadow = true;
    mesh.instanceMatrix.needsUpdate = true;
    mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
    return mesh;
  }

  _tuftMesh(tufts) {
    const mesh = new THREE.InstancedMesh(this.geo.tuft, this.tuftMat, tufts.length);
    tufts.forEach((t, i) => {
      _obj.position.set(t.x, t.y, t.z);
      _obj.rotation.set(0, t.rot, 0);
      _obj.scale.set(t.s, t.s * (0.8 + t.r * 0.5), t.s);
      _obj.updateMatrix();
      mesh.setMatrixAt(i, _obj.matrix);
      // lush green -> sun-dried straw, driven by the same noise as the terrain's dry patches
      const dry = t.r * 0.55 + (1 - t.tint) * 0.45;
      _col.setRGB(0.8 + dry * 0.55, 0.9 + dry * 0.18, 0.7 - dry * 0.25);
      mesh.setColorAt(i, _col);
    });
    mesh.receiveShadow = false;
    mesh.instanceMatrix.needsUpdate = true;
    mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
    return mesh;
  }

  _bushMesh(geo, bushes) {
    const mesh = new THREE.InstancedMesh(geo, this.mat, bushes.length);
    bushes.forEach((b, i) => {
      _obj.position.set(b.x, b.y, b.z);
      _obj.rotation.set(0, b.rot, 0);
      _obj.scale.setScalar(b.s);
      _obj.updateMatrix();
      mesh.setMatrixAt(i, _obj.matrix);
      const hb = hash2(b.x, b.z, 2.9);
      _col.setRGB((0.82 + b.tint * 0.3) * (0.9 + 0.25 * hb), 0.9 + b.tint * 0.2, (0.85 + b.tint * 0.15) * (1.1 - 0.3 * hb));
      mesh.setColorAt(i, _col);
    });
    mesh.receiveShadow = true;
    mesh.instanceMatrix.needsUpdate = true;
    mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
    return mesh;
  }

  _rockMesh(rocks) {
    const mesh = new THREE.InstancedMesh(this.geo.rock, this.mat, rocks.length);
    rocks.forEach((r, i) => {
      _obj.position.set(r.x, r.y, r.z);
      _obj.rotation.set(r.tilt, r.rot, r.tilt * 0.6);
      _obj.scale.set(r.s * 1.1, r.s, r.s);
      _obj.updateMatrix();
      mesh.setMatrixAt(i, _obj.matrix);
      const k = 0.85 + r.tint * 0.3;
      _col.setRGB(k, k, k);
      mesh.setColorAt(i, _col);
    });
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.instanceMatrix.needsUpdate = true;
    mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
    return mesh;
  }

  /** Switch chunk visibility and tree LOD by distance (a few times per second). */
  update(camera, dt) {
    this.timer += dt;
    if (this.timer < 0.2 || !this.quality) return;
    this.timer = 0;
    const q = this.quality;
    const cx = camera.position.x;
    const cz = camera.position.z;
    for (const ch of this.chunks.values()) {
      const d = Math.hypot(ch.cx - cx, ch.cz - cz) - ch.radius;
      const inView = d < q.viewDistance;
      const high = d < q.lodDistance;
      if (ch.treeHigh) {
        for (let i = 0; i < ch.treeHigh.length; i++) ch.treeHigh[i].visible = inView && high;
      }
      if (ch.treeLow) ch.treeLow.visible = inView && !high;
      if (ch.tuftMesh) ch.tuftMesh.visible = d < q.tuftDistance;
      const near = d < Math.min(q.viewDistance, q.bushDistance);
      if (ch.bushPlain) ch.bushPlain.visible = near;
      if (ch.bushBerry) ch.bushBerry.visible = near;
      if (ch.rock) ch.rock.visible = inView;
    }
  }
}
