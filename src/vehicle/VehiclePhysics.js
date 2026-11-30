// Arcade-realistic truck dynamics on a height field. No Three.js dependency.
//
// Model: planar rigid body with longitudinal forces (power-limited engine, drag, rolling
// resistance, grade, brakes) and a friction-circle lateral grip model. Mass (including cargo)
// affects acceleration, braking, grip and steering response. Body pitch/roll come from the
// terrain under four wheels plus weight transfer.
//
// Conventions: heading 0 faces +Z; forward = (sin h, cos h); left = (cos h, -sin h).
// Positive yaw / steering turns LEFT. pitch > 0 = nose up, roll > 0 = left side up.

import { clamp, lerp, damp, TAU } from '../util/math.js';

const G = 9.81;
const AIR_DENSITY = 1.2;

export const STARTER_TRUCK = {
  id: 'roadrunner',
  name: 'Roadrunner Flatbed',
  mass: 1850, // kg, empty
  maxCargo: 1200, // kg
  power: 96000, // W at the wheels
  maxEngineForce: 7800, // N, traction-limited launch force
  brakeForce: 17000, // N
  topSpeed: 33.5, // m/s (~120 km/h governor)
  reverseSpeed: 7, // m/s
  cdA: 1.5, // drag area (m^2)
  crr: 0.014, // rolling resistance coefficient
  grip: 1.05, // tyre friction coefficient
  maxSteer: 0.5, // rad, wheel lock at standstill
  wheelBase: 3.1,
  track: 1.65,
  wheelRadius: 0.4,
  idleRpm: 850,
  maxRpm: 5400,
  gearRatios: [20, 12.5, 8.8, 6.9, 6.0], // overall (gear x final) ratios
  reverseRatio: 18,
  upshiftRpm: 4600,
  downshiftRpm: 1700,
  collisionRadius: 1.0,
  collisionOffsets: [-1.7, 0, 1.7],
};

function moveToward(v, target, maxDelta) {
  if (Math.abs(target - v) <= maxDelta) return target;
  return v + Math.sign(target - v) * maxDelta;
}

export class VehiclePhysics {
  /**
   * @param spec truck specification (see STARTER_TRUCK)
   * @param env  { surfaceHeight(x,z), surfaceInfo(x,z,out), colliders?: ColliderGrid }
   */
  constructor(spec, env) {
    this.spec = { ...spec };
    this.env = env;
    this.cargoMass = 0;
    this.onImpact = null; // (impactSpeed, nx, nz) => void
    this._surf = {};
    this.state = {
      x: 0,
      y: 0,
      z: 0,
      heading: 0,
      vx: 0,
      vz: 0,
      vf: 0, // forward speed (signed)
      vl: 0, // lateral speed (signed)
      yawRate: 0,
      steerInput: 0,
      steer: 0, // road-wheel angle (rad)
      throttle: 0,
      brake: 0,
      reverse: 0,
      handbrake: false,
      ax: 0,
      aLat: 0,
      slope: 0,
      terrainPitch: 0,
      terrainRoll: 0,
      pitchDyn: 0,
      rollDyn: 0,
      pitch: 0, // final body pitch (terrain + weight transfer)
      roll: 0,
      wheelAngle: 0,
      rearLocked: false,
      rpm: spec.idleRpm,
      gear: 0, // -1 R, 0 N, 1..n
      shiftTimer: 0,
      slip: 0, // 0..1 lateral sliding amount
      surface: 'road',
      speedKmh: 0,
      lastImpact: 0,
    };
    this._ready = false;
    this._c = { impact: 0, inx: 0, inz: 0, a: 0, fx: 0, fz: 0, cx: 0, cz: 0 };
    this._hit = (ox, oz, or) => this._hitCircle(ox, oz, or);
  }

