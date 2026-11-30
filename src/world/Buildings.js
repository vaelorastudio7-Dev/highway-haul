import * as THREE from 'three';
import { srgbToLinear } from '../util/math.js';
import { BUILDING_TYPES } from './Sites.js';

// Instanced buildings: one InstancedMesh per archetype (6 draw calls for the whole world), vertex-coloured
// low-poly geometry in the same style as the forest, no textures. Geometry is a unit shape that each
// instance scales: x/z = half width/depth, y = wall height. Front of every building is local +Z.

const lin = (r, g, b) => [srgbToLinear(r), srgbToLinear(g), srgbToLinear(b)];

class Mesh {
  constructor() {
    this.p = [];
    this.c = [];
  }
  quad(a, b, c, d, col) {
    this.p.push(...a, ...c, ...b, ...a, ...d, ...c);
    for (let i = 0; i < 6; i++) this.c.push(...col);
  }
  tri(a, b, c, col) {
    this.p.push(...a, ...b, ...c);
    for (let i = 0; i < 3; i++) this.c.push(...col);
  }
  /** Axis-aligned box with per-face shading baked into the colour (cheap fake ambient occlusion). */
  box(x0, y0, z0, x1, y1, z1, col, top = 1, bottom = 0.5) {
    const k = (f) => col.map((v) => v * f);
    this.quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], col); // +z front
    this.quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], k(0.88)); // -z
    this.quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], k(0.94)); // +x
    this.quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], k(0.9)); // -x
    this.quad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], k(top)); // top
    this.quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], k(bottom)); // bottom
  }
  /** Gable roof with ridge along x. */
  gable(x0, x1, z0, z1, yEave, yRidge, col, end) {
    const zm = (z0 + z1) / 2;
    this.quad([x0, yEave, z1], [x1, yEave, z1], [x1, yRidge, zm], [x0, yRidge, zm], col.map((v) => v * 1.05)); // front slope
    this.quad([x1, yEave, z0], [x0, yEave, z0], [x0, yRidge, zm], [x1, yRidge, zm], col.map((v) => v * 0.82)); // back slope
    this.tri([x1, yEave, z1], [x1, yEave, z0], [x1, yRidge, zm], end);
    this.tri([x0, yEave, z0], [x0, yEave, z1], [x0, yRidge, zm], end);
  }
  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    g.computeVertexNormals();
    g.computeBoundingSphere();
    return g;
  }
}

const WALL = lin(0.9, 0.89, 0.85);
const PLINTH = lin(0.55, 0.54, 0.52);
const DARK = lin(0.16, 0.18, 0.2);
const GLASS = lin(0.32, 0.45, 0.55);
const ROOF_METAL = lin(0.42, 0.47, 0.52);
const ROOF_TILE = lin(0.5, 0.24, 0.18);
const STEEL = lin(0.7, 0.72, 0.74);

function warehouse() {
  const m = new Mesh();
  m.box(-1, 0, -1, 1, 0.78, 1, WALL);
  m.box(-1.005, 0, -1.005, 1.005, 0.07, 1.005, PLINTH);
  m.gable(-1.03, 1.03, -1.04, 1.04, 0.78, 1, ROOF_METAL, WALL);
  // roller doors on the front, window band, side door
  const n = 4;
  for (let i = 0; i < n; i++) {
    const cx = -0.75 + (i * 1.5) / (n - 1);
    m.quad([cx - 0.16, 0.0, 1.004], [cx + 0.16, 0.0, 1.004], [cx + 0.16, 0.5, 1.004], [cx - 0.16, 0.5, 1.004], lin(0.36, 0.42, 0.48));
    for (let s = 1; s < 5; s++) m.quad([cx - 0.16, s * 0.1, 1.006], [cx + 0.16, s * 0.1, 1.006], [cx + 0.16, s * 0.1 + 0.012, 1.006], [cx - 0.16, s * 0.1 + 0.012, 1.006], DARK);
  }
  m.quad([-0.95, 0.6, 1.004], [0.95, 0.6, 1.004], [0.95, 0.7, 1.004], [-0.95, 0.7, 1.004], GLASS);
  m.quad([-1.004, 0.05, 0.4], [-1.004, 0.05, 0.7], [-1.004, 0.5, 0.7], [-1.004, 0.5, 0.4], DARK);
  return m.geometry();
}

