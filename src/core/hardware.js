// Hardware detection: picks a sensible default graphics preset from what the browser reveals.
// Heuristics only - the adaptive governor (AdaptiveQuality.js) corrects any misjudgement at runtime.

export const ORDER = ['low', 'medium', 'high', 'ultra'];
const lower = (p, cap) => (ORDER.indexOf(p) > ORDER.indexOf(cap) ? cap : p);
const step = (p, n) => ORDER[Math.max(0, Math.min(ORDER.length - 1, ORDER.indexOf(p) + n))];

/** GPU description string -> { tier, preset, reason } */
export function classifyGpu(raw = '') {
  const g = String(raw).toLowerCase();
  if (!g) return { tier: 'unknown', preset: 'medium', reason: 'GPU not reported' };
  if (/swiftshader|llvmpipe|softpipe|software|basic render|microsoft basic/.test(g)) {
    return { tier: 'software', preset: 'low', reason: 'software rendering (no GPU acceleration)' };
  }
  let m;
  // NVIDIA
  if ((m = g.match(/(rtx|gtx)\s*(\d{3,4})/))) {
    const kind = m[1];
    const n = parseInt(m[2], 10);
    if (kind === 'rtx') {
      if (n >= 4070 || (n >= 3070 && n < 4000)) return { tier: 'high-end', preset: 'ultra', reason: `NVIDIA RTX ${n}` };
      return { tier: 'mid', preset: 'high', reason: `NVIDIA RTX ${n}` };
    }
    if (n >= 1600 || (n >= 1060 && n < 1600)) return { tier: 'mid', preset: 'high', reason: `NVIDIA GTX ${n}` };
    if (n >= 900) return { tier: 'entry', preset: 'medium', reason: `NVIDIA GTX ${n}` };
    return { tier: 'weak', preset: 'low', reason: `NVIDIA GTX ${n}` };
  }
  if (/geforce\s*(mx|gt)\s*\d+/.test(g)) return { tier: 'weak', preset: 'low', reason: 'entry NVIDIA GPU' };
  // AMD discrete
  if ((m = g.match(/radeon\s*(?:\(tm\)\s*)?(?:pro\s*)?rx\s*(\d{3,4})/))) {
    const n = parseInt(m[1], 10);
    if (n >= 6800) return { tier: 'high-end', preset: 'ultra', reason: `AMD RX ${n}` };
    if (n >= 5500) return { tier: 'mid', preset: 'high', reason: `AMD RX ${n}` };
    return { tier: 'entry', preset: 'medium', reason: `AMD RX ${n}` };
  }
  // Apple
  if (/apple\s*m\d/.test(g)) {
    if (/pro|max|ultra/.test(g)) return { tier: 'high-end', preset: 'ultra', reason: 'Apple M-series Pro/Max' };
    return { tier: 'mid', preset: 'high', reason: 'Apple M-series' };
  }
  if (/apple\s*gpu/.test(g)) return { tier: 'integrated', preset: 'medium', reason: 'Apple GPU' };
  // Intel
  if (/intel.*arc/.test(g)) return { tier: 'mid', preset: 'medium', reason: 'Intel Arc' };
  if (/iris\s*(xe|plus|pro)|iris\(r\)\s*xe/.test(g)) return { tier: 'integrated', preset: 'medium', reason: 'Intel Iris Xe class integrated GPU' };
  if (/intel/.test(g)) return { tier: 'weak', preset: 'low', reason: 'Intel integrated graphics' };
  // AMD APUs / mobile SoCs
  if (/radeon\s*(\(tm\)\s*)?(graphics|vega\s*\d+|r[2-7]\b)/.test(g)) return { tier: 'weak', preset: 'low', reason: 'AMD integrated graphics' };
  if (/radeon\s*(6[0-9]{2}m|7[0-9]{2}m)/.test(g)) return { tier: 'integrated', preset: 'medium', reason: 'AMD Radeon 600M/700M integrated' };
  if (/mali|adreno|powervr|videocore|tegra|immortalis/.test(g)) return { tier: 'weak', preset: 'low', reason: 'mobile GPU' };
  return { tier: 'unknown', preset: 'medium', reason: 'unrecognised GPU' };
}

/**
 * Chooses a preset. input: { gpu: string, cores: number, memory: number (GB, optional), screenPixels: number, mobile: boolean }
 */
export function pickPreset({ gpu = '', cores = 4, memory = 8, screenPixels = 1920 * 1080, mobile = false } = {}) {
  const c = classifyGpu(gpu);
  let preset = c.preset;
  const notes = [c.reason];
  if (mobile) {
    preset = lower(preset, 'low');
    notes.push('mobile device');
  }
  if (cores <= 2 || memory <= 2) {
    preset = lower(preset, 'low');
    notes.push('low CPU/RAM');
  } else if (cores <= 4 || memory <= 4) {
    preset = lower(preset, 'medium');
    notes.push('modest CPU/RAM');
  }
  if (screenPixels > 2560 * 1440 * 1.2 && c.tier !== 'high-end') {
    preset = step(preset, -1);
    notes.push('4K-class display');
  }
  return { preset, tier: c.tier, reason: notes.join(', ') };
}

/** Reads what the browser exposes. Works with a WebGLRenderer; everything is optional. */
export function readHardware(renderer) {
  let gpu = '';
  try {
    const gl = renderer.getContext();
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    gpu = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : String(gl.getParameter(gl.RENDERER));
  } catch {
    /* unknown */
  }
  const nav = typeof navigator !== 'undefined' ? navigator : {};
  const scr = typeof screen !== 'undefined' ? screen : { width: 1920, height: 1080 };
  const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
  return {
    gpu,
    cores: nav.hardwareConcurrency || 4,
    memory: nav.deviceMemory || 8,
    screenPixels: scr.width * scr.height * dpr * dpr,
    mobile: /android|iphone|ipad|mobile/i.test(nav.userAgent || ''),
  };
}
