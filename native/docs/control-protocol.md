# Native avatar control

Build from the repository root with `cargo build --release --manifest-path native/Cargo.toml`.
Commands below use binaries in `native/target/release`. The Rust entry point is
`Avatar::apply_command(&ControlCommand)`. Each request is a UTF-8 JSON object.
A batch runs in order and stops on the first error. Earlier changes remain in effect.

## Commands

Brackets in the field column denote optional keys. Numbers must be finite.

| op | Fields and effects |
| --- | --- |
| setExpression | name (neutral, smile, shy, surprise, halfLidded, angry, sad, wink or a custom ID), [parameters] defaults true. False keeps drawings and accessories only. |
| setEmotion | tag (neutral, normal, happy, sad, angry, surprised, relaxed), [playMotion] defaults true |
| playMotion | id from Avatar::motions(), e.g. nod |
| setOverlays | names string array replaces manual accessories. Expression accessories are added independently. |
| setParameters | values object replaces all tracking overrides, [weight] 0–1 defaults 1 |
| clearParameters | Remove tracking overrides |
| setVoice | [speaking] boolean, [level] 0–1, [vowel] a/i/u/e/o or null to clear hints, [confidence] 0–1 with a vowel, default 1. Send repeated observations during speech. Omitted fields preserve state. |
| speakKana | text, [speed] 4–12 morae/s, [loop] defaults false. No audio synthesis. |
| holdMouth | vowel a/i/u/e/o/n |
| stopLipSync | Stop kana, held mouth and voice input |
| setAutoIdle, setAutoMotion | enabled boolean |
| setSwayGain, setTalkGain | gain 0–10 |
| setLipSync | settings object with optional granularity, openness, closeSpeed (0–1), preset (calm, default, lively, subtle, big, custom) |
| setClothTuning | [name] omitted for all garments, tuning object. Positive responseGain, tierGain, highModeDamping, swing, stiffness, damping, max. follow 0–1, wind ≥0, cohesion integer 0–8. |
| batch | commands array of common commands |

Parameter IDs and ranges follow [PARAMS](../crates/mesh-avatar-core/src/engine/rig.rs).
eyeSmileL also accepts 0–1. For example, apply both commands together with

```json
{"op":"batch","commands":[{"op":"setExpression","name":"wink"},{"op":"setParameters","values":{"angleX":12},"weight":0.6}]}
```

## Timeline and video

[Example timeline](../examples/video/timeline_demo.json) uses version 1.
Optional fields include positive fps (default 30), duration in seconds, seed (u32),
autoIdle, autoMotion, audio (path relative to the JSON file), events and tweens.
CLI --seed, --fps, --frames and --audio override the corresponding file settings.
Use Timeline::parse and TimelinePlayer::new in Rust. Supply the seed to SeededRandom
when creating the avatar and call step before tick(0) and each tick(1/60).
Audio is applied first. Each event adds a nonnegative at time in seconds to a command.
Events run on the first simulation tick at or after that time in stable time order.
Command errors surface when the event runs.

Tweens run after events. Each has at, positive duration, to (parameter object),
optional from (defaults to previous pose), weight (default 1), and easing
(linear by default, easeIn and easeOut quadratic, easeInOut smoothstep).
Later active tweens win overlapping keys. End values persist until replaced or cleared.

```sh
python3 native/examples/video/generate_video.py --out /tmp/avatar-demo
native/target/release/mesh-avatar-render samples/miko-qipao --audio voice.wav --timeline native/examples/video/timeline_demo.json --background '#334455' -o out.mp4
native/target/release/mesh-avatar-render samples/miko-qipao --audio voice.wav --raw -o - | ffmpeg -f rawvideo -pix_fmt rgba -s 512x640 -r 30 -i - -c:v libx264 out.mp4
```

