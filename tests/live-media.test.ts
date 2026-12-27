import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { CameraCapture, MicrophoneCapture } from '../src/live/media';

const createWorker = vi.hoisted(() => vi.fn());
vi.mock('../src/live/face-tracker', () => ({ createTrackingWorker: createWorker }));
const empty = { faceLandmarks: [], faceBlendshapes: [], facialTransformationMatrixes: [] };
const media = () => {
  const track = { stop: vi.fn(), addEventListener: vi.fn() };
  return { track, stream: { getTracks: () => [track], getVideoTracks: () => [track], getAudioTracks: () => [track] } as unknown as MediaStream };
};
const video = () => ({ play: vi.fn(async () => undefined), srcObject: null, readyState: 2, currentTime: 0, cancelVideoFrameCallback: vi.fn() }) as unknown as HTMLVideoElement;
const worker = () => ({ postMessage: vi.fn(), terminate: vi.fn(), onmessage: (_event: { data: Record<string, unknown> }) => {}, onerror: () => {} });
beforeEach(() => { createWorker.mockReset(); vi.stubGlobal('MediaStreamTrackProcessor', undefined); });
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

test('stopping while camera permission is pending releases the eventual stream', async () => {
  const { stream, track } = media(); let resolve!: (stream: MediaStream) => void;
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: () => new Promise<MediaStream>(done => { resolve = done; }) } });
  const capture = new CameraCapture(video(), vi.fn(), vi.fn());
  const pending = capture.start(''); capture.stop(); resolve(stream); await pending;
  expect(track.stop).toHaveBeenCalledOnce(); expect(createWorker).not.toHaveBeenCalled();
});
test('stopping during model loading terminates the worker and ignores late results', async () => {
  const { stream, track } = media(), thread = worker(), result = vi.fn();
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn(async () => stream) } });
  createWorker.mockReturnValue(thread);
  const source = video(), capture = new CameraCapture(source, result, vi.fn());
  await capture.start(''); expect(thread.postMessage).toHaveBeenCalledWith({ type: 'init' });
  capture.stop(); thread.onmessage({ data: { type: 'result', result: empty, elapsed: 1 } });
  expect(track.stop).toHaveBeenCalledOnce(); expect(thread.terminate).toHaveBeenCalledOnce(); expect(result).not.toHaveBeenCalled(); expect(source.srcObject).toBeNull();
});
test('track processing continues without animation frames, keeps only the latest busy frame and cancels its reader', async () => {
  const { stream, track } = media(), thread = worker();
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn(async () => stream) } });
  let controller!: ReadableStreamDefaultController<VideoFrame>;
  const cancel = vi.fn(), readable = new ReadableStream<VideoFrame>({ start(value) { controller = value; }, cancel });
  vi.stubGlobal('MediaStreamTrackProcessor', class { readable = readable; });
  createWorker.mockReturnValue(thread);
  const capture = new CameraCapture(video(), vi.fn(), vi.fn()); await capture.start('');
  thread.onmessage({ data: { type: 'ready', delegate: 'CPU' } });
  const first = { close: vi.fn() } as unknown as VideoFrame, dropped = { close: vi.fn() } as unknown as VideoFrame;
  controller.enqueue(first); await vi.waitFor(() => expect(thread.postMessage).toHaveBeenCalledWith({ type: 'frame', frame: first, timestamp: 0 }, [first]));
  controller.enqueue(dropped);
  const latest = { close: vi.fn() } as unknown as VideoFrame;
  controller.enqueue(latest); await vi.waitFor(() => expect(dropped.close).toHaveBeenCalledOnce());
  thread.onmessage({ data: { type: 'consumed' } });
  expect(thread.postMessage).toHaveBeenLastCalledWith({ type: 'frame', frame: latest, timestamp: 0 }, [latest]);
  expect(capture.timing.source).toBe('track-processor');
  capture.stop(); expect(cancel).toHaveBeenCalledOnce(); expect(track.stop).toHaveBeenCalledOnce();
});
test('worker timer backs up stalled video callbacks and releases late bitmaps after stop', async () => {
  const { stream } = media(), thread = worker(), source = video();
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn(async () => stream) } });
  source.requestVideoFrameCallback = vi.fn(() => 7);
  let resolve!: (frame: ImageBitmap) => void;
  vi.stubGlobal('createImageBitmap', vi.fn(() => new Promise<ImageBitmap>(done => { resolve = done; })));
  createWorker.mockReturnValue(thread);
  const capture = new CameraCapture(source, vi.fn(), vi.fn()); await capture.start('');
  thread.onmessage({ data: { type: 'ready', delegate: 'GPU' } });
  thread.onmessage({ data: { type: 'tick' } }); thread.onmessage({ data: { type: 'tick' } });
  expect(createImageBitmap).toHaveBeenCalledOnce();
  capture.stop(); const bitmap = { close: vi.fn() } as unknown as ImageBitmap; resolve(bitmap);
  await vi.waitFor(() => expect(bitmap.close).toHaveBeenCalledOnce());
  expect(source.cancelVideoFrameCallback).toHaveBeenCalledWith(7);
  expect(thread.postMessage).toHaveBeenCalledTimes(1);
});
test('hidden-page warnings depend on actual inference frequency and clear on recovery or stop', async () => {
  const { stream } = media(), thread = worker(), result = vi.fn();
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn(async () => stream) } });
  createWorker.mockReturnValue(thread); const clock = vi.spyOn(performance, 'now').mockReturnValue(0);
  const capture = new CameraCapture(video(), result, vi.fn()); await capture.start('');
  thread.onmessage({ data: { type: 'ready', delegate: 'CPU' } });
  expect(capture.backgroundStatus(true, 1000)).toBeNull();
  expect(capture.backgroundStatus(true, 2100)).toBe('backgroundStopped');
  clock.mockReturnValue(2200); thread.onmessage({ data: { type: 'result', result: empty, elapsed: 2 } });
  expect(capture.backgroundStatus(true, 2200)).toBe('backgroundSlow');
  expect(capture.backgroundStatus(false, 2200)).toBeNull();
  for (let now = 2233; now <= 4200; now += 33) { clock.mockReturnValue(now); thread.onmessage({ data: { type: 'result', result: empty, elapsed: 2 } }); }
  expect(capture.backgroundStatus(true, 4200)).toBeNull();
  capture.stop(); expect(capture.backgroundStatus(true, 9000)).toBeNull();
});
test('permission denial produces a distinct camera status without starting a worker', async () => {
  const state = vi.fn();
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn(async () => { throw new DOMException('', 'NotAllowedError'); }) } });
  await new CameraCapture(video(), vi.fn(), state).start('');
  expect(state).toHaveBeenLastCalledWith('cameraBlocked'); expect(createWorker).not.toHaveBeenCalled();
});
test('microphone permission cancellation releases tracks and permission denial is reported', async () => {
  const { stream, track } = media(); let resolve!: (stream: MediaStream) => void;
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: () => new Promise<MediaStream>(done => { resolve = done; }) } });
  const state = vi.fn(), mic = new MicrophoneCapture(state);
  const pending = mic.start(''); mic.stop(); resolve(stream); await pending;
  expect(track.stop).toHaveBeenCalledOnce(); expect(mic.sample(1, 0)).toEqual({ level: 0, speaking: false, vowel: null, confidence: 0 });
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn(async () => { throw new DOMException('', 'NotAllowedError'); }) } });
  await mic.start(''); expect(state).toHaveBeenLastCalledWith('micBlocked');
});
test('microphone speech starts on voice, holds through short gaps and releases during silence', async () => {
  const { stream } = media();
  let amplitude = 0.01;
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: async () => stream } });
  vi.stubGlobal('AudioContext', class {
    async resume() {}
    async close() {}
    createAnalyser() { return { getFloatTimeDomainData: (samples: Float32Array) => samples.fill(amplitude) }; }
    createMediaStreamSource() { return { connect() {} }; }
  });
  const mic = new MicrophoneCapture(vi.fn());
  await mic.start('');
  expect(mic.sample(1, 0).speaking).toBe(false);
  amplitude = 0.1;
  expect(mic.sample(1, 100).speaking).toBe(true);
  amplitude = 0.02;
  expect(mic.sample(1, 250).speaking).toBe(true);
  amplitude = 0;
  expect(mic.sample(1, 350)).toEqual({ level: 0, speaking: true, vowel: null, confidence: 0 });
  expect(mic.sample(1, 450)).toEqual({ level: 0, speaking: false, vowel: null, confidence: 0 });
  amplitude = 0.1;
  expect(mic.sample(1, 500).speaking).toBe(true);
  mic.stop(); await mic.start('');
  amplitude = 0;
  expect(mic.sample(1, 510).speaking).toBe(false);
  mic.stop();
});

