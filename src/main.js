import * as THREE from 'three';
import { WorldData } from './world/WorldData.js';
import { Terrain } from './world/Terrain.js';
import { Road } from './world/Road.js';
import { Forest } from './world/Forest.js';
import { generateScatter } from './world/scatter.js';
import { Environment } from './world/Environment.js';
import { VehiclePhysics, STARTER_TRUCK } from './vehicle/VehiclePhysics.js';
import { createTruckModel } from './vehicle/TruckModel.js';
import { loadGlbTruck, updateTruck } from './vehicle/GlbTruck.js';
import { ChaseCamera } from './vehicle/ChaseCamera.js';
import { Input } from './core/Input.js';
import { QUALITY, QUALITY_ORDER, pixelRatioFor, postModeFor, settings, saveSettings, currentQuality, urlOverrides } from './core/quality.js';
import { PostFX } from './core/PostFX.js';
import { PerfMonitor } from './core/PerfMonitor.js';
import { readHardware, pickPreset } from './core/hardware.js';
import { AdaptiveQuality } from './core/AdaptiveQuality.js';
import { Buildings } from './world/Buildings.js';
import { BlobShadow, Beacon } from './world/Effects.js';
import { Navigation } from './world/Navigation.js';
import { Minimap } from './ui/Minimap.js';

const $ = (id) => document.getElementById(id);
const canvas = $('game');

const url = urlOverrides();
// MSAA costs fill-rate on weak GPUs and cannot be toggled after creation: only request it when a
// previous run already settled on Medium or higher. First launch starts without it.
const wantAA = !url.preset && !!settings.quality && settings.quality !== 'low';
const renderer = new THREE.WebGLRenderer({ canvas, antialias: wantAA, powerPreference: 'high-performance' });
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;
renderer.info.autoReset = false; // post-processing renders several times per frame: main resets the counters once per frame
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.3, 1600);
const input = new Input();
const perf = new PerfMonitor(renderer, $('perf'));
const post = new PostFX(renderer);

let world, terrain, env, forest, road, buildings, blob, beacon, nav, minimap, vehicle, model, chase;
let scaleOverride = url.scale; // dynamic / debug render scale (null = use the preset's)
let activeKey = 'medium';
let lastShadows = null;
const governor = new AdaptiveQuality();
let hwInfo = null;
let state = 'loading'; // loading | ready | playing | paused
let pixelRatio = 1;

// ---------------------------------------------------------------- graphics presets (switchable live)

function resizeRenderer() {
  pixelRatio = pixelRatioFor(QUALITY[activeKey], window.devicePixelRatio || 1, scaleOverride);
  renderer.setPixelRatio(pixelRatio);
  renderer.setSize(window.innerWidth, window.innerHeight);
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  post.resize();
}

/** Picks the preset for 'auto' from the browser's hardware report. */
function detectPreset() {
  hwInfo = pickPreset(readHardware(renderer));
  return hwInfo.preset;
}

function applyQuality(key, announce = false, persist = true) {
  if (key === 'auto') {
    settings.auto = true;
    key = detectPreset();
    scaleOverride = url.scale;
    governor.reset(performance.now());
  }
  if (!QUALITY[key]) return;
  activeKey = key;
  if (persist) {
    settings.quality = key;
    saveSettings();
  }
  const q = QUALITY[key];
  post.configure(postModeFor(q, url.post), q); // before the resize so the targets are sized once
  resizeRenderer();
  if (env) env.applyQuality(q);
  if (forest) forest.setQuality(q);
  if (terrain) terrain.applyQuality(q);
  if (road) road.applyQuality(q);
  if (buildings) buildings.applyQuality(q);
  if (blob) blob.visible = !q.shadows;
  if (model && model.applyQuality) model.applyQuality(q);
  if (lastShadows !== null && lastShadows !== q.shadows) {
    renderer.shadowMap.enabled = q.shadows;
    scene.traverse((o) => {
      if (o.material) for (const m of Array.isArray(o.material) ? o.material : [o.material]) m.needsUpdate = true;
    });
  }
  renderer.shadowMap.enabled = q.shadows;
  lastShadows = q.shadows;
  for (const b of document.querySelectorAll('#quality-seg button')) {
    b.classList.toggle('active', settings.auto ? b.dataset.q === 'auto' : b.dataset.q === key);
  }
  const note = $('hw-note');
  if (note) note.textContent = settings.auto && hwInfo ? `Auto: ${q.label} (${hwInfo.reason})` : '';
  if (announce) toast(`Graphics: ${settings.auto ? 'Auto · ' : ''}${q.label}`);
}

/** Manual choice from the buttons / G key: leaves auto mode. */
function chooseQuality(key) {
  if (key !== 'auto') {
    settings.auto = false;
    scaleOverride = url.scale;
  }
  applyQuality(key, true);
}

