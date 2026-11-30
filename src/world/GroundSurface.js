import * as THREE from 'three';
import { mulberry32 } from '../util/math.js';

// Terrain surface detail.
//
// The terrain keeps its per-vertex macro colour (the Stage A palette decides hue, dry/lush areas, forest
// floor ...). On top of it ONE packed detail texture adds fine structure:
//     R = grass   G = soil   B = rock   A = gravel        (greyscale, mean 0.5)
// A per-vertex weight vector picks the layer, so a single texture fetch covers all four ground types.
// Procedural textures are generated at start-up. If CC0 photographs are present in
// public/textures/ground/ they replace the matching channel (see upgradeDetailFromPhotos).

// ------------------------------------------------------------------ pure helpers (unit tested)

/**
 * Ground-type weights from the terrain classifier. Everything is 0..1; the result sums to 1.
 * grass is whatever the other three leave over.
 */
export function splatWeights({ soil = 0, rock = 0, gravel = 0 }, out = [0, 0, 0, 0]) {
  const c = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
  let s = c(soil);
  let r = c(rock);
  let g = c(gravel);
  const sum = s + r + g;
  if (sum > 1) {
    s /= sum;
    r /= sum;
    g /= sum;
  }
  out[0] = 1 - (s + r + g); // grass
  out[1] = s;
  out[2] = r;
  out[3] = g;
  return out;
}

/** Shifts a channel so its mean is 0.5 and scales it to the given spread, then clamps to 0..1. */
export function normalizeChannel(values, spread = 0.25) {
  const n = values.length;
  let mean = 0;
  for (let i = 0; i < n; i++) mean += values[i];
  mean /= n;
  let varSum = 0;
  for (let i = 0; i < n; i++) varSum += (values[i] - mean) ** 2;
  const std = Math.sqrt(varSum / n) || 1;
  const k = spread / std;
  for (let i = 0; i < n; i++) {
    const v = 0.5 + (values[i] - mean) * k;
    values[i] = v < 0 ? 0 : v > 1 ? 1 : v;
  }
  return values;
}

// ------------------------------------------------------------------ procedural detail

const colTables = new Map();
function columnTable(size, freq) {
  const key = size * 1000 + freq;
  let t = colTables.get(key);
  if (!t) {
    const cell = size / freq;
    const x0 = new Int32Array(size);
    const x1 = new Int32Array(size);
    const sx = new Float32Array(size);
    for (let x = 0; x < size; x++) {
      const fx = x / cell;
      const i0 = Math.floor(fx);
      const tx = fx - i0;
      x0[x] = i0 % freq;
      x1[x] = (i0 + 1) % freq;
      sx[x] = tx * tx * (3 - 2 * tx);
    }
    t = { x0, x1, sx };
    colTables.set(key, t);
  }
  return t;
}

/** Tileable value noise: `freq` lattice cells across the texture, wrapping at the edges. */
function periodicNoise(size, freq, rng) {
  const lat = new Float32Array(freq * freq);
  for (let i = 0; i < lat.length; i++) lat[i] = rng();
  const out = new Float32Array(size * size);
  const cell = size / freq;
  const { x0: X0, x1: X1, sx: SX } = columnTable(size, freq);
  for (let y = 0; y < size; y++) {
    const fy = y / cell;
    const y0 = Math.floor(fy);
    const ty = fy - y0;
    const sy = ty * ty * (3 - 2 * ty);
    const ya = (y0 % freq) * freq;
    const yb = ((y0 + 1) % freq) * freq;
    const row = y * size;
    for (let x = 0; x < size; x++) {
      const xa = X0[x];
      const xb = X1[x];
      const sx = SX[x];
      const la = lat[ya + xa];
      const lb = lat[yb + xa];
      const a = la + (lat[ya + xb] - la) * sx;
      const b = lb + (lat[yb + xb] - lb) * sx;
      out[row + x] = a + (b - a) * sy;
    }
  }
  return out;
}

function fbm(size, octaves, rng) {
  // octaves: [[freq, weight], ...]
  const out = new Float32Array(size * size);
  for (const [freq, w] of octaves) {
    const n = periodicNoise(size, freq, rng);
    for (let i = 0; i < out.length; i++) out[i] += (n[i] - 0.5) * w;
  }
  return out;
}

const wrap = (v, size) => ((v % size) + size) % size;

