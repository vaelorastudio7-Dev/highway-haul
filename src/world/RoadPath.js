// A uniformly resampled road centre line (closed loop, or open for spur roads) with fast nearest-point queries.
// Pure maths: no Three.js dependency, so it can be unit tested in Node.

const CELL = 24; // spatial hash cell size in metres
const FAR_RING = 3; // beyond this many rings (72 m) the ring walk is replaced by a direct scan

function catmullRom(p0, p1, p2, p3, t) {
  const t2 = t * t;
  const t3 = t2 * t;
  return 0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3);
}

export class RoadPath {
  /**
   * @param {{x:number,z:number}[]} controlPoints control points (XZ plane); a loop unless closed:false
   * @param {{spacing?:number, closed?:boolean}} opts target spacing between resampled points (metres)
   */
  constructor(controlPoints, { spacing = 2.5, closed = true } = {}) {
    this.closed = closed;
    if (closed) this._buildXZ(controlPoints, spacing);
    else this._buildOpenXZ(controlPoints, spacing);
    this.ys = new Float64Array(this.count); // filled by setHeights()
    this._buildHash();
  }

  _buildXZ(cp, spacing) {
    // 1. dense polyline through the closed Catmull-Rom spline
    const n = cp.length;
    const dense = [];
    const sub = 24;
    for (let i = 0; i < n; i++) {
      const p0 = cp[(i - 1 + n) % n];
      const p1 = cp[i];
      const p2 = cp[(i + 1) % n];
      const p3 = cp[(i + 2) % n];
      for (let k = 0; k < sub; k++) {
        const t = k / sub;
        dense.push({ x: catmullRom(p0.x, p1.x, p2.x, p3.x, t), z: catmullRom(p0.z, p1.z, p2.z, p3.z, t) });
      }
    }
    // 2. cumulative length
    const m = dense.length;
    const cum = new Float64Array(m + 1);
    for (let i = 0; i < m; i++) {
      const a = dense[i];
      const b = dense[(i + 1) % m];
      cum[i + 1] = cum[i] + Math.hypot(b.x - a.x, b.z - a.z);
    }
    const total = cum[m];
    // 3. uniform resample
    const count = Math.max(8, Math.round(total / spacing));
    const step = total / count;
    this.count = count;
    this.spacing = step;
    this.length = total;
    this.xs = new Float64Array(count);
    this.zs = new Float64Array(count);
    this.tx = new Float64Array(count);
    this.tz = new Float64Array(count);
    let seg = 0;
    for (let i = 0; i < count; i++) {
      const s = i * step;
      while (seg < m - 1 && cum[seg + 1] < s) seg++;
      const a = dense[seg];
      const b = dense[(seg + 1) % m];
      const segLen = cum[seg + 1] - cum[seg] || 1;
      const t = (s - cum[seg]) / segLen;
      this.xs[i] = a.x + (b.x - a.x) * t;
      this.zs[i] = a.z + (b.z - a.z) * t;
    }
    // 4. tangents (central difference, wraps around)
    for (let i = 0; i < count; i++) {
      const a = (i - 1 + count) % count;
      const b = (i + 1) % count;
      const dx = this.xs[b] - this.xs[a];
      const dz = this.zs[b] - this.zs[a];
      const len = Math.hypot(dx, dz) || 1;
      this.tx[i] = dx / len;
      this.tz[i] = dz / len;
    }
  }

