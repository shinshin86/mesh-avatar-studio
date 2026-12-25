// Mesh avatar engine: turns a pre-split single illustration into a
// 2D mesh avatar animated on a WebGL2 canvas. No UI and no framework: the app drives it
// through the small API returned by createMeshAvatar().
import { getArchiveAssets } from '../format/archive-assets.ts';
import { createRig } from './rig.js';
import { createRenderer } from './renderer.js';
import { createPhysics } from './physics.js';
import { createCloth } from './cloth.js';
import { createSpriteModule, expressionSpriteSpec } from './sprites.js';
import { createOverlayLayers } from './overlays.js';
import { EXPRESSIONS, Motion } from './motion.js';
import { ExpressionOverlay, OVERLAY_EXPRESSIONS } from './expression-overlay.js';
import { parseCustomExpressions } from './custom-expressions.ts';
import { parseExpressionSettings } from './expression-settings.ts';
import { MOTIONS, IDLE_MOTIONS } from './motions.js';

const EYE_PARTS = ['ball', 'low', 'crease', 'lash'];   // back to front

const imageCache = new Map();
const jsonCache = new Map();
async function loadJson(src) {
  if (!jsonCache.has(src)) jsonCache.set(src, fetch(src).then(r => { if (!r.ok) throw new Error(`failed to load ${src}`); return r.json(); }));
  return jsonCache.get(src);
}
function loadImage(src) {
  if (imageCache.has(src)) return imageCache.get(src);
  const result = decodeImage(src);
  imageCache.set(src, result);
  return result;
}
function decodeImage(src, label = src) {
  return new Promise((res, rej) => {
    const i = new Image();
    i.onload = () => res(i);
    i.onerror = () => rej(new Error(`failed to load ${label}`));
    i.src = src;
  });
}

function imageGroup(archive, asset) {
  const bitmaps = new Set();
  let disposed = false;
  return {
    async load(name, build) {
      if (!archive) return loadImage(asset(name, build));
      const bytes = archive.readBytes(name);
      if (typeof createImageBitmap !== 'function') {
        let binary = '';
        for (let i = 0; i < bytes.length; i += 32768) {
          binary += String.fromCharCode(...bytes.subarray(i, i + 32768));
        }
        return decodeImage('data:image/png;base64,' + btoa(binary), name);
      }
      // WebGL ignores pixelStore unpack flags for ImageBitmap sources.
      const blob = new Blob([new Uint8Array(bytes)], { type: 'image/png' });
      const bitmap = await createImageBitmap(blob, {
        imageOrientation: 'from-image', premultiplyAlpha: 'premultiply',
      });
      // A sibling in Promise.all may have failed while this decode was in flight.
      if (disposed) bitmap.close();
      else bitmaps.add(bitmap);
      return bitmap;
    },
    dispose() {
      disposed = true;
      for (const bitmap of bitmaps) bitmap.close();
      bitmaps.clear();
    },
  };
}

function channelOf(img, ch) {
  const c = document.createElement('canvas');
  c.width = img.width; c.height = img.height;
  const g = c.getContext('2d');
  g.drawImage(img, 0, 0);
  const d = g.getImageData(0, 0, c.width, c.height).data;
  const a = new Uint8Array(c.width * c.height);
  for (let i = 0; i < a.length; i++) a[i] = d[i * 4 + ch];
  return a;
}
const alphaOf = img => channelOf(img, 3);
// Overlay layers only: a canvas holding the [x, y, w, h] part of an image (used as a texture).
function cropImage(img, [x, y, w, h]) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  c.getContext('2d').drawImage(img, x, y, w, h, 0, 0, w, h);
  return c;
}

// Two-bone skinning along the tassel: top follows segment 1, lower part segment 2.
function deformTassel(ch, mesh) {
  const [px, py] = ch.t.pivot, d = ch.dir, P = ch.pts;
  const sstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  const c1 = Math.cos(ch.phi[0]), s1 = Math.sin(ch.phi[0]);
  const c2 = Math.cos(ch.phi[1]), s2 = Math.sin(ch.phi[1]);
  const r = mesh.rest, o = mesh.pos;
  for (let i = 0; i < r.length; i += 2) {
    const vx = r[i] - px, vy = r[i + 1] - py;
    const along = vx * d[0] + vy * d[1];
    const ax = P[0][0] + vx * c1 - vy * s1, ay = P[0][1] + vx * s1 + vy * c1;
    const ux = vx - d[0] * ch.L1, uy = vy - d[1] * ch.L1;
    const bx = P[1][0] + ux * c2 - uy * s2, by = P[1][1] + ux * s2 + uy * c2;
    const w = sstep(ch.L1 * 0.55, ch.L1 * 1.35, along);
    o[i] = ax + (bx - ax) * w; o[i + 1] = ay + (by - ay) * w;
  }
}

