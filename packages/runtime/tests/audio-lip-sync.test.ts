import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { attachAudioLipSync } from '../src/engine/audio-lip-sync';
import { formantSignal } from './vowel-signals';

class NodeStub {
  readonly outputs = new Set<NodeStub>();
  constructor(readonly context: ContextStub) {}
  connect = vi.fn((node: NodeStub) => { this.outputs.add(node); });
  disconnect = vi.fn((node?: NodeStub) => { if (node) this.outputs.delete(node); else this.outputs.clear(); });
}
const voiced = formantSignal('i', 125);
class AnalyserStub extends NodeStub {
  fftSize = 0;
  signal = voiced;
  getFloatTimeDomainData(samples: Float32Array) { samples.set(this.signal); }
}
class ContextStub {
  static instances: ContextStub[] = [];
  readonly sampleRate = 48000;
  readonly destination = new NodeStub(this);
  readonly media = new NodeStub(this);
  readonly stream = new NodeStub(this);
  readonly analysers: AnalyserStub[] = [];
  state = 'suspended';
  createMediaElementSource = vi.fn(() => this.media);
  createMediaStreamSource = vi.fn(() => this.stream);
  createAnalyser() { const analyser = new AnalyserStub(this); this.analysers.push(analyser); return analyser; }
  resume = vi.fn(async () => { this.state = 'running'; });
  close = vi.fn(async () => { this.state = 'closed'; });
  constructor() { ContextStub.instances.push(this); }
}
class MediaStub extends EventTarget {
  paused = true;
  ended = false;
  play() { this.paused = false; this.dispatchEvent(new Event('play')); }
  pause() { this.paused = true; this.dispatchEvent(new Event('pause')); }
}

const avatar = () => ({ setSpeaking: vi.fn(), setVoiceLevel: vi.fn(), setVoiceVowel: vi.fn() });
const queued = new Map<number, FrameRequestCallback>();
const frame = (now: number) => {
  const callbacks = [...queued.values()];
  queued.clear();
  callbacks.forEach(callback => callback(now));
};
beforeEach(() => {
  ContextStub.instances = [];
  let id = 0;
  vi.stubGlobal('AudioContext', ContextStub);
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { queued.set(++id, callback); return id; });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => { queued.delete(id); });
});
afterEach(() => { queued.clear(); vi.unstubAllGlobals(); });

test('resumes and monitors media playback, reusing the same source across attachments', () => {
  const media = new MediaStub();
  const target = avatar();
  const handle = attachAudioLipSync(target, media as unknown as HTMLMediaElement);
  const [context] = ContextStub.instances;
  expect(context.media.outputs.has(context.destination)).toBe(true);
  expect(queued.size).toBe(0);
  media.play();
  expect(context.resume).toHaveBeenCalledOnce();
  frame(0);
  expect(target.setSpeaking).toHaveBeenLastCalledWith(true);
  expect(target.setVoiceVowel).toHaveBeenLastCalledWith('i', expect.any(Number));
  const normal = target.setVoiceLevel.mock.lastCall![0];
  handle.setGain(0.25);
  frame(16);
  expect(target.setVoiceLevel.mock.lastCall![0]).toBeLessThan(normal);
  handle.setDetectVowels(false);
  expect(target.setVoiceVowel).toHaveBeenLastCalledWith(null);
  frame(32);
  expect(target.setVoiceVowel).toHaveBeenLastCalledWith(null);
  media.pause();
  expect(queued.size).toBe(0);
  expect(target.setSpeaking).toHaveBeenLastCalledWith(false);
  expect(target.setVoiceLevel).toHaveBeenLastCalledWith(0);
  handle.disconnect();
  handle.disconnect();
  expect(context.close).not.toHaveBeenCalled();
  expect(context.media.outputs).toEqual(new Set([context.destination]));
  media.play();
  expect(queued.size).toBe(0);
  const mutedTap = attachAudioLipSync(target, media as unknown as HTMLMediaElement, { connectToDestination: false });
  expect(context.createMediaElementSource).toHaveBeenCalledOnce();
  expect(ContextStub.instances).toHaveLength(1);
  expect(context.media.outputs.has(context.destination)).toBe(false);
  mutedTap.disconnect();
});

test('microphone streams stay silent and keep caller-owned media tracks', () => {
  const target = avatar();
  const stop = vi.fn();
  const stream = { getAudioTracks: () => [{ stop }] } as unknown as MediaStream;
  const handle = attachAudioLipSync(target, stream);
  const [context] = ContextStub.instances;
  const [analyser] = context.analysers;
  expect(analyser.outputs.size).toBe(0);
  expect(context.stream.outputs).toEqual(new Set([analyser]));
  frame(0);
  analyser.signal = new Float32Array(2048);
  frame(90);
  expect(target.setSpeaking).toHaveBeenLastCalledWith(true);
  expect(target.setVoiceVowel).toHaveBeenCalledOnce();
  frame(181);
  expect(target.setSpeaking).toHaveBeenLastCalledWith(false);
  handle.disconnect();
  expect(stop).not.toHaveBeenCalled();
  expect(context.close).toHaveBeenCalledOnce();
  expect(queued.size).toBe(0);
  expect(context.stream.outputs.size).toBe(0);
});

test('an audio node keeps its existing routes and its caller-owned context', () => {
  const target = avatar();
  const context = new ContextStub();
  const node = new NodeStub(context);
  node.connect(context.destination);
  const handle = attachAudioLipSync(target, node as unknown as AudioNode, { detectVowels: false });
  expect(context.analysers).toHaveLength(1);
  expect(context.analysers[0].outputs.size).toBe(0);
  frame(0);
  expect(target.setVoiceVowel).toHaveBeenCalledExactlyOnceWith(null);
  handle.setDetectVowels(true);
  frame(16);
  expect(target.setVoiceVowel).toHaveBeenLastCalledWith('i', expect.any(Number));
  handle.disconnect();
  expect(node.outputs).toEqual(new Set([context.destination]));
  expect(context.close).not.toHaveBeenCalled();
  expect(queued.size).toBe(0);
});
