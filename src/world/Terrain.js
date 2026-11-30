import * as THREE from 'three';
import { ROAD } from './WorldData.js';
import { smoothstep, lerp, srgbToLinear } from '../util/math.js';
import { splatWeights, makeDetailPackAsync, makeTerrainMaterial, upgradeDetailFromPhotos } from './GroundSurface.js';

const TILE = 128; // metres
const STEP = 4; // vertex spacing, near LOD
const SEGS = TILE / STEP;
const LO_STEP = 16; // far LOD vertex spacing (16x fewer triangles)
const LO_SEGS = TILE / LO_STEP;
const BORDER = LO_STEP / STEP; // extra sampled vertices around a tile so normals match across tiles
const SKIRT = 5; // metres: skirts hide cracks where tiles of different LOD meet

// Stylised palette (sRGB), converted to linear once.
const lin = (r, g, b) => [srgbToLinear(r), srgbToLinear(g), srgbToLinear(b)];
const C_VERGE = lin(0.47, 0.55, 0.25); // sunlit grass next to the road (less neon than before)
const C_MEADOW = lin(0.34, 0.45, 0.19);
const C_DRY = lin(0.56, 0.52, 0.29); // sun-dried patches
const C_FOREST = lin(0.2, 0.34, 0.15);
const C_SOIL = lin(0.4, 0.34, 0.24); // bare earth where the paved verge meets the grass
const C_GRAVEL = lin(0.56, 0.53, 0.47); // yards at the destination sites
const C_ROCK = lin(0.5, 0.48, 0.44);
const C_ALPINE = lin(0.6, 0.6, 0.57);

/** Chunked terrain: one mesh per tile so the GPU can frustum-cull, normals from the height field. */
export class Terrain {
  constructor(world, scene, quality = { terrainDetail: 1, detailTex: 512, anisotropy: 4 }) {
    this.world = world;
    this.group = new THREE.Group();
    this.group.name = 'terrain';
    scene.add(this.group);
    this.tiles = [];
    this._w = [0, 0, 0, 0];
    this.detailKey = '';
    this.applyQuality(quality);
  }

  /** (Re)builds the detail texture / shader variant when the preset's terrain settings change. */
  applyQuality(q) {
    const key = `${q.terrainDetail}|${q.detailTex}|${q.anisotropy}`;
    if (key === this.detailKey) return;
    const sizeChanged = !this.detailTex || this.detailTex.image.width !== q.detailTex;
    this.detailKey = key;
    if (sizeChanged) {
      if (this.detailTex) this.detailTex.dispose();
      this.detailTex = makeDetailPackAsync(q.detailTex);
      // optional CC0 photographs (public/textures/ground/*.jpg) replace the procedural channels
      if (typeof document !== 'undefined' && typeof Image !== 'undefined') {
        const tex = this.detailTex;
        import('./photoFiles.js').then(({ GROUND_PHOTOS }) => {
          if (!Object.keys(GROUND_PHOTOS).length) return;
          // photos go in after the procedural data has landed, so they win
          tex.userData.ready.then(() => upgradeDetailFromPhotos(tex, q.detailTex, GROUND_PHOTOS)).then((done) => {
            if (done.length) console.info('[terrain] photo detail loaded:', done.join(', '));
          });
        });
      }
    }
    const old = this.material;
    this.material = makeTerrainMaterial(this.detailTex, q.terrainDetail, q.anisotropy);
    for (const t of this.tiles) {
      t.hi.material = this.material;
      t.lo.material = this.material;
    }
    if (old) old.dispose();
  }

  build() {
    const b = this.world.bounds;
    const tx0 = Math.floor(b.minX / TILE);
    const tx1 = Math.ceil(b.maxX / TILE);
    const tz0 = Math.floor(b.minZ / TILE);
    const tz1 = Math.ceil(b.maxZ / TILE);
    const tmp = {};
    for (let tz = tz0; tz < tz1; tz++) {
      for (let tx = tx0; tx < tx1; tx++) {
        const cx = (tx + 0.5) * TILE;
        const cz = (tz + 0.5) * TILE;
        this.world.nearestRoad(cx, cz, tmp, ROAD.band + TILE);
        if (tmp.dist > ROAD.band + TILE * 0.7) continue;
        this._buildTile(tx, tz);
      }
    }
  }