test.each(['gpu', 'missing', 'load', 'accuracy', 'slow', 'runtime'])('GNM %s keeps the stream and resumes MediaPipe once', async reason => {
  const { stream, track } = media(), gnm = worker(), mp = worker(), changed = vi.fn(), result = vi.fn(), state = vi.fn();
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: async () => stream } });
  createWorker.mockReturnValueOnce(gnm).mockReturnValueOnce(mp);
  const source = video(), capture = new CameraCapture(source, result, state, '/mp', changed);
  capture.setEngine('gnm'); capture.setBodyTracking(true);
  await capture.start('');
  expect(createWorker).toHaveBeenCalledWith('/gnm/gnm-worker.js');
  capture.setBodyTracking(true);
  expect(gnm.postMessage.mock.calls).toEqual([[{ type: 'init' }]]);
  gnm.onmessage({ data: { type: 'error', reason } });
  gnm.onmessage({ data: { type: 'error', reason } });
  gnm.onmessage({ data: { type: 'result', result: empty, elapsed: 1 } });
  expect(result).not.toHaveBeenCalled();
  expect(changed.mock.calls).toEqual([['gnm', null], ['mediapipe', reason]]);
  expect(gnm.terminate).toHaveBeenCalledOnce();
  expect(createWorker).toHaveBeenLastCalledWith('/mp');
  expect(mp.postMessage.mock.calls).toEqual([[{ type: 'init', bodyTracking: true }]]);
  expect(source.srcObject).toBe(stream); expect(track.stop).not.toHaveBeenCalled();
  mp.onerror();
  expect(state).toHaveBeenLastCalledWith('modelError');
  expect(createWorker).toHaveBeenCalledTimes(2); expect(track.stop).toHaveBeenCalledOnce();
});

