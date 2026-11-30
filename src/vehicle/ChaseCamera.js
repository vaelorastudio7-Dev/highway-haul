import * as THREE from 'three';
import { damp, dampAngle } from '../util/math.js';

// C cycles: chase (like the reference shot), far chase, cab.
const MODES = [
  { name: 'Chase', dist: 10.5, height: 4.9, look: 5.0, lookY: 1.5, fov: 60 },
  { name: 'Far', dist: 16, height: 7.6, look: 6.0, lookY: 1.2, fov: 58 },
  { name: 'Cab', cab: true, fov: 72 },
];

// driver's eye in truck-local metres (+x = left, +z = forward)
const EYE = { x: 0.45, y: 2.0, z: 1.2 }; // default; a loaded model can override it with setEye()

export class ChaseCamera {
  constructor(camera) {
    this.camera = camera;
    this.mode = 0;
    this.heading = 0;
    this.pos = new THREE.Vector3();
    this._want = new THREE.Vector3();
    this.target = new THREE.Vector3();
    this.fov = 60;
    this.hasPos = false;
  }

  /** Driver's eye in truck-local metres, supplied by the active truck model. */
  setEye(e) {
    EYE.x = e.x;
    EYE.y = e.y;
    EYE.z = e.z;
  }

  get isCab() {
    return !!MODES[this.mode].cab;
  }

  get modeName() {
    return MODES[this.mode].name;
  }

  cycle() {
    this.mode = (this.mode + 1) % MODES.length;
    this.hasPos = false; // snap position next frame so switching never swings across the map
    return this.mode;
  }

  snap(state) {
    this.heading = state.heading;
    this.hasPos = false;
    this._compute(state, 1, 0);
  }

  update(dt, state) {
    this._compute(state, dt, state.speedKmh);
  }

  _compute(state, dt, speedKmh) {
    const m = MODES[this.mode];
    const cam = this.camera;
    if (m.cab) {
      const fx = Math.sin(state.heading);
      const fz = Math.cos(state.heading);
      const lx = fz; // left vector
      const lz = -fx;
      cam.position.set(
        state.x + fx * EYE.z + lx * EYE.x,
        state.y + EYE.y,
        state.z + fz * EYE.z + lz * EYE.x
      );
      cam.lookAt(state.x + fx * 20, state.y + EYE.y - 0.25 + Math.tan(state.pitch) * 10, state.z + fz * 20);
      cam.rotateZ(-state.roll * 0.4);
      this.heading = state.heading;
    } else {
      this.heading = dampAngle(this.heading, state.heading, 4.5, dt);
      const sx = Math.sin(this.heading);
      const sz = Math.cos(this.heading);
      const dist = m.dist + Math.min(speedKmh, 120) * 0.02;
      const want = this._want.set(state.x - sx * dist, state.y + m.height, state.z - sz * dist);
      if (!this.hasPos || dt >= 1) {
        this.pos.copy(want);
        this.hasPos = true;
      } else {
        this.pos.x = damp(this.pos.x, want.x, 12, dt);
        this.pos.y = damp(this.pos.y, want.y, 8, dt);
        this.pos.z = damp(this.pos.z, want.z, 12, dt);
      }
      cam.position.copy(this.pos);
      this.target.set(state.x + sx * m.look, state.y + m.lookY, state.z + sz * m.look);
      cam.lookAt(this.target);
    }
    const fov = m.fov + Math.min(speedKmh, 120) * 0.08;
    this.fov = damp(this.fov, fov, 4, dt);
    if (Math.abs(cam.fov - this.fov) > 0.01) {
      cam.fov = this.fov;
      cam.updateProjectionMatrix();
    }
  }
}
