import { loadJSON, saveJSON } from './storage.js';

/**
 * Graphics presets. Everything the renderer needs to scale lives here and can be switched at
 * runtime. Low is designed for integrated GPUs / old laptops: no shadow map (a cheap blob shadow
 * instead), half the vegetation, short view distance, small textures, sub-native resolution.
 *
 * pixel ratio = min(devicePixelRatio * renderScale, maxPixelRatio, 1.5)
 */
export const QUALITY = {
  low: {
    label: 'Low',
    renderScale: 0.75,
    maxPixelRatio: 1,
    shadows: false, // blob shadow under the truck instead of a shadow map
    truckDetail: false, // hide the truck's polish layer (small hardware, seals, LED parts): about a third fewer draw calls
    truckClearcoat: false, // plain PBR paint instead of clear-coat
    shadowMapSize: 1024,
    shadowExtent: 48,
    treesCastShadow: false,
    buildingsCastShadow: false,
    treeFraction: 0.35,
    bushFraction: 0.25,
    tuftDistance: 0, // grass tufts off
    viewDistance: 230,
    lodDistance: 32,
    bushDistance: 55,
    terrainHiDistance: 60,
    fogDensity: 0.0068,
    clouds: false,
    textureScale: 0.5,
    anisotropy: 1,
    terrainDetail: 1, // 1 single detail fetch, 2 anti-tiled, 3 + light-reactive bump and cliff projection
    detailTex: 512, // packed ground-detail texture size (px)
    roadPBR: 0, // 0 Lambert, 1 Standard + roughness, 2 Standard + roughness + normal map
    birch: false,
    minimapHz: 6,
    post: 'off', // no post-processing: the scene renders straight to the screen
    bloom: 0,
    vignette: 0,
  },
  medium: {
    label: 'Medium',
    renderScale: 1,
    maxPixelRatio: 1.25,
    shadows: true,
    shadowMapSize: 1024,
    shadowExtent: 48,
    treesCastShadow: false,
    buildingsCastShadow: true,
    treeFraction: 0.65,
    bushFraction: 0.6,
    tuftDistance: 45,
    viewDistance: 310,
    lodDistance: 55,
    bushDistance: 100,
    terrainHiDistance: 110,
    fogDensity: 0.0052,
    clouds: true,
    textureScale: 0.75,
    anisotropy: 4,
    terrainDetail: 2, // 1 single detail fetch, 2 anti-tiled, 3 + light-reactive bump and cliff projection
    detailTex: 1024, // packed ground-detail texture size (px)
    roadPBR: 1, // 0 Lambert, 1 Standard + roughness, 2 Standard + roughness + normal map
    birch: true,
    minimapHz: 10,
    post: 'grade', // one full-screen pass: grade + dither, no bloom
    bloom: 0,
    vignette: 0,
  },
  high: {
    label: 'High',
    renderScale: 1,
    maxPixelRatio: 1.25,
    shadows: true,
    shadowMapSize: 2048,
    shadowExtent: 56,
    treesCastShadow: true,
    buildingsCastShadow: true,
    treeFraction: 0.9,
    bushFraction: 0.9,
    tuftDistance: 85,
    viewDistance: 400,
    lodDistance: 85,
    bushDistance: 150,
    terrainHiDistance: 150,
    fogDensity: 0.0044,
    clouds: true,
    textureScale: 1,
    anisotropy: 8,
    terrainDetail: 3, // 1 single detail fetch, 2 anti-tiled, 3 + light-reactive bump and cliff projection
    detailTex: 1024, // packed ground-detail texture size (px)
    roadPBR: 2, // 0 Lambert, 1 Standard + roughness, 2 Standard + roughness + normal map
    birch: true,
    minimapHz: 12,
    post: 'full', // grade + subtle quarter-resolution bloom
    bloom: 0.14,
    vignette: 0.07,
  },
  ultra: {
    label: 'Ultra',
    renderScale: 1.25,
    maxPixelRatio: 1.5,
    shadows: true,
    shadowMapSize: 3072,
    shadowExtent: 64,
    treesCastShadow: true,
    buildingsCastShadow: true,
    treeFraction: 1,
    bushFraction: 1,
    tuftDistance: 130,
    viewDistance: 480,
    lodDistance: 115,
    bushDistance: 180,
    terrainHiDistance: 190,
    fogDensity: 0.0038,
    clouds: true,
    textureScale: 1,
    anisotropy: 16,
    terrainDetail: 3, // 1 single detail fetch, 2 anti-tiled, 3 + light-reactive bump and cliff projection
    detailTex: 1024, // packed ground-detail texture size (px)
    roadPBR: 2, // 0 Lambert, 1 Standard + roughness, 2 Standard + roughness + normal map
    birch: true,
    minimapHz: 15,
    post: 'full',
    bloom: 0.18,
    vignette: 0.08,
  },
};

/** Post-processing mode for a preset ('off' | 'grade' | 'full'), honouring a ?post= override. */
export function postModeFor(q, override = null) {
  return override || q.post || 'off';
}

export const QUALITY_ORDER = ['low', 'medium', 'high', 'ultra'];
export const MAX_PIXEL_RATIO = 1.5;
export const MIN_RENDER_SCALE = 0.5;

/** Final renderer pixel ratio for a preset on a given display (scaleOverride: adaptive / debug scale). */
export function pixelRatioFor(q, devicePixelRatio = 1, scaleOverride = null) {
  const scale = scaleOverride == null ? q.renderScale : scaleOverride;
  return Math.max(0.4, Math.min(devicePixelRatio * scale, q.maxPixelRatio, MAX_PIXEL_RATIO));
}

const DEFAULTS = { quality: null, auto: true, destination: 'warehouse' };

export const settings = loadJSON('settings.v2', DEFAULTS);
if (settings.quality && !QUALITY[settings.quality]) settings.quality = null;

export function saveSettings() {
  saveJSON('settings.v2', {
    quality: settings.quality,
    auto: settings.auto,
    destination: settings.destination,
  });
}

/** Debug / testing overrides from the URL: ?preset=low&scale=0.5 (e.g. to simulate a weaker GPU). */
export function urlOverrides() {
  const out = { preset: null, scale: null, post: null };
  try {
    const p = new URLSearchParams(globalThis.location ? globalThis.location.search : '');
    const preset = p.get('preset');
    if (preset && QUALITY[preset]) out.preset = preset;
    const post = p.get('post'); // ?post=off|grade|full: force a post-processing mode (A/B comparisons)
    if (post === 'off' || post === 'grade' || post === 'full') out.post = post;
    const scale = parseFloat(p.get('scale'));
    if (Number.isFinite(scale) && scale >= 0.25 && scale <= 1.5) out.scale = scale;
  } catch {
    /* no URL available (tests) */
  }
  return out;
}

export function currentQuality() {
  return QUALITY[settings.quality] || QUALITY.medium;
}