/** @param {HTMLCanvasElement} canvas
 * @param {import('./index').MeshAvatarOptions} options */
export async function createMeshAvatarImpl(canvas, options) {
  if (!options.assets && options.assetsBase === undefined) {
    throw new Error('createMeshAvatar requires assets or assetsBase.');
  }
  const base = (options.assetsBase ?? '').replace(/\/?$/, '/');
  const asset = (name, build) => {
    if (options.assets) {
      if (!options.assets[name]) throw new Error(`Missing project asset: ${name}`);
      return options.assets[name];
    }
    return `${base}${name}${build === undefined ? '' : `?b=${build}`}`;
  };
  const archive = getArchiveAssets(options.assets);
  const metadata = name => archive ? archive.readJson(name) : loadJson(asset(name));
  const required = imageGroup(archive, asset);
  const spriteImages = imageGroup(archive, asset);
  const overlayImages = imageGroup(archive, asset);
  const resources = { metadata, required, spriteImages, overlayImages, archive, disposeResources, renderer: null };
  function disposeResources() {
    try { resources.renderer?.destroy(); }
    finally {
      required.dispose();
      spriteImages.dispose();
      overlayImages.dispose();
    }
  }
  try {
    return await initialize(canvas, options, resources);
  } catch (error) {
    disposeResources();
    throw error;
  }
}

