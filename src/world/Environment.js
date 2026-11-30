import * as THREE from 'three';
import { Sky } from 'three/examples/jsm/objects/Sky.js';
import { createNoise2D, fbm } from '../util/noise.js';
import { mulberry32, TAU } from '../util/math.js';

const SKY_RADIUS = 1300;
const RIDGE_RADIUS = [1040, 930, 820];
const DEFAULT_SHADOW_EXTENT = 64; // half-size of the shadow box in metres (preset can change it)

// ---------------------------------------------------------------------------------------------------------------
// Atmosphere. The sky is the Preetham analytic daylight model (Rayleigh + Mie scattering, same shader three.js
// ships as examples/objects/Sky) drawn on a camera-centred dome at the far plane. Clouds are a second dome that
// projects a tileable noise field onto a cloud plane and lights it from the sun direction (thin edges glow, thick
// cores shade) for ~3 texture fetches per pixel. The reflection map used by the truck's paint, glass and the wet
// road sheen is baked from this same sky, so everything is lit by the same atmosphere.
// ---------------------------------------------------------------------------------------------------------------
const SKY_SETTINGS = { turbidity: 1.5, rayleigh: 3.4, mieCoefficient: 0.0018, mieDirectionalG: 0.78 };

/** Tileable value-noise fbm packed into two channels (R = large billows, G = detail). */
function makeCloudNoise(size = 256) {
  const data = new Uint8Array(size * size * 4);
  const layer = (seed, octaves, base) => {
    const rng = mulberry32(seed);
    const grids = [];
    for (let o = 0; o < octaves; o++) {
      const f = base << o;
      const g = new Float32Array(f * f);
      for (let i = 0; i < g.length; i++) g[i] = rng();
      grids.push({ f, g });
    }
    const out = new Float32Array(size * size);
    let norm = 0;
    for (let o = 0; o < octaves; o++) norm += Math.pow(0.5, o);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        let v = 0;
        for (let o = 0; o < octaves; o++) {
          const { f, g } = grids[o];
          const fx = (x / size) * f;
          const fy = (y / size) * f;
          const x0 = Math.floor(fx);
          const y0 = Math.floor(fy);
          const tx = fx - x0;
          const ty = fy - y0;
          const sx = tx * tx * (3 - 2 * tx);
          const sy = ty * ty * (3 - 2 * ty);
          const x1 = (x0 + 1) % f;
          const y1 = (y0 + 1) % f;
          const a = g[(y0 % f) * f + (x0 % f)];
          const b = g[(y0 % f) * f + x1];
          const c = g[y1 * f + (x0 % f)];
          const d = g[y1 * f + x1];
          v += (a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy) * Math.pow(0.5, o);
        }
        out[y * size + x] = v / norm;
      }
    }
    return out;
  };
  const big = layer(31, 5, 3);
  const fine = layer(97, 5, 6);
  for (let i = 0; i < size * size; i++) {
    data[i * 4] = Math.min(255, big[i] * 255);
    data[i * 4 + 1] = Math.min(255, fine[i] * 255);
    data[i * 4 + 2] = 0;
    data[i * 4 + 3] = 255;
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

const CLOUD_VERT = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = normalize(position);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    gl_Position.z = gl_Position.w;
  }
