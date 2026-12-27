import { existsSync, readFileSync } from 'node:fs';
import { expect, test, vi, afterEach } from 'vitest';
import { patchModel } from '../src/live/gnm-patch';
import { FrameBudget, GnmFailure, session } from '../src/live/gnm-session';
import { GnmTracker } from '../src/live/gnm-tracker';

const model = 'vendor/gnm/model.tflite';
test.skipIf(!existsSync(model))('patches just the expected pair on a copy', () => {
  const bytes = readFileSync(model),
    original = Uint8Array.from(bytes);
  const patched = patchModel(bytes);
  expect(patched.patched).toBe(2);
  expect(bytes.equals(original)).toBe(true);
  expect(() => patchModel(patched.bytes)).toThrow();
});
test('rejects unexpected model layout', () => expect(() => patchModel(new Uint8Array(64))).toThrow());
test('ten warm-up frames followed by a rolling thirty-frame window', () => {
  const budget = new FrameBudget();
  for (let i = 0; i < 10; i++) expect(budget.slow(500)).toBe(false);
  for (let i = 0; i < 30; i++) expect(budget.slow(65)).toBe(false);
  expect(budget.slow(116)).toBe(true);
});
test('an exact 15 fps stays on GNM', () => {
  const budget = new FrameBudget();
  for (let i = 0; i < 40; i++) expect(budget.slow(1000 / 15)).toBe(false);
});
test.each(['gpu', 'missing', 'load'] as const)('reports initialization error %s', async (reason) => {
  const send = vi.fn();
  await session(async () => {
    throw reason === 'load' ? new Error() : new GnmFailure(reason);
  }, send)({ type: 'init' });
  expect(send).toHaveBeenCalledWith({ type: 'error', reason });
});
test('rejects divergent GPU outputs', async () => {
  const send = vi.fn();
  await session(
    async () => async () => ({ points: new Float32Array(1458), variances: new Float32Array(729) }),
    send
  )({ type: 'init' });
  expect(send).toHaveBeenCalledWith({ type: 'error', reason: 'accuracy' });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
test('serialize frames, close and acknowledge even after an inference exception', async () => {
  vi.useFakeTimers();
  vi.stubGlobal(
    'OffscreenCanvas',
    class {
      getContext() {
        return {};
      }
    }
  );
  const send = vi.fn(),
    points = new Float32Array(1458);
  for (const [i, x, y] of [
    [5, 251.6, 205.4],
    [8, 255.9, 274.5],
    [86, 300.4, 222.2],
    [96, 237.3, 368.2],
    [175, 301.8, 207.5],
    [311, 243.6, 302.0],
    [469, 148.4, 216.0],
    [546, 179.9, 208.9],
  ])
    points.set([x, y], 2 * i);
  const handle = session(async () => async () => ({ points, variances: new Float32Array(729) }), send);
  const track = vi.spyOn(GnmTracker.prototype, 'track').mockResolvedValueOnce(null).mockRejectedValueOnce(new Error());
  const frame = { close: vi.fn() } as unknown as ImageBitmap;
  await handle({ type: 'init' });
  await Promise.all([0, 5, 35, 70].map((timestamp) => handle({ type: 'frame', timestamp, frame })));
  expect(track).toHaveBeenCalledTimes(2);
  expect(send).toHaveBeenCalledWith(
    expect.objectContaining({ type: 'result', result: expect.objectContaining({ faceLandmarks: [] }) })
  );
  expect(send).toHaveBeenCalledWith({ type: 'error', reason: 'runtime' });
  expect(frame.close).toHaveBeenCalledTimes(4);
  expect(send.mock.calls.filter(([v]) => v.type === 'consumed')).toHaveLength(4);
});

test('a lost face triggers at most one search per 150 ms', async () => {
  const clock = vi.spyOn(performance, 'now').mockReturnValue(0);
  vi.stubGlobal('OffscreenCanvas', class {
    getContext() {
      return { setTransform() {}, fillRect() {}, drawImage() {}, getImageData: () => ({ data: new Uint8Array(4) }) };
    }
  });
  const infer = vi.fn(async () => ({ points: new Float32Array(1458), variances: new Float32Array(729) }));
  const tracker = new GnmTracker(infer);
  const frame = { width: 640, height: 480 } as ImageBitmap;
  expect(await tracker.track(frame)).toBeNull();
  clock.mockReturnValue(149);
  expect(await tracker.track(frame)).toBeNull();
  expect(infer).toHaveBeenCalledOnce();
  clock.mockReturnValue(150);
  expect(await tracker.track(frame)).toBeNull();
  expect(infer).toHaveBeenCalledTimes(2);
});
