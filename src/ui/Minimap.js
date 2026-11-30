import { fmtDist } from '../world/Navigation.js';

// GPS-style minimap drawn with Canvas2D, independent of the WebGL renderer. Everything on it comes from
// the real world data: road polylines (main loop + spurs), junctions, sites, terrain relief sampled from
// world.terrainHeight, and the route produced by Navigation. Redraw rate is throttled per graphics preset.

const ZOOMS = [70, 110, 170, 270, 440]; // metres from the centre to the map edge (small map)
const TAU = Math.PI * 2;
const ICON = { fuel: '#f2c94c', warehouse: '#7aa7e8', town: '#e9e9e9', lumber: '#9b6b43' };
const GLYPH = { fuel: '⛽', warehouse: '▣', town: '⌂', lumber: '❚' };

function decimate(xs, zs, every) {
  const out = [];
  for (let i = 0; i < xs.length; i += every) out.push(i);
  if (out[out.length - 1] !== xs.length - 1) out.push(xs.length - 1);
  return out;
}

export class Minimap {
  constructor(world, nav, { onDestination } = {}) {
    this.world = world;
    this.nav = nav;
    this.onDestination = onDestination || (() => {});
    this.root = document.getElementById('minimap');
    this.canvas = document.getElementById('minimap-canvas');
    this.ctx = this.canvas.getContext('2d');
    this.info = document.getElementById('nav-info');
    this.destId = nav.sites[0] ? nav.sites[0].id : '';
    this.zoomIdx = 1;
    this.headingUp = true;
    this.expanded = false;
    this.pan = null; // {x,z} world centre override while the expanded map is dragged
    this.fitZoom = 0;
    this._acc = 1; // seconds since last redraw
    this._routeAcc = 1;
    this._px = 0;
    this._pz = 0;
    this._hd = 0;
    this._speed = 0;
    this.dirty = true;
    this._buildPaths();
    this._buildRelief();
    this._bind();
    this._resize();
  }

  // ------------------------------------------------------------------ static layers

  _pathFor(road, every, closed) {
    const p = new Path2D();
    const idx = decimate(road.xs, road.zs, every);
    p.moveTo(road.xs[idx[0]], road.zs[idx[0]]);
    for (let k = 1; k < idx.length; k++) p.lineTo(road.xs[idx[k]], road.zs[idx[k]]);
    if (closed) p.closePath();
    return p;
  }

  _buildPaths() {
    const w = this.world;
    this.mainPath = this._pathFor(w.road, 3, true);
    this.spurPaths = w.spurs.map((s) => this._pathFor(s.path, 2, false));
  }