  /** Resolves penetration against one circle collider (called through a reusable closure). */
  _hitCircle(ox, oz, or) {
    const s = this.state;
    const sp = this.spec;
    const c = this._c;
    const e = 0.12;
    let dx = c.cx - ox;
    let dz = c.cz - oz;
    let d = Math.hypot(dx, dz);
    const minD = sp.collisionRadius + or;
    if (d >= minD) return;
    if (d < 1e-4) {
      dx = -c.fx;
      dz = -c.fz;
      d = 1;
    }
    const nx = dx / d;
    const nz = dz / d;
    s.x += nx * (minD - d);
    s.z += nz * (minD - d);
    const vn = s.vx * nx + s.vz * nz;
    if (vn < 0) {
      const J = -(1 + e) * vn;
      s.vx += nx * J;
      s.vz += nz * J;
      const tx = -nz;
      const tz = nx;
      const vt = s.vx * tx + s.vz * tz;
      s.vx -= tx * vt * 0.15;
      s.vz -= tz * vt * 0.15;
      const torque = J * c.a * (c.fz * nx - c.fx * nz);
      s.yawRate += clamp(torque / 2.2, -2.5, 2.5);
      if (-vn > c.impact) {
        c.impact = -vn;
        c.inx = nx;
        c.inz = nz;
      }
    }
  }

  get mass() {
    return this.spec.mass + this.cargoMass;
  }

  setCargoMass(kg) {
    this.cargoMass = clamp(kg, 0, this.spec.maxCargo * 1.5);
  }

  reset(x, z, heading) {
    const s = this.state;
    s.x = x;
    s.z = z;
    s.heading = heading;
    s.vx = s.vz = s.vf = s.vl = 0;
    s.yawRate = 0;
    s.steerInput = s.steer = 0;
    s.throttle = s.brake = s.reverse = 0;
    s.ax = s.aLat = 0;
    s.pitchDyn = s.rollDyn = 0;
    s.shiftTimer = 0;
    s.gear = 0;
    s.rpm = this.spec.idleRpm;
    s.slip = 0;
    s.lastImpact = 0;
    this._ready = false;
    this._groundPass(0.016, true);
  }

