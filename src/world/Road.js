import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { ROAD } from './WorldData.js';
import { mulberry32 } from '../util/math.js';
import { createNoise2D, fbm } from '../util/noise.js';

const ASPHALT_REPEAT_M = 12; // metres of road per texture repeat
const PAVER_REPEAT_M = 6; // metres of road per shoulder-texture repeat (u spans the whole ROAD.walk width)

function canvasTexture(canvas, renderer, anisotropy = 4) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = renderer ? Math.min(anisotropy, renderer.capabilities.getMaxAnisotropy()) : anisotropy;
  tex.needsUpdate = true;
  return tex;
}

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (a, b, v) => {
  const t = clamp01((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};

/**
 * Derives a tangent-space normal map and a roughness map from a finished albedo canvas, so cracks, seams,
 * grit, joints and paint scuffs stay perfectly aligned with the colour texture.
 *   mode 'asphalt': paint is smoother/brighter, polished wheel tracks and tar seams are shinier
 *   mode 'paver'  : uniform rough stone, joints recessed
 */
function deriveSurfaceMaps(albedo, { mode, strength, wantNormal, wantRoughness, renderer, anisotropy }) {
  const w = albedo.width;
  const h = albedo.height;
  const px = albedo.getContext('2d').getImageData(0, 0, w, h).data;
  const lum = new Float32Array(w * h);
  for (let i = 0; i < lum.length; i++) lum[i] = (0.299 * px[i * 4] + 0.587 * px[i * 4 + 1] + 0.114 * px[i * 4 + 2]) / 255;
  const out = {};
  const makeTex = (canvas, srgb = false) => {
    const t = new THREE.CanvasTexture(canvas);
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.wrapS = THREE.ClampToEdgeWrapping;
    t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = renderer ? Math.min(anisotropy, renderer.capabilities.getMaxAnisotropy()) : anisotropy;
    t.needsUpdate = true;
    return t;
  };
  if (wantNormal) {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    const img = ctx.createImageData(w, h);
    const d = img.data;
    for (let y = 0; y < h; y++) {
      const ya = ((y - 1 + h) % h) * w;
      const yb = ((y + 1) % h) * w;
      const yc = y * w;
      for (let x = 0; x < w; x++) {
        const xa = x > 0 ? x - 1 : x;
        const xb = x < w - 1 ? x + 1 : x;
        const dx = lum[yc + xb] - lum[yc + xa];
        const dy = lum[yb + x] - lum[ya + x];
        let nx = -dx * strength;
        let ny = dy * strength; // canvas y runs down, texture v runs up
        const inv = 1 / Math.sqrt(nx * nx + ny * ny + 1);
        nx *= inv;
        ny *= inv;
        const o = (yc + x) * 4;
        d[o] = (nx * 0.5 + 0.5) * 255;
        d[o + 1] = (ny * 0.5 + 0.5) * 255;
        d[o + 2] = inv * 255;
        d[o + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    out.normalMap = makeTex(c);
  }
  if (wantRoughness) {
    const rw = Math.max(2, w >> 1);
    const rh = Math.max(2, h >> 1);
    const c = document.createElement('canvas');
    c.width = rw;
    c.height = rh;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    const img = ctx.createImageData(rw, rh);
    const d = img.data;
    for (let y = 0; y < rh; y++) {
      for (let x = 0; x < rw; x++) {
        const l = (lum[y * 2 * w + x * 2] + lum[y * 2 * w + x * 2 + 1] + lum[(y * 2 + 1) * w + x * 2] + lum[(y * 2 + 1) * w + x * 2 + 1]) * 0.25;
        let r;
        if (mode === 'asphalt') {
          const dark = smooth(0.3, 0.2, l); // polished wheel tracks, tar seams
          const paint = smooth(0.55, 0.75, l); // road paint with glass beads
          r = 0.9 - 0.3 * dark - 0.26 * paint;
        } else {
          r = 0.86 - 0.08 * smooth(0.5, 0.75, l);
        }
        const o = (y * rw + x) * 4;
        d[o] = d[o + 1] = d[o + 2] = r * 255;
        d[o + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    out.roughnessMap = makeTex(c);
  }
  return out;
}

/** Asphalt with worn wheel tracks, patches, cracks, tar seams and weathered markings. */
function makeAsphaltTexture(renderer, { markings = true, scale = 1, anisotropy = 4 } = {}) {
  const W = 512;
  const H = 2048; // covers ASPHALT_REPEAT_M metres (64 px/m across, 170 px/m along) at scale 1
  const c = document.createElement('canvas');
  c.width = Math.round(W * scale);
  c.height = Math.round(H * scale);
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.scale(scale, scale); // all drawing below is in full-resolution coordinates
  const rng = mulberry32(3);
  ctx.fillStyle = '#4a4d52';
  ctx.fillRect(0, 0, W, H);
  // low-frequency mottling so the surface isn't one flat tone (wraps vertically)
  for (let i = 0; i < 70; i++) {
    const x = rng() * W;
    const y = rng() * H;
    const rx = 40 + rng() * 140;
    const ry = 80 + rng() * 260;
    const dark = rng() < 0.55;
    for (const oy of [0, -H, H]) {
      const g = ctx.createRadialGradient(x, y + oy, 0, x, y + oy, ry);
      g.addColorStop(0, dark ? 'rgba(28,30,34,0.16)' : 'rgba(120,122,126,0.10)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.save();
      ctx.translate(x, y + oy);
      ctx.scale(rx / ry, 1);
      ctx.translate(-x, -(y + oy));
      ctx.fillStyle = g;
      ctx.fillRect(x - ry, y + oy - ry, ry * 2, ry * 2);
      ctx.restore();
    }
  }
  // polished, darker wheel tracks and a faint oil line down each lane centre
  for (const cx of [W * 0.25, W * 0.75]) {
    for (const off of [-48, 48]) {
      const g = ctx.createLinearGradient(cx + off - 44, 0, cx + off + 44, 0);
      g.addColorStop(0, 'rgba(26,28,32,0)');
      g.addColorStop(0.5, 'rgba(26,28,32,0.26)');
      g.addColorStop(1, 'rgba(26,28,32,0)');
      ctx.fillStyle = g;
      ctx.fillRect(cx + off - 44, 0, 88, H);
    }
    ctx.fillStyle = 'rgba(18,18,22,0.10)';
    ctx.fillRect(cx - 5, 0, 10, H);
  }
  // aggregate speckle
  for (let i = 0; i < 60000; i++) {
    const v = 62 + rng() * 80;
    ctx.fillStyle = `rgba(${v},${v},${v + 4},${0.1 + rng() * 0.2})`;
    ctx.fillRect(rng() * W, rng() * H, 1 + rng() * 2, 1 + rng() * 2);
  }
  // patched repairs
  for (let i = 0; i < 9; i++) {
    ctx.fillStyle = `rgba(24,26,30,${0.1 + rng() * 0.1})`;
    ctx.fillRect(rng() * (W - 140), rng() * (H - 200), 60 + rng() * 140, 50 + rng() * 150);
  }
  // transverse tar seams
  ctx.fillStyle = 'rgba(14,14,16,0.45)';
  for (let y = 300; y < H; y += 512) ctx.fillRect(0, y, W, 3);
  // hairline cracks
  ctx.strokeStyle = 'rgba(16,16,18,0.5)';
  ctx.lineWidth = 1.2;
  for (let i = 0; i < 16; i++) {
    let x = 30 + rng() * (W - 60);
    let y = rng() * H;
    ctx.beginPath();
    ctx.moveTo(x, y);
    for (let k = 0; k < 7; k++) {
      x += (rng() - 0.5) * 30;
      y += 10 + rng() * 26;
      ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  // grit and dust that traffic sweeps to the edges, ragged and fading towards the lane
  for (const edge of [0, 1]) {
    for (let i = 0; i < 2600; i++) {
      const depth = Math.pow(rng(), 2.2) * 58; // most grit hugs the very edge
      const x = edge ? W - depth : depth;
      const v = 110 + rng() * 70;
      ctx.fillStyle = `rgba(${v},${v - 6},${v - 18},${0.12 + rng() * 0.22})`;
      ctx.fillRect(x, rng() * H, 1 + rng() * 3, 1 + rng() * 4);
    }
    // crumbled edge: irregular darker bites where the surface has broken away
    for (let i = 0; i < 26; i++) {
      const y = rng() * H;
      const len = 30 + rng() * 120;
      ctx.fillStyle = 'rgba(30,31,34,0.22)';
      ctx.fillRect(edge ? W - 7 - rng() * 6 : 0, y, 7 + rng() * 6, len);
    }
  }
  if (markings) {
  // darker shoulder line just inside the edge markings
  ctx.fillStyle = 'rgba(20,22,26,0.18)';
  ctx.fillRect(0, 0, 36, H);
  ctx.fillRect(W - 36, 0, 36, H);
  }
  // markings: edge lines 15 cm wide, 25 cm in from the edge; 4 m dash / 8 m gap in the centre
  const wear = (x, y, w, h) => {
    ctx.fillStyle = '#efeee6';
    ctx.fillRect(x, y, w, h);
    // scuffs and gaps so the paint looks weathered rather than vector-clean
    for (let i = 0; i < (w * h) / 70; i++) {
      ctx.fillStyle = `rgba(74,77,82,${0.1 + rng() * 0.35})`;
      ctx.fillRect(x + rng() * w, y + rng() * h, 1 + rng() * 2, 1 + rng() * 5);
    }
  };
  if (markings) {
    wear(18, 0, 10, H);
    wear(W - 28, 0, 10, H);
    wear(W / 2 - 5, 160, 10, 683);
  }
  return canvasTexture(c, renderer, anisotropy);
}

/**
 * Highway edge across the raised strip beside the carriageway (u runs road -> field over ROAD.walk metres,
 * v runs along the road and tiles every PAVER_REPEAT_M): concrete kerb, worn asphalt hard shoulder with tyre dust and
 * aggregate, a ragged transition into gravel and packed dirt, then weeds and grass creeping in from the verge.
 */
function makeShoulderTexture(renderer, { scale = 1, anisotropy = 4 } = {}) {
  const W = Math.max(128, Math.round(512 * scale));
  const H = Math.max(256, Math.round(1024 * scale));
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  const img = ctx.createImageData(W, H);
  const d = img.data;
  const nA = createNoise2D(41);
  const nB = createNoise2D(42);
  const rng = mulberry32(43);
  // periodic along v by cross-fading the field with itself shifted by one period
  const tiled = (f, x, y, k) => {
    const t = y / H;
    return f(x * k, y * k) * (1 - t) + f(x * k, (y - H) * k) * t;
  };
  const mixc = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  const ss = (a, b, v) => {
    const t = clamp01((v - a) / (b - a));
    return t * t * (3 - 2 * t);
  };
  const CONCRETE = [176, 174, 167];
  const ASPHALT = [62, 63, 66];
  const GRAVEL = [142, 131, 112];
  const DIRT = [104, 88, 66];
  const GRASS = [86, 104, 50];
  const SOIL = [66, 56, 42];
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const u = x / W;
      const macro = tiled((px, py) => fbm(nA, px, py, 3), x, y, 0.010) * 0.5 + 0.5; // stains, patches
      const mid = tiled((px, py) => fbm(nB, px, py, 2), x, y, 0.07) * 0.5 + 0.5; // clumps
      const wob = (macro - 0.5) * 0.10 + (mid - 0.5) * 0.03; // ragged zone borders
      const grain = rng();
      let col;
      if (u + wob * 0.2 < 0.058) {
        col = CONCRETE.map((v) => v * (0.9 + 0.2 * grain + 0.12 * (mid - 0.5)));
      } else {
        const uu = u + wob;
        const dust = Math.exp(-(u - 0.058) / 0.07); // lighter tyre dust beside the kerb
        const speck = grain > 0.985 ? 55 : grain < 0.08 ? -14 : (grain - 0.5) * 26;
        const asph = ASPHALT.map((v, i) => v * (0.85 + 0.45 * macro) + speck + dust * 16 - (i === 2 ? 0 : 0));
        const gravel = mixc(GRAVEL, DIRT, ss(0.35, 0.8, macro));
        const gMod = gravel.map((v) => v * (0.82 + 0.4 * mid) + (grain - 0.5) * 46);
        const grass = GRASS.map((v) => v * (0.8 + 0.5 * mid) + (grain - 0.5) * 30);
        let t1 = ss(0.36, 0.50, uu + (mid - 0.5) * 0.05);
        col = mixc(asph, gMod, t1);
        const t2 = ss(0.74, 0.92, uu + (macro - 0.5) * 0.10);
        col = mixc(col, grass, t2 * (0.55 + 0.45 * mid));
        const t3 = ss(0.955, 0.985, u);
        col = mixc(col, SOIL, t3);
      }
      const o = (y * W + x) * 4;
      d[o] = col[0];
      d[o + 1] = col[1];
      d[o + 2] = col[2];
      d[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  // pebbles in the gravel band and grass blades along the verge (drawn twice so they wrap along v)
  const sc = W / 512;
  const stamp = (fn) => {
    fn(0);
    fn(-H);
    fn(H);
  };
  for (let i = 0; i < 2600 * scale * scale; i++) {
    const x = (0.38 + rng() * 0.44) * W;
    const y = rng() * H;
    const r = (1.4 + rng() * 3.4) * sc;
    const v = 105 + rng() * 85;
    stamp((dy) => {
      ctx.fillStyle = `rgba(${v + 10},${v},${v - 18},${0.55 + rng() * 0.4})`;
      ctx.beginPath();
      ctx.ellipse(x, y + dy, r, r * (0.65 + rng() * 0.3), rng() * 3, 0, 6.283);
      ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.18)';
      ctx.beginPath();
      ctx.ellipse(x - r * 0.25, y + dy - r * 0.25, r * 0.5, r * 0.35, 0, 0, 6.283);
      ctx.fill();
    });
  }
  ctx.lineCap = 'round';
  for (let i = 0; i < 420 * scale * scale; i++) {
    const x = (0.68 + rng() * 0.29) * W;
    const y = rng() * H;
    const len = (8 + rng() * 22) * sc;
    const lean = (rng() - 0.5) * 0.9;
    const g = 70 + rng() * 60;
    stamp((dy) => {
      ctx.strokeStyle = `rgba(${g * 0.7},${g + 40},${g * 0.35},0.85)`;
      ctx.lineWidth = (1 + rng() * 1.6) * sc;
      ctx.beginPath();
      ctx.moveTo(x, y + dy);
      ctx.lineTo(x + Math.sin(lean) * len, y + dy - Math.cos(lean) * len);
      ctx.stroke();
    });
  }
  // hairline cracks in the asphalt shoulder
  ctx.strokeStyle = 'rgba(20,20,22,0.55)';
  for (let i = 0; i < 18 * scale; i++) {
    let x = (0.07 + rng() * 0.30) * W;
    let y = rng() * H;
    ctx.lineWidth = Math.max(1, 1.1 * sc);
    ctx.beginPath();
    ctx.moveTo(x, y);
    for (let k = 0; k < 14; k++) {
      x += (rng() - 0.5) * 10 * sc;
      y += (6 + rng() * 14) * sc;
      ctx.lineTo(x, y % H);
    }
    ctx.stroke();
  }
  return canvasTexture(c, renderer, anisotropy);
}

/**
 * Ribbon along a road. Works for the closed main loop and for open spur paths.
 * skip(i): optional predicate that omits the quad between rows i and i+1 (junction gaps).
 */
function buildStrip(road, sections, vMeters, { skip = null, rowFrom = 0 } = {}) {
  const closed = road.closed !== false;
  const n = road.count;
  const rows = closed ? n + 1 : n;
  const K = sections.length;
  const pos = new Float32Array(rows * K * 3);
  const uv = new Float32Array(rows * K * 2);
  for (let i = 0; i < rows; i++) {
    const idx = closed ? i % n : i;
    const x = road.xs[idx];
    const y = road.ys[idx];
    const z = road.zs[idx];
    const lx = road.tz[idx];
    const lz = -road.tx[idx];
    const s = i * road.spacing;
    for (let k = 0; k < K; k++) {
      const sec = sections[k];
      const o = i * K + k;
      pos[o * 3] = x + lx * sec.off;
      pos[o * 3 + 1] = y + sec.dy;
      pos[o * 3 + 2] = z + lz * sec.off;
      uv[o * 2] = sec.u;
      uv[o * 2 + 1] = s / vMeters;
    }
  }
  const index = [];
  for (let i = rowFrom; i < rows - 1; i++) {
    if (skip && skip(i)) continue;
    for (let k = 0; k < K - 1; k++) {
      const a = i * K + k;
      const b = a + 1;
      const c = (i + 1) * K + k;
      const d = c + 1;
      index.push(a, c, b, b, c, d);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setIndex(index);
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

export class Road {
  /**
   * Main loop + spur roads. Draw calls: asphalt (with lane markings), plain asphalt for the spurs and
   * one merged paver mesh for every verge, kerb and skirt.
   */
  constructor(world, scene, renderer, quality = { textureScale: 1, anisotropy: 4 }) {
    this.world = world;
    this.renderer = renderer;
    this.group = new THREE.Group();
    this.group.name = 'road';
    scene.add(this.group);
    this.texKey = '';

    const road = world.road;
    const rh = ROAD.halfWidth;
    const walk = ROAD.walk;
    const curb = ROAD.curb;
    const lift = ROAD.lift;
    const skirt = 0.3;

    this.meshes = { asphalt: [], plain: [], paver: [] };
    this.mats = [];

    // main asphalt (sections ordered right -> left so triangles face up)
    const asphaltSections = [{ off: -rh, dy: lift, u: 0 }, { off: rh, dy: lift, u: 1 }];
    this._add(buildStrip(road, asphaltSections, ASPHALT_REPEAT_M), 'asphalt');

    // verge, kerb face and outer skirt strips for both sides; the side a spur leaves from has a gap
    // at the junction so the spur's asphalt runs flush into the main road
    const gapHalf = rh + 0.6;
    const gapFor = (side) => {
      const ranges = world.spurs.filter((sp) => sp.side === side).map((sp) => [sp.junctionS - gapHalf, sp.junctionS + gapHalf]);
      if (!ranges.length) return null;
      return (i) => {
        const a = i * road.spacing;
        const b = a + road.spacing;
        return ranges.some(([lo, hi]) => a >= lo && b <= hi);
      };
    };
    const geos = [];
    const left = gapFor(1);
    const right = gapFor(-1);
    geos.push(buildStrip(road, [{ off: rh, dy: curb, u: 0 }, { off: rh + walk, dy: curb, u: 1 }], PAVER_REPEAT_M, { skip: left }));
    geos.push(buildStrip(road, [{ off: rh, dy: lift, u: 0.02 }, { off: rh, dy: curb, u: 0.06 }], PAVER_REPEAT_M, { skip: left }));
    geos.push(buildStrip(road, [{ off: rh + walk, dy: curb, u: 0.94 }, { off: rh + walk, dy: curb - skirt, u: 0.98 }], PAVER_REPEAT_M, { skip: left }));
    geos.push(buildStrip(road, [{ off: -(rh + walk), dy: curb, u: 1 }, { off: -rh, dy: curb, u: 0 }], PAVER_REPEAT_M, { skip: right }));
    geos.push(buildStrip(road, [{ off: -rh, dy: curb, u: 0.06 }, { off: -rh, dy: lift, u: 0.02 }], PAVER_REPEAT_M, { skip: right }));
    geos.push(buildStrip(road, [{ off: -(rh + walk), dy: curb - skirt, u: 0.98 }, { off: -(rh + walk), dy: curb, u: 0.94 }], PAVER_REPEAT_M, { skip: right }));

    // spur roads: plain asphalt (rural access roads carry no markings) + the same verges, starting
    // beyond the junction apron so they never overlap the main road's verges
    const spurAsphalt = [];
    for (const sp of world.spurs) {
      const p = sp.path;
      spurAsphalt.push(buildStrip(p, asphaltSections, ASPHALT_REPEAT_M));
      const from = Math.ceil(7.6 / p.spacing);
      const opts = { rowFrom: from };
      geos.push(buildStrip(p, [{ off: rh, dy: curb, u: 0 }, { off: rh + walk, dy: curb, u: 1 }], PAVER_REPEAT_M, opts));
      geos.push(buildStrip(p, [{ off: rh, dy: lift, u: 0.02 }, { off: rh, dy: curb, u: 0.06 }], PAVER_REPEAT_M, opts));
      geos.push(buildStrip(p, [{ off: rh + walk, dy: curb, u: 0.94 }, { off: rh + walk, dy: curb - skirt, u: 0.98 }], PAVER_REPEAT_M, opts));
      geos.push(buildStrip(p, [{ off: -(rh + walk), dy: curb, u: 1 }, { off: -rh, dy: curb, u: 0 }], PAVER_REPEAT_M, opts));
      geos.push(buildStrip(p, [{ off: -rh, dy: curb, u: 0.06 }, { off: -rh, dy: lift, u: 0.02 }], PAVER_REPEAT_M, opts));
      geos.push(buildStrip(p, [{ off: -(rh + walk), dy: curb - skirt, u: 0.98 }, { off: -(rh + walk), dy: curb, u: 0.94 }], PAVER_REPEAT_M, opts));
    }
    if (spurAsphalt.length) this._add(mergeGeometries(spurAsphalt, false), 'plain');
    this._add(mergeGeometries(geos, false), 'paver');
    for (const g of [...geos, ...spurAsphalt]) g.dispose();
    this.built = false;
    this.albedo = null;
    this.albedoKey = '';
    this.pbrTimer = null;
    // Textures/materials are built by the first applyQuality() call (main.js does that right after construction,
    // with the REAL preset): building them here for a default preset and again for the real one doubled the work.
  }

  /**
   * (Re)builds textures and materials when the preset's texture scale / anisotropy / road PBR level changes.
   * roadPBR 0: Lambert (Low).  1: Standard + roughness map.  2: Standard + roughness + normal map.
   */
  applyQuality(q) {
    this.wanted = q;
    const level = q.roadPBR || 0;
    if (!this.built) {
      // first call (start-up): the painted albedo textures + plain Lambert materials now; the normal/roughness maps
      // (pure pixel work) a moment later, so the game becomes usable sooner
      this.built = true;
      this._build(q, 0);
      if (level > 0) this.pbrTimer = setTimeout(() => this._finishPbr(), 60);
      return;
    }
    if (this.pbrTimer) return; // the scheduled build will pick up this.wanted
    this._build(q, level);
  }

  _finishPbr() {
    this.pbrTimer = null;
    this._build(this.wanted, this.wanted.roadPBR || 0);
  }

  /** (Re)builds materials; the painted albedo textures are cached per texture scale / anisotropy. */
  _build(q, level) {
    const key = `${q.textureScale}|${q.anisotropy}|${level}`;
    if (key === this.texKey) return;
    this.texKey = key;
    for (const m of this.mats) {
      for (const t of [m.normalMap, m.roughnessMap]) if (t) t.dispose(); // derived maps only; albedo is cached below
      m.dispose();
    }
    this.mats = [];
    const opts = { scale: q.textureScale, anisotropy: q.anisotropy };
    const akey = `${q.textureScale}|${q.anisotropy}`;
    if (this.albedoKey !== akey) {
      if (this.albedo) for (const t of Object.values(this.albedo)) t.dispose();
      this.albedo = {
        asphalt: makeAsphaltTexture(this.renderer, { ...opts, markings: true }),
        plain: makeAsphaltTexture(this.renderer, { ...opts, markings: false }),
        paver: makeShoulderTexture(this.renderer, opts),
      };
      this.albedoKey = akey;
    }
    const make = (role, tex, mode, extra = {}) => {
      let mat;
      if (level === 0) {
        mat = new THREE.MeshLambertMaterial({ map: tex, ...extra });
      } else {
        const maps = deriveSurfaceMaps(tex.image, {
          mode,
          strength: mode === 'asphalt' ? 5 : 3,
          wantNormal: level >= 2,
          wantRoughness: true,
          renderer: this.renderer,
          anisotropy: q.anisotropy,
        });
        mat = new THREE.MeshStandardMaterial({
          map: tex,
          roughness: 1, // the roughness map carries the values
          metalness: 0,
          envMapIntensity: 0.3, // low: the cool sky reflection otherwise turns shaded asphalt navy
          ...maps,
          ...extra,
        });
        if (maps.normalMap) mat.normalScale = new THREE.Vector2(1, 1);
      }
      this.mats.push(mat);
      for (const mesh of this.meshes[role]) mesh.material = mat;
    };
    make('asphalt', this.albedo.asphalt, 'asphalt');
    make('plain', this.albedo.plain, 'asphalt', { polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
    make('paver', this.albedo.paver, 'paver');
  }

  _add(geo, role) {
    const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial());
    mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    this.group.add(mesh);
    this.meshes[role].push(mesh);
    return mesh;
  }

  /** Delineator posts along both sides (instanced). */
  addPosts(posts) {
    if (!posts.length) return;
    const geo = new THREE.BoxGeometry(0.14, 1.0, 0.14);
    geo.translate(0, 0.5, 0);
    const mat = new THREE.MeshLambertMaterial({ color: 0xf2f0e8 });
    const mesh = new THREE.InstancedMesh(geo, mat, posts.length);
    const capGeo = new THREE.BoxGeometry(0.16, 0.18, 0.16);
    capGeo.translate(0, 0.78, 0);
    const capMat = new THREE.MeshLambertMaterial({ color: 0xe8622c });
    const caps = new THREE.InstancedMesh(capGeo, capMat, posts.length);
    const m = new THREE.Matrix4();
    posts.forEach((p, i) => {
      m.makeTranslation(p.x, p.y, p.z);
      mesh.setMatrixAt(i, m);
      caps.setMatrixAt(i, m);
    });
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.computeBoundingSphere();
    caps.computeBoundingSphere();
    this.group.add(mesh, caps);
    this.posts = [mesh, caps];
  }
}
