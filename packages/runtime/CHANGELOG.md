# mesh-avatar

## 0.11.1

### Patch Changes

- 7f2c437: Decode embedded .mavatar assets directly from memory so avatars render when Content Security Policy blocks blob URL requests.

## 0.11.0

### Minor Changes

- 10596a8: Add an optional `viewport: { scale, x, y }` to `createMeshAvatar` and `loadMeshAvatar`, and `avatar.setViewport(viewport | null)`. A viewport shows a chosen part of the source image: `scale` is canvas CSS pixels per source-image pixel and `(x, y)` is the source-image point at the canvas's top-left corner. Without a viewport, the `fit`, `padTop` and `padSide` layout is unchanged.

### Patch Changes

- 4e52951: Speed up avatars with optional arms: the arm frame is now checked against its inputs without allocating an array for every base vertex, and the shoulder and elbow points are built as arrays of doubles, so the per-vertex head and body transforms stay fast. The deformation is unchanged.

## 0.10.0

### Minor Changes

- a634de6: Connect a media element, stream, or audio node to lip sync. Local vowel detection holds mouth shapes through brief noise and follows sustained changes in connected speech. Apps can read the active vowel or drive the avatar with loudness alone.
- 8633bbc: Add optional drawn variants for built-in expressions and the E and U vowels. Avatars can define up to 64 custom expressions with drawings, blink behavior, face parameters and linked overlays. Read the available expressions from `avatar.expressions` and switch by ID from the runtime, custom element or React wrapper.

## 0.9.0

### Minor Changes

- 486a860: Add optional `rig.head.weightOutline` (a polygon around the head, hair and neck) and `rig.head.weightFeather` (px, default 16). Outside the outline the head's roll and turn influence fades to zero over the feather, so a hand raised beside the head stays with the body when the head tilts or turns. Avatars without the outline deform exactly as before.

### Patch Changes

- 9b7a172: Apply `rig.head.weightOutline` to the legs' head counter-correction too, so on avatars with legs a raised hand outside the outline no longer keeps part of the head's motion. A missing or non-positive `rig.head.weightFeather` now falls back to the default 16 px instead of producing `NaN` weights.

## 0.8.0

### Minor Changes

- 73d6531: Add an optional `{ parameters: false }` option to `setExpression` that switches drawn expression sprites without changing numeric parameters.

## 0.7.2

### Patch Changes

- 4732e76: Keep cloth columns at most one source pixel long finite during prolonged motion by carrying them with their attachment points. Preserve the source mesh shape around degenerate grids, including parent garments, and include the fix in the standalone element bundle.

## 0.7.1

### Patch Changes

- 2ee6dd2: Let the iris follow gaze input in drawn half-lidded eyes.

## 0.7.0

### Minor Changes

- f9a1542: Live expressions can set their resting mouth opening with an optional `expressions` block in `avatar.json` or the matching `createMeshAvatar` option, for example `{ "surprise": { "mouthOpen": 0.45 } }`. `loadMeshAvatar` applies the saved values, and explicit option fields override them for each expression. Without the block or the option, every expression keeps its built-in value (surprise 0.6) and the output is unchanged.

## 0.6.1

### Patch Changes

- 1382c22: Live expressions now carry their mouth shape as well as their mouth opening. While the expression's mouth is open wider than the voice or tracking, the surprise expression shows its "o" mouth instead of falling into the "a" region, at rest and in the quiet gaps of speech. Louder syllables keep the lip-sync vowel, and expressions without an open mouth leave the mouth shape unchanged.

## 0.6.0

### Minor Changes

- acde8e8: Add optional `rig.view.irisTravel` to set how far the irises move at full gaze. Avatars without it keep the previous 7 px.

## 0.5.0

### Minor Changes

- 063f836: Allow an optional third `setParameters` argument to blend individual parameters with
  underlying motion. Omitted or null per-parameter weights clear previous overrides
  and use the global weight. Existing calls retain their behavior. Studio uses this to fade
  body tracking's weight shift back to idle without fading face tracking.
