// Scale and offset of the source image on the canvas. Without a viewport this is the
// fit / padTop / padSide layout; a viewport shows a chosen part of the source image.

/**
 * @typedef {{ scale: number, x: number, y: number }} Viewport
 * `scale`: canvas CSS px per source-image px. `x`, `y`: the source-image point at the canvas's top-left corner.
 */

/** @param {unknown} value @returns {Viewport | null} */
export function parseViewport(value) {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'object') throw new Error('viewport must be an object with scale, x and y, or null');
  const { scale, x, y } = /** @type {Record<string, unknown>} */ (value);
  if (typeof scale !== 'number' || !Number.isFinite(scale) || scale <= 0) throw new Error('viewport.scale must be a positive finite number');
  if (typeof x !== 'number' || !Number.isFinite(x) || typeof y !== 'number' || !Number.isFinite(y)) throw new Error('viewport.x and viewport.y must be finite numbers');
  return { scale, x, y };
}

/**
 * @param {number} w canvas width in canvas px
 * @param {number} h canvas height in canvas px
 * @param {number} cssWidth canvas width in CSS px (clientWidth)
 * @param {{ w: number, h: number }} img source image size
 * @param {{ top: number, side: number }} pad
 * @param {'contain' | 'cover' | undefined} fit
 * @param {Viewport | null} viewport
 * @returns {{ s: number, ox: number, oy: number }} canvas px per image px, and the canvas px of image (0, 0)
 */
export function viewTransform(w, h, cssWidth, img, pad, fit, viewport) {
  if (viewport) {
    // Canvas px per CSS px as actually used for this canvas (device pixel ratio after rounding).
    const k = cssWidth > 0 ? w / cssWidth : 1;
    const s = viewport.scale * k;
    return { s, ox: -viewport.x * s, oy: -viewport.y * s };
  }
  // Contain anchors the cut-off body to the bottom; cover crops around the image center.
  const s = (fit === 'cover' ? Math.max : Math.min)(w / (img.w * (1 + 2 * pad.side)), h / (img.h * (1 + pad.top)));
  const ox = (w - img.w * s) / 2, oy = (h - img.h * s) / (fit === 'cover' ? 2 : 1);
  return { s, ox, oy };
}