function grassChannel(size, rng) {
  const f = fbm(size, [[4, 0.5], [12, 0.4], [32, 0.32], [96, 0.24]], rng);
  const strokes = Math.floor((size * size) / 70);
  for (let s = 0; s < strokes; s++) {
    let x = rng() * size;
    let y = rng() * size;
    const ang = rng() * Math.PI * 2; // seen from above, blades lean in every direction
    const len = size * (0.006 + rng() * 0.012);
    const val = (rng() - 0.45) * 0.45;
    const dx = Math.sin(ang);
    const dy = -Math.cos(ang);
    for (let i = 0; i < len; i++) {
      const k = 1 - i / len;
      const idx = wrap(Math.round(y), size) * size + wrap(Math.round(x), size);
      f[idx] += val * k;
      x += dx;
      y += dy;
    }
  }
  return normalizeChannel(f, 0.17);
}

function soilChannel(size, rng) {
  const f = fbm(size, [[3, 0.5], [9, 0.42], [27, 0.34], [81, 0.28], [162, 0.2]], rng);
  const clods = Math.floor((size * size) / 500);
  for (let c = 0; c < clods; c++) {
    const cx = rng() * size;
    const cy = rng() * size;
    const r = 1.5 + rng() * (size / 180);
    const val = (rng() - 0.5) * 0.7;
    for (let y = -Math.ceil(r); y <= Math.ceil(r); y++) {
      for (let x = -Math.ceil(r); x <= Math.ceil(r); x++) {
        const d = Math.hypot(x, y) / r;
        if (d > 1) continue;
        f[wrap(Math.round(cy + y), size) * size + wrap(Math.round(cx + x), size)] += val * (1 - d * d);
      }
    }
  }
  return normalizeChannel(f, 0.17);
}

function rockChannel(size, rng) {
  const base = fbm(size, [[2, 0.5], [5, 0.42], [13, 0.34], [37, 0.24]], rng);
  const ridge = fbm(size, [[3, 1], [9, 0.5]], rng);
  const cracks = periodicNoise(size, 6, rng);
  const warp = periodicNoise(size, 3, rng);
  const out = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      const strata = Math.sin((y / size) * Math.PI * 2 * 7 + warp[i] * 9) * 0.07; // loose bedding planes
      const r = 1 - Math.abs(ridge[i]) * 2;
      const crack = 1 - Math.min(1, Math.abs(cracks[i] - 0.5) / 0.012); // thin dark fissures
      out[i] = base[i] + r * 0.12 + strata - crack * 0.5;
    }
  }
  return normalizeChannel(out, 0.19);
}

function gravelChannel(size, rng) {
  const out = new Float32Array(size * size);
  const bg = fbm(size, [[16, 0.25]], rng);
  for (let i = 0; i < out.length; i++) out[i] = -0.25 + bg[i];
  const count = Math.floor((size * size) / 380);
  for (let p = 0; p < count; p++) {
    const cx = rng() * size;
    const cy = rng() * size;
    const r = size * (0.004 + rng() * 0.007);
    const tone = (rng() - 0.5) * 0.35;
    const R = Math.ceil(r);
    for (let y = -R; y <= R; y++) {
      for (let x = -R; x <= R; x++) {
        const d = Math.hypot(x, y) / r;
        if (d > 1) continue;
        const h = Math.sqrt(1 - d * d);
        const lit = 0.55 + 0.45 * (-(x + y) / (r * 1.6)); // light from the upper left
        const v = 0.15 + tone + h * 0.55 * lit;
        const idx = wrap(Math.round(cy + y), size) * size + wrap(Math.round(cx + x), size);
        if (v > out[idx]) out[idx] = v;
      }
    }
  }
  return normalizeChannel(out, 0.2);
}

/** Packed RGBA detail data (grass, soil, rock, gravel). Pure typed-array code: also runs inside a Web Worker. */
export function generateDetailData(size, seed = 11) {
  const rng = mulberry32(seed);
  const chans = [grassChannel(size, rng), soilChannel(size, rng), rockChannel(size, rng), gravelChannel(size, rng)];
  const data = new Uint8Array(size * size * 4);
  for (let c = 0; c < 4; c++) {
    const ch = chans[c];
    for (let i = 0; i < ch.length; i++) data[i * 4 + c] = Math.round(ch[i] * 255);
  }
  return data;
}

