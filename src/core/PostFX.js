import * as THREE from 'three';

// Lightweight post-processing for the sunset look.
//
//   off    : nothing. The scene renders straight to the screen (Low preset).
//   grade  : scene -> half-float target -> ONE full-screen pass (tone map, gentle grade, dither).
//   full   : as grade, plus a subtle bloom computed at quarter resolution (three tiny passes).
//
// Tone mapping and the sRGB conversion move into the final pass (three.js skips them for render
// targets), so the picture matches the direct render of the Low preset apart from the grade.
// If the GPU cannot render to half-float targets the module quietly stays in 'off'.

const VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

// 4 taps on the full-resolution image, keeps only what is brighter than the threshold.
const BRIGHT_FRAG = /* glsl */ `
  uniform sampler2D tMap;
  uniform vec2 uTexel;
  uniform float uThreshold;
  varying vec2 vUv;
  void main() {
    vec3 c = texture2D(tMap, vUv + uTexel * vec2(-1.0, -1.0)).rgb
           + texture2D(tMap, vUv + uTexel * vec2( 1.0, -1.0)).rgb
           + texture2D(tMap, vUv + uTexel * vec2(-1.0,  1.0)).rgb
           + texture2D(tMap, vUv + uTexel * vec2( 1.0,  1.0)).rgb;
    c = min(c * 0.25, vec3(8.0)); // clamp: no single hot pixel can flood the screen
    float l = max(c.r, max(c.g, c.b));
    gl_FragColor = vec4(c * smoothstep(uThreshold, uThreshold + 1.2, l), 1.0);
  }
`;

// 9-tap gaussian using 5 bilinear fetches.
const BLUR_FRAG = /* glsl */ `
  uniform sampler2D tMap;
  uniform vec2 uStep;
  varying vec2 vUv;
  void main() {
    vec3 c = texture2D(tMap, vUv).rgb * 0.2270270270;
    c += texture2D(tMap, vUv + uStep * 1.3846153846).rgb * 0.3162162162;
    c += texture2D(tMap, vUv - uStep * 1.3846153846).rgb * 0.3162162162;
    c += texture2D(tMap, vUv + uStep * 3.2307692308).rgb * 0.0702702703;
    c += texture2D(tMap, vUv - uStep * 3.2307692308).rgb * 0.0702702703;
    gl_FragColor = vec4(c, 1.0);
  }
`;

// Final pass. Works in linear light BEFORE tone mapping, so the grade behaves like exposure/white
// balance on the lit scene rather than a filter on a finished picture. Deliberately mild.
const COMPOSITE_FRAG = /* glsl */ `
  uniform sampler2D tScene;
  uniform sampler2D tBloom;
  uniform float uBloom;
  uniform float uVignette;
  uniform float uSaturation;
  uniform vec3 uShadowTint;
  uniform vec3 uHighlightTint;
  varying vec2 vUv;
  void main() {
    vec3 c = texture2D(tScene, vUv).rgb;
    #ifdef USE_BLOOM
      c += texture2D(tBloom, vUv).rgb * uBloom;
    #endif
    float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
    // split toning: faintly cooler shadows, warmer highlights
    c *= mix(vec3(1.0), uShadowTint, 1.0 - smoothstep(0.02, 0.45, l));
    c *= mix(vec3(1.0), uHighlightTint, smoothstep(0.35, 1.6, l));
    c = mix(vec3(l), c, uSaturation);
    vec2 d = vUv - 0.5;
    c *= 1.0 - uVignette * smoothstep(0.12, 0.5, dot(d, d));
    gl_FragColor = vec4(c, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    // +-0.5/255 dither hides banding in the smooth sunset gradients
    float n = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);
    gl_FragColor.rgb += (n - 0.5) / 255.0;
  }
`;

export const GRADE = {
  shadowTint: [0.96, 0.985, 1.03], // slight cool lift, NOT purple
  highlightTint: [1.02, 1.0, 0.965], // barely warm: neutral daylight
  saturation: 1.14,
  bloomThreshold: 1.0,
};

export class PostFX {
  constructor(renderer) {
    this.renderer = renderer;
    this.mode = 'off';
    this.bloom = 0;
    this.vignette = 0;
    this.supported = PostFX.isSupported(renderer);
    // MSAA is only worth paying for when the player's context was created with antialiasing
    const attrs = renderer.getContextAttributes ? renderer.getContextAttributes() : null;
    this.samples = attrs && attrs.antialias ? Math.min(4, renderer.capabilities.maxSamples || 0) : 0;
    this.size = new THREE.Vector2();
    this.rt = null;
    this.bloomA = null;
    this.bloomB = null;
    this._built = false;
  }

  static isSupported(renderer) {
    try {
      const ext = renderer.extensions;
      return !!(renderer.capabilities.isWebGL2 && (ext.has('EXT_color_buffer_float') || ext.has('EXT_color_buffer_half_float')));
    } catch {
      return false;
    }
  }

