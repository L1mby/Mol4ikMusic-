/* ============================================================
   Mol4ikMusic — 3D mascot model
   Builds the character (anime-styled girl with long light-brown
   hair, a cream cardigan, school tie and pleated skirt) and owns
   her pose maths. Pure three.js, no DOM, so the same code runs in
   the WebView and in a Node test.
   ============================================================ */

export const PALETTE = {
  skin: 0xfbe0d2,
  skinShade: 0xf2c9b8,
  hair: 0xbc9c78,
  hairLight: 0xd8bd99,
  hairShade: 0x8e7255,
  cardigan: 0xf2e6cf,
  cardiganShade: 0xdccdb0,
  shirt: 0xfbf7ef,
  tie: 0x2b3550,
  tieStripe: 0xb23c4d,
  skirt: 0x4d5468,
  skirtLight: 0x6b7288,
  shoe: 0x2f2a35,
  eye: 0x9a6a1c,
  eyePupil: 0x3a2410,
  eyeShine: 0xffffff,
  blush: 0xf2a3a8,
  clip: 0xf19bb5,
  metal: 0x33313d,
  cushion: 0x4a4256,
  accent: 0xcfd3dc,
};

const DEFAULTS = {
  sitSeconds: 0.62,
  swaySeconds: 0.5,
  rhythm: 2.1,
  rhythmEnergy: 1.6,
};

function smoothStep(t) {
  const x = Math.max(0, Math.min(1, t));
  return x * x * (3 - 2 * x);
}

/**
 * Builds the mascot.
 *
 * @param {object} THREE the three.js namespace (passed in so the module stays
 *   importable from both an ES module page and a Node test)
 * @param {object} [options] tuning knobs, see DEFAULTS
 * @returns {object} rig, materials and a `pose()` method
 */