  /** Open polyline through the control points (end tangents are one-sided). */
  _buildOpenXZ(cp, spacing) {
    const n = cp.length;
    const dense = [];
    const sub = 24;
    for (let i = 0; i < n - 1; i++) {
      const p0 = cp[Math.max(i - 1, 0)];
      const p1 = cp[i];
      const p2 = cp[i + 1];
      const p3 = cp[Math.min(i + 2, n - 1)];
      for (let k = 0; k < sub; k++) {
        const t = k / sub;
        dense.push({ x: catmullRom(p0.x, p1.x, p2.x, p3.x, t), z: catmullRom(p0.z, p1.z, p2.z, p3.z, t) });
      }
    }
    dense.push({ x: cp[n - 1].x, z: cp[n - 1].z });
    const m = dense.length;
    const cum = new Float64Array(m);
    for (let i = 1; i < m; i++) cum[i] = cum[i - 1] + Math.hypot(dense[i].x - dense[i - 1].x, dense[i].z - dense[i - 1].z);
    const total = cum[m - 1];
    const segs = Math.max(3, Math.round(total / spacing));
    const step = total / segs;
    this.count = segs + 1;
    this.spacing = step;
    this.length = total;
    this.xs = new Float64Array(this.count);
    this.zs = new Float64Array(this.count);
    this.tx = new Float64Array(this.count);
    this.tz = new Float64Array(this.count);
    let seg = 0;
    for (let i = 0; i < this.count; i++) {
      const s = i * step;
      while (seg < m - 2 && cum[seg + 1] < s) seg++;
      const a = dense[seg];
      const b = dense[seg + 1];
      const segLen = cum[seg + 1] - cum[seg] || 1;
      const t = Math.min(1, Math.max(0, (s - cum[seg]) / segLen));
      this.xs[i] = a.x + (b.x - a.x) * t;
      this.zs[i] = a.z + (b.z - a.z) * t;
    }
    for (let i = 0; i < this.count; i++) {
      const a = Math.max(i - 1, 0);
      const b = Math.min(i + 1, this.count - 1);
      const dx = this.xs[b] - this.xs[a];
      const dz = this.zs[b] - this.zs[a];
      const len = Math.hypot(dx, dz) || 1;
      this.tx[i] = dx / len;
      this.tz[i] = dz / len;
    }
  }

  /** Assign elevations. heights: array-like of length count. */
  setHeights(heights) {
    for (let i = 0; i < this.count; i++) this.ys[i] = heights[i];
  }

  _buildHash() {
    this.hash = new Map();
    for (let i = 0; i < this.count; i++) {
      const key = this._key(Math.floor(this.xs[i] / CELL), Math.floor(this.zs[i] / CELL));
      let list = this.hash.get(key);
      if (!list) {
        list = [];
        this.hash.set(key, list);
      }
      list.push(i);
    }
  }

  _key(cx, cz) {
    return (cx + 8192) * 16384 + (cz + 8192);
  }

