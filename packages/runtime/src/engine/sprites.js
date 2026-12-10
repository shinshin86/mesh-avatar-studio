const OPEN_MOUTHS = new Set(['mouth_a', 'mouth_a_half', 'mouth_i', 'mouth_o', 'mouth_e', 'mouth_u']);

/** @param {ReturnType<import('./rig.js').createRig>} engine
 * @param {import('../rig/types').Rig} rig */
export function createSpriteModule(engine, rig) {
  const { baseWeights, deformBase, MOUTH } = engine;
  // Drawn eye / mouth variants (built/sprites/, cut from full-size drawings) laid over the
  // face. Closed eyes and open mouths are what the single image does not contain, so instead of
  // faking them with shaders these are swapped in like the frames of an anime blink / lip flap.
  // The sprite meshes follow the same head / body deformation as the face.


  const sstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

  // Mouth opening area (the region the mouth drawings were painted in): used to squash only
  // the inside of the mouth sprite, the skin at its edge stays put.
  const MOUTH_AREA = rig.mouth.area;
  // Mouth shapes. mouthForm is the vowel axis: -1 wide (i) .. 0 (a) .. +1 round (u/o);
  // mouthOpen how far it opens. Each shape names the drawing it uses, the openness that
  // drawing shows at full size, and a width factor (u is a narrowed o).
  const MOUTH_SHAPES = {
    a: { sprite: 'mouth_a', ref: 0.9, width: 1 },
    aHalf: { sprite: 'mouth_a_half', ref: 0.55, width: 1 },
    i: { sprite: 'mouth_i', ref: 0.55, width: 1 },
    e: { sprite: 'mouth_a_half', ref: 0.65, width: 1.06 },
    o: { sprite: 'mouth_o', ref: 0.75, width: 1 },
    u: { sprite: 'mouth_o', ref: 0.75, width: 0.78 },
  };
  // below this the drawn closed mouth of the original image is shown (a barely open mouth
  // drawing looked like a stuck, oddly shaped mouth)
  const MOUTH_OPEN_MIN = 0.16;
  const MOUTH_MOODS = {
    angry: 'mouth_angry', sad: 'mouth_sad', smile: 'mouth_smile',
    shy: 'mouth_shy', halfLidded: 'mouth_half_lidded',
  };

  // Vowel regions on the form axis, with a little hysteresis so the drawing does not flicker
  // when the form hovers on a boundary.
  function classifyVowel(form, prev) {
    const pad = 0.07;
    const inside = (v, lo, hi) => v >= lo - (prev ? pad : 0) && v < hi + (prev ? pad : 0);
    const regions = [['i', -9, -0.55], ['e', -0.55, -0.2], ['a', -0.2, 0.35], ['o', 0.35, 0.75], ['u', 0.75, 9]];
    const was = prev && regions.find(r => r[0] === prev || (prev === 'aHalf' && r[0] === 'a'));
    if (was && inside(form, was[1], was[2])) return was[0];
    return regions.find(r => form >= r[1] && form < r[2])[0];
  }

  // Eyes switch between drawings like anime frames: the original open eye (never with shifted
  // lids: lowering the cut-out lash left seams at the corners), the drawn half-closed eye,
  // and the drawn closed / smiling eye.
  const EYE_OPEN_MIN = 0.75, EYE_CLOSED_MAX = 0.3, EYE_FADE_SEC = 0.06;

  // Open eyes drawn for an expression (eyes_sad / eyes_surprise) replace the open and half-open
  // eye while it lasts; a blink still switches to the closed drawing.
  const EYE_MOODS_DRAWN = {
    sad: 'eyes_sad', surprise: 'eyes_surprise', angry: 'eyes_angry',
    shy: 'eyes_shy', halfLidded: 'eyes_half_lidded',
  };
  function eyeSprite(open, smile, mood = null) {
    if (mood && open >= EYE_CLOSED_MAX) return mood;
    if (open >= EYE_OPEN_MIN) return null;
    if (open < EYE_CLOSED_MAX) return smile >= 0.5 ? 'eyes_smile' : 'eyes_closed';
    return 'eyes_half';
  }

  function mouthShape(open, form, prev = null) {
    if (open < MOUTH_OPEN_MIN) return null;
    const v = classifyVowel(form, prev);
    if (v === 'a') return open >= 0.6 ? 'a' : 'aHalf';
    return v;
  }

  function mouthLineY(x) {
    return MOUTH.cy + (x - MOUTH.cx) * Math.tan(MOUTH.angle);
  }

  function mouthCenterX() { return MOUTH_AREA.cx; }

  function mouthInner(x, y) {
    const c = Math.cos(-MOUTH_AREA.angle), s = Math.sin(-MOUTH_AREA.angle);
    const dx = x - MOUTH_AREA.cx, dy = y - MOUTH_AREA.cy;
    const u = (dx * c - dy * s) / MOUTH_AREA.rx, v = (dx * s + dy * c) / MOUTH_AREA.ry;
    return 1 - sstep(0.55, 0.95, Math.hypot(u, v));
  }

  /**
   * @param R        Renderer
   * @param sheet    parsed sprites.json ({ build, layers: { name: [x, y, w, h] } })
   * @param {Record<string, HTMLImageElement>} imgs
   * @param buildGrid helper from the renderer
   * @param alphaOf reads image transparency
   */
  function createSprites(R, sheet, imgs, buildGrid, alphaOf) {
    const items = Object.create(null);
    // draw order matters for the cross-fades: half-closed and expression eyes under closed / smiling,
    // expression closed mouths under open ones (the fade-in frame is drawn on top)
    const shut = n => /^eyes_(closed|smile)(?:_[01])?$/.test(n);
    const order = n => (shut(n) ? 1 : n.startsWith('eyes_') ? 0 : OPEN_MOUTHS.has(n) ? 3 : 2);
    const entries = Object.entries(sheet.layers).sort((x, y) => order(x[0]) - order(y[0]));
    for (const [name, rect] of entries) {
      const mesh = buildGrid(rect, rig.mesh.spriteCell, alphaOf(imgs[name]), imgs[name].width);
      const W = [], inner = [];
      for (let k = 0; k < mesh.rest.length / 2; k++) {
        const x = mesh.rest[k * 2], y = mesh.rest[k * 2 + 1];
        W.push(baseWeights(x, y, 0));
        inner.push(name.startsWith('mouth') ? mouthInner(x, y) : 0);
      }
      const halfEye = name === 'eyes_half_0' ? 0 : name === 'eyes_half_1' ? 1 : undefined;
      const layer = R.addLayer(name, imgs[name], mesh, { color: [0.4, 1, 0.8, 0.6], halfEye });
      layer.visible = false;
      items[name] = { mesh, W, inner, layer };
    }
    // A partial set (a variant that failed or was never drawn) leaves what is missing to the
    // layered eye and the shader mouth instead of hiding them under a drawing that is not there.
    // Only an eye with both the closed and the half-closed drawing is held open for the sprites.
    const eyesDrawn = [0, 1].map(i => Boolean(items[`eyes_closed_${i}`] && items[`eyes_half_${i}`]));
    const mouthShapes = { ...MOUTH_SHAPES };
    if (items.mouth_e) mouthShapes.e = { sprite: 'mouth_e', ref: 0.65, width: 1 };
    if (items.mouth_u) mouthShapes.u = { sprite: 'mouth_u', ref: 0.75, width: 1 };
    const mouthsDrawn = Object.values(mouthShapes).some(def => items[def.sprite]);
    const frameFor = (want, i) => {
      if (want === 'eyes_smile' && !items[`eyes_smile_${i}`]) want = 'eyes_closed';
      return want === 'open' || items[`${want}_${i}`] ? want : 'open';
    };
    const tmp = [0, 0];
    let lastShape = null;
    const eyeState = [0, 1].map(() => ({ cur: 'open', prev: 'open', t: 1 }));

    function place(item, P, phys, squash, width = 1) {
      const r = item.mesh.rest, o = item.mesh.pos;
      for (let k = 0; k < item.W.length; k++) {
        let x = r[k * 2];
        let y = r[k * 2 + 1];
        const w = item.inner[k];
        if (w > 0) {
          const line = mouthLineY(x);
          y = line + (y - line) * (1 + (squash - 1) * w);
          x = mouthCenterX() + (x - mouthCenterX()) * (1 + (width - 1) * w);
        }
        deformBase(x, y, item.W[k], P, phys, tmp);
        o[k * 2] = tmp[0]; o[k * 2 + 1] = tmp[1];
      }
    }

    return {
      /**
       * Show / hide and deform the sprites for this frame.
       * Returns which eyes are covered by a sprite, so the layered eye parts can be hidden, and
       * whether a drawing shows the mouth, so the shader mouth can be left out.
       * @param {string | { eyes?: string | null, blink?: boolean, mouth?: string | null } | null} mood
       * Built-in mood or explicit sprite names for a custom expression.
       */
      update(P, phys, dt = 1 / 60, mood = null) {
        for (const it of Object.values(items)) it.layer.visible = false;
        const spec = typeof mood === 'string' ? { eyes: EYE_MOODS_DRAWN[mood], mouth: MOUTH_MOODS[mood] } : mood;
        const covered = [false, false];
        const eyes = [
          [P.eyeROpen, P.eyeSmile],
          [P.eyeLOpen, P.eyeSmileL ?? P.eyeSmile],
        ];
        // the frame is picked by openness; when it changes, the new drawing fades in over
        // EYE_FADE_SEC (a time-based cross-fade, so no double image is ever held)
        eyes.forEach(([open, smile], i) => {
          const st = eyeState[i];
          const drawn = spec?.eyes && items[`${spec.eyes}_${i}`] ? spec.eyes : null;
          const want = frameFor((drawn && spec.blink === false ? drawn : eyeSprite(open, smile, drawn)) ?? 'open', i);
          if (want !== st.cur) { st.prev = st.cur; st.cur = want; st.t = 0; }
          // A redraw without elapsed time (a paused preview moving a slider) shows the target
          // frame at once; otherwise the fade would stay at its first frame.
          st.t = dt > 0 ? Math.min(1, st.t + dt / EYE_FADE_SEC) : 1;
          const k = sstep(0, 1, st.t);
          const show = (name, alpha) => {
            if (name === 'open' || alpha <= 0.001) return;
            const it = items[`${name}_${i}`];
            if (!it) return;
            it.layer.visible = true;
            it.layer.alpha = alpha;
            place(it, P, phys, 1);
          };
          // the outgoing frame stays fully drawn underneath while the new one fades in on top;
          // fading out to the open eye works the other way round
          // whichever frame is drawn higher up (closed/smile above half or expression eyes, all above the open eye)
          // does the fading, the lower one stays solid, so the eye is never see-through
          const rank = n => (n === 'open' ? -1 : shut(n) ? 1 : 0);
          if (st.t >= 1) show(st.cur, 1);
          else if (rank(st.cur) > rank(st.prev)) { show(st.prev, 1); show(st.cur, k); }
          else { show(st.cur, 1); show(st.prev, 1 - k); }
          covered[i] = st.cur !== 'open' && k >= 0.999;
        });
        const shape = mouthShape(P.mouthOpen, P.mouthForm, lastShape);
        lastShape = shape;
        const def = shape && mouthShapes[shape];
        const mt = def && items[def.sprite];
        // the expression's closed mouth stays solid under an open mouth drawing until it has faded in
        const closed = spec?.mouth && items[spec.mouth];
        const showClosed = Boolean(closed && (!mt || P.mouthOpen < MOUTH_OPEN_MIN + 0.04));
        if (showClosed) {
          closed.layer.visible = true;
          closed.layer.alpha = 1;
          place(closed, P, phys, 1);
        }
        if (mt && !(showClosed && mt === closed)) {
          mt.layer.visible = true;
          // fade in right above the threshold so the closed line hands over softly
          mt.layer.alpha = sstep(MOUTH_OPEN_MIN, MOUTH_OPEN_MIN + 0.04, P.mouthOpen);
          // never squash a drawing below half its height: flatter looked like a blob
          const squash = Math.min(1.1, Math.max(0.5, P.mouthOpen / def.ref));
          place(mt, P, phys, squash, def.width);
        }
        // Preserve the shader fallback on legacy partial sheets with only angry/sad mouths.
        const legacyClosed = mood === 'angry' || mood === 'sad';
        const mouthDrawn = (showClosed && !legacyClosed) || (mouthsDrawn && (!def || Boolean(mt)));
        return { eyes: covered, mouth: shape, mouthDrawn };
      },
      /** Whether each eye has the closed and half-closed drawings, so the layered eye stays open. */
      eyesDrawn,
    };
  }
  return { createSprites, mouthShape, eyeSprite };
}

// Live overlay names and motion expression keys that can select drawn variants.
const EYE_MOODS = {
  angry: 'angry', angryTalk: 'angry', sad: 'sad', sadTalk: 'sad', surprise: 'surprise', surprisedTalk: 'surprise',
};
const EXTENDED_MOODS = {
  halfLidded: 'halfLidded', jito: 'halfLidded', shy: 'shy', smile: 'smile', happyTalk: 'smile',
};

/** The drawn-eye / mouth mood for the live expression, else for the motion expression (if it is applied). */
export function eyeMood(overlay, expression) {
  if (overlay && overlay !== 'neutral') return EYE_MOODS[overlay] ?? null;
  return (expression && EYE_MOODS[expression]) ?? null;
}

/** @param {import('./custom-expressions').CustomExpression | null} activeCustom */
export function expressionSpriteSpec(activeCustom, overlayName, motionExpr) {
  if (activeCustom) return { eyes: activeCustom.eyes, blink: activeCustom.blink, mouth: activeCustom.mouth };
  const name = overlayName && overlayName !== 'neutral' ? overlayName : motionExpr;
  return Object.hasOwn(EXTENDED_MOODS, name) ? EXTENDED_MOODS[name] : eyeMood(overlayName, motionExpr);
}
