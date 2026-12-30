/* ============================================================
   Mol4ikMusic — 3D mascot renderer
   Takes the model from mascot-model.js, puts it on a transparent
   WebGL canvas in the existing mascot slot and animates it:
   standing at rest, sitting down and swaying while a track plays.
   ============================================================ */

import * as THREE from "./vendor/three.module.min.js";
import { createMascot } from "./mascot-model.js";

(() => {
  "use strict";

  const stage = document.getElementById("mascot");
  if (!stage) return;

  // `?debug3d=1` keeps the drawing buffer so headless screenshots work.
  const debugBuffer = new URLSearchParams(location.search).has("debug3d");

  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({
      alpha: true,
      antialias: true,
      powerPreference: "low-power",
      preserveDrawingBuffer: debugBuffer,
    });
  } catch (err) {
    // No WebGL (very old WebView or a blocked GPU): keep the photo.
    console.warn("Mascot 3D disabled:", err);
    return;
  }

  const reduceMotion = Boolean(
    window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );

  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;

  const canvas = renderer.domElement;
  canvas.className = "mascot-canvas";
  canvas.setAttribute("role", "img");
  canvas.setAttribute("aria-label", "Мол4ик — трёхмерный талисман с наушниками");

  const photo = stage.querySelector("#mascot-img");
  if (photo) photo.remove();
  stage.querySelectorAll(".eyelid").forEach((lid) => lid.remove());
  stage.appendChild(canvas);
  stage.classList.add("is-3d");

  // A lost GPU context (low memory, weak WebView) would leave an empty box:
  // drop the canvas and show the poster instead of a blank stage.
  let lost = false;
  canvas.addEventListener("webglcontextlost", (event) => {
    event.preventDefault();
    if (lost) return;
    lost = true;
    stage.classList.remove("is-3d");
    canvas.remove();
    const poster = document.createElement("img");
    poster.src = "mascot.jpg";
    poster.alt = "Тёмноволосая аниме-девушка — талисман Mol4ikMusic";
    poster.draggable = false;
    stage.appendChild(poster);
  }, false);

  // ------------------------------------------------------------
  // Scene
  // ------------------------------------------------------------

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(36, 1, 0.1, 60);
  camera.position.set(0, 1.28, 5.1);
  camera.lookAt(0, 1.02, 0);

  const key = new THREE.DirectionalLight(0xfff1f7, 2.1);
  key.position.set(-2.2, 4.0, 3.2);
  scene.add(key);

  const rim = new THREE.DirectionalLight(0xff7ad9, 1.6);
  rim.position.set(2.6, 2.2, -2.4);
  scene.add(rim);

  const fill = new THREE.DirectionalLight(0x9fd8ff, 0.7);
  fill.position.set(2.4, 1.0, 2.6);
  scene.add(fill);

  scene.add(new THREE.HemisphereLight(0xbfd5ff, 0x2a1b33, 0.9));

  const mascot = createMascot(THREE);
  scene.add(mascot.character);

  // Soft shadow on the floor.
  const shadow = new THREE.Mesh(
    new THREE.CircleGeometry(0.55, 24),
    new THREE.MeshBasicMaterial({ color: 0x05030a, transparent: true, opacity: 0.38 })
  );
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.002;
  scene.add(shadow);

  // ------------------------------------------------------------
  // Sizing
  // ------------------------------------------------------------

  function resize() {
    const rect = stage.getBoundingClientRect();
    const width = Math.max(1, Math.round(rect.width));
    const height = Math.max(1, Math.round(rect.height));
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    // Narrow stages get a slightly wider shot so the twin tails never clip.
    camera.position.z = camera.aspect < 0.72 ? 5.6 : 5.1;
    camera.updateProjectionMatrix();
  }

  if (window.ResizeObserver) {
    new ResizeObserver(resize).observe(stage);
  } else {
    window.addEventListener("resize", resize);
  }

  function onThemeChange() {
    const raw = getComputedStyle(document.body).getPropertyValue("--accent").trim();
    if (!raw) return;
    try {
      mascot.setAccent(new THREE.Color(raw));
    } catch (_) {
      // Unusual colour format — keep the previous accent.
    }
  }

  new MutationObserver(onThemeChange).observe(document.body, {
    attributes: true,
    attributeFilter: ["data-theme"],
  });

  resize();
  onThemeChange();

  // ------------------------------------------------------------
  // Loop
  // ------------------------------------------------------------

  const clock = new THREE.Clock();
  let elapsed = 0;

  function frame() {
    if (lost) return;
    const dt = Math.min(clock.getDelta(), 0.05);
    if (!document.hidden) {
      elapsed += dt;
      mascot.update(dt);
      const sit = mascot.sitProgress();
      shadow.scale.setScalar(1 - 0.18 * sit);
      shadow.material.opacity = 0.34 - 0.1 * sit;
      renderer.render(scene, camera);
    }
    requestAnimationFrame(frame);
  }

  if (reduceMotion) {
    mascot.update(0.016);
    renderer.render(scene, camera);
  } else {
    requestAnimationFrame(frame);
  }

  // ------------------------------------------------------------
  // Public API used by app.js and mascot.js
  // ------------------------------------------------------------

  if (debugBuffer) {
    window.__mascot = { scene, camera, renderer, character: mascot.character, THREE };
  }

  window.Mol4ikMascot3D = {
    setPlaying: (value) => mascot.setPlaying(value),
    setEnergy: (value) => mascot.setEnergy(value),
    get playing() {
      return mascot.isPlaying();
    },
    get ready() {
      return true;
    },
    elapsed: () => elapsed,
  };

  // Follow the state mascot.js publishes as CSS classes, so the 3D view stays
  // in sync even if a caller only toggles classes.
  const wrap = stage.parentElement;
  if (wrap) {
    new MutationObserver(() => {
      const dancing = wrap.classList.contains("is-dancing");
      if (dancing !== mascot.isPlaying()) mascot.setPlaying(dancing);
    }).observe(wrap, { attributes: true, attributeFilter: ["class"] });
  }
})();