async function initialize(canvas, options, resources) {
  const { metadata, required, spriteImages, overlayImages, archive, disposeResources } = resources;
  const customExpressions = options.customExpressions === undefined ? [] : parseCustomExpressions(options.customExpressions);
  const rig = options.rig;
  const engine = createRig(rig);
  const { IMG, EYES, baseWeights, deformBase, eyePartY, eyePartAlpha,
    handWeights, handFrame, deformHand, TASSELS } = engine;
  const { Renderer, buildGrid } = createRenderer(engine, rig);
  const { Physics } = createPhysics(engine, rig);
  const { Cloth } = createCloth(engine, rig);
  const CLOTH = rig.cloth ?? [];
  const { createSprites } = createSpriteModule(engine, rig);
  const meta = await metadata('layers.json');

  // with garments the base drawing is the one without them (base.png keeps them for older runtimes)
  const baseName = CLOTH.length ? 'base_cloth' : 'base';
  const names = [baseName, ...(rig.hand ? ['hand'] : []), ...TASSELS.map(t => t.name), ...CLOTH.map(c => `cloth_${c.name}`), ...[0, 1].flatMap(i => EYE_PARTS.map(p => `eye${i}_${p}`)), 'hairmask'];
  const imgs = Object.fromEntries(await Promise.all(names.map(async n => [n, await required.load(`${n}.png`, meta.build)])));
  if (CLOTH.length) imgs.base = imgs.base_cloth;
  const hairMask = channelOf(imgs.hairmask, 0);
  const hairAt = (x, y) => hairMask[Math.min(IMG.h - 1, Math.max(0, Math.round(y))) * IMG.w + Math.min(IMG.w - 1, Math.max(0, Math.round(x)))] / 255;

  // The source image is cut flat at its top edge (crown and right bun). A negative top margin
  // keeps the top ~88px (7%) above the canvas, which the layout puts at the top of the panel:
  // the cut stays off screen even at the deepest head tilt.
  const R = new Renderer(canvas, { padTop: options.padTop ?? rig.view.padTop, padSide: options.padSide ?? rig.view.padSide, fit: options.fit, viewport: options.viewport });
  resources.renderer = R;
  const rects = { base: [0, 0, IMG.w, IMG.h], ...meta.layers };

  // base layer, denser where hair strands bend and the face parts shift
  // garments behind the body (drawn first) and in front of it, each skinned to its cloth grid
  const cloth = new Cloth();
  const addCloth = c => {
    const n = `cloth_${c.name}`;
    const mesh = buildGrid(rects[n], rig.mesh.clothCell ?? 8, alphaOf(imgs[n]), imgs[n].width);
    cloth.attach(c.name, mesh);
    R.addLayer(n, imgs[n], mesh);
  };
  CLOTH.filter(c => c.behind).forEach(addCloth);

  const baseMesh = buildGrid(rects.base, rig.mesh.baseCell, alphaOf(imgs.base), imgs.base.width, rig.mesh.fine);
  const baseW = [];
  for (let i = 0; i < baseMesh.rest.length / 2; i++) {
    const x = baseMesh.rest[i * 2], y = baseMesh.rest[i * 2 + 1];
    baseW.push(baseWeights(x, y, hairAt(x, y)));
  }
  R.addLayer('base', imgs.base, baseMesh, { face: true });

  // eyes: white+iris clipped by the lids, then the line layers on top
  const eyeParts = [];
  EYES.forEach((e, i) => {
    for (const part of EYE_PARTS) {
      const n = `eye${i}_${part}`;
      const mesh = buildGrid(rects[n], part === 'ball' ? rig.mesh.eyeBallCell : rig.mesh.eyeCell, alphaOf(imgs[n]), imgs[n].width);
      const W = [];
      for (let k = 0; k < mesh.rest.length / 2; k++) W.push(baseWeights(mesh.rest[k * 2], mesh.rest[k * 2 + 1], 0));
      const layer = R.addLayer(n, imgs[n], mesh, { eyeBall: part === 'ball' ? i : undefined });
      eyeParts.push({ e, eye: i, part, mesh, W, layer });
    }
  });

  // drawn eye / mouth variants (closed / half / smiling eyes, a/i/u/e/o mouths) over the face
  let sprites = null;
  try {
    {
      const sheet = await metadata('sprites/sprites.json');
      const simgs = Object.fromEntries(await Promise.all(Object.keys(sheet.layers).map(async n =>
        [n, await spriteImages.load(`sprites/${n}.png`, sheet.build)])));
      sprites = createSprites(R, sheet, simgs, buildGrid, alphaOf);
    }
  } catch (err) {
    spriteImages.dispose();
    console.warn('eye / mouth sprites not loaded:', err);
  }

  CLOTH.filter(c => !c.behind).forEach(addCloth);

  // optional overlay layers (glasses and other accessories) drawn above the eye / mouth sprites
  let overlays = null;
  try {
    const sheet = await metadata('overlays/overlays.json');
    const images = Object.fromEntries(await Promise.all(sheet.overlays.map(async item =>
      [item.name, await overlayImages.load(`overlays/${item.file}`)])));
    overlays = createOverlayLayers(R, sheet, images, buildGrid, alphaOf, baseWeights, rig.mesh.spriteCell, IMG.w, IMG.h, cropImage);
  } catch (err) {
    overlayImages.dispose();
    // A folder avatar without overlays simply 404s; only warn when the archive lists them.
    if (archive ? archive.has('overlays/overlays.json') : options.assets?.['overlays/overlays.json']) console.warn('overlay layers not loaded:', err);
  }

  const tassels = TASSELS.map(t => {
    const mesh = buildGrid(rects[t.name], rig.mesh.tasselCell, alphaOf(imgs[t.name]), imgs[t.name].width);
    return R.addLayer(t.name, imgs[t.name], mesh);
  });

  const handMesh = rig.hand ? buildGrid(rects.hand, rig.mesh.handCell, alphaOf(imgs.hand), imgs.hand.width) : { rest: [], pos: [] };
  const handW = [];
  for (let i = 0; i < handMesh.rest.length / 2; i++) handW.push(handWeights(handMesh.rest[i * 2], handMesh.rest[i * 2 + 1]));
  if (rig.hand) R.addLayer('hand', imgs.hand, handMesh);

  const physics = new Physics();
  const motion = new Motion(rig.view.gazeCenter ?? [rig.head.cx, rig.head.cy], !!rig.legs, rig.arms ? rig : null);
  if (options.lipSync !== undefined) motion.setLipSync(options.lipSync);
  const listeners = new Set();
  motion.onMotion = id => { for (const fn of listeners) fn(id); };

  let parameters = {}, parameterWeight = 1, parameterWeights = {}, lastParameters = {};
  const expression = new ExpressionOverlay(
    options.expressions === undefined ? undefined : parseExpressionSettings(options.expressions), customExpressions);
  const expressions = Object.freeze([
    ...Object.entries(OVERLAY_EXPRESSIONS).map(([id, motion]) => ({
      id, label: EXPRESSIONS[motion].label.replace(/^[a-z]/, letter => letter.toUpperCase()), custom: false,
    })),
    ...customExpressions.map(({ name, label }) => ({ id: name, label: label ?? name, custom: true })),
  ]);
  let userOverlays = [];
  const syncOverlays = () => overlays?.set([...new Set([...userOverlays, ...(expression.activeCustom?.overlays ?? [])])]);
  let expressionParameters = true;
  const tmp = [0, 0];
  function updateParameters(dt) {
    const P = { ...motion.update(dt) };
    for (const [key, value] of Object.entries(parameters)) {
      const weight = parameterWeight * (parameterWeights[key] ?? 1);
      P[key] = weight === 1 ? value : (P[key] ?? 0) + (value - (P[key] ?? 0)) * weight;
    }
    // Speech owns the mouth while active; explicit pose sliders still own all other parameters.
    if (motion.lipOpen !== null) {
      P.mouthOpen = motion.P.mouthOpen;
      if (!options.preserveMouthForm || parameters.mouthForm === undefined || (motion.speaking && motion.voiceHints?.locked)) {
        P.mouthForm = motion.P.mouthForm;
      }
    }
    // Live expressions sit above tracking and lip sync; neutral leaves the parameters untouched.
    const expressed = expression.apply(P, dt);
    const out = expressionParameters ? expressed : P;
    if (expressionParameters && expression.activeCustom && motion.lipOpen !== null) {
      // Keep the current syllable when the custom resting mouth is more open than the voice.
      out.mouthOpen = P.mouthOpen;
      out.mouthForm = P.mouthForm;
    }
    lastParameters = out;
    return out;
  }
  function tick(dt) {
    const P = updateParameters(dt);
    const phys = physics.step(P, dt);

    const bp = baseMesh.pos, br = baseMesh.rest;
    for (let i = 0; i < baseW.length; i++) {
      deformBase(br[i * 2], br[i * 2 + 1], baseW[i], P, phys, tmp);
      bp[i * 2] = tmp[0]; bp[i * 2 + 1] = tmp[1];
    }
    // with drawn eye sprites the layered eye is only ever shown exactly as drawn: moving the
    // cut-out lash leaves seams at its edges
    const eyeOpenFor = (v, eye) => (sprites?.eyesDrawn[eye] ? 1 : v);
    for (const ep of eyeParts) {
      const open = eyeOpenFor(ep.eye === 0 ? P.eyeROpen : P.eyeLOpen, ep.eye);
      const smile = ep.eye === 0 ? P.eyeSmile : (P.eyeSmileL ?? P.eyeSmile);
      ep.layer.alpha = eyePartAlpha(ep.part, open, smile);
      const r = ep.mesh.rest, o = ep.mesh.pos;
      for (let k = 0; k < ep.W.length; k++) {
        const x = r[k * 2], y = r[k * 2 + 1];
        deformBase(x, eyePartY(ep.e, ep.part, x, y, open, smile), ep.W[k], P, phys, tmp);
        o[k * 2] = tmp[0]; o[k * 2 + 1] = tmp[1];
      }
    }
    // the motion expression is not applied in manual mode, so only the live one counts there
    const cover = sprites?.update(P, phys, dt, expressionSpriteSpec(expression.activeCustom, expression.name, motion.mode === 'manual' ? null : motion.expr));
    if (cover) for (const ep of eyeParts) if (cover.eyes[ep.eye]) ep.layer.alpha = 0;
    overlays?.update(P, phys, deformBase, tmp);
    const hp = handMesh.pos, hr = handMesh.rest, HF = handFrame(P);
    for (let i = 0; i < handW.length; i++) {
      deformHand(hr[i * 2], hr[i * 2 + 1], handW[i], P, HF, tmp);
      hp[i * 2] = tmp[0]; hp[i * 2 + 1] = tmp[1];
    }
    physics.chains.forEach((ch, k) => deformTassel(ch, tassels[k].mesh));
    if (CLOTH.length) { cloth.step(P, dt, phys); cloth.deform(); }

    const ball = rig.view.irisTravel ?? 7; // px of iris travel; rig.view.irisTravel scales it for large eyes
    R.draw({
      angleX: P.angleX, angleY: P.angleY, angleZ: P.angleZ,
      eyes: [
        eyeOpenFor(P.eyeROpen, 0), P.eyeSmile, P.gazeX * ball, -P.gazeY * ball * 0.6,
        eyeOpenFor(P.eyeLOpen, 1), P.eyeSmileL ?? P.eyeSmile, P.gazeX * ball * 0.85, -P.gazeY * ball * 0.6,
      ],
      // with sprites the drawn mouths replace the shader-painted one
      mouthOpen: cover?.mouthDrawn ? 0 : P.mouthOpen, mouthForm: P.mouthForm, cheek: P.blush,
      showMesh: false, originalAlpha: 0, joints: [],
    });
  }

  // `manual: true` runs no animation loop: the caller advances time with advance()
  // (offline video rendering, one call per frame)
  let raf = 0, last = performance.now(), destroyed = false;
  const frame = now => {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    tick(dt);
    raf = requestAnimationFrame(frame);
  };
  if (!options.manual) raf = requestAnimationFrame(frame);

  const motionList = [
    ...Object.entries(MOTIONS).map(([id, m]) => ({ id, label: m.label, idle: false })),
    ...Object.entries(IDLE_MOTIONS).map(([id, m]) => ({ id, label: m.label, idle: true })),
  ];

  return {
    motions: motionList,
    expressions,
    setParameters(values, weight = 1, weights = {}) {
      parameters = { ...values }; parameterWeight = Math.min(1, Math.max(0, Number(weight) || 0));
      parameterWeights = Object.fromEntries(Object.entries(weights ?? {}).map(([key, value]) => [key, Math.min(1, Math.max(0, Number(value) || 0))]));
    },
    getParameters() { return { ...lastParameters }; },
    /** 0..1 loudness of the voice being played (e.g. normalised RMS). */
    setVoiceLevel(v) { motion.setVoiceLevel(v); },
    setVoiceVowel(vowel, confidence) { motion.setVoiceVowel(vowel, confidence); },
    getVoiceVowel() { return motion.getVoiceVowel(); },
    /** Partial mouth-movement settings; omitted fields retain their current values. */
    setLipSync(settings) { motion.setLipSync(settings); },
    /** true while TTS audio is playing: idle motions pause and the head nods along. */
    setSpeaking(on) { motion.setSpeaking(on); },
    /** AITuber OnAir emotion tag: happy / sad / angry / surprised / relaxed / neutral (or null). */
    setEmotion(tag, opts) { motion.setEmotion(tag, opts); },
    /** Live expression layered over tracking (see OVERLAY_EXPRESSIONS); 'neutral' clears it. */
    // parameters:false selects drawn expression sprites without changing numeric parameters.
    setExpression(name, { parameters = true } = {}) {
      expression.set(name);
      expressionParameters = parameters;
      if (customExpressions.length) syncOverlays();
    },
    /** Show the named overlay layers (built/overlays/overlays.json) and hide the others. */
    setOverlays(names) {
      if (!customExpressions.length) { overlays?.set(names); return; }
      userOverlays = [...names];
      syncOverlays();
    },
    /**
     * @overload
     * @param {{ includeCustom: true }} options
     * @returns {{ name: string, active: boolean }}
     */
    /**
     * @overload
     * @returns {{ name: keyof typeof OVERLAY_EXPRESSIONS, active: boolean }}
     */
    /** @param {{ includeCustom?: boolean }} [options] */
    getExpression({ includeCustom = false } = {}) {
      return { name: includeCustom || !expression.activeCustom ? expression.name : 'neutral', active: expression.active };
    },
    /** How much the head moves with the voice while speaking (1 = default, calmer below). */
    setTalkGain(g) { motion.talkGain = Math.max(0, Number(g) || 0); },
    /** Play a motion or idle motion by id (see `motions`). */
    play(id) { if (motion.hasMotion(id)) motion.playMotion(id); },
    /** Move the mouth through the vowels of kana text (no audio; for previews). */
    speakKana(text, options) { motion.speakKana(String(text ?? ''), options); },
    holdMouth(vowel) { motion.holdMouth(vowel); },
    stopLipSync() { motion.stopLipSync(); },
    getLipSyncState() { return motion.getLipSyncState(); },
    setAutoIdle(on) { motion.autoIdle = !!on; },
    setLighting(value) { R.setLighting(value); },
    /** Show { scale, x, y } of the source image from the next frame; null restores the configured fit and padding. */
    setViewport(viewport) { R.setViewport(viewport); },
    getLightingStats() { return { ...R.lightingStats }; },
    setAutoMotion(on) { motion.autoMotion = !!on; },
    /** Hair / tassel sway multiplier (1 = default). */
    setSwayGain(g) { physics.gain = g; cloth.gain = g; },
    setClothTuning(name, tuning) { cloth.setTuning(name, tuning); },
    /** Called with the motion id when a motion starts and with null when it ends. */
    onMotion(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    /** Advance the simulation by `sec` and draw (for tests / hidden tabs). */
    advance(sec, fps = 60) {
      if (destroyed) return;
      if (sec === 0) tick(0);
      else for (let i = 0; i < Math.round(sec * fps); i++) tick(1 / fps);
    },
    /** Update motion and lip sync without drawing a hidden preview. */
    advanceParameters(sec) { if (!destroyed) updateParameters(sec); },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      cancelAnimationFrame(raf);
      listeners.clear();
      disposeResources();
      // the GL context is not lost on purpose: the canvas may already be reused by a new
      // instance (React StrictMode mounts twice) and a canvas only ever has one context
    },
  };
}
