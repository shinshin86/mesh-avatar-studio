---
"mesh-avatar": minor
---

Add an optional `viewport: { scale, x, y }` to `createMeshAvatar` and `loadMeshAvatar`, and `avatar.setViewport(viewport | null)`. A viewport shows a chosen part of the source image: `scale` is canvas CSS pixels per source-image pixel and `(x, y)` is the source-image point at the canvas's top-left corner. Without a viewport, the `fit`, `padTop` and `padSide` layout is unchanged.