`;

const CLOUD_FRAG = /* glsl */ `
  uniform sampler2D uNoise;
  uniform vec3 uSunDir;
  uniform vec3 uLit;
  uniform vec3 uShade;
  uniform vec3 uHaze;
  uniform vec2 uWind;
  uniform float uCover;
  uniform float uOpacity;
  varying vec3 vDir;
  float field(vec2 p) {
    return texture2D(uNoise, p * 0.55).r * 0.62 + texture2D(uNoise, p * 2.1 + 0.37).g * 0.38;
  }
  void main() {
    vec3 d = normalize(vDir);
    if (d.y < 0.01) discard;
    float t = 1.0 / (d.y + 0.14);
    vec2 p = d.xz * t * 0.30 + uWind;
    float dens = field(p);
    float c = smoothstep(uCover, uCover + 0.11, dens);
    if (c < 0.003) discard;
    // light travels towards the sun: thinner on the sun side of a puff = brighter (silver lining)
    vec2 toSun = normalize(uSunDir.xz + 1e-4) * 0.035;
    float dens2 = field(p + toSun);
    float lit = clamp(0.5 + (dens - dens2) * 7.0, 0.0, 1.0);
    float core = smoothstep(uCover + 0.05, uCover + 0.45, dens); // thick = darker belly
    vec3 col = mix(uShade, uLit, clamp(lit * 0.85 + (1.0 - core) * 0.35, 0.0, 1.0));
    col *= mix(1.0, 0.80, core);
    float up = smoothstep(0.01, 0.38, d.y);
    col = mix(uHaze, col, up);                       // far clouds dissolve into the haze
    float a = c * uOpacity * smoothstep(0.01, 0.16, d.y);
    gl_FragColor = vec4(col, a);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

function buildRidge(radius, baseH, amp, seed, topHex, bottomColor) {
  const noise = createNoise2D(seed);
  const N = 160;
  const pos = new Float32Array((N + 1) * 2 * 3);
  const col = new Float32Array((N + 1) * 2 * 3);
  const top = new THREE.Color(topHex);
  for (let i = 0; i <= N; i++) {
    const a = ((i % N) / N) * TAU;
    const n = fbm(noise, Math.cos(a) * 2.2 + seed, Math.sin(a) * 2.2, 4) * 0.5 + 0.5;
    const h = baseH + amp * Math.pow(n, 1.4);
    const x = Math.cos(a) * radius;
    const z = Math.sin(a) * radius;
    const o = i * 2;
    pos.set([x, -80, z], o * 3);
    pos.set([x, h, z], (o + 1) * 3);
    col.set([bottomColor.r, bottomColor.g, bottomColor.b], o * 3);
    col.set([top.r, top.g, top.b], (o + 1) * 3);
  }
  const idx = [];
  for (let i = 0; i < N; i++) {
    const a = i * 2;
    idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.setIndex(idx);
  const mat = new THREE.MeshBasicMaterial({ vertexColors: true, fog: false, side: THREE.DoubleSide });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  return mesh;
}

/** Sky, sun, fog, haze ridges and clouds. Time-of-day / weather hooks arrive in a later stage. */
export class Environment {
  constructor(scene, renderer) {
    this.scene = scene;
    this.renderer = renderer;

    this.fogColor = new THREE.Color(0x9fb8d6); // pale blue-white daylight haze (matches the sky at the horizon)
    scene.fog = new THREE.FogExp2(this.fogColor, 0.0048);
    renderer.setClearColor(this.fogColor);
    renderer.toneMappingExposure = 0.8; // daylight is far brighter than the old sunset: expose for the sun, not the shade

    this.sunDir = new THREE.Vector3(-0.72, 0.62, -0.28).normalize(); // ~39 deg elevation: bright late-morning light, readable shadows

    this.hemi = new THREE.HemisphereLight(0xa9c6ea, 0x7d7658, 1.0); // blue sky fill, green-brown earth bounce
    this.sun = new THREE.DirectionalLight(0xfff1dc, 3.1);
    this.shadowExtent = DEFAULT_SHADOW_EXTENT;
    const sc = this.sun.shadow.camera;
    sc.near = 20;
    sc.far = 360;
    this._setShadowExtent(DEFAULT_SHADOW_EXTENT);
    this.sun.shadow.bias = -0.0003;
    this.sun.shadow.normalBias = 0.2;
    this.sun.shadow.radius = 2; // used by the soft shadow filter
    scene.add(this.hemi, this.sun, this.sun.target);

    // physically based sky dome (camera-centred, drawn at the far plane)
    this.skyMat = new THREE.ShaderMaterial({
      name: 'sky',
      uniforms: THREE.UniformsUtils.clone(Sky.SkyShader.uniforms),
      vertexShader: Sky.SkyShader.vertexShader,
      // the Preetham output is display-referred: scale its radiance so the sky sits correctly under the scene's tone mapping
      fragmentShader: Sky.SkyShader.fragmentShader.replace('gl_FragColor = vec4( retColor, 1.0 );', 'gl_FragColor = vec4( retColor * 0.55, 1.0 );'),
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
    });
    const su = this.skyMat.uniforms;
    su.turbidity.value = SKY_SETTINGS.turbidity;
    su.rayleigh.value = SKY_SETTINGS.rayleigh;
    su.mieCoefficient.value = SKY_SETTINGS.mieCoefficient;
    su.mieDirectionalG.value = SKY_SETTINGS.mieDirectionalG;
    su.sunPosition.value.copy(this.sunDir).multiplyScalar(450000);
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(SKY_RADIUS, 32, 16), this.skyMat);
    this.sky.frustumCulled = false;
    this.sky.renderOrder = -10;
    scene.add(this.sky);

    // distant mountain layers: aerial perspective, so each layer is paler and bluer than the one in front
    this.ridges = new THREE.Group();
    this.ridges.add(buildRidge(RIDGE_RADIUS[0], 40, 170, 3, 0xaec3d8, this.fogColor));
    this.ridges.add(buildRidge(RIDGE_RADIUS[1], 20, 120, 8, 0x93a9bd, this.fogColor));
    this.ridges.add(buildRidge(RIDGE_RADIUS[2], 8, 80, 13, 0x7b9488, this.fogColor)); // nearest, most saturated layer
    scene.add(this.ridges);

    // sun-lit cloud layer
    this.cloudMat = new THREE.ShaderMaterial({
      name: 'clouds',
      uniforms: {
        uNoise: { value: makeCloudNoise(256) },
        uSunDir: { value: this.sunDir.clone() },
        uLit: { value: new THREE.Color(1.75, 1.72, 1.62) },
        uShade: { value: new THREE.Color(0.34, 0.44, 0.62) },
        uHaze: { value: this.fogColor.clone() },
        uWind: { value: new THREE.Vector2(0, 0) },
        uCover: { value: 0.525 },
        uOpacity: { value: 0.96 },
      },
      vertexShader: CLOUD_VERT,
      fragmentShader: CLOUD_FRAG,
      transparent: true,
      depthWrite: false,
      side: THREE.BackSide,
      fog: false,
    });
    this.clouds = new THREE.Mesh(new THREE.SphereGeometry(SKY_RADIUS - 40, 40, 12, 0, TAU, 0, Math.PI / 2), this.cloudMat);
    this.clouds.frustumCulled = false;
    this.clouds.renderOrder = -9;
    scene.add(this.clouds);
    this.cloudData = [];
    this._time = 0;

    this._buildEnvironmentMap(renderer, scene);

    this._r = new THREE.Vector3();
    this._u = new THREE.Vector3();
    this._f = new THREE.Vector3();
    this._up = new THREE.Vector3(0, 1, 0);
    this.shadowMapSize = 2048;
  }

  _setShadowExtent(e) {
    this.shadowExtent = e;
    const sc = this.sun.shadow.camera;
    sc.left = -e;
    sc.right = e;
    sc.top = e;
    sc.bottom = -e;
    sc.updateProjectionMatrix();
  }

  /** Bakes the actual sky (plus a green-brown ground) into a PMREM map once: the truck's paint and glass, wet
   *  asphalt sheen and every Standard/Physical material reflect the same atmosphere that is drawn behind them. */
  _buildEnvironmentMap(renderer, scene) {
    try {
      const envScene = new THREE.Scene();
      const skyMat = this.skyMat.clone();
      skyMat.uniforms = THREE.UniformsUtils.clone(this.skyMat.uniforms);
      skyMat.uniforms.sunPosition.value.copy(this.sunDir).multiplyScalar(450000);
      envScene.add(new THREE.Mesh(new THREE.SphereGeometry(60, 32, 16), skyMat));
      const ground = new THREE.Mesh(
        new THREE.CircleGeometry(58, 32).rotateX(-Math.PI / 2),
        new THREE.MeshBasicMaterial({ color: 0x6b7350 }),
      );
      ground.position.y = -2;
      envScene.add(ground);
      const pm = new THREE.PMREMGenerator(renderer);
      this.envMap = pm.fromScene(envScene, 0.02).texture;
      pm.dispose();
      skyMat.dispose();
      scene.environment = this.envMap;
      scene.environmentIntensity = 0.85;
    } catch (err) {
      console.warn('Environment map unavailable, continuing without reflections:', err);
    }
  }

  applyQuality(q) {
    this.sun.castShadow = q.shadows;
    if (q.shadowExtent !== this.shadowExtent) this._setShadowExtent(q.shadowExtent);
    if (this.shadowMapSize !== q.shadowMapSize || !this.sun.shadow.map) {
      this.shadowMapSize = q.shadowMapSize;
      if (this.sun.shadow.map) {
        this.sun.shadow.map.dispose();
        this.sun.shadow.map = null;
      }
      this.sun.shadow.mapSize.set(q.shadowMapSize, q.shadowMapSize);
    }
    this.clouds.visible = q.clouds;
    this.scene.fog.density = q.fogDensity;
  }

  /** Keeps the sky centred on the camera and the shadow box centred (and texel-snapped) on the truck. */
  update(dt, camera, focus) {
    const cp = camera.position;
    this.sky.position.copy(cp);
    this.ridges.position.set(cp.x, cp.y - 20, cp.z);
    this.clouds.position.copy(cp);
    this._time += dt;
    this.cloudMat.uniforms.uWind.value.set(this._time * 0.0016, this._time * 0.0007);

    // snap the shadow focus to whole shadow-map texels so shadows don't shimmer
    const f = this._f.copy(focus);
    const r = this._r.crossVectors(this._up, this.sunDir).normalize();
    const u = this._u.crossVectors(this.sunDir, r);
    const texel = (2 * this.shadowExtent) / this.shadowMapSize;
    const a = f.dot(r);
    const b = f.dot(u);
    f.addScaledVector(r, Math.round(a / texel) * texel - a);
    f.addScaledVector(u, Math.round(b / texel) * texel - b);
    this.sun.position.copy(f).addScaledVector(this.sunDir, 170);
    this.sun.target.position.copy(f);
    this.sun.target.updateMatrixWorld();
  }
}