export function createMascot(THREE, options = {}) {
  const cfg = { ...DEFAULTS, ...options };
  const P = { ...PALETTE, ...(options.palette || {}) };

  const mat = (color, extra = {}) =>
    new THREE.MeshStandardMaterial({
      color,
      roughness: 0.72,
      metalness: 0.05,
      flatShading: true,
      ...extra,
    });

  const M = {
    skin: mat(P.skin, { roughness: 0.82 }),
    skinShade: mat(P.skinShade, { roughness: 0.85 }),
    hair: mat(P.hair, { roughness: 0.62, metalness: 0.08 }),
    hairLight: mat(P.hairLight, { roughness: 0.5, metalness: 0.12 }),
    hairShade: mat(P.hairShade, { roughness: 0.7 }),
    cardigan: mat(P.cardigan, { roughness: 0.88 }),
    cardiganShade: mat(P.cardiganShade, { roughness: 0.9 }),
    shirt: mat(P.shirt, { roughness: 0.8 }),
    tie: mat(P.tie, { roughness: 0.55 }),
    tieStripe: mat(P.tieStripe, { roughness: 0.5 }),
    skirt: mat(P.skirt, { roughness: 0.92 }),
    skirtLight: mat(P.skirtLight, { roughness: 0.92 }),
    shoe: mat(P.shoe, { roughness: 0.6, metalness: 0.15 }),
    eyeWhite: new THREE.MeshBasicMaterial({ color: 0xfdf8f4 }),
    eyeIris: mat(P.eye, { roughness: 0.25 }),
    eyePupil: mat(P.eyePupil, { roughness: 0.2 }),
    eyeShine: new THREE.MeshBasicMaterial({ color: P.eyeShine }),
    blush: new THREE.MeshBasicMaterial({ color: P.blush, transparent: true, opacity: 0.3 }),
    clip: mat(P.clip, { roughness: 0.4, metalness: 0.2 }),
    metal: mat(P.metal, { roughness: 0.45, metalness: 0.55 }),
    cushion: mat(P.cushion, { roughness: 0.95 }),
  };

  const accentMaterial = new THREE.MeshStandardMaterial({
    color: P.accent,
    emissive: P.accent,
    emissiveIntensity: 0.55,
    roughness: 0.35,
    metalness: 0.4,
  });

  // ----------------------------------------------------------
  // Hierarchy: character → hips → torso → neck → head
  // ----------------------------------------------------------

  const character = new THREE.Group();

  const hips = new THREE.Group();
  hips.position.y = 0.78;
  character.add(hips);

  const torso = new THREE.Group();
  torso.position.y = 0.02;
  hips.add(torso);

  // Pleated skirt: a low-poly cone reads as fabric folds with flat shading.
  const skirt = new THREE.Mesh(
    new THREE.CylinderGeometry(0.24, 0.42, 0.34, 12, 1, false),
    M.skirt
  );
  skirt.position.y = -0.06;
  hips.add(skirt);

  const skirtTrim = new THREE.Mesh(
    new THREE.CylinderGeometry(0.415, 0.425, 0.05, 12, 1, false),
    M.skirtLight
  );
  skirtTrim.position.y = -0.21;
  hips.add(skirtTrim);

  // Cardigan body, slightly tapered at the waist.
  const torsoMesh = new THREE.Mesh(new THREE.CapsuleGeometry(0.26, 0.32, 4, 12), M.cardigan);
  torsoMesh.position.y = 0.28;
  torsoMesh.scale.set(1, 1, 0.85);
  torso.add(torsoMesh);

  const hem = new THREE.Mesh(new THREE.TorusGeometry(0.255, 0.035, 6, 16), M.cardiganShade);
  hem.position.set(0, 0.05, 0);
  hem.rotation.x = Math.PI / 2;
  hem.scale.set(1, 0.85, 1);
  torso.add(hem);

  // Shirt collar: two small planes meeting in a V above the cardigan.
  for (const side of [-1, 1]) {
    const collar = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.15, 0.02), M.shirt);
    collar.position.set(0.055 * side, 0.55, 0.19);
    collar.rotation.set(0.12, 0.25 * side, 0.5 * side);
    torso.add(collar);
  }

  // School tie with a red stripe, plus the knot.
  const tie = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.3, 0.02), M.tie);
  tie.position.set(0, 0.4, 0.24);
  tie.rotation.x = 0.08;
  torso.add(tie);

  for (let i = 0; i < 3; i++) {
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.078, 0.03, 0.022), M.tieStripe);
    stripe.position.set(0, 0.47 - i * 0.08, 0.241);
    torso.add(stripe);
  }

  const knot = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.06, 0.045), M.tie);
  knot.position.set(0, 0.55, 0.235);
  torso.add(knot);

  function makeLeg(side) {
    const hip = new THREE.Group();
    hip.position.set(0.13 * side, 0, 0);
    hips.add(hip);

    const thigh = new THREE.Mesh(new THREE.CapsuleGeometry(0.1, 0.22, 4, 8), M.skin);
    thigh.position.y = -0.18;
    hip.add(thigh);

    const knee = new THREE.Group();
    knee.position.y = -0.36;
    hip.add(knee);

    const shin = new THREE.Mesh(new THREE.CapsuleGeometry(0.082, 0.24, 4, 8), M.skin);
    shin.position.y = -0.16;
    knee.add(shin);

    // Loose sock and a mary-jane shoe.
    const sock = new THREE.Mesh(new THREE.CylinderGeometry(0.088, 0.08, 0.13, 10), M.shirt);
    sock.position.y = -0.22;
    knee.add(sock);

    const shoe = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.09, 0.27), M.shoe);
    shoe.position.set(0, -0.34, 0.05);
    knee.add(shoe);

    return { hip, knee };
  }

  const legLeft = makeLeg(-1);
  const legRight = makeLeg(1);

  function makeArm(side) {
    const shoulder = new THREE.Group();
    shoulder.position.set(0.29 * side, 0.47, 0);
    torso.add(shoulder);

    // Long cardigan sleeve.
    const upper = new THREE.Mesh(new THREE.CapsuleGeometry(0.085, 0.2, 4, 8), M.cardigan);
    upper.position.y = -0.14;
    shoulder.add(upper);

    const elbow = new THREE.Group();
    elbow.position.y = -0.3;
    shoulder.add(elbow);

    const fore = new THREE.Mesh(new THREE.CapsuleGeometry(0.07, 0.18, 4, 8), M.cardigan);
    fore.position.y = -0.12;
    elbow.add(fore);

    const cuff = new THREE.Mesh(new THREE.TorusGeometry(0.062, 0.022, 6, 12), M.cardiganShade);
    cuff.position.y = -0.22;
    cuff.rotation.x = Math.PI / 2;
    elbow.add(cuff);

    const hand = new THREE.Mesh(new THREE.SphereGeometry(0.075, 10, 8), M.skin);
    hand.position.y = -0.27;
    hand.scale.set(0.9, 1.05, 0.8);
    elbow.add(hand);

    return { shoulder, elbow };
  }

  const armLeft = makeArm(-1);
  const armRight = makeArm(1);

  const neck = new THREE.Group();
  neck.position.y = 0.58;
  torso.add(neck);

  const head = new THREE.Group();
  head.position.y = 0.3;
  neck.add(head);

  const skull = new THREE.Mesh(new THREE.SphereGeometry(0.32, 20, 16), M.skin);
  skull.scale.set(0.98, 1.04, 0.94);
  head.add(skull);

  // ----------------------------------------------------------
  // Hair: cap, swept fringe, long back mass, side locks, clip
  // ----------------------------------------------------------

  const cap = new THREE.Mesh(
    new THREE.SphereGeometry(0.345, 20, 16, 0, Math.PI * 2, 0, Math.PI * 0.66),
    M.hair
  );
  cap.position.set(0, 0.02, -0.01);
  head.add(cap);

  // Fringe: a shallow shell plus a few swept strands over the forehead.
  const fringe = new THREE.Mesh(new THREE.SphereGeometry(0.335, 18, 12), M.hair);
  fringe.scale.set(1.0, 0.5, 1.0);
  fringe.position.set(0, 0.15, 0.02);
  head.add(fringe);

  // Swept bangs sit above the brow: they frame the face without hiding it.
  for (const [x, rot, len, y] of [
    [-0.2, 0.5, 0.15, 0.11],
    [-0.06, 0.2, 0.17, 0.13],
    [0.1, -0.22, 0.15, 0.12],
    [0.22, -0.55, 0.12, 0.1],
  ]) {
    const strand = new THREE.Mesh(new THREE.CapsuleGeometry(0.036, len, 3, 6), M.hairLight);
    strand.position.set(x, y, 0.238);
    strand.rotation.z = rot;
    head.add(strand);
  }

  // Long hair down the back — the silhouette from the reference.
  const backHair = new THREE.Mesh(new THREE.CapsuleGeometry(0.29, 0.62, 4, 12), M.hair);
  backHair.position.set(0, -0.42, -0.12);
  backHair.scale.set(1.05, 1, 0.72);
  head.add(backHair);

  const backTip = new THREE.Mesh(new THREE.CapsuleGeometry(0.2, 0.34, 4, 10), M.hairShade);
  backTip.position.set(0, -0.82, -0.1);
  backTip.scale.set(1.06, 1, 0.7);
  head.add(backTip);

  // Side locks that frame the face and fall past the shoulders.
  const sideLocks = [];
  for (const side of [-1, 1]) {
    const lock = new THREE.Group();
    lock.position.set(0.3 * side, 0.04, 0.02);
    head.add(lock);

    const upperLock = new THREE.Mesh(new THREE.CapsuleGeometry(0.07, 0.42, 4, 8), M.hair);
    upperLock.position.y = -0.2;
    lock.add(upperLock);

    const lowerLock = new THREE.Mesh(new THREE.CapsuleGeometry(0.05, 0.34, 4, 8), M.hairLight);
    lowerLock.position.set(0.02 * side, -0.55, 0.02);
    lowerLock.rotation.z = 0.06 * side;
    lock.add(lowerLock);

    sideLocks.push(lock);
  }

  // Pink hair clip on her right side (viewer's left is mirrored).
  const clip = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.028, 0.03), M.clip);
  clip.position.set(-0.24, 0.12, 0.24);
  clip.rotation.z = 0.55;
  head.add(clip);

  // ----------------------------------------------------------
  // Face
  // ----------------------------------------------------------

  const eyes = [];
  for (const side of [-1, 1]) {
    const eye = new THREE.Group();
    eye.position.set(0.124 * side, -0.01, 0.285);
    head.add(eye);

    const white = new THREE.Mesh(new THREE.SphereGeometry(0.062, 12, 10), M.eyeWhite);
    white.scale.set(1, 1.15, 0.35);
    eye.add(white);

    const iris = new THREE.Mesh(new THREE.SphereGeometry(0.046, 12, 10), M.eyeIris);
    iris.position.set(0, -0.004, 0.022);
    iris.scale.set(1, 1.2, 0.4);
    eye.add(iris);

    const pupil = new THREE.Mesh(new THREE.SphereGeometry(0.022, 10, 8), M.eyePupil);
    pupil.position.set(0, -0.002, 0.038);
    pupil.scale.set(1, 1.25, 0.35);
    eye.add(pupil);

    const shine = new THREE.Mesh(new THREE.SphereGeometry(0.016, 8, 6), M.eyeShine);
    shine.position.set(0.02 * side, 0.026, 0.045);
    eye.add(shine);

    eyes.push(eye);

    // Lash line + brow give the face its anime read.
    const lash = new THREE.Mesh(new THREE.TorusGeometry(0.055, 0.008, 5, 10, Math.PI), M.hairShade);
    lash.position.set(0, 0.03, 0.032);
    lash.rotation.z = Math.PI;
    eye.add(lash);

    const brow = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.012, 0.014), M.hairShade);
    brow.position.set(0.124 * side, 0.115, 0.29);
    brow.rotation.z = -0.12 * side;
    head.add(brow);

    const blush = new THREE.Mesh(new THREE.CircleGeometry(0.05, 12), M.blush);
    blush.position.set(0.185 * side, -0.115, 0.275);
    blush.rotation.y = 0.28 * side;
    head.add(blush);
  }

  const mouth = new THREE.Mesh(new THREE.TorusGeometry(0.032, 0.01, 6, 12, Math.PI), M.eyePupil);
  mouth.position.set(0, -0.13, 0.3);
  mouth.rotation.set(Math.PI, 0, 0);
  head.add(mouth);

  const nose = new THREE.Mesh(new THREE.SphereGeometry(0.009, 8, 6), M.skinShade);
  nose.position.set(0, -0.075, 0.305);
  head.add(nose);

  // ----------------------------------------------------------
  // Headphones (kept from the app's identity)
  // ----------------------------------------------------------

  const headphones = new THREE.Group();
  head.add(headphones);

  const band = new THREE.Mesh(new THREE.TorusGeometry(0.39, 0.038, 8, 24, Math.PI), M.metal);
  band.position.y = 0.07;
  band.rotation.z = Math.PI;
  headphones.add(band);

  const rings = [];
  for (const side of [-1, 1]) {
    const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.1, 8), M.metal);
    arm.position.set(0.37 * side, 0.02, 0);
    arm.rotation.z = Math.PI / 2;
    headphones.add(arm);

    const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.08, 14), M.metal);
    cup.position.set(0.4 * side, -0.07, 0.01);
    cup.rotation.z = Math.PI / 2;
    headphones.add(cup);

    const cushion = new THREE.Mesh(new THREE.TorusGeometry(0.09, 0.028, 8, 16), M.cushion);
    cushion.position.set(0.35 * side, -0.07, 0.01);
    cushion.rotation.y = Math.PI / 2;
    headphones.add(cushion);

    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.058, 0.008, 6, 18), accentMaterial);
    ring.position.set(0.444 * side, -0.07, 0.01);
    ring.rotation.y = Math.PI / 2;
    headphones.add(ring);
    rings.push(ring);
  }

  // ----------------------------------------------------------
  // Pose maths
  // ----------------------------------------------------------

  const state = {
    sit: 0,
    targetSit: 0,
    sway: 0,
    blink: 0,
    nextBlink: 2.5,
    elapsed: 0,
    energy: 0,
    playing: false,
  };

  const numbers = { beat: 0, beat2: 0, rhythm: cfg.rhythm };

  function setPlaying(value) {
    state.playing = !!value;
    state.targetSit = state.playing ? 1 : 0;
    if (!state.playing) state.energy = 0;
  }

  function setEnergy(value) {
    state.energy = Math.max(0, Math.min(1, Number(value) || 0));
  }

  /** Advances the animation by `dt` seconds. */
  function update(dt) {
    state.elapsed += dt;

    const sitStep = dt / cfg.sitSeconds;
    const delta = state.targetSit - state.sit;
    if (Math.abs(delta) <= sitStep) {
      state.sit = state.targetSit;
    } else {
      state.sit += Math.sign(delta) * sitStep;
    }
    state.sit = Math.max(0, Math.min(1, state.sit));

    const swayStep = dt / cfg.swaySeconds;
    if (state.playing && state.energy > 0) {
      state.sway = Math.min(1, state.sway + swayStep);
    } else if (!state.playing) {
      state.sway = Math.max(0, state.sway - swayStep);
    }

    state.nextBlink -= dt;
    if (state.nextBlink <= 0) {
      state.blink = 1;
      state.nextBlink = 2.4 + Math.random() * 3.4;
    }
    state.blink = Math.max(0, state.blink - dt * 7);

    applyPose();
  }

  function applyPose() {
    const sit = smoothStep(state.sit);
    const rhythm = cfg.rhythm + state.energy * cfg.rhythmEnergy;
    const beat = Math.sin(state.elapsed * rhythm) * state.sway;
    const beat2 = Math.sin(state.elapsed * rhythm * 2) * state.sway;
    numbers.beat = beat;
    numbers.beat2 = beat2;
    numbers.rhythm = rhythm;

    character.position.y = -0.24 * sit;
    hips.rotation.x = 0.06 * sit;

    // Knees fold and splay so the seated pose reads clearly from the front.
    // Negative hip pitch swings the thighs forward, so the knees clear the
    // skirt and the pose reads as sitting instead of crouching.
    legLeft.hip.rotation.x = -1.38 * sit;
    legRight.hip.rotation.x = -1.38 * sit;
    legLeft.knee.rotation.x = 1.42 * sit;
    legRight.knee.rotation.x = 1.42 * sit;
    legLeft.hip.rotation.z = 0.06 + 0.26 * sit;
    legRight.hip.rotation.z = -0.06 - 0.26 * sit;
    legLeft.hip.rotation.y = 0.3 * sit;
    legRight.hip.rotation.y = -0.3 * sit;

    torso.rotation.x = 0.05 * sit;

    armLeft.shoulder.rotation.x = -0.05 - 0.55 * sit;
    armRight.shoulder.rotation.x = -0.05 - 0.55 * sit;
    armLeft.shoulder.rotation.z = 0.1 + 0.22 * sit;
    armRight.shoulder.rotation.z = -0.1 - 0.22 * sit;
    armLeft.elbow.rotation.x = -0.15 + 0.7 * sit;
    armRight.elbow.rotation.x = -0.15 + 0.7 * sit;

    // Sway: hips lead, shoulders and head follow a moment behind.
    torso.rotation.z = beat * 0.04;
    torso.rotation.y = beat * 0.055;
    neck.rotation.z = -beat * 0.05;
    neck.rotation.x = beat2 * 0.035;
    head.position.y = 0.3 + beat2 * 0.012;

    // Long hair lags behind the head.
    backHair.rotation.z = beat * 0.05;
    backHair.rotation.x = -beat2 * 0.03;
    backTip.rotation.z = beat * 0.07;
    for (const lock of sideLocks) {
      lock.rotation.z = beat * 0.06 * Math.sign(lock.position.x);
      lock.rotation.x = -beat2 * 0.05;
    }

    const breathe = (1 - sit) * Math.sin(state.elapsed * 1.6) * 0.006;
    torso.position.y = 0.02 + breathe;

    accentMaterial.emissiveIntensity = 0.35 + (0.55 + 0.4 * beat2) * (state.playing ? 1 : 0.25);

    const closed = state.blink > 0.55 ? 0.12 : 1;
    for (const eye of eyes) {
      eye.scale.y += (closed - eye.scale.y) * 0.4;
    }
  }

  /** 0 = standing, 1 = seated. */
  function sitProgress() {
    return state.sit;
  }

  function isPlaying() {
    return state.playing;
  }

  /** Recolors the headphone rings to match the active theme. */
  function setAccent(color) {
    accentMaterial.color.copy(color);
    accentMaterial.emissive.copy(color);
  }

  applyPose();

  return {
    character,
    head,
    materials: M,
    accentMaterial,
    state,
    numbers,
    update,
    setPlaying,
    setEnergy,
    sitProgress,
    isPlaying,
    setAccent,
  };
}
