// Deterministic placement of trees, bushes, rocks and roadside posts.
// Pure data generation (no Three.js). Registers solid objects as colliders.

import { mulberry32, smoothstep } from '../util/math.js';
import { ROAD } from './WorldData.js';

const TREE_CLEAR = ROAD.halfWidth + ROAD.walk + 3.5; // keep the verge open like the reference
const TREE_BAND = 160;
const COLLIDER_BAND = 34;

export function generateScatter(world, { seed = 11 } = {}) {
  const rng = mulberry32(seed);
  const b = world.bounds;
  const info = {};
  const quick = {};
  const trees = [];
  const bushes = [];
  const rocks = [];

  // Coarse "is any road within `band` metres" masks: skips the expensive nearest-road search for the
  // large areas of the world that are nowhere near a road (keeps start-up fast on slow CPUs).
  const MC = 24;
  const mw = Math.ceil((b.maxX - b.minX) / MC) + 2;
  const mh = Math.ceil((b.maxZ - b.minZ) / MC) + 2;
  const makeMask = (band) => {
    const mask = new Uint8Array(mw * mh);
    const rad = Math.ceil(band / MC) + 1;
    const mark = (x, z) => {
      const cx = Math.floor((x - b.minX) / MC);
      const cz = Math.floor((z - b.minZ) / MC);
      for (let dz = -rad; dz <= rad; dz++) {
        const zz = cz + dz;
        if (zz < 0 || zz >= mh) continue;
        for (let dx = -rad; dx <= rad; dx++) {
          const xx = cx + dx;
          if (xx >= 0 && xx < mw) mask[zz * mw + xx] = 1;
        }
      }
    };
    const paths = [world.road, ...world.spurs.map((sp) => sp.path)];
    for (const path of paths) for (let i = 0; i < path.count; i += 5) mark(path.xs[i], path.zs[i]);
    return (x, z) => {
      const cx = Math.floor((x - b.minX) / MC);
      const cz = Math.floor((z - b.minZ) / MC);
      return cx >= 0 && cz >= 0 && cx < mw && cz < mh && mask[cz * mw + cx] === 1;
    };
  };
  const nearTrees = makeMask(TREE_BAND + 12);
  const nearBushes = makeMask(90);
  const nearRocks = makeMask(260);

  const pads = world.pads;
  const inSite = (x, z, margin) => {
    for (let k = 0; k < pads.length; k++) if (Math.hypot(x - pads[k].x, z - pads[k].z) < pads[k].r + margin) return true;
    return false;
  };
  const hashTree = (x, z) => {
    const v = Math.sin(x * 12.9898 + z * 78.233 + 0.5 * 37.719) * 43758.5453;
    return v - Math.floor(v);
  };
  const slopeAt = (x, z, h) => {
    const dx = world.terrainHeight(x + 2, z) - h;
    const dz = world.terrainHeight(x, z + 2) - h;
    return Math.hypot(dx, dz) / 2;
  };

  // ---- trees
  const treeCell = 6.2;
  for (let gz = b.minZ; gz < b.maxZ; gz += treeCell) {
    for (let gx = b.minX; gx < b.maxX; gx += treeCell) {
      const x = gx + rng() * treeCell;
      const z = gz + rng() * treeCell;
      const roll = rng(); // always consume, keeps layout stable
      const r2 = rng();
      if (!nearTrees(x, z)) continue;
      world.nearestRoad(x, z, quick, TREE_BAND + 12); // cheap reject for far-away cells
      if (quick.dist < TREE_CLEAR || quick.dist > TREE_BAND) continue;
      if (inSite(x, z, 4)) continue; // keep the yards and streets free of forest
      world.sampleTerrain(x, z, info);
      const d = info.d;
      const density = world.forestDensity(x, z);
      const edge = smoothstep(TREE_CLEAR, 38, d);
      let prob = density * (0.16 + 0.78 * edge);
      const rel = info.h - info.roadY;
      prob *= 1 - smoothstep(38, 78, rel); // tree line
      if (roll > prob) continue;
      const slope = slopeAt(x, z, info.h);
      if (slope > 0.85) continue;
      const scale = 0.8 + r2 * r2 * 1.0 + rng() * 0.25;
      // species: 0 fir, 1 slim spruce, 2 birch (birch groves in lower, damper-looking patches)
      const grove = world.noiseB(x / 55 + 9, z / 55 - 4);
      const sp = grove > 0.42 && rel < 22 ? 2 : hashTree(x, z) < 0.36 ? 1 : 0;
      trees.push({
        sp,
        x,
        y: info.h - 0.15,
        z,
        s: scale,
        sy: 0.85 + rng() * 0.5, // extra height stretch
        rot: rng() * Math.PI * 2,
        tint: rng(),
        r: rng(), // used to thin trees on lower quality settings
      });
      if (d < COLLIDER_BAND) world.colliders.add(x, z, 0.38 * scale);
    }
  }

  // ---- bushes (some carry orange berries, like the reference)
  const bushCell = 8;
  for (let gz = b.minZ; gz < b.maxZ; gz += bushCell) {
    for (let gx = b.minX; gx < b.maxX; gx += bushCell) {
      const x = gx + rng() * bushCell;
      const z = gz + rng() * bushCell;
      const roll = rng();
      const r2 = rng();
      if (!nearBushes(x, z)) continue;
      world.nearestRoad(x, z, quick, 90);
      if (quick.dist < ROAD.corridorEnd + 1.5 || quick.dist > 75) continue;
      if (inSite(x, z, 2)) continue;
      world.sampleTerrain(x, z, info);
      const d = info.d;
      const prob = 0.2 * (1 - smoothstep(35, 75, d)) + 0.05;
      if (roll > prob) continue;
      if (info.h - info.roadY > 50) continue;
      bushes.push({
        x,
        y: info.h,
        z,
        s: 0.7 + r2 * 0.9,
        rot: rng() * Math.PI * 2,
        berries: rng() < 0.4,
        tint: rng(),
        r: rng(),
      });
    }
  }

  // ---- rocks
  const rockCell = 20;
  for (let gz = b.minZ; gz < b.maxZ; gz += rockCell) {
    for (let gx = b.minX; gx < b.maxX; gx += rockCell) {
      const x = gx + rng() * rockCell;
      const z = gz + rng() * rockCell;
      const roll = rng();
      const r2 = rng();
      if (!nearRocks(x, z)) continue;
      world.nearestRoad(x, z, quick, 260);
      if (quick.dist < ROAD.corridorEnd + 2 || quick.dist > 240) continue;
      if (inSite(x, z, 6)) continue;
      world.sampleTerrain(x, z, info);
      const d = info.d;
      const slope = slopeAt(x, z, info.h);
      const prob = 0.1 + 0.5 * smoothstep(0.35, 0.9, slope);
      if (roll > prob) continue;
      const s = 0.7 + r2 * r2 * 2.2;
      rocks.push({
        x,
        y: info.h + 0.1 * s,
        z,
        s,
        rot: rng() * Math.PI * 2,
        tilt: (rng() - 0.5) * 0.5,
        tint: rng(),
      });
      if (d < COLLIDER_BAND + 6) world.colliders.add(x, z, 0.85 * s);
    }
  }

  // ---- grass tufts along the verges (instanced, drawn only close to the camera)
  const tufts = [];
  const nearTufts = makeMask(60);
  const tuftCell = 4.2;
  const pw = {};
  for (let gz = b.minZ; gz < b.maxZ; gz += tuftCell) {
    for (let gx = b.minX; gx < b.maxX; gx += tuftCell) {
      const x = gx + rng() * tuftCell;
      const z = gz + rng() * tuftCell;
      const roll = rng();
      const r2 = rng();
      const r3 = rng();
      if (!nearTufts(x, z)) continue;
      world.nearestRoad(x, z, quick, 60);
      if (quick.dist < ROAD.corridorEnd + 0.9 || quick.dist > 46) continue;
      world.padWeight(x, z, pw);
      if (pw.w > 0.25 && pw.gravel > 0.5) continue;
      const lush = world.noiseC(x / 31 + 3, z / 31 + 8) * 0.5 + 0.5;
      const prob = (0.2 + 0.5 * lush) * (1 - smoothstep(14, 46, quick.dist)) + 0.06;
      if (roll > prob) continue;
      const h = world.terrainHeight(x, z);
      tufts.push({ x, y: h - 0.02, z, s: 0.7 + r2 * 0.9, rot: r3 * Math.PI * 2, tint: lush, r: rng() });
    }
  }

  // ---- roadside delineator posts
  const posts = [];
  const road = world.road;
  const postEvery = 25;
  const lat = ROAD.halfWidth + ROAD.walk + 0.55;
  const p = {};
  for (let s = 0; s < road.length; s += postEvery) {
    road.pointAt(s, p);
    for (const side of [1, -1]) {
      const lx = p.tz * side;
      const lz = -p.tx * side;
      posts.push({ x: p.x + lx * lat, y: p.y - ROAD.drop, z: p.z + lz * lat, side });
    }
  }

  return { trees, bushes, rocks, tufts, posts };
}