  /** Hillshaded relief + forest tint, rendered once to an offscreen canvas (about 6 ms per 10k samples). */
  _buildRelief() {
    const w = this.world;
    const b = w.bounds;
    const W = b.maxX - b.minX;
    const H = b.maxZ - b.minZ;
    const res = Math.min(320, Math.ceil(Math.max(W, H) / 12));
    const cw = Math.max(32, Math.round(res * (W / Math.max(W, H))));
    const ch = Math.max(32, Math.round(res * (H / Math.max(W, H))));
    const cell = W / cw;
    const cv = document.createElement('canvas');
    cv.width = cw;
    cv.height = ch;
    const c = cv.getContext('2d');
    const img = c.createImageData(cw, ch);
    const hs = new Float32Array((cw + 2) * (ch + 2));
    for (let j = -1; j <= ch; j++) for (let i = -1; i <= cw; i++) hs[(j + 1) * (cw + 2) + i + 1] = w.terrainHeight(b.minX + (i + 0.5) * cell, b.minZ + (j + 0.5) * cell);
    let lo = Infinity;
    let hi = -Infinity;
    for (const v of hs) {
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    const d = img.data;
    for (let j = 0; j < ch; j++) {
      for (let i = 0; i < cw; i++) {
        const k = (j + 1) * (cw + 2) + i + 1;
        const h = hs[k];
        const dx = hs[k + 1] - hs[k - 1];
        const dz = hs[k + cw + 2] - hs[k - cw - 2];
        const shade = Math.max(-0.5, Math.min(0.5, (-dx * 0.7 - dz * 0.7) / (2 * cell) * 1.4));
        const t = (h - lo) / Math.max(1, hi - lo);
        const forest = w.forestDensity(b.minX + (i + 0.5) * cell, b.minZ + (j + 0.5) * cell);
        const f = Math.max(0, Math.min(1, forest));
        let r = 120 + 60 * t - f * 55;
        let g = 150 + 30 * t - f * 40;
        let bl = 98 + 40 * t - f * 45;
        const m = 1 + shade * 0.55;
        r *= m;
        g *= m;
        bl *= m;
        const o = (j * cw + i) * 4;
        d[o] = Math.max(0, Math.min(255, r));
        d[o + 1] = Math.max(0, Math.min(255, g));
        d[o + 2] = Math.max(0, Math.min(255, bl));
        d[o + 3] = 255;
      }
    }
    c.putImageData(img, 0, 0);
    this.relief = cv;
    this.reliefRect = { x: b.minX, z: b.minZ, w: W, h: H };
  }

  // ------------------------------------------------------------------ input

  _bind() {
    const $ = (id) => document.getElementById(id);
    $('mm-zoom-in').addEventListener('click', () => this.zoom(-1));
    $('mm-zoom-out').addEventListener('click', () => this.zoom(1));
    $('mm-expand').addEventListener('click', () => this.setExpanded(!this.expanded));
    $('mm-orient').addEventListener('click', () => this.setHeadingUp(!this.headingUp));
    this.canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.zoom(e.deltaY > 0 ? 1 : -1);
    }, { passive: false });
    let drag = null;
    this.canvas.addEventListener('pointerdown', (e) => {
      drag = { x: e.clientX, y: e.clientY, moved: false };
      this.canvas.setPointerCapture(e.pointerId);
    });
    this.canvas.addEventListener('pointermove', (e) => {
      if (!drag || !this.expanded) return;
      const dx = e.clientX - drag.x;
      const dy = e.clientY - drag.y;
      if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
      if (drag.moved) {
        const s = this._scale();
        const cur = this.pan || { x: this._px, z: this._pz };
        // north-up while the expanded map is panned
        this.pan = { x: cur.x - dx / s, z: cur.z - dy / s };
        drag.x = e.clientX;
        drag.y = e.clientY;
        this.dirty = true;
      }
    });
    this.canvas.addEventListener('pointerup', (e) => {
      if (drag && !drag.moved && this.expanded) this._click(e);
      drag = null;
    });
  }

  _click(e) {
    const r = this.canvas.getBoundingClientRect();
    const mx = (e.clientX - r.left) * (this.canvas.width / r.width);
    const my = (e.clientY - r.top) * (this.canvas.height / r.height);
    let best = null;
    let bd = 26 * this._dpr;
    for (const s of this.nav.sites) {
      const p = this._toScreen(s.x, s.z);
      const d = Math.hypot(p.x - mx, p.y - my);
      if (d < bd) {
        bd = d;
        best = s;
      }
    }
    if (best) this.setDestination(best.id, true);
  }

  zoom(dir) {
    if (this.expanded) this.fitZoom = Math.max(-1, Math.min(ZOOMS.length - 1, this.fitZoom + dir));
    else this.zoomIdx = Math.max(0, Math.min(ZOOMS.length - 1, this.zoomIdx + dir));
    this.dirty = true;
  }

  setHeadingUp(v) {
    this.headingUp = v;
    document.getElementById('mm-orient').textContent = v ? 'Heading up' : 'North up';
    this.dirty = true;
  }

  setExpanded(v) {
    this.expanded = v;
    this.pan = null;
    this.root.classList.toggle('expanded', v);
    document.getElementById('mm-expand').textContent = v ? '✕' : '⤢';
    this._resize();
    this.dirty = true;
  }

  setDestination(id, announce = false) {
    if (!this.nav.siteById(id)) return;
    this.destId = id;
    this._routeAcc = 1;
    this.dirty = true;
    this.onDestination(id, announce);
  }

  cycleDestination() {
    const list = this.nav.sites;
    const i = list.findIndex((s) => s.id === this.destId);
    this.setDestination(list[(i + 1) % list.length].id, true);
  }

  _resize() {
    this._dpr = Math.min(2, window.devicePixelRatio || 1);
    const box = this.canvas.getBoundingClientRect();
    const css = this.expanded ? Math.min(window.innerWidth, window.innerHeight) * 0.78 : 208;
    const size = Math.round(css * this._dpr);
    if (this.canvas.width !== size || this.canvas.height !== size) {
      this.canvas.width = size;
      this.canvas.height = size;
    }
    this.dirty = true;
    return box;
  }

  // ------------------------------------------------------------------ transforms

  _range() {
    if (!this.expanded) return ZOOMS[this.zoomIdx];
    if (this.fitZoom < 0) {
      const b = this.world.bounds;
      return Math.max(b.maxX - b.minX, b.maxZ - b.minZ) * 0.5;
    }
    return ZOOMS[this.fitZoom] * 1.4;
  }

  _scale() {
    return (this.canvas.width * 0.5) / this._range();
  }

  _center() {
    if (this.expanded && this.fitZoom < 0) {
      const b = this.world.bounds;
      return { x: (b.minX + b.maxX) / 2, z: (b.minZ + b.maxZ) / 2 };
    }
    return this.pan || { x: this._px, z: this._pz };
  }

  _rotation() {
    return this.headingUp && !this.pan && !(this.expanded && this.fitZoom < 0) ? this._hd - Math.PI : 0;
  }

  _toScreen(x, z) {
    const s = this._scale();
    const c = this._center();
    const a = this._rotation();
    const dx = (x - c.x) * s;
    const dz = (z - c.z) * s;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    return { x: this.canvas.width / 2 + dx * ca - dz * sa, y: this.canvas.height / 2 + dx * sa + dz * ca };
  }

  // ------------------------------------------------------------------ update / draw

  /** state: vehicle state (x, z, heading, speed). Cheap when nothing is due. */
  update(dt, state, hz) {
    this._px = state.x;
    this._pz = state.z;
    this._hd = state.heading;
    this._speed = Math.abs(state.speedKmh || 0);
    this._routeAcc += dt;
    this._acc += dt;
    if (this._routeAcc >= 0.25) {
      this._routeAcc = 0;
      this.nav.routeTo(state.x, state.z, state.heading, this.destId);
      this._updateInfo();
      this.dirty = true;
    }
    if (this._acc < 1 / Math.max(1, hz)) return;
    this._acc = 0;
    this.dirty = false;
    this._draw();
  }

  _updateInfo() {
    const R = this.nav.route;
    if (!R.valid) {
      this.info.textContent = 'No route';
      return;
    }
    const site = this.nav.siteById(this.destId);
    const eta = this._speed > 8 ? Math.round(R.length / (this._speed / 3.6) / 6) * 6 : 0;
    const etaTxt = eta ? ` · ${eta >= 90 ? `${Math.round(eta / 60)} min` : `${eta} s`}` : '';
    const text = `${R.instruction.text}\n${site.name} · ${fmtDist(R.length)}${etaTxt}${R.offRoad ? ' · off road' : ''}`;
    if (text !== this._lastInfo) {
      this._lastInfo = text;
      this.info.textContent = text;
    }
  }

  _draw() {
    const ctx = this.ctx;
    const W = this.canvas.width;
    const H = this.canvas.height;
    const s = this._scale();
    const c = this._center();
    const a = this._rotation();
    const dpr = this._dpr;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.save();
    if (!this.expanded) {
      ctx.beginPath();
      ctx.arc(W / 2, H / 2, W / 2 - 1, 0, TAU);
      ctx.clip();
    }
    ctx.fillStyle = '#8fa88a';
    ctx.fillRect(0, 0, W, H);
    // world layer: screen = centre + R(a) * s * (world - c)
    ctx.translate(W / 2, H / 2);
    ctx.rotate(a);
    ctx.scale(s, s);
    ctx.translate(-c.x, -c.z);
    const rr = this.reliefRect;
    ctx.imageSmoothingEnabled = true;
    ctx.globalAlpha = 0.95;
    ctx.drawImage(this.relief, rr.x, rr.z, rr.w, rr.h);
    ctx.globalAlpha = 1;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    const px = (n) => (n * dpr) / s; // CSS-pixel width -> world metres
    // roads: casing then fill, spurs under the main road
    ctx.strokeStyle = '#3b4650';
    ctx.lineWidth = Math.max(9, px(6.2));
    for (const p of this.spurPaths) ctx.stroke(p);
    ctx.lineWidth = Math.max(11, px(7.4));
    ctx.stroke(this.mainPath);
    ctx.strokeStyle = '#f4efe3';
    ctx.lineWidth = Math.max(5.5, px(4));
    for (const p of this.spurPaths) ctx.stroke(p);
    ctx.strokeStyle = '#ffd77a';
    ctx.lineWidth = Math.max(7, px(4.8));
    ctx.stroke(this.mainPath);
    // route highlight
    const R = this.nav.route;
    if (R.valid && R.count > 1) {
      ctx.beginPath();
      ctx.moveTo(R.pts[0], R.pts[1]);
      for (let i = 1; i < R.count; i++) ctx.lineTo(R.pts[i * 2], R.pts[i * 2 + 1]);
      ctx.strokeStyle = 'rgba(20,60,160,.9)';
      ctx.lineWidth = Math.max(9, px(6));
      ctx.stroke();
      ctx.strokeStyle = '#4da3ff';
      ctx.lineWidth = Math.max(5, px(3.4));
      ctx.stroke();
    }
    // junction markers
    ctx.fillStyle = '#ffffff';
    for (const j of this.world.junctions) {
      ctx.beginPath();
      ctx.arc(j.x, j.z, Math.max(5, px(3.2)), 0, TAU);
      ctx.fill();
    }
    ctx.restore();

    // screen-space overlay (icons, player, labels)
    ctx.save();
    if (!this.expanded) {
      ctx.beginPath();
      ctx.arc(W / 2, H / 2, W / 2 - 1, 0, TAU);
      ctx.clip();
    }
    const fs = Math.round((this.expanded ? 14 : 11) * dpr);
    ctx.font = `700 ${fs}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const site of this.nav.sites) {
      const p = this._toScreen(site.x, site.z);
      const isDest = site.id === this.destId;
      const r = (isDest ? 11 : 8.5) * dpr * (this.expanded ? 1.2 : 1);
      if (p.x < -r || p.y < -r || p.x > W + r || p.y > H + r) {
        if (isDest) this._edgeArrow(ctx, p, W, H, dpr);
        continue;
      }
      ctx.beginPath();
      ctx.arc(p.x, p.y, r, 0, TAU);
      ctx.fillStyle = isDest ? '#ff6a2c' : ICON[site.kind] || '#ddd';
      ctx.fill();
      ctx.lineWidth = 2 * dpr;
      ctx.strokeStyle = '#1d2b2a';
      ctx.stroke();
      ctx.fillStyle = isDest ? '#fff' : '#1d2b2a';
      ctx.fillText(GLYPH[site.kind] || '•', p.x, p.y + dpr * 0.5);
      if (this.expanded || isDest) {
        ctx.fillStyle = '#10201e';
        ctx.strokeStyle = 'rgba(255,255,255,.9)';
        ctx.lineWidth = 3 * dpr;
        ctx.strokeText(site.name, p.x, p.y - r - 8 * dpr);
        ctx.fillText(site.name, p.x, p.y - r - 8 * dpr);
      }
    }
    // player arrow
    const pp = this._toScreen(this._px, this._pz);
    ctx.translate(pp.x, pp.y);
    ctx.rotate(this._hd - a + Math.PI); // arrow points up at rotation 0; heading-up makes this 0
    const k = dpr * (this.expanded ? 1.3 : 1);
    ctx.beginPath();
    ctx.moveTo(0, -11 * k);
    ctx.lineTo(7.5 * k, 8 * k);
    ctx.lineTo(0, 4 * k);
    ctx.lineTo(-7.5 * k, 8 * k);
    ctx.closePath();
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = '#d4331f';
    ctx.lineWidth = 2.4 * dpr;
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    this._decorate(ctx, W, H, s, dpr, a);
  }

  _edgeArrow(ctx, p, W, H, dpr) {
    const cx = W / 2;
    const cy = H / 2;
    const ang = Math.atan2(p.y - cy, p.x - cx);
    const rad = (this.expanded ? Math.min(W, H) / 2 : W / 2) - 14 * dpr;
    ctx.save();
    ctx.translate(cx + Math.cos(ang) * rad, cy + Math.sin(ang) * rad);
    ctx.rotate(ang);
    ctx.beginPath();
    ctx.moveTo(8 * dpr, 0);
    ctx.lineTo(-6 * dpr, 6 * dpr);
    ctx.lineTo(-6 * dpr, -6 * dpr);
    ctx.closePath();
    ctx.fillStyle = '#ff6a2c';
    ctx.strokeStyle = '#1d2b2a';
    ctx.lineWidth = 2 * dpr;
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  _decorate(ctx, W, H, s, dpr, a) {
    ctx.save();
    // north indicator: a small N that sits on the ring in the direction of world north
    const nr = (this.expanded ? Math.min(W, H) / 2 : W / 2) - 12 * dpr;
    const nx = W / 2 + Math.sin(a) * nr; // world north (-z) rotated by the map rotation
    const ny = H / 2 - Math.cos(a) * nr;
    ctx.font = `800 ${Math.round(11 * dpr)}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.beginPath();
    ctx.arc(nx, ny, 8 * dpr, 0, TAU);
    ctx.fillStyle = 'rgba(18,32,32,.85)';
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.fillText('N', nx, ny + dpr * 0.5);
    // scale bar
    const steps = [10, 20, 50, 100, 200, 500, 1000];
    let len = steps[0];
    for (const v of steps) if (v * s <= 70 * dpr) len = v;
    const bx = this.expanded ? 18 * dpr : W / 2 - (len * s) / 2;
    const by = H - 14 * dpr;
    ctx.fillStyle = 'rgba(18,32,32,.75)';
    ctx.fillRect(bx - 4 * dpr, by - 12 * dpr, len * s + 8 * dpr, 20 * dpr);
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 2 * dpr;
    ctx.beginPath();
    ctx.moveTo(bx, by - 2 * dpr);
    ctx.lineTo(bx, by + 3 * dpr);
    ctx.lineTo(bx + len * s, by + 3 * dpr);
    ctx.lineTo(bx + len * s, by - 2 * dpr);
    ctx.stroke();
    ctx.fillStyle = '#fff';
    ctx.font = `600 ${Math.round(10 * dpr)}px system-ui, sans-serif`;
    ctx.fillText(len >= 1000 ? `${len / 1000} km` : `${len} m`, bx + (len * s) / 2, by - 5 * dpr);
    ctx.restore();
  }
}
