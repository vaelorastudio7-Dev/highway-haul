// Performance monitor: frame timing, CPU split (simulation vs render submission), optional GPU
// timer queries, renderer.info counters, and a 10-second benchmark recorder (F4).
//
// No numbers are assumed anywhere: everything shown is measured live in the player's browser.

export class RollingStats {
  constructor(size = 240) {
    this.size = size;
    this.buf = new Float64Array(size);
    this.n = 0;
    this.head = 0;
  }
  push(v) {
    this.buf[this.head] = v;
    this.head = (this.head + 1) % this.size;
    if (this.n < this.size) this.n++;
  }
  mean() {
    if (!this.n) return 0;
    let s = 0;
    for (let i = 0; i < this.n; i++) s += this.buf[i];
    return s / this.n;
  }
  max() {
    let m = 0;
    for (let i = 0; i < this.n; i++) if (this.buf[i] > m) m = this.buf[i];
    return m;
  }
  /** p in 0..1 (allocates a copy; only call a few times per second). */
  percentile(p) {
    if (!this.n) return 0;
    const a = Array.from(this.buf.subarray(0, this.n)).sort((x, y) => x - y);
    return a[Math.min(a.length - 1, Math.floor(p * a.length))];
  }
}

/** Classifies the bottleneck from measured numbers (pure function, unit tested). */
export function diagnose({ frameMs, cpuMs, gpuMs, refreshMs = 1000 / 60 }) {
  if (!frameMs) return 'collecting…';
  const slow = frameMs > refreshMs * 1.15;
  if (gpuMs != null && gpuMs > 0) {
    if (gpuMs > frameMs * 0.85 && slow) return 'GPU-bound';
    if (cpuMs > frameMs * 0.85 && slow) return 'CPU-bound';
    if (!slow) return 'OK (frame budget met)';
    return 'mixed / stalls (neither CPU nor GPU saturated)';
  }
  if (cpuMs > frameMs * 0.85 && slow) return 'CPU-bound';
  if (!slow) return 'OK (frame budget met)';
  return 'probably GPU-bound (CPU time is low; no GPU timer available)';
}

const SCENARIOS = ['1 stationary', '2 forest driving', '3 driving + turning'];

export class PerfMonitor {
  constructor(renderer, el) {
    this.renderer = renderer;
    this.el = el;
    this.visible = true;
    this.frame = new RollingStats(240);
    this.sim = new RollingStats(240);
    this.rcpu = new RollingStats(240);
    this.gpu = new RollingStats(60);
    this.lastNow = 0;
    this.t0 = 0;
    this.tSim = 0;
    this.tRender = 0;
    this.textTimer = 0;
    this.gpuAvailable = false;
    this._initGpuTimer();

    this.scenarioIndex = 0;
    this.rec = null; // active recording
    this.results = [];
    this.getContext = () => ({}); // main.js supplies preset / pixel ratio
    this.toggle(true);
  }

  toggle(v = !this.visible) {
    this.visible = v;
    this.el.classList.toggle('hidden', !v);
  }

  _initGpuTimer() {
    try {
      const gl = this.renderer.getContext();
      const ext = gl.getExtension('EXT_disjoint_timer_query_webgl2');
      if (ext) {
        this.gl = gl;
        this.ext = ext;
        this.pending = [];
        this.gpuAvailable = true;
      }
    } catch {
      this.gpuAvailable = false;
    }
  }

  beginFrame(now) {
    if (this.lastNow) {
      const ms = now - this.lastNow;
      this.frame.push(ms);
      if (this.rec) this._sample(ms);
    }
    this.lastNow = now;
    this.t0 = performance.now();
  }

  markSimDone() {
    this.tSim = performance.now();
    this.sim.push(this.tSim - this.t0);
  }

  beginRender() {
    this.tRender = performance.now();
    if (this.gpuAvailable && this.pending.length < 4) {
      const q = this.gl.createQuery();
      this.gl.beginQuery(this.ext.TIME_ELAPSED_EXT, q);
      this._active = q;
    }
  }

  endRender() {
    this.rcpu.push(performance.now() - this.tRender);
    if (this._active) {
      this.gl.endQuery(this.ext.TIME_ELAPSED_EXT);
      this.pending.push(this._active);
      this._active = null;
    }
    this._pollGpu();
  }

  _pollGpu() {
    if (!this.gpuAvailable) return;
    const gl = this.gl;
    while (this.pending.length) {
      const q = this.pending[0];
      if (!gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) break;
      const disjoint = gl.getParameter(this.ext.GPU_DISJOINT_EXT);
      if (!disjoint) {
        const ms = gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6;
        this.gpu.push(ms);
        this.lastGpu = ms;
      }
      gl.deleteQuery(q);
      this.pending.shift();
    }
  }

