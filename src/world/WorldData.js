// Pure world description: road loop, terrain height field, surface types, colliders.
// No Three.js here - meshes are built from this data elsewhere, and the vehicle
// physics queries it directly, so what you see is what you drive on.

import { RoadPath } from './RoadPath.js';
import { buildNetwork, PAD_BLEND } from './RoadNetwork.js';
import { placeBuildings } from './Sites.js';
import { createNoise2D, fbm } from '../util/noise.js';
import { clamp, lerp, smoothstep, TAU } from '../util/math.js';

export const ROAD = {
  halfWidth: 4.0, // asphalt half width (two 4 m lanes)
  walk: 3.2, // paved verge on each side
  curb: 0.14, // verge height above road centre line
  lift: 0.02, // asphalt height above nominal road level
  drop: 0.05, // terrain sits this far below nominal road level inside the corridor
  corridorEnd: 7.5, // terrain stays flat to here (halfWidth + walk + a little)
  blendEnd: 30, // terrain fully natural from here
  band: 420, // terrain/forest generated within this distance of the road
};

/** Uniform-grid circle colliders (tree trunks, rocks). */
export class ColliderGrid {
  constructor(cell = 16) {
    this.cell = cell;
    this.map = new Map();
    this.xs = [];
    this.zs = [];
    this.rs = [];
  }
  _key(cx, cz) {
    return (cx + 8192) * 16384 + (cz + 8192);
  }
  get count() {
    return this.xs.length;
  }
  add(x, z, r) {
    const id = this.xs.length;
    this.xs.push(x);
    this.zs.push(z);
    this.rs.push(r);
    const key = this._key(Math.floor(x / this.cell), Math.floor(z / this.cell));
    let list = this.map.get(key);
    if (!list) {
      list = [];
      this.map.set(key, list);
    }
    list.push(id);
  }
  /** Calls cb(x, z, r) for every collider whose centre is within reach of (x,z). */
  forEachNear(x, z, reach, cb) {
    const c = this.cell;
    const x0 = Math.floor((x - reach - 3) / c);
    const x1 = Math.floor((x + reach + 3) / c);
    const z0 = Math.floor((z - reach - 3) / c);
    const z1 = Math.floor((z + reach + 3) / c);
    for (let cx = x0; cx <= x1; cx++) {
      for (let cz = z0; cz <= z1; cz++) {
        const list = this.map.get(this._key(cx, cz));
        if (!list) continue;
        for (let k = 0; k < list.length; k++) {
          const id = list[k];
          cb(this.xs[id], this.zs[id], this.rs[id]);
        }
      }
    }
  }
}

const SURFACES = {
  road: { grip: 1.0, roll: 1.0 },
  walk: { grip: 0.95, roll: 1.25 },
  gravel: { grip: 0.8, roll: 2.4 }, // yards and car parks at the destination sites
  grass: { grip: 0.62, roll: 4.5 },
};

export class WorldData {
  constructor(seed = 7) {
    this.seed = seed;
    this.noiseA = createNoise2D(seed);
    this.noiseB = createNoise2D(seed + 101);
    this.noiseC = createNoise2D(seed + 202);
    this.noiseM = createNoise2D(seed + 303);
    this.noiseM2 = createNoise2D(seed + 404);
    this.noiseF = createNoise2D(seed + 505);
    this.colliders = new ColliderGrid(16);
    this._tmp = {};
    this._tmp2 = {};
    this._tmpSpur = {};

    this.road = new RoadPath(this._controlPoints(), { spacing: 2.5 });
    this._shapeRoadHeights();
    // spur roads, junctions and destination sites branching off the main loop
    this.spurs = [];
    this.junctions = [];
    this.sites = [];
    this.pads = [];
    this.buildings = []; // filled by placeBuildings() (Sites.js)
    buildNetwork(this, ROAD);
    this.buildings = placeBuildings(this);
    const b = this.road.bounds();
    let minX = b.minX;
    let maxX = b.maxX;
    let minZ = b.minZ;
    let maxZ = b.maxZ;
    for (const sp of this.spurs) {
      minX = Math.min(minX, sp.bbox.minX);
      maxX = Math.max(maxX, sp.bbox.maxX);
      minZ = Math.min(minZ, sp.bbox.minZ);
      maxZ = Math.max(maxZ, sp.bbox.maxZ);
    }
    this.bounds = {
      minX: minX - ROAD.band,
      maxX: maxX + ROAD.band,
      minZ: minZ - ROAD.band,
      maxZ: maxZ + ROAD.band,
    };
  }