function house() {
  const m = new Mesh();
  m.box(-1, 0, -1, 1, 0.62, 1, WALL);
  m.box(-1.01, 0, -1.01, 1.01, 0.06, 1.01, PLINTH);
  m.gable(-1.12, 1.12, -1.15, 1.15, 0.62, 1.0, ROOF_TILE, WALL);
  m.box(0.45, 0.85, -0.25, 0.65, 1.28, -0.05, lin(0.55, 0.3, 0.25)); // chimney
  m.quad([-0.14, 0, 1.005], [0.14, 0, 1.005], [0.14, 0.44, 1.005], [-0.14, 0.44, 1.005], lin(0.3, 0.2, 0.15)); // door
  for (const cx of [-0.58, 0.58]) m.quad([cx - 0.18, 0.22, 1.005], [cx + 0.18, 0.22, 1.005], [cx + 0.18, 0.46, 1.005], [cx - 0.18, 0.22, 1.005 + 0], GLASS);
  for (const cx of [-0.58, 0.58]) m.quad([cx - 0.18, 0.22, 1.006], [cx + 0.18, 0.22, 1.006], [cx + 0.18, 0.46, 1.006], [cx - 0.18, 0.46, 1.006], GLASS);
  for (const z of [-0.4, 0.4]) {
    m.quad([1.005, 0.22, z - 0.18], [1.005, 0.22, z + 0.18], [1.005, 0.46, z + 0.18], [1.005, 0.46, z - 0.18], GLASS);
    m.quad([-1.005, 0.22, z + 0.18], [-1.005, 0.22, z - 0.18], [-1.005, 0.46, z - 0.18], [-1.005, 0.46, z + 0.18], GLASS);
  }
  return m.geometry();
}

function canopy() {
  const m = new Mesh();
  const slab = lin(0.93, 0.93, 0.92);
  m.box(-1, 0.84, -1, 1, 0.98, 1, slab, 1, 0.8);
  m.box(-1.01, 0.84, 0.97, 1.01, 0.98, 1.01, lin(0.82, 0.18, 0.14)); // red fascia band, front
  m.box(-1.01, 0.84, -1.01, 1.01, 0.98, -0.97, lin(0.82, 0.18, 0.14));
  for (const x of [-0.85, 0.85]) for (const z of [-0.6, 0.6]) m.box(x - 0.025, 0, z - 0.05, x + 0.025, 0.84, z + 0.05, STEEL);
  for (const x of [-0.5, 0.5]) {
    m.box(x - 0.05, 0, -0.1, x + 0.05, 0.32, 0.1, lin(0.82, 0.18, 0.14)); // pumps
    m.box(x - 0.045, 0.22, 0.095, x + 0.045, 0.3, 0.105, DARK);
    m.box(x - 0.12, 0, -0.16, x + 0.12, 0.03, 0.16, lin(0.5, 0.5, 0.5)); // island
  }
  return m.geometry();
}