let toastTimer = 0;
function toast(text) {
  const el = $('toast');
  el.textContent = text;
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), 1600);
}

perf.getContext = () => ({
  preset: QUALITY[activeKey].label + (settings.auto && !url.preset ? ' (auto)' : ''),
  scale: scaleOverride == null ? QUALITY[activeKey].renderScale : scaleOverride,
  pixelRatio: +pixelRatio.toFixed(2),
  width: renderer.domElement.width,
  height: renderer.domElement.height,
  post: post.mode,
});

// ---------------------------------------------------------------- world

function build() {
  world = new WorldData(7);
  terrain = new Terrain(world, scene, QUALITY[activeKey]);
  terrain.build();
  road = new Road(world, scene, renderer, QUALITY[activeKey]);
  const scatter = generateScatter(world);
  road.addPosts(scatter.posts);
  forest = new Forest(scatter, scene);
  buildings = new Buildings(world, scene);
  env = new Environment(scene, renderer);
  blob = new BlobShadow(scene);
  beacon = new Beacon(scene);
  nav = new Navigation(world);
  minimap = new Minimap(world, nav, { onDestination: setDestination });
  // first launch: detect hardware; afterwards keep the last (possibly governor-adjusted) preset
  let start = url.preset || settings.quality;
  if (!start) start = detectPreset();
  else if (settings.auto) detectPreset();
  applyQuality(start, false, !url.preset); // sizes the renderer and configures everything for the preset
  const site = nav.siteById(settings.destination) || nav.sites[0];
  minimap.setDestination(site.id);

  vehicle = new VehiclePhysics(STARTER_TRUCK, world);
  vehicle.setCargoMass(0);
  model = createTruckModel(STARTER_TRUCK);
  scene.add(model.root);
  resetVehicle();
  chase = new ChaseCamera(camera);
  chase.snap(vehicle.state);
}

/** Replaces the truck model (built-in procedural truck -> GLB truck) without touching physics state. */
function swapTruckModel(next) {
  const prev = model;
  if (prev) scene.remove(prev.root);
  model = next;
  scene.add(model.root);
  if (model.applyQuality) model.applyQuality(QUALITY[activeKey]);
  if (model.eye) chase.setEye(model.eye);
  model.setFirstPerson(chase.isCab);
  updateTruck(model, vehicle.state, 1 / 60);
  if (prev && prev.dispose) prev.dispose();
  else if (prev) {
    prev.root.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
    });
  }
}

function setDestination(id, announce) {
  const site = nav.siteById(id);
  if (!site) return;
  settings.destination = id;
  saveSettings();
  beacon.setTarget(site.x, site.y, site.z);
  if (announce) toast(`Destination: ${site.name}`);
}

function resetVehicle(nearest = false) {
  const p = nearest ? world.nearestRoadPose(vehicle.state.x, vehicle.state.z) : world.startPose(30);
  vehicle.reset(p.x, p.z, p.heading);
  updateTruck(model, vehicle.state, 1 / 60);
}

function setPaused(p) {
  if (state !== 'playing' && state !== 'paused') return;
  state = p ? 'paused' : 'playing';
  input.clear();
  $('overlay').classList.toggle('hidden', !p);
  $('overlay-text').textContent = 'Paused';
  $('overlay-btn').textContent = 'Resume';
}

$('overlay-btn').addEventListener('click', () => {
  if (state === 'ready') {
    state = 'playing';
    $('hud').classList.remove('hidden');
    $('overlay').classList.add('hidden');
  } else if (state === 'paused') setPaused(false);
});
for (const b of document.querySelectorAll('#quality-seg button')) {
  b.addEventListener('click', () => chooseQuality(b.dataset.q));
}

window.addEventListener('resize', () => {
  resizeRenderer();
  if (minimap) minimap._resize();
});
document.addEventListener('visibilitychange', () => document.hidden && setPaused(true));

const hud = { speed: $('hud-speed'), rpm: $('hud-rpm'), gear: $('hud-gear'), cam: $('hud-cam') };
let lastSpeed = -1;
let lastGear = '';
function updateHud(s) {
  const kmh = Math.round(s.speedKmh);
  if (kmh !== lastSpeed) {
    hud.speed.textContent = kmh;
    lastSpeed = kmh;
  }
  hud.rpm.style.width = `${Math.min(100, (s.rpm / STARTER_TRUCK.maxRpm) * 100)}%`;
  const g = s.gear < 0 ? 'R' : s.gear === 0 ? 'N' : String(s.gear);
  if (g !== lastGear) {
    hud.gear.textContent = g;
    lastGear = g;
  }
}

// ---------------------------------------------------------------- main loop

const STEP = 1 / 120;
const MAX_STEPS = 8;
let acc = 0;
let last = performance.now();