  /**
   * Nearest point on the road centre line.
   * Result: { dist, lateral (+left of travel direction), s, y, tx, tz, px, pz, i }
   * Returns dist = Infinity if nothing is found within maxRadius.
   */
  nearest(x, z, out = {}, maxRadius = 700) {
    const cx = Math.floor(x / CELL);
    const cz = Math.floor(z / CELL);
    const maxRing = Math.ceil(maxRadius / CELL);
    let best = -1;
    let bestD2 = Infinity;
    for (let r = 0; r <= maxRing; r++) {
      // Visit ONLY the cells of ring r, in the same order as scanning the whole square and skipping the inside
      // (dx ascending; on the two side columns dz = -r then +r). Identical results, O(r) instead of O(r^2) per ring.
      for (let dx = -r; dx <= r; dx++) {
        const step = dx === -r || dx === r ? 1 : 2 * r || 1; // full column on the left/right edge, else just the two ends
        for (let dz = -r; dz <= r; dz += step) {
          const list = this.hash.get(this._key(cx + dx, cz + dz));
          if (!list) continue;
          for (let k = 0; k < list.length; k++) {
            const i = list[k];
            const ex = this.xs[i] - x;
            const ez = this.zs[i] - z;
            const d2 = ex * ex + ez * ez;
            if (d2 < bestD2) {
              bestD2 = d2;
              best = i;
            }
          }
        }
      }
      // any point in ring r+1 or beyond is at least r*CELL away
      if (best >= 0 && Math.sqrt(bestD2) <= r * CELL) break;
      // Far from the road the ring walk touches hundreds of (mostly empty) cells. Comparing against every sample
      // point is cheaper there and gives the same answer, as long as the winner is clearly inside the searched square.
      if (r === FAR_RING && maxRing > FAR_RING + 2) {
        let fb = -1;
        let fd2 = Infinity;
        for (let i = 0; i < this.count; i++) {
          const ex = this.xs[i] - x;
          const ez = this.zs[i] - z;
          const d2 = ex * ex + ez * ez;
          if (d2 < fd2) {
            fd2 = d2;
            fb = i;
          }
        }
        if (fb >= 0 && Math.sqrt(fd2) <= (maxRing - 1) * CELL) {
          best = fb;
          bestD2 = fd2;
          break;
        }
      }
    }
    if (best < 0) {
      out.dist = Infinity;
      out.lateral = 0;
      out.s = 0;
      out.y = 0;
      out.tx = 1;
      out.tz = 0;
      out.px = x;
      out.pz = z;
      out.i = -1;
      return out;
    }
    // refine against the two adjacent segments
    const n = this.count;
    let bestSeg = best;
    let bestT = 0;
    let bd2 = Infinity;
    for (let k = -1; k <= 0; k++) {
      let a = best + k;
      if (this.closed) a = (a + n) % n;
      else if (a < 0 || a > n - 2) continue;
      const b = this.closed ? (a + 1) % n : a + 1;
      const ax = this.xs[a];
      const az = this.zs[a];
      const sx = this.xs[b] - ax;
      const sz = this.zs[b] - az;
      const l2 = sx * sx + sz * sz || 1;
      let t = ((x - ax) * sx + (z - az) * sz) / l2;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const qx = ax + sx * t - x;
      const qz = az + sz * t - z;
      const d2 = qx * qx + qz * qz;
      if (d2 < bd2) {
        bd2 = d2;
        bestSeg = a;
        bestT = t;
      }
    }
    const a = bestSeg;
    const b = this.closed ? (a + 1) % n : a + 1;
    const px = this.xs[a] + (this.xs[b] - this.xs[a]) * bestT;
    const pz = this.zs[a] + (this.zs[b] - this.zs[a]) * bestT;
    let tx = this.tx[a] + (this.tx[b] - this.tx[a]) * bestT;
    let tz = this.tz[a] + (this.tz[b] - this.tz[a]) * bestT;
    const tl = Math.hypot(tx, tz) || 1;
    tx /= tl;
    tz /= tl;
    out.px = px;
    out.pz = pz;
    out.dist = Math.sqrt(bd2);
    // left of travel direction is (tz, -tx)
    out.lateral = (x - px) * tz + (z - pz) * -tx;
    out.s = (a + bestT) * this.spacing;
    out.y = this.ys[a] + (this.ys[b] - this.ys[a]) * bestT;
    out.tx = tx;
    out.tz = tz;
    out.i = a;
    return out;
  }

  /** Point on the road at arc length s (wraps around). */
  pointAt(s, out = {}) {
    const n = this.count;
    let f;
    let a;
    let b;
    let t;
    if (this.closed) {
      f = (s / this.spacing) % n;
      if (f < 0) f += n;
      a = Math.floor(f) % n;
      b = (a + 1) % n;
      t = f - Math.floor(f);
    } else {
      f = Math.min(Math.max(s / this.spacing, 0), n - 1);
      a = Math.min(Math.floor(f), n - 2);
      b = a + 1;
      t = f - a;
    }
    out.x = this.xs[a] + (this.xs[b] - this.xs[a]) * t;
    out.z = this.zs[a] + (this.zs[b] - this.zs[a]) * t;
    out.y = this.ys[a] + (this.ys[b] - this.ys[a]) * t;
    let tx = this.tx[a] + (this.tx[b] - this.tx[a]) * t;
    let tz = this.tz[a] + (this.tz[b] - this.tz[a]) * t;
    const tl = Math.hypot(tx, tz) || 1;
    out.tx = tx / tl;
    out.tz = tz / tl;
    return out;
  }

  /** Axis-aligned bounds of the centre line. */
  bounds() {
    let minX = Infinity,
      maxX = -Infinity,
      minZ = Infinity,
      maxZ = -Infinity;
    for (let i = 0; i < this.count; i++) {
      minX = Math.min(minX, this.xs[i]);
      maxX = Math.max(maxX, this.xs[i]);
      minZ = Math.min(minZ, this.zs[i]);
      maxZ = Math.max(maxZ, this.zs[i]);
    }
    return { minX, maxX, minZ, maxZ };
  }
}