  /** Builds a tile mesh on a (segs+1)^2 vertex grid sampled every `step` metres (heights from the shared grid). */
  _tileGeometry(ox, oz, step, segs, heights, dists, roadYs, M) {
    const N = segs + 1;
    const stride = step / STEP; // grid cells per vertex
    const skirtCount = 4 * segs; // one skirt vertex per edge vertex (corners shared)
    const total = N * N + skirtCount * 1;
    const positions = new Float32Array((N * N + 4 * N) * 3);
    const normals = new Float32Array((N * N + 4 * N) * 3);
    const colors = new Float32Array((N * N + 4 * N) * 3);
    const splat = new Uint8Array((N * N + 4 * N) * 4);
    let minY = Infinity;
    let maxY = -Infinity;
    const at = (i, j) => (j * stride + BORDER) * M + (i * stride + BORDER);
    for (let j = 0; j < N; j++) {
      for (let i = 0; i < N; i++) {
        const k = at(i, j);
        const h = heights[k];
        const x = ox + i * step;
        const z = oz + j * step;
        const v = j * N + i;
        positions[v * 3] = x;
        positions[v * 3 + 1] = h;
        positions[v * 3 + 2] = z;
        minY = Math.min(minY, h);
        maxY = Math.max(maxY, h);
        const o = stride * M;
        const dhdx = (heights[k + stride] - heights[k - stride]) / (2 * step);
        const dhdz = (heights[k + o] - heights[k - o]) / (2 * step);
        const inv = 1 / Math.hypot(dhdx, 1, dhdz);
        normals[v * 3] = -dhdx * inv;
        normals[v * 3 + 1] = inv;
        normals[v * 3 + 2] = -dhdz * inv;
        this._color(colors, v * 3, x, z, h, dists[k], roadYs[k], inv, splat, v * 4);
      }
    }
    // skirts: copy each edge vertex lowered by SKIRT metres
    const edge = [];
    for (let i = 0; i < N; i++) edge.push(i); // z = 0 row
    for (let i = 0; i < N; i++) edge.push((N - 1) * N + i); // z = max row
    for (let j = 0; j < N; j++) edge.push(j * N); // x = 0 column
    for (let j = 0; j < N; j++) edge.push(j * N + N - 1); // x = max column
    const base = N * N;
    edge.forEach((src, e) => {
      const v = base + e;
      positions[v * 3] = positions[src * 3];
      positions[v * 3 + 1] = positions[src * 3 + 1] - SKIRT;
      positions[v * 3 + 2] = positions[src * 3 + 2];
      normals[v * 3] = normals[src * 3];
      normals[v * 3 + 1] = normals[src * 3 + 1];
      normals[v * 3 + 2] = normals[src * 3 + 2];
      colors[v * 3] = colors[src * 3];
      colors[v * 3 + 1] = colors[src * 3 + 1];
      colors[v * 3 + 2] = colors[src * 3 + 2];
      for (let c = 0; c < 4; c++) splat[v * 4 + c] = splat[src * 4 + c];
    });
    minY -= SKIRT;
    const indices = new Uint16Array(segs * segs * 6 + 4 * segs * 6);
    let p = 0;
    for (let j = 0; j < segs; j++) {
      for (let i = 0; i < segs; i++) {
        const a = j * N + i;
        const b = a + 1;
        const c = a + N;
        const d = c + 1;
        indices[p++] = a;
        indices[p++] = c;
        indices[p++] = b;
        indices[p++] = b;
        indices[p++] = c;
        indices[p++] = d;
      }
    }
    // skirt quads (double sided via both windings so they show from either side)
    for (let side = 0; side < 4; side++) {
      for (let i = 0; i < segs; i++) {
        const t0 = side * N + i;
        const t1 = t0 + 1;
        const s0 = base + t0;
        const s1 = base + t1;
        const e0 = edge[t0];
        const e1 = edge[t1];
        indices[p++] = e0;
        indices[p++] = s0;
        indices[p++] = e1;
        indices[p++] = e1;
        indices[p++] = s0;
        indices[p++] = s1;
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.setAttribute('aSplat', new THREE.BufferAttribute(splat, 4, true));
    geo.setIndex(new THREE.BufferAttribute(indices, 1));
    geo.boundingSphere = new THREE.Sphere(
      new THREE.Vector3(ox + TILE / 2, (minY + maxY) / 2, oz + TILE / 2),
      Math.hypot(TILE / 2, TILE / 2, (maxY - minY) / 2) + 1
    );
    geo.boundingBox = new THREE.Box3(new THREE.Vector3(ox, minY, oz), new THREE.Vector3(ox + TILE, maxY, oz + TILE));
    void total;
    return geo;
  }

  _buildTile(tx, tz) {
    const world = this.world;
    const ox = tx * TILE;
    const oz = tz * TILE;
    const M = SEGS + 1 + 2 * BORDER; // sampled vertices per side incl. border
    const heights = new Float32Array(M * M);
    const dists = new Float32Array(M * M);
    const roadYs = new Float32Array(M * M);
    const sample = {};
    for (let j = 0; j < M; j++) {
      for (let i = 0; i < M; i++) {
        world.sampleTerrain(ox + (i - BORDER) * STEP, oz + (j - BORDER) * STEP, sample);
        const k = j * M + i;
        heights[k] = sample.h;
        dists[k] = sample.d;
        roadYs[k] = sample.roadY;
      }
    }
    const make = (step, segs) => {
      const mesh = new THREE.Mesh(this._tileGeometry(ox, oz, step, segs, heights, dists, roadYs, M), this.material);
      mesh.receiveShadow = true;
      mesh.matrixAutoUpdate = false;
      this.group.add(mesh);
      return mesh;
    };
    this.tiles.push({ hi: make(STEP, SEGS), lo: make(LO_STEP, LO_SEGS), cx: ox + TILE / 2, cz: oz + TILE / 2 });
  }

  _color(out, o, x, z, h, d, roadY, ny, splat, so) {
    const world = this.world;
    // base: verge -> meadow with distance from the road
    const tMeadow = smoothstep(8, 42, d);
    let r = lerp(C_VERGE[0], C_MEADOW[0], tMeadow);
    let g = lerp(C_VERGE[1], C_MEADOW[1], tMeadow);
    let b = lerp(C_VERGE[2], C_MEADOW[2], tMeadow);
    // patchy variation so meadows don't look flat
    const patch = world.noiseC(x / 23 + 5, z / 23 - 9) * 0.5 + 0.5;
    const patch2 = world.noiseB(x / 9 - 3, z / 9 + 17) * 0.5 + 0.5; // mid-scale clumps
    const shade = (0.80 + patch * 0.36) * (0.9 + patch2 * 0.2);
    r *= shade;
    g *= shade;
    b *= shade;
    // large-scale dry / lush variation breaks up the uniform green
    const dry = smoothstep(0.52, 0.85, world.noiseB(x / 71 - 13, z / 71 + 29) * 0.5 + 0.5) * 0.65 * smoothstep(6, 30, d);
    r = lerp(r, C_DRY[0], dry);
    g = lerp(g, C_DRY[1], dry);
    b = lerp(b, C_DRY[2], dry);
    // darker forest floor under the trees
    const forest = world.forestDensity(x, z) * smoothstep(12, 48, d);
    r = lerp(r, C_FOREST[0], forest * 0.85);
    g = lerp(g, C_FOREST[1], forest * 0.85);
    b = lerp(b, C_FOREST[2], forest * 0.85);
    // bare earth patches and rocky outcrops scattered across the meadows (breaks up the uniform grass)
    const bare = smoothstep(0.64, 0.82, world.noiseB(x / 37 + 3, z / 37 - 8) * 0.5 + 0.5) * smoothstep(10, 30, d) * (1 - forest);
    r = lerp(r, C_SOIL[0] * 1.05, bare * 0.6);
    g = lerp(g, C_SOIL[1] * 1.05, bare * 0.6);
    b = lerp(b, C_SOIL[2] * 1.05, bare * 0.6);
    const outcrop = smoothstep(0.7, 0.86, world.noiseC(x / 53 - 21, z / 53 + 14) * 0.5 + 0.5) * smoothstep(14, 40, d) * smoothstep(0.985, 0.93, ny);
    // soft earthy strip right behind the paved verge, ragged edge from noise
    const rag = world.noiseC(x / 5 + 3, z / 5 + 7) * 0.5 + 0.5;
    const soil = (1 - smoothstep(7.4, 8.6 + rag * 2.2, d)) * 0.7;
    r = lerp(r, C_SOIL[0], soil);
    g = lerp(g, C_SOIL[1], soil);
    b = lerp(b, C_SOIL[2], soil);
    // gravel yards under the destination sites
    let gravelW = 0;
    if (world.pads.length) {
      const pw = world.padWeight(x, z);
      if (pw.w > 0) {
        const gw = pw.w * (0.15 + 0.8 * pw.gravel) * (0.9 + 0.2 * (world.noiseC(x / 3 + 1, z / 3 - 4) * 0.5 + 0.5));
        gravelW = gw;
        r = lerp(r, C_GRAVEL[0], gw);
        g = lerp(g, C_GRAVEL[1], gw);
        b = lerp(b, C_GRAVEL[2], gw);
      }
    }
    // steep slopes and altitude turn to rock
    const rock = Math.max(smoothstep(0.9, 0.74, ny), smoothstep(55, 95, h - roadY) * 0.9, outcrop * 0.75);
    const alpine = smoothstep(70, 110, h - roadY);
    r = lerp(lerp(r, C_ROCK[0], rock), C_ALPINE[0], alpine);
    g = lerp(lerp(g, C_ROCK[1], rock), C_ALPINE[1], alpine);
    b = lerp(lerp(b, C_ROCK[2], rock), C_ALPINE[2], alpine);
    out[o] = r;
    out[o + 1] = g;
    out[o + 2] = b;
    // ground-type weights for the detail shader (grass takes whatever is left)
    const w = splatWeights({ soil: soil + forest * 0.45 + bare, rock: Math.max(rock, alpine), gravel: gravelW }, this._w);
    for (let c = 0; c < 4; c++) splat[so + c] = Math.round(w[c] * 255);
  }

  /** Distance LOD + culling: near tiles use the 4 m grid, mid-distance the 16 m grid, far tiles are hidden. */
  update(camera, viewDistance, hiDistance = 110) {
    const cx = camera.position.x;
    const cz = camera.position.z;
    const lim = viewDistance + TILE * 0.75;
    const lim2 = lim * lim;
    const hiLim = hiDistance + TILE * 0.75;
    const hi2 = hiLim * hiLim;
    for (const t of this.tiles) {
      const dx = t.cx - cx;
      const dz = t.cz - cz;
      const d2 = dx * dx + dz * dz;
      const visible = d2 < lim2;
      const near = d2 < hi2;
      t.hi.visible = visible && near;
      t.lo.visible = visible && !near;
    }
  }
}