function silo() {
  const m = new Mesh();
  const seg = 12;
  const body = lin(0.84, 0.86, 0.88);
  const band = lin(0.55, 0.58, 0.62);
  const ring = (y, r) => Array.from({ length: seg }, (_, i) => [Math.cos((i / seg) * Math.PI * 2) * r, y, Math.sin((i / seg) * Math.PI * 2) * r]);
  const rings = [[0, 1, band], [0.06, 1, body], [0.72, 1, body], [0.75, 1.0, band], [0.9, 1.0, band]];
  for (let k = 0; k < rings.length - 1; k++) {
    const a = ring(rings[k][0], rings[k][1]);
    const b = ring(rings[k + 1][0], rings[k + 1][1]);
    for (let i = 0; i < seg; i++) {
      const j = (i + 1) % seg;
      m.quad(a[i], a[j], b[j], b[i], rings[k][2].map((v) => v * (0.85 + 0.15 * Math.cos((i / seg) * Math.PI * 2))));
    }
  }
  const top = ring(0.9, 1);
  const apex = [0, 1.1, 0];
  for (let i = 0; i < seg; i++) m.tri(top[i], top[(i + 1) % seg], apex, lin(0.5, 0.53, 0.56));
  return m.geometry();
}

function container() {
  const m = new Mesh();
  const c = [1, 1, 1];
  m.box(-1, 0, -1, 1, 1, 1, c);
  const rib = [0.8, 0.8, 0.8];
  for (let i = 0; i < 14; i++) {
    const x = -0.92 + i * (1.84 / 13);
    m.quad([x - 0.012, 0.04, 1.006], [x + 0.012, 0.04, 1.006], [x + 0.012, 0.96, 1.006], [x - 0.012, 0.96, 1.006], rib);
    m.quad([x + 0.012, 0.04, -1.006], [x - 0.012, 0.04, -1.006], [x - 0.012, 0.96, -1.006], [x + 0.012, 0.96, -1.006], rib);
  }
  m.box(-1.02, 0, -1.02, 1.02, 0.05, 1.02, [0.45, 0.45, 0.45]);
  return m.geometry();
}

function logs() {
  const m = new Mesh();
  const bark = lin(0.42, 0.28, 0.17);
  m.box(-1, 0, -1, 1, 0.55, 1, bark);
  m.box(-0.95, 0.55, -0.72, 0.95, 0.9, 0.72, lin(0.46, 0.31, 0.19));
  m.box(-0.9, 0.9, -0.42, 0.9, 1.12, 0.42, lin(0.4, 0.27, 0.16));
  const end = lin(0.78, 0.62, 0.4);
  m.quad([1.004, 0, 1], [1.004, 0, -1], [1.004, 0.55, -1], [1.004, 0.55, 1], end);
  m.quad([-1.004, 0, -1], [-1.004, 0, 1], [-1.004, 0.55, 1], [-1.004, 0.55, -1], end);
  return m.geometry();
}

const BUILDERS = { warehouse, house, canopy, silo, container, logs };

export class Buildings {
  constructor(world, scene) {
    this.group = new THREE.Group();
    this.group.name = 'buildings';
    scene.add(this.group);
    this.material = new THREE.MeshLambertMaterial({ vertexColors: true });
    this.meshes = [];
    const _o = new THREE.Object3D();
    const _c = new THREE.Color();
    for (const type of BUILDING_TYPES) {
      const list = world.buildings.filter((b) => b.type === type);
      if (!list.length) continue;
      const geo = BUILDERS[type]();
      const mesh = new THREE.InstancedMesh(geo, this.material, list.length);
      list.forEach((b, i) => {
        _o.position.set(b.x, b.y, b.z);
        _o.rotation.set(0, b.rot, 0);
        _o.scale.set(b.sx, b.sy, b.sz);
        _o.updateMatrix();
        mesh.setMatrixAt(i, _o.matrix);
        _c.setRGB(b.color[0], b.color[1], b.color[2]);
        mesh.setColorAt(i, _c);
      });
      mesh.instanceMatrix.needsUpdate = true;
      mesh.instanceColor.needsUpdate = true;
      mesh.computeBoundingSphere();
      mesh.receiveShadow = true;
      mesh.name = `buildings-${type}`;
      this.group.add(mesh);
      this.meshes.push(mesh);
    }
  }

  applyQuality(q) {
    for (const m of this.meshes) m.castShadow = q.buildingsCastShadow;
  }
}