test('switch during permission and running, release stale bitmap and ignore late worker events', async () => {
  const { stream, track } = media(), mp = worker(), gnm = worker(), changed = vi.fn();
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: async () => stream } });
  const bitmap = { close: vi.fn() };
  vi.stubGlobal('createImageBitmap', async () => bitmap);
  createWorker.mockReturnValueOnce(gnm).mockReturnValueOnce(mp);
  const capture = new CameraCapture(video(), vi.fn(), vi.fn(), undefined, changed);
  const pending = capture.start(''); capture.setEngine('gnm'); await pending;
  gnm.onmessage({ data: { type: 'ready', delegate: 'GPU' } });
  gnm.onmessage({ data: { type: 'tick' } });
  capture.setEngine('mediapipe'); await Promise.resolve();
  expect(bitmap.close).toHaveBeenCalledOnce();
  expect(track.stop).not.toHaveBeenCalled();
  expect(mp.postMessage.mock.calls).toEqual([[{ type: 'init' }]]);
  capture.stop(); gnm.onerror(); mp.onerror();
  expect(changed.mock.calls).toEqual([['gnm', null], ['mediapipe', null]]);
  expect(track.stop).toHaveBeenCalledOnce();
});

test('GNM timeout uses the loading fallback and a missing worker identifies a model-free build', async () => {
  vi.useFakeTimers();
  try {
    const { stream } = media(), changed = vi.fn(), thread = worker();
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: async () => stream } });
    vi.stubGlobal('fetch', async () => ({ status: 404 }));
    createWorker.mockImplementation(worker).mockReturnValueOnce(thread);
    const capture = new CameraCapture(video(), vi.fn(), vi.fn(), undefined, changed);
    capture.setEngine('gnm'); await capture.start(''); thread.onerror();
    await Promise.resolve();
    expect(changed).toHaveBeenLastCalledWith('mediapipe', 'missing');
    capture.setEngine('gnm'); vi.runOnlyPendingTimers();
    expect(changed).toHaveBeenLastCalledWith('mediapipe', 'load');
    capture.stop();
  } finally { vi.useRealTimers(); }
});

test('GNM worker error after ready is a runtime failure without probing the model', async () => {
  const { stream, track } = media(), gnm = worker(), mp = worker(), changed = vi.fn(), request = vi.fn();
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: async () => stream } });
  vi.stubGlobal('fetch', request);
  createWorker.mockReturnValueOnce(gnm).mockReturnValueOnce(mp);
  const capture = new CameraCapture(video(), vi.fn(), vi.fn(), undefined, changed);
  capture.setEngine('gnm'); await capture.start('');
  gnm.onmessage({ data: { type: 'ready', delegate: 'GPU' } });
  gnm.onerror();
  expect(changed).toHaveBeenLastCalledWith('mediapipe', 'runtime');
  expect(request).not.toHaveBeenCalled();
  expect(mp.postMessage).toHaveBeenCalledWith({ type: 'init' });
  expect(track.stop).not.toHaveBeenCalled();
  capture.stop();
});