function frame(now) {
  requestAnimationFrame(frame);
  const rawMs = now - last;
  const dt = Math.min(rawMs / 1000, 0.1);
  last = now;
  if (state === 'loading') return;
  perf.beginFrame(now);

  // global keys
  if (input.wasPressed('F3')) perf.toggle();
  if (input.wasPressed('F4')) perf.startRecording();
  if (input.wasPressed('KeyG')) {
    const i = QUALITY_ORDER.indexOf(activeKey);
    chooseQuality(QUALITY_ORDER[(i + 1) % QUALITY_ORDER.length]);
  }
  if (input.wasPressed('Escape', 'KeyP')) {
    if (minimap.expanded) minimap.setExpanded(false);
    else setPaused(state === 'playing');
  }
  if (input.wasPressed('KeyM')) minimap.setExpanded(!minimap.expanded);
  if (input.wasPressed('KeyN')) minimap.cycleDestination();
  if (input.wasPressed('Equal', 'NumpadAdd')) minimap.zoom(-1);
  if (input.wasPressed('Minus', 'NumpadSubtract')) minimap.zoom(1);

  if (state === 'playing') {
    if (input.wasPressed('KeyC')) {
      chase.cycle();
      model.setFirstPerson(chase.isCab);
      hud.cam.textContent = chase.modeName;
    }
    if (input.wasPressed('KeyR')) resetVehicle(true);
    acc += dt;
    const drive = input.driving();
    let steps = 0;
    while (acc >= STEP && steps < MAX_STEPS) {
      vehicle.update(STEP, drive);
      acc -= STEP;
      steps++;
    }
    if (steps === MAX_STEPS) acc = 0; // fell behind: drop the backlog instead of spiralling
    updateTruck(model, vehicle.state, dt);
    chase.update(dt, vehicle.state);
    updateHud(vehicle.state);
    minimap.update(dt, vehicle.state, QUALITY[activeKey].minimapHz);
    beacon.update(dt);

    // adaptive governor: only in auto mode and when no fixed ?scale= override is in the URL
    if (settings.auto && !url.preset && url.scale == null) {
      const act = governor.push(rawMs, now, {
        presetIndex: QUALITY_ORDER.indexOf(activeKey),
        scale: scaleOverride == null ? QUALITY[activeKey].renderScale : scaleOverride,
        presetScale: QUALITY[activeKey].renderScale,
      });
      if (act) {
        if (act.type === 'scale') {
          scaleOverride = act.value;
          resizeRenderer();
        } else if (act.type === 'scale-up') {
          scaleOverride = act.value >= QUALITY[activeKey].renderScale - 1e-6 ? null : act.value;
          resizeRenderer();
        } else if (act.type === 'preset-down') {
          scaleOverride = null;
          applyQuality(QUALITY_ORDER[QUALITY_ORDER.indexOf(activeKey) - 1], false);
          toast(`Auto graphics lowered to ${QUALITY[activeKey].label} to keep the game smooth`);
        }
      }
    }
  }
  const q = QUALITY[activeKey];
  env.update(dt, camera, model.root.position);
  forest.update(camera, dt);
  terrain.update(camera, q.viewDistance * 1.25, q.terrainHiDistance);
  blob.update(model.root, vehicle.state.y);
  perf.markSimDone();

  renderer.info.reset();
  perf.beginRender();
  post.render(scene, camera);
  perf.endRender();
  perf.render(dt);
  input.endFrame();
}

window.__hh = { perf, post, camera, THREE, applyQuality, get minimap() { return minimap; }, get nav() { return nav; }, get world() { return world; }, get vehicle() { return vehicle; }, get model() { return model; }, get chase() { return chase; } };

// Start fetching and decoding the 9.7 MB truck model NOW: the download and image decoding then overlap with building
// the world instead of waiting for it. (A failure is handled below; this catch only marks the rejection as handled.)
const truckLoading = loadGlbTruck(STARTER_TRUCK);
truckLoading.catch(() => {});

try {
  build();
  state = 'ready';
  $('overlay-text').textContent = 'Loading the truck...';
  // The built-in truck is already in the scene; swap in the Highway Haul GLB truck when it has loaded.
  // Any failure (offline, missing file, unsupported browser) keeps the built-in truck so the game still starts.
  truckLoading
    .then((m) => swapTruckModel(m))
    .catch((err) => console.warn('Highway Haul truck GLB unavailable, using the built-in truck:', err))
    .finally(() => {
      $('overlay-text').textContent = 'Drive the scenic loop highway.';
      $('overlay-btn').textContent = 'Start driving';
      $('overlay-btn').disabled = false;
    });
} catch (err) {
  console.error(err);
  $('overlay-text').textContent = 'Failed to start: ' + err.message;
}
requestAnimationFrame(frame);
