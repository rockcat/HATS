// avatar.js — Three.js GLB/VRM avatar renderer with audio-aligned lipsync
// Loaded as <script type="module">; exposes window.avatarAPI for app.js.

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { VRMLoaderPlugin } from '@pixiv/three-vrm';
import { makeLoader, makeRig, stepRig, disposeRig, visemeAt } from './modules/avatar-rig.js';

// ── Lipsync state ─────────────────────────────────────────────────────────────

let targetViseme = 'viseme_sil';

// Speech-aligned lipsync
let speechVisemes  = null;  // VisemeEvent[] | null
let getAudioTime   = null;  // () => number | null
let speechDuration = 0;     // seconds — decoded audio duration of current chunk

// ── Three.js ─────────────────────────────────────────────────────────────────

let renderer      = null;
let currentCanvas = null;
let scene    = null;
let camera   = null;
let rafId    = null;
let rig      = null; // the loaded model, posed and animated — see modules/avatar-rig.js
let loadGen  = 0; // incremented each loadGLB call; stale async callbacks check this
let glbLoaded = Promise.resolve(); // resolves when current GLB finishes loading
let clock    = new THREE.Clock();

function initRenderer(canvas) {
  renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
  currentCanvas = canvas;
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(50, 1, 0.1, 100);

  scene.add(new THREE.AmbientLight(0xffffff, 0.8));
  const dir = new THREE.DirectionalLight(0xffffff, 0.6);
  dir.position.set(1, 2, 2);
  scene.add(dir);
  const fill = new THREE.DirectionalLight(0xffffff, 0.3);
  fill.position.set(-1, 0, 1);
  scene.add(fill);
}

function resizeRenderer(canvas) {
  const parent = canvas.parentElement;
  const w = canvas.clientWidth  || parent?.clientWidth  || 320;
  const h = canvas.clientHeight || parent?.clientHeight || 320;
  renderer.setPixelRatio(window.devicePixelRatio);
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}

function loadGLB(file, camPos, rotate, fov, scale) {
  // Remove old avatar nodes (keep lights) and reset state
  const toRemove = scene.children.filter(c => !c.isLight);
  for (const c of toRemove) scene.remove(c);
  disposeRig(rig);
  rig = null;
  clock.getDelta(); // reset clock delta

  const gen = ++loadGen;
  let resolveLoaded;
  glbLoaded = new Promise(res => { resolveLoaded = res; });

  makeLoader(file, GLTFLoader, VRMLoaderPlugin).load(`/avatars/${encodeURIComponent(file)}`, gltf => {
    if (gen !== loadGen) { resolveLoaded(); return; }

    scene.add(gltf.scene);

    if (rotate && rotate.length === 3) {
      const DEG = Math.PI / 180;
      gltf.scene.rotation.set(rotate[0] * DEG, rotate[1] * DEG, rotate[2] * DEG);
    }
    if (scale != null) gltf.scene.scale.setScalar(scale);

    camera.fov = fov ?? 50;
    camera.updateProjectionMatrix();
    camera.position.set(camPos[0], camPos[1], camPos[2]);
    camera.lookAt(new THREE.Vector3(camPos[0], camPos[1] - 0.08, 0));

    rig = makeRig(gltf, THREE);
    console.log(`[Avatar] ${rig.vrm ? 'VRM' : 'GLB'} loaded: ${file}`);

    resolveLoaded();
  }, undefined, (err) => {
    console.warn(`[Avatar] could not load ${file}:`, err?.message ?? err);
    resolveLoaded();
  });
}

function renderLoop() {
  rafId = requestAnimationFrame(renderLoop);

  const delta = clock.getDelta();

  // Determine target viseme from time-aligned speech data
  if (getAudioTime) {
    targetViseme = visemeAt(Math.max(0, getAudioTime()), speechDuration, speechVisemes);
  }

  stepRig(rig, targetViseme, delta);
  renderer.render(scene, camera);
}

// ── Public API ───────────────────────────────────────────────────────────────

window.avatarAPI = {
  /**
   * Show avatar for the given GLB file.
   * @param {string} avatarFile  - filename, e.g. "casey.glb"
   * @param {[number,number,number]} cameraPos - [x, y, z] camera position
   * @param {[number,number,number]} [rotate]  - [x, y, z] rotation in degrees (from avatars.json)
   */
  show(avatarFile, cameraPos, rotate, fov, scale, bgFile, panelId = 'avatar-panel', canvasId = 'avatar-canvas') {
    const panel  = document.getElementById(panelId);
    const canvas = document.getElementById(canvasId);
    if (!panel || !canvas) return;

    panel.hidden = false;
    panel.style.backgroundImage = bgFile
      ? `url('/backgrounds/${encodeURIComponent(bgFile)}')`
      : '';

    if (!renderer || currentCanvas !== canvas) initRenderer(canvas);
    void panel.offsetWidth; // flush layout so canvas dimensions are correct
    resizeRenderer(canvas);
    loadGLB(avatarFile, cameraPos, rotate, fov, scale);

    if (!rafId) renderLoop();
  },

  /** Returns a Promise that resolves when the current GLB finishes loading. */
  whenLoaded() { return glbLoaded; },

  /**
   * Begin audio-aligned lipsync.
   * @param {Array<{viseme:string, start:number, end:number}>} visemes
   * @param {() => number} timeGetter  Returns current audio playback time in seconds.
   */
  beginSpeech(visemes, timeGetter, duration = 0) {
    speechVisemes  = visemes?.length > 0 ? visemes : null;
    getAudioTime   = timeGetter;
    speechDuration = duration;
  },

  /** Stop audio-aligned lipsync and return to silence. */
  endSpeech() {
    speechVisemes  = null;
    getAudioTime   = null;
    speechDuration = 0;
    targetViseme   = 'viseme_sil';
  },

  /** Hide the avatar panel and stop rendering. */
  hide(panelId = 'avatar-panel') {
    speechVisemes = null;
    getAudioTime  = null;
    targetViseme  = 'viseme_sil';

    rig?.mixer?.stopAllAction();
    if (rafId) { cancelAnimationFrame(rafId); rafId = null; }

    const panel = document.getElementById(panelId);
    if (panel) panel.hidden = true;
  },
};
