// Keyboard input: WASD / arrows, Space handbrake, C camera, R reset, Esc / P pause.

const PREVENT = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'F3', 'F4']);

export class Input {
  constructor() {
    this.down = new Set();
    this.pressedOnce = new Set();
    this._drive = { throttle: 0, brake: 0, steer: 0, handbrake: false }; // reused every frame
    window.addEventListener('keydown', (e) => {
      if (PREVENT.has(e.code)) e.preventDefault();
      if (!e.repeat) this.pressedOnce.add(e.code);
      this.down.add(e.code);
    });
    window.addEventListener('keyup', (e) => this.down.delete(e.code));
    window.addEventListener('blur', () => this.down.clear());
  }

  isDown(...codes) {
    return codes.some((c) => this.down.has(c));
  }

  /** True once per key press. */
  wasPressed(...codes) {
    let hit = false;
    for (const c of codes) {
      if (this.pressedOnce.has(c)) {
        this.pressedOnce.delete(c);
        hit = true;
      }
    }
    return hit;
  }

  /** Call at the end of each frame. */
  endFrame() {
    this.pressedOnce.clear();
  }

  clear() {
    this.down.clear();
    this.pressedOnce.clear();
  }

  /** Driving axes for the vehicle model. Steering: left (A / ArrowLeft) = +1. */
  driving() {
    const left = this.isDown('KeyA', 'ArrowLeft');
    const right = this.isDown('KeyD', 'ArrowRight');
    const d = this._drive;
    d.throttle = this.isDown('KeyW', 'ArrowUp') ? 1 : 0;
    d.brake = this.isDown('KeyS', 'ArrowDown') ? 1 : 0;
    d.steer = (left ? 1 : 0) - (right ? 1 : 0);
    d.handbrake = this.isDown('Space');
    return d;
  }
}
