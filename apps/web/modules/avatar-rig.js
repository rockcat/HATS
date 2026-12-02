// ── Avatar rig: one loaded model, made to move ──────────────────────────────
//
// What every avatar view does with a model once it has loaded: put it in a
// rest pose, then each frame move the mouth to the speech, blink, breathe, and
// run any idle animation. VRM and plain GLB models do each of these
// differently, and the views used to do them separately; the meeting view knew
// nothing of VRM, so VRM avatars stood there in a T-pose with a still mouth.
//
// Keep every view on this module, so a fix to one is a fix to all.

import { collectVisemeMeshes, stepMorphWeights, applyMorphWeights } from '../morph-lipsync.js';
import {
  VISEME_TO_VRM, VRM_VOWELS,
  applyVrmRestPose, applyGlbRestPose, stepIdleMotion,
  makeBlink, stepBlink, collectBlinkMeshes, applyBlinkMeshes,
} from './avatar-core.js';

/** How fast VRM vowel weights follow the speech, per frame (0–1). */
const VRM_LERP = 0.35;

/** Seconds per open/close of the mouth when speech has no viseme data. */
const SYNTHETIC_MOUTH_PERIOD = 0.18;

/** True for a filename that needs the VRM loader plugin. */
export const isVrmFile = (file) => String(file ?? '').toLowerCase().endsWith('.vrm');

/**
 * A GLTFLoader for `file`, with the VRM plugin registered when it is a VRM.
 * Without the plugin a VRM still loads, as plain glTF: no VRM materials,
 * expressions or spring bones, so it renders wrongly and never moves.
 */
export function makeLoader(file, GLTFLoader, VRMLoaderPlugin) {
  const loader = new GLTFLoader();
  if (isVrmFile(file) && VRMLoaderPlugin) loader.register((parser) => new VRMLoaderPlugin(parser));
  return loader;
}

/**
 * The mouth shape to show at `t` seconds into a stretch of speech.
 *
 * @param {number} t         seconds since the audio started
 * @param {number} duration  length of the audio in seconds
 * @param {Array<{viseme:string,start:number,end:number}>|null} visemes  cues, if the speech service sent any
 */
export function visemeAt(t, duration, visemes) {
  const withinAudio = t < duration;
  const synthetic = Math.floor(t / SYNTHETIC_MOUTH_PERIOD) % 2 === 0 ? 'viseme_aa' : 'viseme_sil';
  if (visemes?.length) {
    const cue = visemes.find((v) => t >= v.start && t < v.end);
    if (cue) return cue.viseme;
    // In the audio but between cues: keep the lips moving rather than freeze.
    return withinAudio ? synthetic : 'viseme_sil';
  }
  return withinAudio ? synthetic : 'viseme_sil';
}

/**
 * Prepare a freshly loaded model and return its rig.
 *
 * @param {object} gltf   what GLTFLoader gave back
 * @param {object} THREE  the three.js module, for the animation mixer
 */
export function makeRig(gltf, THREE) {
  const vrm = gltf.userData?.vrm ?? null;
  const rig = {
    vrm,
    root: gltf.scene,
    mixer: null,
    visemeMeshes: [],
    blinkMeshes: [],
    morphWeights: {},
    vrmWeights: {},
    blink: makeBlink(),
    elapsed: 0,
  };
  if (vrm) {
    applyVrmRestPose(vrm);
    // Settle spring bones and expressions before the first frame is drawn,
    // or hair and clothes start mid-air and snap down.
    vrm.update(0);
  } else {
    rig.visemeMeshes = collectVisemeMeshes(gltf.scene);
    rig.blinkMeshes = collectBlinkMeshes(gltf.scene);
    applyGlbRestPose(gltf.scene);
    if (gltf.animations?.length > 0 && THREE) {
      rig.mixer = new THREE.AnimationMixer(gltf.scene);
      for (const clip of gltf.animations) rig.mixer.clipAction(clip).play();
    }
  }
  return rig;
}

/** Advance a rig one frame towards `targetViseme`. */
export function stepRig(rig, targetViseme, delta) {
  if (!rig) return;
  rig.elapsed += delta;

  if (rig.vrm) {
    stepIdleMotion(rig.vrm, rig.elapsed);
    const em = rig.vrm.expressionManager;
    if (em) {
      const target = VISEME_TO_VRM[targetViseme] ?? {};
      for (const v of VRM_VOWELS) {
        const cur = rig.vrmWeights[v] ?? 0;
        rig.vrmWeights[v] = cur + ((target[v] ?? 0) - cur) * VRM_LERP;
        em.setValue(v, rig.vrmWeights[v]);
      }
      stepBlink(rig.blink, (value) => em.setValue('blink', value), delta);
    }
    rig.vrm.update(delta); // spring bones, and flushes the expressions set above
    return;
  }

  // The idle animation first, so the lip sync below overrides its mouth tracks.
  if (rig.mixer) rig.mixer.update(delta);
  stepMorphWeights(rig.morphWeights, targetViseme);
  applyMorphWeights(rig.visemeMeshes, rig.morphWeights);
  if (rig.blinkMeshes.length > 0) stepBlink(rig.blink, (value) => applyBlinkMeshes(rig.blinkMeshes, value), delta);
}

/** Stop a rig's animation and free the GPU memory its model holds. */
export function disposeRig(rig) {
  if (!rig) return;
  rig.mixer?.stopAllAction();
  rig.root?.traverse((node) => {
    node.geometry?.dispose();
    const materials = Array.isArray(node.material) ? node.material : node.material ? [node.material] : [];
    for (const m of materials) {
      for (const value of Object.values(m)) if (value?.isTexture) value.dispose();
      m.dispose();
    }
  });
}
