/* ============================================================
   Mol4ikMusic — rigged 3D mascot (glTF)

   Loads ui/models/nyaruko.glb (Nyaruko by cherrypie, CC BY-SA 3.0)
   and drives it with two baked clips from the original .blend:
     * rigAction — calm standing idle, loops while music is paused;
     * Action    — livelier sway, used while a track plays.
   The public surface mirrors mascot-model.js, so mascot3d.js can
   swap one implementation for the other without touching app.js.
   ============================================================ */

import * as THREE from "./vendor/three.module.min.js";
import { GLTFLoader } from "./vendor/GLTFLoader.js";

const IDLE_CLIP = "rigAction";
const PLAY_CLIP = "Action";

export function loadMascot(url) {
  return new Promise((resolve, reject) => {
    const loader = new GLTFLoader();
    loader.load(
      url,
      (gltf) => {
        try {
          resolve(buildMascot(gltf));
        } catch (err) {
          reject(err);
        }
      },
      undefined,
      (err) => reject(err || new Error("mascot load failed"))
    );
  });
}

function buildMascot(gltf) {
  const rig = gltf.scene;
  const character = new THREE.Group();
  character.name = "mascot-nyaruko";
  character.add(rig);

  rig.traverse((obj) => {
    if (!obj.isMesh) return;
    // Skinned bounds are unreliable for the first frames; keep her visible.
    obj.frustumCulled = false;
    const materials = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const material of materials) {
      if (!material) continue;
      material.metalness = 0;
      material.envMapIntensity = 0.35;
      if (material.map) material.map.anisotropy = 2;
    }
  });

  const mixer = new THREE.AnimationMixer(rig);
  const actions = new Map();
  for (const clip of gltf.animations) {
    const action = mixer.clipAction(clip);
    action.loop = THREE.LoopRepeat;
    actions.set(clip.name, action);
  }
  const idle = actions.get(IDLE_CLIP) || actions.values().next().value;
  const lively = actions.get(PLAY_CLIP) || idle;
  if (idle) {
    idle.play();
    idle.weight = 1;
  }
  if (lively && lively !== idle) lively.play();
  // Measure the figure in the idle pose, not the T-pose bind frame: the bind
  // bounds stick out below the feet and would lift her in the frame.
  mixer.update(0);

  const box = new THREE.Box3().setFromObject(rig);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());

  let playing = false;
  let energy = 0;
  let time = 0;
  let blend = 0; // 0 — idle clip, 1 — playing clip
  let accent = new THREE.Color(0xcfd3dc);

  function update(dt) {
    time += dt;
    const step = dt / 0.5;
    blend = playing ? Math.min(1, blend + step) : Math.max(0, blend - step);

    if (idle && lively && idle !== lively) {
      idle.setEffectiveWeight(1 - blend);
      lively.setEffectiveWeight(blend);
      idle.timeScale = 0.72;
      lively.timeScale = 0.8 + energy * 0.6;
    }
    mixer.update(dt);

    // Life on top of the baked clips: breathing, a sway and a bob that
    // follows the audio energy measured by app.js.
    const breath = Math.sin(time * (playing ? 2.6 : 1.6));
    const sway = playing ? 0.018 + energy * 0.03 : 0.008;
    character.position.y = breath * (playing ? 0.008 + energy * 0.014 : 0.004);
    character.rotation.z = Math.sin(time * 0.9) * sway;
    character.rotation.y = Math.sin(time * 0.45) * 0.05;
    character.rotation.x = Math.max(0, -0.01) + (playing ? 0.008 : 0);
  }

  return {
    character,
    size,
    center,
    clips: [...actions.keys()],
    update,
    setPlaying(value) {
      playing = Boolean(value);
      if (!playing) energy = 0;
    },
    setEnergy(value) {
      energy = Math.max(0, Math.min(1, Number(value) || 0));
    },
    sitProgress() {
      return 0;
    },
    isPlaying() {
      return playing;
    },
    setAccent(color) {
      if (color && color.isColor) accent = color;
      return accent;
    },
    ready: true,
  };
}