  /**
   * Nearest point on ANY road (main loop or spur). Same fields as RoadPath.nearest plus
   * out.road: 0 = main loop, k+1 = spur k.
   */
  nearestRoad(x, z, out = {}, maxRadius = 700) {
    this.road.nearest(x, z, out, maxRadius);
    out.road = 0;
    const spurs = this.spurs;
    for (let k = 0; k < spurs.length; k++) {
      const bb = spurs[k].bbox;
      const dx = Math.max(bb.minX - x, 0, x - bb.maxX);
      const dz = Math.max(bb.minZ - z, 0, z - bb.maxZ);
      if (Math.hypot(dx, dz) >= out.dist) continue;
      const t = spurs[k].path.nearest(x, z, this._tmpSpur, Math.min(maxRadius, out.dist + 8));
      if (t.dist < out.dist) {
        out.dist = t.dist;
        out.lateral = t.lateral;
        out.s = t.s;
        out.y = t.y;
        out.tx = t.tx;
        out.tz = t.tz;
        out.px = t.px;
        out.pz = t.pz;
        out.i = t.i;
        out.road = k + 1;
      }
    }
    return out;
  }

  /** 0..1 weight of the flat site pad at (x,z) (1 inside the pad, fading out over PAD_BLEND). */
  padWeight(x, z, out = this._padOut || (this._padOut = {})) {
    let w = 0;
    let gravel = 0;
    for (let k = 0; k < this.pads.length; k++) {
      const p = this.pads[k];
      const d = Math.hypot(x - p.x, z - p.z);
      if (d >= p.r + PAD_BLEND) continue;
      const t = 1 - smoothstep(p.r, p.r + PAD_BLEND, d);
      if (t > w) {
        w = t;
        gravel = p.gravel;
      }
    }
    out.w = w;
    out.gravel = gravel;
    return out;
  }

  /** A wandering closed highway loop roughly 3 km long. */
  _controlPoints() {
    const N = 18;
    const pts = [];
    for (let i = 0; i < N; i++) {
      const a = (i / N) * TAU;
      const r = 430 + 80 * Math.sin(2 * a + 0.6) + 50 * Math.sin(3 * a + 1.9) + 20 * Math.sin(5 * a + 0.3);
      pts.push({ x: Math.cos(a) * r * 1.15, z: Math.sin(a) * r * 0.9 });
    }
    return pts;
  }

  /** Low-frequency land shape the highway follows. */
  macroHeight(x, z) {
    return 30 * fbm(this.noiseA, x / 560, z / 560, 3) + 9 * fbm(this.noiseC, x / 260 + 40, z / 260 - 17, 2);
  }

  /** Smaller hills; fade in away from the road so the road corridor stays calm. */
  detailHeight(x, z) {
    return 7 * fbm(this.noiseB, x / 170, z / 170, 3) + 1.2 * this.noiseC(x / 38, z / 38);
  }

  mountainHeight(x, z) {
    const n = fbm(this.noiseM, x / 300 + 11, z / 300 - 5, 4);
    let r = clamp(1 - Math.abs(n) * 1.7, 0, 1);
    r *= r;
    const mask = 0.45 + 0.55 * (0.5 + 0.5 * fbm(this.noiseM2, x / 800, z / 800, 2));
    return r * mask * 115;
  }

  /** Road elevation = macro terrain smoothed along the road so grades stay gentle. */
  _shapeRoadHeights() {
    const road = this.road;
    const n = road.count;
    let h = new Float64Array(n);
    for (let i = 0; i < n; i++) h[i] = this.macroHeight(road.xs[i], road.zs[i]);
    const win = Math.round(70 / road.spacing);
    for (let pass = 0; pass < 3; pass++) {
      const out = new Float64Array(n);
      for (let i = 0; i < n; i++) {
        let sum = 0;
        for (let k = -win; k <= win; k++) sum += h[(i + k + n * 8) % n];
        out[i] = sum / (2 * win + 1);
      }
      h = out;
    }
    // keep the road above the surrounding low terrain's reference level
    road.setHeights(h);
  }