  update(dt, input) {
    const s = this.state;
    const sp = this.spec;
    const env = this.env;
    const mass = this.mass;
    const loadFrac = clamp(this.cargoMass / sp.maxCargo, 0, 1.5);

    let fx = Math.sin(s.heading);
    let fz = Math.cos(s.heading);
    let vf = s.vx * fx + s.vz * fz;

    env.surfaceInfo(s.x, s.z, this._surf);
    const surf = this._surf;
    s.surface = surf.type;

    // ---------- pedal interpretation (W/S behave like a car: S brakes, then reverses)
    const w = clamp(input.throttle || 0, 0, 1);
    const bk = clamp(input.brake || 0, 0, 1);
    let thr = 0;
    let rev = 0;
    let brk = 0;
    if (w > 0) {
      if (vf < -0.8) brk = Math.max(brk, w);
      else thr = w;
    }
    if (bk > 0) {
      if (vf > 0.8) brk = Math.max(brk, bk);
      else rev = bk;
    }
    if (thr > 0 && rev > 0) {
      thr = 0;
      rev = 0;
    }
    const hb = !!input.handbrake;
    s.handbrake = hb;
    s.throttle = damp(s.throttle, thr, 9, dt);
    s.reverse = damp(s.reverse, rev, 9, dt);
    s.brake = damp(s.brake, brk, 16, dt);

    // ---------- steering (speed sensitive, limited so full lock stays just below the slip limit)
    const aMaxBase = surf.grip * sp.grip * (1 - 0.14 * Math.min(loadFrac, 1)) * G;
    const speedFactor = clamp(Math.abs(vf) / 30, 0, 1);
    const wantSteer = clamp(input.steer || 0, -1, 1);
    const steerRate = lerp(4.2, 1.5, speedFactor) * (wantSteer === 0 ? 1.7 : 1);
    s.steerInput = moveToward(s.steerInput, wantSteer, steerRate * dt);
    const v = Math.max(Math.abs(vf), 0.1);
    const steerLimit = Math.atan((sp.wheelBase * 0.85 * aMaxBase) / (v * v));
    s.steer = s.steerInput * Math.min(sp.maxSteer, steerLimit);

    // ---------- yaw
    let yawTarget = (vf * Math.tan(s.steer)) / sp.wheelBase;
    const handbrakeSlide = hb && Math.abs(vf) > 4;
    if (handbrakeSlide) yawTarget *= 1.7;
    const yawCap = ((handbrakeSlide ? 1.7 : 1.0) * aMaxBase) / v;
    yawTarget = clamp(yawTarget, -yawCap, yawCap);
    s.yawRate = damp(s.yawRate, yawTarget, 9 / (1 + 0.6 * loadFrac), dt);
    s.heading += s.yawRate * dt;
    if (s.heading > Math.PI) s.heading -= TAU;
    else if (s.heading < -Math.PI) s.heading += TAU;

    // velocity expressed in the (new) vehicle frame
    fx = Math.sin(s.heading);
    fz = Math.cos(s.heading);
    const lx = fz;
    const lz = -fx;
    vf = s.vx * fx + s.vz * fz;
    let vl = s.vx * lx + s.vz * lz;
    const vfBefore = vf;

    // ---------- longitudinal forces
    let F = 0;
    const shiftCut = s.shiftTimer > 0 ? 0.25 : 1;
    if (s.throttle > 0.001) {
      const Fe = Math.min(sp.maxEngineForce, sp.power / Math.max(vf, 2.5));
      const limiter = clamp((sp.topSpeed - vf) / 2.5, 0, 1);
      F += Fe * s.throttle * limiter * shiftCut;
    }
    if (s.reverse > 0.001) {
      const Fe = Math.min(sp.maxEngineForce * 0.55, (sp.power * 0.5) / Math.max(-vf, 2));
      const limiter = clamp((sp.reverseSpeed + vf) / 2, 0, 1);
      F -= Fe * s.reverse * limiter;
    }
    const sgn = clamp(vf / 0.6, -1, 1);
    const drag = 0.5 * AIR_DENSITY * sp.cdA * vf * Math.abs(vf);
    const rolling = sp.crr * surf.roll * mass * G * sgn;
    const grade = mass * G * (s.slope / Math.sqrt(1 + s.slope * s.slope));
    const coasting = s.throttle < 0.02 && s.reverse < 0.02;
    const engineBrake = coasting ? 0.1 * sp.maxEngineForce * sgn * Math.min(1, Math.abs(vf) / 8) : 0;
    F -= drag + rolling + grade + engineBrake;
    vf += (F / mass) * dt;

    // ---------- brakes (ABS-limited by tyre grip)
    let brakeF = s.brake * sp.brakeForce + (hb ? sp.brakeForce * 0.5 : 0);
    const idle = coasting && !hb && s.brake < 0.02;
    if (idle && Math.abs(vf) < 1) brakeF += sp.brakeForce * 0.25 * (1 - Math.abs(vf)); // parking hold
    const brakeAccel = Math.min(brakeF / mass, aMaxBase * 0.97);
    const brakeDv = brakeAccel * dt;
    if (brakeDv > 0) {
      if (Math.abs(vf) <= brakeDv) vf = 0;
      else vf -= Math.sign(vf) * brakeDv;
    }

    // ---------- lateral grip (friction circle)
    let aLatMax = Math.sqrt(Math.max(aMaxBase * aMaxBase - brakeAccel * brakeAccel, 0.09 * aMaxBase * aMaxBase));
    if (handbrakeSlide) aLatMax *= 0.42;
    const maxDv = aLatMax * dt;
    vl += clamp(-vl, -maxDv, maxDv);
    s.slip = damp(s.slip, clamp(Math.abs(vl) / 5, 0, 1), 10, dt);

    s.vf = vf;
    s.vl = vl;
    s.vx = fx * vf + lx * vl;
    s.vz = fz * vf + lz * vl;
    s.x += s.vx * dt;
    s.z += s.vz * dt;

    // ---------- collisions with trunks / rocks
    this._collide();

    // recompute after any collision impulses
    fx = Math.sin(s.heading);
    fz = Math.cos(s.heading);
    s.vf = s.vx * fx + s.vz * fz;
    s.vl = s.vx * fz + s.vz * -fx;

    // ---------- body motion
    const rawAx = (s.vf - vfBefore) / dt;
    s.ax = damp(s.ax, rawAx, 10, dt);
    s.aLat = s.vf * s.yawRate;
    s.pitchDyn = damp(s.pitchDyn, clamp(s.ax * 0.01, -0.07, 0.07), 7, dt);
    s.rollDyn = damp(s.rollDyn, clamp(s.aLat * 0.011, -0.1, 0.1), 7, dt);
    this._groundPass(dt, false);

    // ---------- wheels, gearbox, rpm
    s.rearLocked = hb && Math.abs(s.vf) > 0.5;
    s.wheelAngle += (s.vf * dt) / sp.wheelRadius;
    this._gearbox(dt, thr, rev);
    s.speedKmh = Math.abs(s.vf) * 3.6;
  }

