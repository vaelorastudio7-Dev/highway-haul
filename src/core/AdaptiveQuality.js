// Runtime governor. Watches frame times and, if the game cannot hold a playable frame rate, steps
// the graphics down: first dynamic resolution (cheap, invisible-ish), then the preset itself.
// It also restores resolution once there is clear headroom. Pure logic (time is injected) so it is
// unit tested; main.js applies the returned actions.

export class AdaptiveQuality {
  /**
   * @param {object} o
   * @param {number} o.slowMs   window average above this counts as "too slow" (default 22 ms ~ 45 fps)
   * @param {number} o.fastMs   window average below this counts as "headroom" (default 13 ms)
   * @param {number} o.windowMs length of an evaluation window
   */
  constructor({ slowMs = 22, fastMs = 13, windowMs = 2000, strikes = 2, cooldownMs = 4000, minScale = 0.5 } = {}) {
    this.slowMs = slowMs;
    this.fastMs = fastMs;
    this.windowMs = windowMs;
    this.strikesNeeded = strikes;
    this.cooldownMs = cooldownMs;
    this.minScale = minScale;
    this.enabled = true;
    this.reset(0);
  }

  reset(now = 0) {
    this.sum = 0;
    this.n = 0;
    this.winStart = now;
    this.strikes = 0;
    this.calm = 0;
    this.holdUntil = now + this.cooldownMs; // let the scene settle after any change
  }

  /**
   * Feed one frame (ms between frames). Returns null or an action:
   *   { type: 'scale', value } | { type: 'preset-down' } | { type: 'scale-up', value }
   * state: { presetIndex, scale, presetScale } describes the current setting.
   */
  push(frameMs, now, state) {
    if (!this.enabled) return null;
    if (frameMs > 250) return null; // tab was hidden / debugger pause: not a performance signal
    this.sum += frameMs;
    this.n++;
    if (now - this.winStart < this.windowMs) return null;
    const mean = this.sum / Math.max(1, this.n);
    this.sum = 0;
    this.n = 0;
    this.winStart = now;
    if (now < this.holdUntil) return null;

    if (mean > this.slowMs) {
      this.calm = 0;
      if (++this.strikes >= this.strikesNeeded) {
        this.strikes = 0;
        this.holdUntil = now + this.cooldownMs;
        if (state.scale > this.minScale + 1e-6) return { type: 'scale', value: Math.max(this.minScale, +(state.scale - 0.1).toFixed(2)) };
        if (state.presetIndex > 0) return { type: 'preset-down' };
      }
      return null;
    }
    this.strikes = 0;
    if (mean < this.fastMs && state.scale < state.presetScale - 1e-6) {
      if (++this.calm >= 4) {
        this.calm = 0;
        this.holdUntil = now + this.cooldownMs;
        return { type: 'scale-up', value: Math.min(state.presetScale, +(state.scale + 0.1).toFixed(2)) };
      }
    } else this.calm = 0;
    return null;
  }
}
