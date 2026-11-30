// Buildings and yard objects at the destination sites. Pure data (no Three.js): positions,
// sizes, facing and colour tints, plus solid colliders so the truck cannot drive through them.
// Rendering lives in Buildings.js (instanced meshes).

import { mulberry32 } from '../util/math.js';

// Base footprint half-extents / height are the instance scale; geometry is a unit shape.
export const BUILDING_TYPES = ['warehouse', 'house', 'canopy', 'silo', 'container', 'logs'];

const WALL_TINTS = [
  [1.0, 0.96, 0.9], // cream
  [0.92, 0.82, 0.7], // sand
  [0.78, 0.86, 0.92], // pale blue
  [0.86, 0.92, 0.8], // sage
  [0.95, 0.78, 0.74], // terracotta
  [0.85, 0.85, 0.85], // grey
];
const ROOF_TINTS = [
  [1, 1, 1],
  [1.15, 0.85, 0.8],
  [0.85, 0.95, 1.1],
];
const CONTAINER_TINTS = [
  [0.85, 0.3, 0.25],
  [0.25, 0.45, 0.75],
  [0.9, 0.7, 0.2],
  [0.3, 0.6, 0.4],
  [0.75, 0.75, 0.78],
  [0.55, 0.3, 0.2],
];

const facing = (dx, dz) => Math.atan2(dx, dz);

/** Circle colliders approximating a rotated box (half extents hx along local x, hz along local z). */
function addBoxColliders(world, x, z, rot, hx, hz) {
  const ax = Math.cos(rot); // local x axis in world
  const az = -Math.sin(rot);
  const bx = Math.sin(rot); // local z axis in world
  const bz = Math.cos(rot);
  const along = hx >= hz ? [ax, az, hx, hz] : [bx, bz, hz, hx];
  const [ux, uz, long, short] = along;
  const r = short * 0.95;
  const span = Math.max(long - r, 0);
  const n = Math.max(1, Math.ceil(span / (r * 0.85)));
  for (let i = 0; i <= n; i++) {
    const t = n === 0 ? 0 : -span + (2 * span * i) / n;
    world.colliders.add(x + ux * t, z + uz * t, r);
  }
}

export function placeBuildings(world, seed = 31) {
  const out = [];
  for (let si = 0; si < world.sites.length; si++) {
    const site = world.sites[si];
    const rng = mulberry32(seed + si * 101);
    const fx = site.tx;
    const fz = site.tz;
    const lx = site.tz; // left of the spur's outward direction
    const lz = -site.tx;
    const y0 = site.y - 0.05;
    const pick = (arr) => arr[Math.floor(rng() * arr.length)];

    const put = (type, u, v, rot, sx, sy, sz, color, extra = {}) => {
      const x = site.x + fx * u + lx * v;
      const z = site.z + fz * u + lz * v;
      const b = { type, x, y: y0 + (extra.lift || 0), z, rot, sx, sy, sz, color, site: site.id };
      out.push(b);
      if (!extra.noCollide) {
        if (type === 'silo') world.colliders.add(x, z, sx * 0.95);
        else addBoxColliders(world, x, z, rot, sx, sz);
      }
      return b;
    };
    // building at local (u,v) whose front faces direction (du,dv) in site coordinates
    const faceLocal = (du, dv) => facing(fx * du + lx * dv, fz * du + lz * dv);
    const towardSpur = (v) => faceLocal(0, v > 0 ? -1 : 1); // front towards the spur centre line

    if (site.kind === 'fuel') {
      put('canopy', -2, 12, towardSpur(12), 7.5, 5.4, 5, [1, 1, 1]);
      put('house', 10, -13, towardSpur(-13), 5.5, 3.4, 3.6, [0.95, 0.95, 0.98]);
    } else if (site.kind === 'warehouse') {
      put('warehouse', 20, 22, towardSpur(22), 14, 8.5, 8, [0.85, 0.9, 0.95]);
      put('warehouse', 20, -22, towardSpur(-22), 14, 8.5, 8, [0.95, 0.9, 0.8]);
      put('warehouse', 40, 0, faceLocal(-1, 0), 8, 7.5, 12, [0.9, 0.92, 0.9]);
      put('house', 4, 18, towardSpur(18), 4.5, 3.4, 3.2, pick(WALL_TINTS));
      // container yard: two stacked rows
      for (let i = 0; i < 6; i++) {
        const c = pick(CONTAINER_TINTS);
        const u = -4 + (i % 3) * 7.2;
        const v = -(30 + Math.floor(i / 3) * 3);
        put('container', u, v, faceLocal(1, 0), 3.4, 2.6, 1.3, c);
        if (rng() < 0.6) put('container', u + (rng() - 0.5) * 0.4, v, faceLocal(1, 0), 3.4, 2.6, 1.3, pick(CONTAINER_TINTS), { lift: 2.6, noCollide: true });
      }
    } else if (site.kind === 'town') {
      for (let k = 0; k < 5; k++) {
        const u = -52 + k * 21;
        for (const side of [1, -1]) {
          const w = 4 + rng() * 2.2;
          const d = 4.5 + rng() * 2;
          const v = side * (17 + rng() * 3);
          put('house', u + (rng() - 0.5) * 3, v, towardSpur(v) + (rng() - 0.5) * 0.12, w, 3.2 + rng() * 1.6, d, pick(WALL_TINTS));
        }
      }
      put('warehouse', 26, 0, faceLocal(-1, 0), 7, 6, 6, [0.9, 0.62, 0.55]); // shop / hall at the end of the street
      put('silo', 36, -30, 0, 3.2, 15, 3.2, [0.85, 0.88, 0.9]); // water tower
    } else if (site.kind === 'lumber') {
      put('warehouse', 20, 20, towardSpur(20), 12, 7, 7, [0.8, 0.66, 0.5]); // sawmill shed
      put('house', 8, -17, towardSpur(-17), 4.5, 3.3, 3.2, pick(WALL_TINTS));
      put('silo', 30, 7, 0, 3, 12, 3, [0.78, 0.8, 0.82]);
      for (let i = 0; i < 4; i++) put('logs', 18 + (i % 2) * 11, -(15 + Math.floor(i / 2) * 6), faceLocal(1, 0), 5.2, 2.2 + rng() * 0.5, 1.9, [0.9 + rng() * 0.15, 0.85, 0.8]);
    }
  }
  return out;
}

export { WALL_TINTS, ROOF_TINTS, CONTAINER_TINTS };
