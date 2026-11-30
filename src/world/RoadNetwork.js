// Spur roads that branch off the main loop at real T-junctions and end at destination sites
// (fuel stop, warehouses, town, sawmill). Pure data / maths - no Three.js.
//
// For each spur a deterministic search tries junction positions, sides, bearings and lengths and
// keeps the first candidate that is drivable (grade, curve radius), keeps clear of the main road
// and of other sites, and ends on reasonably level land.

import { RoadPath } from './RoadPath.js';
import { clamp, lerp, smoothstep } from '../util/math.js';

export const PAD_BLEND = 18; // metres over which terrain blends into a site's flat pad

export const SPUR_SPECS = [
  { id: 'fuel', name: 'Highway Fuel Stop', kind: 'fuel', frac: 0.085, length: [90, 115], r: 24, gravel: 1 },
  { id: 'warehouse', name: 'Riverside Warehouses', kind: 'warehouse', frac: 0.3, length: [200, 260], r: 46, gravel: 1 },
  { id: 'town', name: 'Fox Hollow', kind: 'town', frac: 0.55, length: [230, 300], r: 58, gravel: 0.25 },
  { id: 'lumber', name: 'Pinewood Sawmill', kind: 'lumber', frac: 0.78, length: [190, 250], r: 40, gravel: 1 },
];

const OFFSETS = [0, 30, -30, 60, -60, 100, -100, 150, -150, 220, -220, 300, -300];
const TWEAKS = [0, 0.3, -0.3, 0.6, -0.6, 0.9, -0.9];
const SPACING = 2.5;

function smoothArray(h, windowSteps, passes) {
  const n = h.length;
  let cur = Float64Array.from(h);
  for (let p = 0; p < passes; p++) {
    const out = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      let sum = 0;
      let cnt = 0;
      for (let k = -windowSteps; k <= windowSteps; k++) {
        const j = Math.min(n - 1, Math.max(0, i + k));
        sum += cur[j];
        cnt++;
      }
      out[i] = sum / cnt;
    }
    cur = out;
  }
  return cur;
}

/** Heights for a spur: follows the land (smoothed), meets the main road at the junction, flat in the site pad. */
function spurHeights(world, path, yJunction, padRadius) {
  const n = path.count;
  const raw = new Float64Array(n);
  for (let i = 0; i < n; i++) raw[i] = world.macroHeight(path.xs[i], path.zs[i]);
  const sm = smoothArray(raw, Math.round(30 / path.spacing), 3);
  const ys = new Float64Array(n);
  for (let i = 0; i < n; i++) ys[i] = lerp(yJunction, sm[i], smoothstep(0, 45, i * path.spacing));
  const yEnd = ys[n - 1];
  const sEnd = (n - 1) * path.spacing;
  for (let i = 0; i < n; i++) {
    const dEnd = sEnd - i * path.spacing;
    ys[i] = lerp(ys[i], yEnd, 1 - smoothstep(padRadius, padRadius + 45, dEnd));
  }
  return ys;
}