function detailTexture(data, size) {
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

/** Synchronous version (tests, fallback). */
export function makeDetailPack(size, seed = 11) {
  return detailTexture(generateDetailData(size, seed), size);
}

/**
 * Neutral texture (value 0.5 = "no detail") that is filled in when the Web Worker delivers the real data,
 * so generating the detail never blocks the page. Falls back to generating on the main thread.
 */
export function makeDetailPackAsync(size, seed = 11) {
  const flat = new Uint8Array(size * size * 4).fill(128);
  const tex = detailTexture(flat, size);
  const apply = (data) => {
    tex.image.data.set(data);
    tex.needsUpdate = true;
  };
  tex.userData.ready = new Promise((resolve) => {
    const fallback = () => {
      apply(generateDetailData(size, seed));
      resolve();
    };
    try {
      if (typeof Worker === 'undefined') return setTimeout(fallback, 0);
      const worker = new Worker(new URL('./detailWorker.js', import.meta.url), { type: 'module' });
      worker.onmessage = (e) => {
        apply(new Uint8Array(e.data.buffer));
        worker.terminate();
        resolve();
      };
      worker.onerror = () => {
        worker.terminate();
        fallback();
      };
      worker.postMessage({ size, seed });
    } catch {
      setTimeout(fallback, 0);
    }
  });
  return tex;
}

// ------------------------------------------------------------------ photo upgrade (optional CC0 files)

const CHANNELS = ['grass', 'soil', 'rock', 'gravel'];

function loadImage(url) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

/** Box blur on a square float image (separable, wrapping) – used to remove baked-in lighting from a photo. */
function boxBlur(src, size, radius) {
  const tmp = new Float32Array(src.length);
  const out = new Float32Array(src.length);
  const n = radius * 2 + 1;
  for (let y = 0; y < size; y++) {
    let acc = 0;
    for (let k = -radius; k <= radius; k++) acc += src[y * size + wrap(k, size)];
    for (let x = 0; x < size; x++) {
      tmp[y * size + x] = acc / n;
      acc += src[y * size + wrap(x + radius + 1, size)] - src[y * size + wrap(x - radius, size)];
    }
  }
  for (let x = 0; x < size; x++) {
    let acc = 0;
    for (let k = -radius; k <= radius; k++) acc += tmp[wrap(k, size) * size + x];
    for (let y = 0; y < size; y++) {
      out[y * size + x] = acc / n;
      acc += tmp[wrap(y + radius + 1, size) * size + x] - tmp[wrap(y - radius, size) * size + x];
    }
  }
  return out;
}

/** Photo -> greyscale detail: luminance, large-scale lighting removed, contrast normalised. */
export function photoToDetail(rgba, size) {
  const lum = new Float32Array(size * size);
  for (let i = 0; i < lum.length; i++) lum[i] = (0.2126 * rgba[i * 4] + 0.7152 * rgba[i * 4 + 1] + 0.0722 * rgba[i * 4 + 2]) / 255;
  const low = boxBlur(lum, size, Math.max(4, Math.round(size / 24)));
  for (let i = 0; i < lum.length; i++) lum[i] -= low[i];
  return normalizeChannel(lum, 0.17);
}

/**
 * Replaces channels of the detail pack with the photographs in `urls` ({ grass, soil, rock, gravel } -> url).
 * Channels without a photo keep their procedural texture. Returns the channels that were replaced.
 */
export async function upgradeDetailFromPhotos(tex, size, urls = {}) {
  const done = [];
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  for (let c = 0; c < 4; c++) {
    const url = urls[CHANNELS[c]];
    if (!url) continue;
    const img = await loadImage(url);
    if (!img) continue;
    ctx.drawImage(img, 0, 0, size, size);
    const detail = photoToDetail(ctx.getImageData(0, 0, size, size).data, size);
    const data = tex.image.data;
    for (let i = 0; i < detail.length; i++) data[i * 4 + c] = Math.round(detail[i] * 255);
    done.push(CHANNELS[c]);
    tex.needsUpdate = true;
    await new Promise((r) => setTimeout(r, 0)); // keep the page responsive between large photos
  }
  return done;
}

// ------------------------------------------------------------------ terrain material

const DETAIL_METRES = 5; // one repeat of the packed texture covers this many metres

/**
 * Lambert material whose fragment shader multiplies the vertex colour by the packed detail.
 *   level 1 (Low)    : 1 fetch, detail fades with distance
 *   level 2 (Medium) : 2 fetches at incommensurate scales/rotation + noise -> no visible tiling
 *   level 3 (High+)  : level 2 + light-reactive bump (screen-space derivative) + side projection on cliffs
 */
export function makeTerrainMaterial(detailTex, level, anisotropy = 4) {
  detailTex.anisotropy = anisotropy;
  const mat = new THREE.MeshLambertMaterial({
    vertexColors: true,
    side: THREE.DoubleSide, // skirts have mixed winding; the terrain surface itself never shows its back
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
  });
  mat.userData.detailLevel = level;
  mat.customProgramCacheKey = () => `terrain-detail-${level}`;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.tDetail = { value: detailTex };
    shader.uniforms.uDetailScale = { value: 1 / DETAIL_METRES };
    shader.defines = { ...(shader.defines || {}), DETAIL_LEVEL: level };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 aSplat;\nvarying vec4 vSplat;\nvarying vec3 vWPos;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSplat = aSplat;\nvWPos = position;'); // terrain tiles sit at the world origin
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
uniform sampler2D tDetail;
uniform float uDetailScale;
varying vec4 vSplat;
varying vec3 vWPos;
float tHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float tNoise(vec2 p) {
  vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(tHash(i), tHash(i + vec2(1.0, 0.0)), f.x), mix(tHash(i + vec2(0.0, 1.0)), tHash(i + vec2(1.0, 1.0)), f.x), f.y);
}
float tDetailAt(vec2 uvTop, vec3 wpos, float dist, out vec4 w4) {
  w4 = vSplat;
  vec4 d = texture2D(tDetail, uvTop);
  #if DETAIL_LEVEL >= 2
    // second sample: rotated ~31 degrees, scaled by an irrational-ish factor, blended by low-frequency noise
    const mat2 R = mat2(0.857, -0.515, 0.515, 0.857);
    vec4 d2 = texture2D(tDetail, R * uvTop * 0.377 + vec2(0.31, 0.77));
    d = mix(d, d2, 0.35 + 0.3 * tNoise(wpos.xz * 0.045));
  #endif
  float g = dot(d, w4);
  return g;
}`
      )
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
{
  float tDist = length(vViewPosition);
  vec2 uvTop = vWPos.xz * uDetailScale;
  vec4 w4;
  float g = tDetailAt(uvTop, vWPos, tDist, w4);
  #if DETAIL_LEVEL >= 3
    // cliffs: project the rock channel from the side so it is not stretched down the slope
    if (w4.b > 0.05) {
      vec2 uvSide = vec2(vWPos.x + vWPos.z, vWPos.y) * uDetailScale;
      float rs = texture2D(tDetail, uvSide).b;
      g += (rs - texture2D(tDetail, uvTop).b) * w4.b * smoothstep(0.1, 0.5, w4.b);
    }
  #endif
  float fade = 1.0 - smoothstep(70.0, 260.0, tDist);
  float amp = (DETAIL_LEVEL >= 2 ? 1.5 : 1.25) * fade;
  // macro breakup so large meadows are not one even tone
  float macro = 1.0 + (tNoise(vWPos.xz * 0.011) - 0.5) * 0.16;
  diffuseColor.rgb *= (1.0 + (g - 0.5) * amp) * macro;
  terrainG = g;
}`
      );
    // declare the bump height early (used after normals are known)
    shader.fragmentShader = shader.fragmentShader.replace('void main() {', 'float terrainG;\nvoid main() {');
    if (level >= 3) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <normal_fragment_maps>',
        /* glsl */ `#include <normal_fragment_maps>
{
  // light-reactive micro relief from the same detail value: the low sun rakes across grains and pebbles
  vec2 dH = vec2(dFdx(terrainG), dFdy(terrainG));
  vec3 sx = dFdx(-vViewPosition);
  vec3 sy = dFdy(-vViewPosition);
  vec3 r1 = cross(sy, normal);
  vec3 r2 = cross(normal, sx);
  float det = dot(sx, r1);
  vec3 grad = sign(det) * (dH.x * r1 + dH.y * r2);
  float bumpFade = 1.0 - smoothstep(25.0, 110.0, length(vViewPosition));
  normal = normalize(abs(det) * normal - grad * 0.05 * bumpFade);
}`
      );
    }
  };
  return mat;
}