  /**
   * Samples terrain at (x,z). Fills out.{h, d, roadY, lateral, s}.
   * h is the terrain mesh height; d is distance to the road centre line.
   */
  sampleTerrain(x, z, out = {}) {
    const info = this.nearestRoad(x, z, this._tmp);
    const d = info.dist;
    const roadY = info.y;
    const flat = roadY - ROAD.drop;
    const t = smoothstep(ROAD.corridorEnd, ROAD.blendEnd, d);
    let h = flat;
    if (t > 0) {
      let natural = this.macroHeight(x, z);
      if (d > ROAD.corridorEnd) natural += this.detailHeight(x, z) * smoothstep(ROAD.corridorEnd, 70, d);
      if (d > 55) natural += this.mountainHeight(x, z) * smoothstep(55, 200, d);
      h = lerp(flat, natural, t);
    }
    // flat pads under the destination sites
    const pads = this.pads;
    for (let k = 0; k < pads.length; k++) {
      const p = pads[k];
      const dx = x - p.x;
      const dz = z - p.z;
      const lim = p.r + PAD_BLEND;
      if (dx * dx + dz * dz >= lim * lim) continue;
      h = lerp(h, p.y, 1 - smoothstep(p.r, lim, Math.hypot(dx, dz)));
    }
    out.h = h;
    out.d = d;
    out.roadY = roadY;
    out.lateral = info.lateral;
    out.s = info.s;
    return out;
  }

  terrainHeight(x, z) {
    return this.sampleTerrain(x, z, this._tmp2).h;
  }

  /** Offset above nominal road level for a given distance from the centre line. */
  roadProfile(d) {
    const rh = ROAD.halfWidth;
    if (d <= rh - 0.05) return ROAD.lift;
    if (d < rh + 0.3) return lerp(ROAD.lift, ROAD.curb, (d - (rh - 0.05)) / 0.35);
    if (d <= rh + ROAD.walk) return ROAD.curb;
    if (d < rh + ROAD.walk + 0.35) return lerp(ROAD.curb, -ROAD.drop, (d - (rh + ROAD.walk)) / 0.35);
    return -ROAD.drop;
  }

  /** Height a wheel rests on (terrain + kerb/asphalt profile). */
  surfaceHeight(x, z) {
    const s = this.sampleTerrain(x, z, this._tmp2);
    if (s.d <= ROAD.halfWidth + ROAD.walk + 0.35) return s.roadY + this.roadProfile(s.d);
    return s.h;
  }

  /** Surface type and tyre properties at a point. */
  surfaceInfo(x, z, out = {}) {
    const s = this.sampleTerrain(x, z, this._tmp2);
    let type = 'grass';
    if (s.d <= ROAD.halfWidth) type = 'road';
    else if (s.d <= ROAD.halfWidth + ROAD.walk) type = 'walk';
    else if (this.pads.length) {
      const pw = this.padWeight(x, z);
      if (pw.w > 0.9 && pw.gravel > 0.5) type = 'gravel';
    }
    const props = SURFACES[type];
    out.type = type;
    out.grip = props.grip;
    out.roll = props.roll;
    out.d = s.d;
    out.lateral = s.lateral;
    out.s = s.s;
    return out;
  }

  /** 0..1 woodland density; low values give meadows and clearings. */
  forestDensity(x, z) {
    const n = fbm(this.noiseF, x / 120 + 7, z / 120 - 3, 3);
    return smoothstep(0.2, 0.75, 0.62 + 0.55 * n);
  }

  /** Spawn pose in the right-hand lane at arc length s, facing along the road. */
  startPose(s = 30) {
    const p = this.road.pointAt(s);
    const rightX = -p.tz;
    const rightZ = p.tx;
    const lane = ROAD.halfWidth / 2;
    return {
      x: p.x + rightX * lane,
      z: p.z + rightZ * lane,
      heading: Math.atan2(p.tx, p.tz),
    };
  }

  /** Put a vehicle pose back in the nearest lane, facing along the road. */
  nearestRoadPose(x, z) {
    const info = this.road.nearest(x, z, {});
    const rightX = -info.tz;
    const rightZ = info.tx;
    const lane = ROAD.halfWidth / 2;
    return {
      x: info.px + rightX * lane,
      z: info.pz + rightZ * lane,
      heading: Math.atan2(info.tx, info.tz),
    };
  }
}