function evaluate(world, ROAD, spec, junctionS, side, tweak, length, accepted) {
  const p = world.road.pointAt(junctionS, {});
  const lx = p.tz * side;
  const lz = -p.tx * side; // outward from the main road
  const edge = ROAD.halfWidth - 0.05;
  const start = { x: p.x + lx * edge, z: p.z + lz * edge };
  const rot = (a) => ({ x: lx * Math.cos(a) - lz * Math.sin(a), z: lx * Math.sin(a) + lz * Math.cos(a) });
  const dA = rot(tweak * 0.5);
  const dB = rot(tweak);
  // the first 22 m run straight out at right angles so the junction is a clean T
  const p0 = { x: start.x + lx * 8, z: start.z + lz * 8 };
  const p1 = { x: start.x + lx * 22, z: start.z + lz * 22 };
  const p2 = { x: p1.x + dA.x * length * 0.4, z: p1.z + dA.z * length * 0.4 };
  const p3 = { x: p2.x + dB.x * length * 0.6, z: p2.z + dB.z * length * 0.6 };
  const path = new RoadPath([start, p0, p1, p2, p3], { spacing: SPACING, closed: false });
  const n = path.count;
  const tmp = {};

  // keep clear of the main road after the junction apron, and of the other spurs
  for (let i = 0; i < n; i++) {
    const s = i * path.spacing;
    if (s < 45) continue;
    world.road.nearest(path.xs[i], path.zs[i], tmp, 120);
    if (tmp.dist < 34) return null;
    for (const o of accepted) {
      o.path.nearest(path.xs[i], path.zs[i], tmp, 80);
      if (tmp.dist < 34 && tmp.s > 45) return null;
    }
  }
  // curve radius
  for (let i = 0; i + 4 < n; i += 2) {
    const dth = Math.abs(Math.atan2(path.tx[i] * path.tz[i + 4] - path.tz[i] * path.tx[i + 4], path.tx[i] * path.tx[i + 4] + path.tz[i] * path.tz[i + 4]));
    if (dth > 1e-6 && (4 * path.spacing) / dth < 22) return null;
  }
  // site pad must be clear of the main road and of other pads
  const ex = path.xs[n - 1];
  const ez = path.zs[n - 1];
  world.road.nearest(ex, ez, tmp, 300);
  if (tmp.dist < spec.r + PAD_BLEND + 14) return null;
  for (const o of accepted) if (Math.hypot(o.site.x - ex, o.site.z - ez) < spec.r + o.site.r + 2 * PAD_BLEND + 10) return null;

  // level land at the site: limit how much earth the pad has to cut or fill
  let lo = Infinity;
  let hi = -Infinity;
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * Math.PI * 2;
    const h = world.macroHeight(ex + Math.cos(a) * spec.r, ez + Math.sin(a) * spec.r);
    lo = Math.min(lo, h);
    hi = Math.max(hi, h);
  }
  if (hi - lo > 9) return null;

  const ys = spurHeights(world, path, p.y, spec.r);
  let maxGrade = 0;
  for (let i = 1; i < n; i++) maxGrade = Math.max(maxGrade, Math.abs(ys[i] - ys[i - 1]) / path.spacing);
  if (maxGrade > 0.075) return null;
  path.setHeights(ys);
  return { path, junctionS, side, maxGrade, startX: start.x, startZ: start.z };
}

/** Builds world.spurs, world.junctions, world.sites and world.pads. */
export function buildNetwork(world, ROAD) {
  const L = world.road.length;
  const accepted = [];
  const usedS = [];
  const spawnS = 30;
  const circ = (a, b) => {
    const d = Math.abs(a - b) % L;
    return Math.min(d, L - d);
  };
  for (const spec of SPUR_SPECS) {
    let found = null;
    outer: for (const off of OFFSETS) {
      const s = (((spec.frac * L + off) % L) + L) % L;
      if (circ(s, spawnS) < 70) continue;
      if (usedS.some((u) => circ(u, s) < 110)) continue;
      // keep the junction on a fairly straight stretch of the main road
      const a = world.road.pointAt(s - 18, {});
      const b = world.road.pointAt(s + 18, {});
      if (Math.abs(a.tx * b.tz - a.tz * b.tx) > 0.1) continue;
      for (const side of [1, -1]) {
        for (const tweak of TWEAKS) {
          for (const len of spec.length) {
            const site = { x: 0, z: 0, r: spec.r };
            const cand = evaluate(world, ROAD, spec, s, side, tweak * side, len, accepted);
            if (!cand) continue;
            const n = cand.path.count;
            site.x = cand.path.xs[n - 1];
            site.z = cand.path.zs[n - 1];
            cand.site = site;
            found = cand;
            break outer;
          }
        }
      }
    }
    if (!found) throw new Error(`Could not place spur road for ${spec.id}`);
    const path = found.path;
    const n = path.count;
    const site = {
      id: spec.id,
      name: spec.name,
      kind: spec.kind,
      x: path.xs[n - 1],
      z: path.zs[n - 1],
      y: path.ys[n - 1],
      tx: path.tx[n - 1],
      tz: path.tz[n - 1],
      r: spec.r,
      gravel: spec.gravel,
      spur: accepted.length,
    };
    found.site = site;
    found.id = spec.id;
    found.name = spec.name;
    accepted.push(found);
    usedS.push(found.junctionS);
    const jp = world.road.pointAt(found.junctionS, {});
    world.junctions.push({ id: spec.id, s: found.junctionS, x: jp.x, z: jp.z, side: found.side, spur: accepted.length - 1 });
    world.pads.push({ x: site.x, z: site.z, y: site.y - 0.05, r: site.r, gravel: site.gravel });
    world.sites.push(site);
  }
  world.spurs = accepted.map((c) => {
    const p = c.path;
    const b = p.bounds();
    return { id: c.id, name: c.name, path: p, junctionS: c.junctionS, side: c.side, site: c.site, bbox: b, maxGrade: c.maxGrade };
  });
}

export { clamp };
