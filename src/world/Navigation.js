// Route finding over the real road network (main loop + spur roads joined at junctions).
// Pure maths, no Three.js, so it is unit tested and shared by the minimap.

const STEP = 5; // metres between route points
const U_TURN_PENALTY = 150; // metres: discourages routes that need an immediate U-turn

export class Navigation {
  constructor(world) {
    this.world = world;
    this._loc = {};
    this._buf = new Float32Array(2 * 3000); // x,z pairs - reused, so routing never allocates per call
    this.route = {
      valid: false,
      count: 0,
      pts: this._buf,
      length: 0,
      offRoad: false,
      snapX: 0,
      snapZ: 0,
      snapDist: 0,
      instruction: { kind: 'arrive', side: '', dist: 0, name: '', text: '' },
      siteId: '',
    };
    this._n = 0;
    this._len = 0;
  }

  get sites() {
    return this.world.sites;
  }

  siteById(id) {
    return this.world.sites.find((s) => s.id === id) || null;
  }

  _push(x, z) {
    if (this._n >= 3000) return;
    const i = this._n * 2;
    if (this._n > 0) this._len += Math.hypot(x - this._buf[i - 2], z - this._buf[i - 1]);
    this._buf[i] = x;
    this._buf[i + 1] = z;
    this._n++;
  }

  /** Walk the main loop from s0 along dir (+1 / -1) for `dist` metres. */
  _main(s0, dir, dist) {
    const road = this.world.road;
    const p = {};
    for (let d = 0; d < dist; d += STEP) {
      road.pointAt(s0 + dir * d, p);
      this._push(p.x, p.z);
    }
    road.pointAt(s0 + dir * dist, p);
    this._push(p.x, p.z);
  }

  /** Walk a spur between two arc lengths (either direction). */
  _spur(spur, s0, s1) {
    const path = spur.path;
    const p = {};
    const dist = Math.abs(s1 - s0);
    const dir = s1 >= s0 ? 1 : -1;
    for (let d = 0; d < dist; d += STEP) {
      path.pointAt(s0 + dir * d, p);
      this._push(p.x, p.z);
    }
    path.pointAt(s1, p);
    this._push(p.x, p.z);
  }

  /**
   * Route from a world position to a site. heading (radians, 0 = +Z) is optional and avoids routes
   * that start with a U-turn. The returned object (and its pts buffer) is reused by the next call.
   */
  routeTo(x, z, heading, siteId) {
    const world = this.world;
    const R = this.route;
    R.valid = false;
    R.siteId = siteId;
    const site = this.siteById(siteId);
    if (!site) return R;
    const spur = world.spurs[site.spur];
    const L = world.road.length;
    const loc = world.nearestRoad(x, z, this._loc);
    this._n = 0;
    this._len = 0;
    R.snapX = loc.px;
    R.snapZ = loc.pz;
    R.snapDist = loc.dist;
    R.offRoad = loc.dist > 14;
    const ins = R.instruction;
    const spurEnd = spur.path.length;
    const sj = spur.junctionS;
    const turnWord = (dir) => {
      // spur side is relative to the main road's forward direction; flip when travelling backwards
      const left = (spur.side > 0) === (dir > 0);
      return left ? 'left' : 'right';
    };

    if (loc.road === site.spur + 1) {
      // already on the destination spur
      this._spur(spur, loc.s, spurEnd);
      ins.kind = 'arrive';
      ins.side = '';
      ins.dist = spurEnd - loc.s;
      ins.name = site.name;
    } else {
      let startS;
      let dir;
      let distToJunction;
      let pre = 0;
      if (loc.road === 0) {
        startS = loc.s;
        const dFwd = (((sj - startS) % L) + L) % L;
        const dBack = L - dFwd;
        const fwdTravel = heading == null ? true : Math.sin(heading) * loc.tx + Math.cos(heading) * loc.tz >= 0;
        const costF = dFwd + (fwdTravel ? 0 : U_TURN_PENALTY);
        const costB = dBack + (fwdTravel ? U_TURN_PENALTY : 0);
        dir = costF <= costB ? 1 : -1;
        distToJunction = dir > 0 ? dFwd : dBack;
        this._main(startS, dir, distToJunction);
      } else {
        // on another spur: drive back to its junction, then along the main road
        const other = world.spurs[loc.road - 1];
        this._spur(other, loc.s, 0);
        pre = loc.s;
        startS = other.junctionS;
        const dFwd = (((sj - startS) % L) + L) % L;
        const dBack = L - dFwd;
        dir = dFwd <= dBack ? 1 : -1;
        distToJunction = dir > 0 ? dFwd : dBack;
        this._main(startS, dir, distToJunction);
        ins.kind = 'return';
        ins.side = '';
        ins.dist = pre;
        ins.name = other.name;
      }
      this._spur(spur, 0, spurEnd);
      if (loc.road === 0) {
        ins.kind = 'turn';
        ins.side = turnWord(dir);
        ins.dist = distToJunction;
        ins.name = site.name;
      }
    }
    const total = this._len;
    if (ins.kind === 'turn') ins.text = ins.dist < 25 ? `Turn ${ins.side} onto ${ins.name} Rd` : `In ${fmtDist(ins.dist)} turn ${ins.side} onto ${ins.name} Rd`;
    else if (ins.kind === 'return') ins.text = `Return to the highway in ${fmtDist(ins.dist)}`;
    else ins.text = `Arrive at ${ins.name} in ${fmtDist(ins.dist)}`;
    R.count = this._n;
    R.length = total;
    R.valid = true;
    return R;
  }
}

export function fmtDist(m) {
  return m < 950 ? `${Math.max(10, Math.round(m / 10) * 10)} m` : `${(m / 1000).toFixed(1)} km`;
}
