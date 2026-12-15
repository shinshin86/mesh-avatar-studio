# mesh-avatar

A WebGL runtime for 2D mesh avatars created with [Mesh Avatar Studio](https://github.com/shinshin86/mesh-avatar-studio). Load a `.mavatar` archive or an avatar folder into a canvas, then control its motion, voice level and expressions.

For React and Next.js, use [mesh-avatar-react](https://github.com/shinshin86/mesh-avatar-studio/tree/main/packages/react).

<p align="center">
  <img src="https://raw.githubusercontent.com/shinshin86/mesh-avatar-studio/main/docs/images/face-tracking.gif" width="400" alt="A Mesh Avatar Studio avatar following a face through a webcam">
</p>

To move an avatar with your own face and voice without installing anything, open the
[Player](https://shinshin86.github.io/mesh-avatar-studio/play/) in Chrome or Edge.

To embed an avatar with HTML, use [mesh-avatar-element](https://github.com/shinshin86/mesh-avatar-studio/tree/main/packages/element). It provides a `<mesh-avatar>` custom element and a standalone CDN script.

## Install

```sh
npm install mesh-avatar
```

The package is ESM and includes TypeScript declarations. Rendering requires a browser with WebGL. It has no React dependency; the animation loop starts automatically after loading.

## Get a `.mavatar` file

Open your project in Mesh Avatar Studio and choose **Export .mavatar** in the editor header.
The file holds the rig, the built layers, any drawn eye and mouth variants and a manifest,
so it is all the runtime needs. You can also pack a project folder from the command line
with `npm run pack-avatar -- projects/<name>` in the Studio repository.

## Load an avatar

Place an exported `.mavatar` file in your app's public assets and provide a canvas:

```html
<canvas id="avatar" width="720" height="960"></canvas>
```

```js
import { loadMeshAvatar } from 'mesh-avatar';

const canvas = document.querySelector('#avatar');
const avatar = await loadMeshAvatar(canvas, '/avatars/character.mavatar');
```

To load the unpacked folder instead, serve its `rig.json`, `built/` assets and optional `avatar.json` under a folder URL:

```js
import { loadMeshAvatar } from 'mesh-avatar';

const canvas = document.querySelector('#avatar');
const avatar = await loadMeshAvatar(canvas, '/avatars/character/');
```

Use one loading example per canvas. Asset URLs must be reachable by the browser; cross-origin hosting needs the appropriate CORS headers. You can also pass a `URL`, `Blob`, `ArrayBuffer` or `Uint8Array` to `loadMeshAvatar` for an archive.

## Drive the avatar

```js
// Idle motion and blinking are enabled by default.
avatar.setAutoIdle(true);

// While your app plays voice audio, feed its normalized loudness (0–1).
avatar.setSpeaking(true);
avatar.setVoiceLevel(0.6);

// Set an emotion for the spoken line, or a persistent expression overlay.
avatar.setEmotion('happy', { playMotion: false });
avatar.setExpression('smile');

// Show optional overlay layers (such as glasses) by name; [] hides them all.
avatar.setOverlays(['glasses']);

// Apply tracked or posed parameters. Each call replaces the supplied overrides.
avatar.setParameters({ angleX: 10, gazeX: 0.25 }, 1);

// When the line finishes, return to idle and clear overrides.
avatar.setVoiceLevel(0);
avatar.setSpeaking(false);
avatar.setEmotion(null);
avatar.setExpression('neutral');
avatar.setParameters({});

// When removing the canvas or replacing the avatar:
avatar.destroy();
```

Emotion tags are `happy`, `sad`, `angry`, `surprised`, `relaxed` and `neutral` (or `null` to reset). Expressions are `neutral`, `smile`, `shy`, `surprise`, `halfLidded`, `angry`, `sad` and `wink`; `LIVE_EXPRESSIONS` exports that list. `PARAMS` exports the parameter IDs, ranges and defaults. Overlay names come from the avatar's optional `built/overlays/overlays.json`; unknown names are ignored. Voice methods animate the avatar; your app handles audio playback.

`loadMeshAvatar` releases archives it opens on `destroy()` or load failure; when passed an existing `AvatarPackage` from `openAvatar`, the caller owns it and must call `release()` after its last user is destroyed.

For custom loading or tooling, the package also exports `createMeshAvatar`, `openAvatar`, `packAvatar`, `unpackAvatar`, `validateAvatarFiles`, `parseManifest`, `parseRig`, `validateRig` and lighting settings. See the [avatar format reference](https://github.com/shinshin86/mesh-avatar-studio/blob/main/docs/format.md) for archive contents, validation and compatibility rules.

## Show part of the image

By default the source image is laid out on the canvas with `fit`, `padTop` and `padSide`. To show a chosen part instead, pass a viewport: `scale` is canvas CSS pixels per source-image pixel, and `x`, `y` is the source-image point at the canvas's top-left corner. The device pixel ratio is applied for you.

```js
// Show the source image from (300, 100) at half size.
const avatar = await loadMeshAvatar(canvas, '/avatars/character.mavatar', {
  viewport: { scale: 0.5, x: 300, y: 100 },
});

// Change it later, for example when the page layout changes; null restores the configured fit and padding.
avatar.setViewport({ scale: 1, x: 400, y: 150 });
avatar.setViewport(null);
```

A new viewport is used from the next frame. `scale` must be a positive finite number and `x`, `y` finite numbers; other values throw. `createMeshAvatar` accepts the same `viewport` option.

## Mouth movement

### Connect an audio source

```js
import { attachAudioLipSync } from 'mesh-avatar';

const lipSync = attachAudioLipSync(avatar, audioElement);
```

Call the helper from a user action when starting audio. It also accepts a `MediaStream`
or an `AudioNode`. Media elements play normally. Streams and audio nodes are analyzed
without a connection to the speakers unless you set `connectToDestination: true`.
Use `lipSync.setGain(value)` to adjust the level and `lipSync.setDetectVowels(false)`
to use loudness alone. Call `lipSync.disconnect()` before destroying the avatar. If you
own the stream, stop its tracks separately when you're finished with it.

For your own audio pipeline, `createVowelDetector().analyze(samples, sampleRate)`
returns a normalized level, a vowel estimate and its confidence. Feed a confident
`'a' | 'i' | 'u' | 'e' | 'o'` estimate to `avatar.setVoiceVowel(vowel, confidence)` alongside
`setSpeaking` and `setVoiceLevel`. The avatar votes near the onset of each syllable
and holds the selected mouth shape through brief noise. It also follows sustained vowel
changes in connected speech. `avatar.getVoiceVowel()` returns the active audio vowel or
`null` when inactive. Skip frames with no estimate.
Use `avatar.setVoiceVowel(null)` to return to the loudness-only behavior. Detection uses
lightweight local signal processing with no ML model files or external dependencies: it
downsamples to ~8 kHz, checks pitch and harmonics to reject non-speech noise, adapts
gently to speaker pitch, and combines LPC formant resonances with un-emphasized spectral
band energy to estimate `a`/`i`/`u`/`e`/`o`. Analysis runs locally and does not record
audio.

### Mouth movement settings

Three optional settings control audio loudness lip sync and kana previews. `granularity`
changes how readily the mouth separates syllables, `openness` changes the opening amount,
and `closeSpeed` changes how quickly it closes. Each accepts a finite value from 0 to 1;
0.5 preserves the existing behavior.

The Studio's five styles use these values:

| Style | `granularity` | `openness` | `closeSpeed` |
| --- | --- | --- | --- |
| Relaxed | 0 | 0.5 | 0 |
| Standard | 0.5 | 0.5 | 0.5 |
| Snappy | 1 | 0.5 | 1 |
| Subtle | 0.5 | 0 | 0.5 |
| Expressive | 0.5 | 1 | 0.5 |

If your app already supplies a rig and built assets, pass `lipSync` when creating the avatar:

```ts
import { createMeshAvatar, type LipSyncSettings } from 'mesh-avatar';

const lipSync: LipSyncSettings = { granularity: 0, openness: 0.5, closeSpeed: 0 };
const avatar = await createMeshAvatar(canvas, { rig, assets, lipSync });
avatar.setLipSync({ openness: 0.75 }); // Other settings keep their current values.
```

Avatars saved or exported in Studio carry these settings in `avatar.json.lipSync`.
`loadMeshAvatar` applies them automatically; explicit `options.lipSync` fields override the
saved values. `setLipSync` is a partial update and works during playback. The optional
`preset` field records the editor selection only; playback uses the three numbers.

Live expressions can set their resting mouth opening in `avatar.json.expressions` or with the
`expressions` option, for example `{ surprise: { mouthOpen: 0.45 } }` (the built-in value for
surprise is 0.6). `loadMeshAvatar` applies the saved values; explicit option fields override them.
An entry for `neutral` has no effect and is ignored.

Use `avatar.expressions` to list the eight built-ins followed by the avatar's custom entries.
Each entry has an `id`, a `label` and a `custom` flag.

```ts
const avatar = await loadMeshAvatar(canvas, '/avatars/character.mavatar');
const sparkle = avatar.expressions.find(({ id }) => id === 'sparkle');
if (sparkle) avatar.setExpression(sparkle.id);
const current = avatar.getExpression({ includeCustom: true });
```

Define custom entries in `avatar.json.customExpressions`, or pass `customExpressions` to
`createMeshAvatar` or `loadMeshAvatar`. An explicit list passed to `loadMeshAvatar` replaces
the manifest's list. Each entry can include optional eye and closed-mouth sprites, a blink
flag, numeric face parameters and overlay names. Linked overlays are shown alongside the
overlays set by the app. The eight optional extended sprite names work without extra manifest
configuration.


## License

The runtime is MIT licensed; see [LICENSE](./LICENSE). The browser bundle includes [fflate](https://github.com/101arrowz/fflate), with its MIT notice retained in the bundle.

Avatar artwork has its own license. Miko images and other sample artwork are **not included** in this npm package, and the runtime license does not grant rights to that artwork.

When replaying parameters that already include an expression, use
`avatar.setExpression('sad', { parameters: false })` to select drawn eye and mouth
sprites without applying the expression to the numbers again. Omit the option
(or set `parameters: true`) for the usual numeric overlay. Switching this option
keeps expression smoothing running; enabling numeric effects uses the current mix.