  _gearbox(dt, thr, rev) {
    const s = this.state;
    const sp = this.spec;
    const wheelRpm = ((Math.abs(s.vf) / sp.wheelRadius) * 60) / TAU;
    s.shiftTimer = Math.max(0, s.shiftTimer - dt);
    let ratio;
    if (rev > 0.01 && s.vf < 0.5) {
      s.gear = -1;
      ratio = sp.reverseRatio;
    } else {
      if (s.gear < 1) s.gear = 1;
      ratio = sp.gearRatios[s.gear - 1];
      const rpm = wheelRpm * ratio;
      if (s.shiftTimer <= 0) {
        if (rpm > sp.upshiftRpm && s.gear < sp.gearRatios.length) {
          s.gear++;
          s.shiftTimer = 0.28;
        } else if (rpm < sp.downshiftRpm && s.gear > 1) {
          s.gear--;
          s.shiftTimer = 0.2;
        }
        ratio = sp.gearRatios[s.gear - 1];
      }
    }
    let rpmRaw = wheelRpm * ratio;
    if (Math.abs(s.vf) < 4) rpmRaw = Math.max(rpmRaw, sp.idleRpm + s.throttle * 2600 + s.reverse * 2000); // clutch slip
    s.rpm = damp(s.rpm, clamp(rpmRaw, sp.idleRpm, sp.maxRpm), 12, dt);
    // N when basically stopped without input
    if (Math.abs(s.vf) < 0.3 && thr === 0 && rev === 0) s.gear = 0;
  }

  _collide() {
    const colliders = this.env.colliders;
    if (!colliders || colliders.count === 0) return;
    const s = this.state;
    const sp = this.spec;
    const c = this._c;
    c.impact = 0;
    c.inx = 0;
    c.inz = 0;
    for (let k = 0; k < sp.collisionOffsets.length; k++) {
      c.a = sp.collisionOffsets[k];
      c.fx = Math.sin(s.heading);
      c.fz = Math.cos(s.heading);
      c.cx = s.x + c.fx * c.a;
      c.cz = s.z + c.fz * c.a;
      colliders.forEachNear(c.cx, c.cz, sp.collisionRadius, this._hit);
    }
    s.lastImpact = c.impact;
    if (c.impact > 0.5 && this.onImpact) this.onImpact(c.impact, c.inx, c.inz);
  }

  /** Samples terrain under the four wheels: body height, terrain pitch/roll and road slope. */
  _groundPass(dt, snap) {
    const s = this.state;
    const sp = this.spec;
    const env = this.env;
    const fx = Math.sin(s.heading);
    const fz = Math.cos(s.heading);
    const lx = fz;
    const lz = -fx;
    const hw = sp.wheelBase / 2;
    const tw = sp.track / 2;
    const hFL = env.surfaceHeight(s.x + fx * hw + lx * tw, s.z + fz * hw + lz * tw);
    const hFR = env.surfaceHeight(s.x + fx * hw - lx * tw, s.z + fz * hw - lz * tw);
    const hRL = env.surfaceHeight(s.x - fx * hw + lx * tw, s.z - fz * hw + lz * tw);
    const hRR = env.surfaceHeight(s.x - fx * hw - lx * tw, s.z - fz * hw - lz * tw);
    const front = (hFL + hFR) / 2;
    const rear = (hRL + hRR) / 2;
    const left = (hFL + hRL) / 2;
    const right = (hFR + hRR) / 2;
    s.slope = (front - rear) / sp.wheelBase;
    const targetY = (front + rear) / 2;
    const tp = Math.atan2(front - rear, sp.wheelBase);
    const tr = Math.atan2(left - right, sp.track);
    if (snap || !this._ready || Math.abs(targetY - s.y) > 2) {
      s.y = targetY;
      s.terrainPitch = tp;
      s.terrainRoll = tr;
      this._ready = true;
    } else {
      s.y = damp(s.y, targetY, 38, dt);
      s.terrainPitch = damp(s.terrainPitch, tp, 14, dt);
      s.terrainRoll = damp(s.terrainRoll, tr, 14, dt);
    }
    s.pitch = s.terrainPitch + s.pitchDyn;
    s.roll = s.terrainRoll + s.rollDyn;
  }
}