  snapshot() {
    const info = this.renderer.info;
    const frameMs = this.frame.mean();
    const cpuMs = this.sim.mean() + this.rcpu.mean();
    const gpuMs = this.gpuAvailable && this.gpu.n ? this.gpu.mean() : null;
    return {
      fps: this.frame.n ? 1000 / (this.frame.buf[(this.frame.head + this.frame.size - 1) % this.frame.size] || 1) : 0,
      avgFps: frameMs ? 1000 / frameMs : 0,
      frameMs,
      p95Ms: this.frame.percentile(0.95),
      worstMs: this.frame.max(),
      simMs: this.sim.mean(),
      renderCpuMs: this.rcpu.mean(),
      cpuMs,
      gpuMs,
      calls: info.render.calls,
      triangles: info.render.triangles,
      geometries: info.memory.geometries,
      textures: info.memory.textures,
      programs: info.programs ? info.programs.length : 0,
      heapMB: performance.memory ? performance.memory.usedJSHeapSize / 1048576 : null,
    };
  }

  _sample(ms) {
    const r = this.rec;
    const info = this.renderer.info;
    r.ms.push(ms);
    r.calls += info.render.calls;
    r.tris += info.render.triangles;
    r.cpu += this.sim.buf[(this.sim.head + this.sim.size - 1) % this.sim.size] + this.rcpu.buf[(this.rcpu.head + this.rcpu.size - 1) % this.rcpu.size];
    if (this.lastGpu != null) {
      r.gpu += this.lastGpu;
      r.gpuN++;
    }
    if (this.lastNow - r.start >= 10000) this._finishRecording(); // frame clock, not wall clock
  }

  /** F4: record 10 seconds under the next scenario label (stationary / forest / turning). */
  startRecording() {
    if (this.rec) return;
    const label = SCENARIOS[this.scenarioIndex % SCENARIOS.length];
    this.scenarioIndex++;
    this.rec = { label, start: this.lastNow, ms: [], calls: 0, tris: 0, cpu: 0, gpu: 0, gpuN: 0 };
  }

  _finishRecording() {
    const r = this.rec;
    this.rec = null;
    const n = r.ms.length || 1;
    const sorted = [...r.ms].sort((a, b) => a - b);
    const mean = r.ms.reduce((a, b) => a + b, 0) / n;
    const gpuMs = r.gpuN ? r.gpu / r.gpuN : null;
    const cpuMs = r.cpu / n;
    const row = {
      scenario: r.label,
      preset: this.getContext().preset,
      pixelRatio: this.getContext().pixelRatio,
      avgFps: +(1000 / mean).toFixed(1),
      avgMs: +mean.toFixed(2),
      p95Ms: +sorted[Math.min(n - 1, Math.floor(n * 0.95))].toFixed(2),
      worstMs: +sorted[n - 1].toFixed(2),
      cpuMs: +cpuMs.toFixed(2),
      gpuMs: gpuMs == null ? 'n/a' : +gpuMs.toFixed(2),
      drawCalls: Math.round(r.calls / n),
      triangles: Math.round(r.tris / n),
      verdict: diagnose({ frameMs: mean, cpuMs, gpuMs }),
    };
    this.results.push(row);
    if (this.results.length > 6) this.results.shift();
    console.table(this.results);
  }

  /** Call every frame; text refreshes ~4 times a second to avoid layout churn. */
  render(dt) {
    this.textTimer += dt;
    if (!this.visible || this.textTimer < 0.25) return;
    this.textTimer = 0;
    const s = this.snapshot();
    const ctx = this.getContext();
    const f = (v, d = 1) => (v == null ? 'n/a' : v.toFixed(d));
    const lines = [
      `FPS ${f(s.fps, 0)}  avg ${f(s.avgFps, 0)}   frame ${f(s.frameMs)} ms (p95 ${f(s.p95Ms)}, worst ${f(s.worstMs)})`,
      `CPU ${f(s.cpuMs)} ms (sim ${f(s.simMs)} + render ${f(s.renderCpuMs)})   GPU ${s.gpuMs == null ? 'n/a' : f(s.gpuMs) + ' ms'}`,
      `calls ${s.calls}   tris ${(s.triangles / 1000).toFixed(1)}k   geo ${s.geometries}  tex ${s.textures}  prog ${s.programs}` +
        (s.heapMB != null ? `   heap ${s.heapMB.toFixed(0)} MB` : ''),
      `preset ${ctx.preset}   post ${ctx.post || "off"}   pixel ratio ${ctx.pixelRatio}   ${ctx.width}x${ctx.height}`,
      `verdict: ${diagnose({ frameMs: s.frameMs, cpuMs: s.cpuMs, gpuMs: s.gpuMs })}`,
      this.rec
        ? `RECORDING "${this.rec.label}" ${Math.max(0, 10 - (this.lastNow - this.rec.start) / 1000).toFixed(0)}s left`
        : `F4 record 10 s: next "${SCENARIOS[this.scenarioIndex % SCENARIOS.length]}"   F3 hide`,
    ];
    for (const r of this.results.slice(-3)) {
      lines.push(`• ${r.scenario} [${r.preset}] ${r.avgFps} fps, ${r.avgMs} ms (p95 ${r.p95Ms}), ${r.drawCalls} calls, ${(r.triangles / 1000).toFixed(0)}k tris, gpu ${r.gpuMs}`);
    }
    this.el.textContent = lines.join('\n');
  }
}