- 24f8172: Experimental full-body support; its rig fields and behaviour may change. Add optional cloth layers with body-following garment physics and per-garment tuning through `setClothTuning`. Preserve the clothed base for older players and export `ClothTuning` through the runtime, element and React packages.

  Add optional planted-leg rig data and the `weightShift` parameter for five-second idle weight transfer, with fixed feet and soft knee flexion. Avatars without `legs` retain their existing deformation.

  Replace the unreleased cloth row-chain simulation with acceleration-driven column pendulums, coherent wind, hem arc motion and a small bend controlled by `follow`. Keep cloth-free avatars unchanged.

  Derive cloth pendulum frequencies from source scale, column length and gravity, with optional millimetres-per-pixel `cloth.scale`. Interpret `swing` as a physical frequency multiplier and include vertical pivot acceleration in apparent gravity.

  Add optional planted-rig spine stabilization and transfer dip, with delayed chest/head response and default five-second held weight transfers for rigs with `legs` (0.9-second smooth transition and 1.6-second hold per half-cycle, targeting `±0.7`). Replace cloth columns with physically coupled two-link pendulums and add optional `responseGain` for clearly labelled render-only cloth exaggeration. Preserve cloth-free, leg-free deformation and motion.

  Add optional source-space cloth `seams` and `tiers` with coupled N-link pendulums,
  length-proportional masses and modal damping. Add render-only relative bending
  exaggeration with `tierGain` and higher-mode damping control with
  `highModeDamping`, both defaulting to 1. Without seams or tiers, retain the existing
  two-link solver. Studio can edit seam and tier lines without rebuilding layers.

  Add optional `legs.twist` in degrees for pelvis yaw during weight transfer, partial
  shoulder counterturn and a frontal head with planted feet. Omitted or zero twist
  preserves the existing output; Studio exposes the setting in English, Japanese
  and Chinese.

- 1674c25: Experimental: add optional two-bone arms with independent swing and elbow parameters, bounded motion, and subtle idle follow. Avatars without an arms rig retain their existing deformation.

## 0.4.0

### Minor Changes

- 9d752c1: Add optional overlay layers: full-size accessory drawings such as glasses, listed in `built/overlays/overlays.json` and switched by name with `setOverlays`. Only their opaque area is meshed, and hidden overlays are not deformed. Avatars without overlays render as before, and older runtimes ignore the directory. `validateAvatarFiles`, `openAvatar` and project packing read, check and include the overlay files.

## 0.3.1

### Patch Changes

- 9e3001b: Avatars with only some drawn eye or mouth variants no longer lose their eyes or mouth. A
  missing half-closed eye now uses the layered eye, a missing smiling eye uses the closed one,
  and a mouth shape without a drawing uses the shader mouth. Avatars with all variants, or none,
  render exactly as before.

## 0.3.0

### Minor Changes

- fc3e071: Add optional mouth-movement settings for audio loudness and kana previews: granularity, openness and closing speed. Configure them with `lipSync` or partial `setLipSync` updates; omitted and center values preserve the existing motion. Avatar manifests store the settings and optional editor preset, and loaders apply them. The element retains explicit property or method overrides across loads.

## 0.2.1

### Patch Changes

- 144ebc9: Show an animated demo of face tracking at the top of the README.

## 0.2.0

### Minor Changes

- 478a8ff: Switch to drawn expression eyes (`eyes_sad`, `eyes_surprise` sprites) and closed mouths (`mouth_angry`, `mouth_sad`) while the matching expression or emotion tag is active. Blinking still closes the eyes, speaking still shows the open mouth drawings, and avatars without these sprites look the same as before.

## 0.1.1

### Patch Changes

- c30e3e8: Explain in the package README how to get a `.mavatar` file from Mesh Avatar Studio.

## 0.1.0

### Minor Changes

- 133b02a: First public release
