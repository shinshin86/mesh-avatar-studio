import type { GnmReason, TrackingWorkerMessage } from './face-tracker';
import { GnmTracker, type Infer } from './gnm-tracker';

function diagnostic() {
  const N = 448,
    rgb = new Uint8Array(N * N * 3),
    e = (x: number, y: number, cx: number, cy: number, rx: number, ry: number) =>
      ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 < 1;
  for (let y = 0, j = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      let c = [70, 90, 110];
      if (e(x, y, 224, 224, 130, 175)) c = [205, 165, 140];
      if (e(x, y, 172, 190, 26, 12) || e(x, y, 276, 190, 26, 12)) c = [240, 240, 240];
      if (e(x, y, 172, 190, 10, 11) || e(x, y, 276, 190, 10, 11)) c = [40, 30, 25];
      if (e(x, y, 224, 245, 14, 24)) c = [180, 135, 115];
      if (e(x, y, 224, 310, 48, 12)) c = [150, 70, 70];
      rgb[j++] = c[0];
      rgb[j++] = c[1];
      rgb[j++] = c[2];
    }

  return rgb;
}
// CPU reference in crop pixels. Checking the actual output catches both
// driver-specific errors and upstream changes that invalidate the workaround.
const reference = [
  [5, 251.6, 205.4],
  [8, 255.9, 274.5],
  [86, 300.4, 222.2],
  [96, 237.3, 368.2],
  [175, 301.8, 207.5],
  [311, 243.6, 302.0],
  [469, 148.4, 216.0],
  [546, 179.9, 208.9],
];
export class GnmFailure extends Error {
  constructor(readonly reason: GnmReason) {
    super(reason);
  }
}
export class FrameBudget {
  private warmup = 10;
  private times: number[] = [];
  slow(ms: number) {
    if (this.warmup > 0) {
      this.warmup--;
      return false;
    }
    // Sum deviations to avoid rounding an exact 15 fps up to a slow window.
    this.times.push(ms - 1000 / 15);
    if (this.times.length > 30) this.times.shift();
    return this.times.length === 30 && this.times.reduce((a, b) => a + b, 0) > 0;
  }
}
type Input = { type: 'init' } | { type: 'frame'; timestamp: number; frame: VideoFrame | ImageBitmap };
type Load = (lost: () => void) => Promise<Infer>;
export function session(load: Load, send: (message: TrackingWorkerMessage) => void) {
  let tracker: GnmTracker | undefined,
    last = -Infinity,
    failed = false;
  const budget = new FrameBudget();
  function fail(reason: GnmReason) {
    if (!failed) send({ type: 'error', reason });
    failed = true;
  }
  async function handle(data: Input) {
    if (data.type === 'init') {
      try {
        const infer = await load(() => fail('runtime'));
        const { points } = await infer(diagnostic());
        if (!reference.every(([i, x, y]) => Math.hypot(points[2 * i] - x, points[2 * i + 1] - y) <= 4))
          return fail('accuracy');
        if (failed) return;
        tracker = new GnmTracker(infer);
        send({ type: 'ready', delegate: 'GPU' });
        setInterval(() => send({ type: 'tick' }), 1000 / 30);
      } catch (error) {
        fail(error instanceof GnmFailure ? error.reason : 'load');
      }
      return;
    }
    try {
      if (failed || !tracker || data.timestamp - last < 1000 / 30 - 2) return;
      last = data.timestamp;
      const start = performance.now(),
        face = await tracker.track(data.frame),
        elapsed = performance.now() - start;
      if (failed) return;
      send({
        type: 'result',
        elapsed,
        result: face?.result ?? { faceLandmarks: [], faceBlendshapes: [], facialTransformationMatrixes: [] },
      });
      if (face && !face.acquired && budget.slow(elapsed)) fail('slow');
    } catch {
      fail('runtime');
    } finally {
      data.frame.close();
      send({ type: 'consumed' });
    }
  }
  let queue = Promise.resolve();
  return (data: Input) => (queue = queue.then(() => handle(data)));
}