  _build() {
    if (this._built) return;
    this._built = true;
    const tri = new THREE.BufferGeometry();
    tri.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    tri.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 2, 0, 0, 2], 2));
    this.quad = new THREE.Mesh(tri, null);
    this.quad.frustumCulled = false;
    this.quadScene = new THREE.Scene();
    this.quadScene.add(this.quad);
    this.quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

    const pass = (frag, uniforms, defines = {}) =>
      new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: frag, uniforms, defines, depthTest: false, depthWrite: false });
    this.brightMat = pass(BRIGHT_FRAG, { tMap: { value: null }, uTexel: { value: new THREE.Vector2() }, uThreshold: { value: GRADE.bloomThreshold } });
    this.blurMat = pass(BLUR_FRAG, { tMap: { value: null }, uStep: { value: new THREE.Vector2() } });
    const common = () => ({
      tScene: { value: null },
      tBloom: { value: null },
      uBloom: { value: 0 },
      uVignette: { value: 0 },
      uSaturation: { value: GRADE.saturation },
      uShadowTint: { value: new THREE.Vector3(...GRADE.shadowTint) },
      uHighlightTint: { value: new THREE.Vector3(...GRADE.highlightTint) },
    });
    this.gradeMat = pass(COMPOSITE_FRAG, common(), {});
    this.fullMat = pass(COMPOSITE_FRAG, common(), { USE_BLOOM: '' });
  }

  _makeTarget(w, h, samples) {
    const rt = new THREE.WebGLRenderTarget(w, h, {
      type: THREE.HalfFloatType,
      format: THREE.RGBAFormat,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: samples >= 0,
      samples: Math.max(0, samples),
    });
    rt.texture.generateMipmaps = false;
    return rt;
  }

  /** mode: 'off' | 'grade' | 'full'. Falls back to 'off' when unsupported. */
  configure(mode, { bloom = 0, vignette = 0 } = {}) {
    if (!this.supported) mode = 'off';
    this.bloom = bloom;
    this.vignette = vignette;
    if (mode !== this.mode) {
      this.mode = mode;
      this._disposeTargets();
      if (mode !== 'off') {
        this._build();
        this.resize();
      }
    }
  }

  get active() {
    return this.mode !== 'off';
  }

  _disposeTargets() {
    for (const k of ['rt', 'bloomA', 'bloomB']) {
      if (this[k]) this[k].dispose();
      this[k] = null;
    }
  }

  /** Call after every renderer.setSize / setPixelRatio. */
  resize() {
    if (!this.active) return;
    this.renderer.getDrawingBufferSize(this.size);
    const w = Math.max(2, Math.floor(this.size.x));
    const h = Math.max(2, Math.floor(this.size.y));
    if (!this.rt) this.rt = this._makeTarget(w, h, this.samples);
    else this.rt.setSize(w, h);
    if (this.mode === 'full') {
      const bw = Math.max(2, Math.ceil(w / 4));
      const bh = Math.max(2, Math.ceil(h / 4));
      if (!this.bloomA) {
        this.bloomA = this._makeTarget(bw, bh, -1);
        this.bloomB = this._makeTarget(bw, bh, -1);
      } else {
        this.bloomA.setSize(bw, bh);
        this.bloomB.setSize(bw, bh);
      }
    }
  }

  _draw(material, target) {
    this.quad.material = material;
    this.renderer.setRenderTarget(target);
    this.renderer.render(this.quadScene, this.quadCam);
  }

  render(scene, camera) {
    const r = this.renderer;
    if (!this.active || !this.rt) {
      r.render(scene, camera);
      return;
    }
    r.setRenderTarget(this.rt);
    r.render(scene, camera);

    let comp = this.gradeMat;
    if (this.mode === 'full' && this.bloomA) {
      const w = this.rt.width;
      const h = this.rt.height;
      const bw = this.bloomA.width;
      const bh = this.bloomA.height;
      this.brightMat.uniforms.tMap.value = this.rt.texture;
      this.brightMat.uniforms.uTexel.value.set(1 / w, 1 / h);
      this._draw(this.brightMat, this.bloomA);
      this.blurMat.uniforms.tMap.value = this.bloomA.texture;
      this.blurMat.uniforms.uStep.value.set(1 / bw, 0);
      this._draw(this.blurMat, this.bloomB);
      this.blurMat.uniforms.tMap.value = this.bloomB.texture;
      this.blurMat.uniforms.uStep.value.set(0, 1 / bh);
      this._draw(this.blurMat, this.bloomA);
      comp = this.fullMat;
      comp.uniforms.tBloom.value = this.bloomA.texture;
    }
    comp.uniforms.tScene.value = this.rt.texture;
    comp.uniforms.uBloom.value = this.bloom;
    comp.uniforms.uVignette.value = this.vignette;
    this._draw(comp, null);
  }
}
