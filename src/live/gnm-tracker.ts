import { gnmFace } from './gnm-face';
// Crop and recovery adapted from google/GNM (Apache-2.0).
export const SIZE = 448,
  N = 729;
const LOST_SIGMA = 30;
const now = () => performance.now();

// Square the box using its longer side, then expand by 20% for tracking (Rectangle.set_aspect_ratio → expand).
export function roiFromBox({ x, y, w, h }: Box, expansion: number) {
  const s = Math.max(w, h) * (1 + expansion);
  return { x: x + w / 2 - s / 2, y: y + h / 2 - s / 2, s };
}
export function boxOf(p: Float32Array) {
  let a = Infinity,
    b = Infinity,
    c = -Infinity,
    d = -Infinity;
  for (let i = 0; i < p.length; i += 2) {
    const x = p[i],
      y = p[i + 1];
    if (x < a) a = x;
    if (x > c) c = x;
    if (y < b) b = y;
    if (y > d) d = y;
  }
  return { x: a, y: b, w: c - a, h: d - b };
}
const iou = (a: Box, b: Box) => {
  const i =
    Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) *
    Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  return i / (a.w * a.h + b.w * b.h - i);
};
const median = (a: number[]) => {
  const s = Float32Array.from(a).sort();
  return s[s.length >> 1];
};

type Frame = VideoFrame | ImageBitmap;
type Box = { x: number; y: number; w: number; h: number };
type Roi = ReturnType<typeof roiFromBox>;
export type Infer = (rgb: Uint8Array) => Promise<{ points: Float32Array; variances: Float32Array }>;

export class GnmTracker {
  private roi: Roi | null = null;
  private history: number[] = [];
  private ctx = new OffscreenCanvas(SIZE, SIZE).getContext('2d', { willReadFrequently: true, alpha: false })!;
  private rgb = new Uint8Array(SIZE * SIZE * 3);
  private expansion = 0.2;
  private lastSearch = -Infinity;
  private gaze = [0, 0];
  constructor(private infer: Infer) {}
  private reset() {
    this.roi = null;
    this.history = [];
    this.gaze = [0, 0];
  }
  // Crop the ROI from the source frame region, padding outside pixels with black (padding_mode: constant).
  private crop(source: Frame, region: Box, roi: Roi) {
    const { ctx } = this,
      k = SIZE / roi.s;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, SIZE, SIZE);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = k < 0.5 ? 'high' : 'low';
    // Shift half a pixel because OpenCV uses integer pixel centers and canvas uses integer edges.
    const o = 0.5 - 0.5 * k;
    ctx.setTransform(k, 0, 0, k, -roi.x * k + o, -roi.y * k + o);
    ctx.drawImage(source, region.x, region.y, region.w, region.h, 0, 0, region.w, region.h);
    const d = ctx.getImageData(0, 0, SIZE, SIZE).data,
      rgb = this.rgb;
    for (let i = 0, j = 0; i < d.length; i += 4) {
      rgb[j++] = d[i];
      rgb[j++] = d[i + 1];
      rgb[j++] = d[i + 2];
    }
    return rgb;
  }
  private async pass(source: Frame, region: Box, roi: Roi) {
    const rgb = this.crop(source, region, roi);
    const { points, variances } = await this.infer(rgb);
    const k = roi.s / SIZE,
      image = new Float32Array(points.length),
      sigma = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      image[2 * i] = points[2 * i] * k + roi.x;
      image[2 * i + 1] = points[2 * i + 1] * k + roi.y;
      sigma[i] = Math.sqrt(Math.max(0, variances[i])) / SIZE;
    }
    return { image, sigma };
  }
  // After loss, start from the full frame and refine the crop up to three times (IterativeDetector).
  private async detect(source: Frame, region: Box) {
    let roi = roiFromBox({ x: 0, y: 0, w: region.w, h: region.h }, 0),
      prev = null,
      passes = 0;
    for (; passes < 3; ) {
      const r = await this.pass(source, region, roi);
      passes++;
      if (!r.image.every(Number.isFinite)) return null;
      const box = boxOf(r.image);
      if (box.w < 1 || box.h < 1 || box.x > region.w || box.y > region.h || box.x + box.w < 0 || box.y + box.h < 0)
        return null;
      roi = roiFromBox(box, this.expansion);
      if (prev && iou(prev, box) >= 0.95) break;
      prev = box;
    }
    return roi;
  }
  async track(source: Frame) {
    const w = 'displayWidth' in source ? source.displayWidth : source.width;
    const h = 'displayHeight' in source ? source.displayHeight : source.height;
    const region = { x: 0, y: 0, w, h };
    const acquired = !this.roi;
    if (!this.roi) {
      if (now() - this.lastSearch < 150) return null;
      this.lastSearch = now();
      this.roi = await this.detect(source, region);
      if (!this.roi) return null;
    }
    const r = await this.pass(source, region, this.roi);
    const inside = [];
    for (let i = 0; i < N; i++) {
      const x = r.image[2 * i],
        y = r.image[2 * i + 1];
      if (x >= 0 && y >= 0 && x <= region.w && y <= region.h) inside.push(r.sigma[i]);
    }
    const spread = inside.length ? median(inside) : Infinity;
    const past = this.history.length ? median(this.history) : Infinity;
    // A doubling of median sigma indicates tracking loss (percentile_change_threshold=100).
    // The extra 30 px cap lies between typical faces (~2 px) and blank images (over 120 px).
    if (
      !Number.isFinite(spread) ||
      spread * SIZE > LOST_SIGMA ||
      !r.image.every(Number.isFinite) ||
      spread >= past * 2
    ) {
      this.reset();
      return null;
    }
    this.history.push(spread);
    if (this.history.length > 60) this.history.shift();
    this.roi = roiFromBox(boxOf(r.image), this.expansion);

    const result = gnmFace(r.image, w, h, this.gaze);
    if (!result) {
      this.reset();
      return null;
    }
    const categories = result.faceBlendshapes[0].categories;
    this.gaze = ['eyeLookOutLeft', 'eyeLookInRight'].map(
      (name) => categories.find((c) => c.categoryName === name)!.score
    );
    return { result, acquired };
  }
}
