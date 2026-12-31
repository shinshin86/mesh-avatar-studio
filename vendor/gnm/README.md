# Google GNM face tracking (experimental)

- Asset: `model.tflite`, GLR v4 Head Small, [model card](https://huggingface.co/google/glr-v4).
- Source: https://huggingface.co/google/glr-v4/resolve/e7139c988ea7c1c6f0fc481fc0a5d7198f0f217a/v4_0/tflite/glr_head_small/model.tflite
- SHA-256: `3bc19356b095dd4973e9781c771eb0838787f7dc5c3e1544b56c7670d01cb174`
- Downloaded: 2026-12-25. Run `npm run fetch:gnm` from the repository root to obtain and verify a local copy.
- Copyright: Google LLC. Apache License, Version 2.0. See [LICENSE](LICENSE) from
  [google/GNM](https://github.com/google/GNM). Distributed without warranties or conditions of any kind.

The model card excludes biometric identification, surveillance and medical diagnosis.
This integration uses the model for avatar animation. It estimates horizontal gaze only.
Vertical gaze, cheek squint, mouth closure, funnel and stretch have no separate signals.
Body tracking is available with MediaPipe only.

## Files served on demand

| File | Bytes |
| --- | ---: |
| model.tflite | 33,359,088 |
| litert_wasm_internal.wasm | 11,131,135 |
| litert_wasm_internal.js | 278,825 |

Vite also bundles LiteRT.js with the classic worker and copies both licenses and this notice.
The browser reads these files from the same site. Inference requires hardware WebGPU.
Because the LiteRT.js compatibility WASM binary is omitted, browsers without WebAssembly
relaxed SIMD fail to load GNM and switch back to MediaPipe.

## Implementation and notices

The distributed model and WASM files are unmodified. At load time the worker adjusts
only shapes and axis order on an in-memory copy of the model. The weights stay unchanged.
This avoids two WebGPU matrix multiplication errors. A constant 2-D right operand can
cause the delegate to ignore the left transpose flag
([LiteRT issue 12978](https://github.com/google-ai-edge/LiteRT/issues/12978)).
Even with a 3-D right operand, a left operand with batch size 10 can give incorrect
results. The worker expresses both products with batch size one.

Cropping, iterative detection and tracking were rewritten in TypeScript based on
`region_of_interest.py`, `iterative_detector.py` and `landmark_tracker.py` in google/GNM.
Reference coordinates come from the MediaPipe Authors'
[canonical_face_model.obj](https://github.com/google-ai-edge/mediapipe/blob/master/mediapipe/modules/face_geometry/data/canonical_face_model.obj)
(Apache-2.0).

The runtime pins `@litertjs/core` to **2.6.0**. The npm package includes neither a LICENSE
file nor a list of third-party notices. [LICENSE-LiteRT](LICENSE-LiteRT) comes from
[LiteRT on GitHub](https://github.com/google-ai-edge/LiteRT/blob/main/LICENSE)
(Apache-2.0). [THIRD_PARTY_NOTICES-LiteRT.txt](THIRD_PARTY_NOTICES-LiteRT.txt) lists the
third-party components identified in the WASM binary, with their licenses. We compiled it
ourselves, so it may be incomplete. Rebuild the list when upgrading.
Before upgrading, compare GPU landmarks with CPU output again, check the startup diagnostic
coordinates, and inspect the scripts and network requests for telemetry or external assets.