Use --format png|raw|webm|mov|mp4 or a video filename extension.
PNG captures one pose. --raw writes straight RGBA8 in row order. Video length
defaults to timeline duration, then audio length rounded up to whole frames,
then one frame. --overlays accepts comma-separated names. --audio-gain 0–10
(default 1) affects lip sync only. --no-vowel-detect selects loudness only.
Local WAV input supports interleaved PCM 8/16/24/32 or float32 mixed to mono.
Below 8 kHz only loudness is used. Other audio formats require FFmpeg on PATH.
Audio is decoded in memory. Video output always requires FFmpeg and replaces the
destination. WebM uses VP9 alpha and Opus, MOV ProRes 4444 and PCM, MP4 H.264 and
AAC (use even dimensions). Background defaults to transparent except MP4
(black). Use --background '#RRGGBB' for a solid color. Alpha playback depends on the decoder.

## Headless Linux

Install mesa-vulkan-drivers on Ubuntu. The renderer and C ABI try a hardware
adapter first and retry with a fallback adapter if unavailable. To test software
rendering as in Linux CI, run

```sh
MESH_AVATAR_FORCE_FALLBACK=1 native/target/release/mesh-avatar-render samples/miko-qipao -o /tmp/avatar.png
```

This fails if the platform has no compatible fallback adapter.

## Continuous output

```sh
native/target/release/mesh-avatar-render samples/miko-qipao --stream --fps 30 --size 512x640 -o - > /tmp/live.rgba
```

Send one JSON object per line on stdin (--control-stdin is implicit). The render
loop drains a bounded queue between frames, including at most 128 lines per frame.
Use any common command, `{"op":"ping"}` for a pong on stderr, or
`{"op":"quit"}` for clean encoder shutdown. Errors also go to stderr.
Keep reading the output to prevent pipe backpressure. EOF on stdin leaves the
renderer running. Set --frames to bound the run. --pace realtime (default)
paces against elapsed time. --pace asap removes the delay. Live input has no
guaranteed frame number. Use a timeline for deterministic timing.

The default stream is headerless RGBA8 (width × height × 4 bytes per frame).
A video extension or --format webm|mov|mp4 launches FFmpeg instead. For a Python
reader see [realtime_demo.py](../examples/stream/realtime_demo.py).

## Desktop IPC

The desktop has no listener unless enabled. The optional avatar path can appear
before or after the flags. Use only trusted clients because commands can access
local files. Requests are limited to 1 MiB. Successful replies have `"ok":true`.
Failures include `"ok":false` and an error string. The UI thread applies commands.
The transport waits up to 10 seconds for its reply. A timeout does not cancel work.

- --control-stdin reads NDJSON and writes one JSON reply per line on stdout.
- --control-socket PATH binds a Unix stream socket with mode 0600. Use a private
  parent directory. Existing paths are refused. Normal exit removes the socket.
- --control-http 127.0.0.1:PORT or [::1]:PORT accepts HTTP/1.1 on loopback only.
  All routes require Authorization: Bearer TOKEN. Use --control-token TOKEN or
  read the random token printed on stderr. No CORS headers are emitted.
  GET /health checks the listener. GET /state queries getState. POST /command
  accepts one JSON body with Content-Length. The server closes each connection.
  Responses use 200 for success, 400 for invalid commands, 401 for missing or
  incorrect authorization and 404 for unknown routes.

Desktop accepts all common commands and the following additional top-level ops.

| op | Fields and effects |
| --- | --- |
| getState | Returns name, path, motions (IDs), expressions (id, label, custom), overlays (available names), expression, visible, clickThrough, zoom, position, audioPlaying, mouthOpen and vowel. |
| loadAvatar | path to a local archive or built folder. Acknowledges queuing. Check path with getState after loading. A failed load leaves the current avatar in place. |
| setWindow | Optional visible and clickThrough booleans, positive zoom (bounded by display limits), position [x,y] in physical pixels. Geometry updates during the next window service. |
| speakAudio | Local path and optional gain 0–10 (default 1). Replaces playback on the default macOS output device. Gain controls volume and analysis. File playback takes priority over microphone input. |
| stopAudio | Stops playback and clears lip sync. |
| quit | Exit normally, saving window settings. |

See [desktop examples](../examples/desktop/README.md) for Python and curl.
