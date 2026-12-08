import type { MeshAvatar } from './index';
import { audioLevel, createVowelDetector } from './vowel-detector';

export type AudioLipSyncSource = HTMLMediaElement | MediaStream | AudioNode;
export interface AudioLipSyncOptions {
  gain?: number;
  detectVowels?: boolean;
  context?: AudioContext;
  connectToDestination?: boolean;
}
export interface AudioLipSyncHandle {
  disconnect(): void;
  setGain(gain: number): void;
  setDetectVowels(on: boolean): void;
}

type VoiceTarget = Pick<MeshAvatar, 'setSpeaking' | 'setVoiceLevel' | 'setVoiceVowel'>;
type MediaSource = { input: MediaElementAudioSourceNode; monitoring: boolean; users: Set<object>; audible: Set<object> };
const mediaSources = new WeakMap<HTMLMediaElement, MediaSource>();

/** Drives lip sync from a browser audio graph without recording the audio. */
export function attachAudioLipSync(avatar: VoiceTarget, source: AudioLipSyncSource, options: AudioLipSyncOptions = {}): AudioLipSyncHandle {
  const node = 'context' in source ? source : undefined;
  const stream = 'getAudioTracks' in source ? source : undefined;
  const media = !node && !stream ? source as HTMLMediaElement : undefined;
  const cached = media ? mediaSources.get(media) : undefined;
  const sourceContext = node?.context ?? cached?.input.context;
  if (options.context && sourceContext && options.context !== sourceContext) {
    throw new TypeError('The source belongs to a different audio context.');
  }
  const owned = !sourceContext && !options.context ? new AudioContext() : undefined;
  const context = sourceContext ?? options.context ?? owned!;
  const monitor = options.connectToDestination ?? !!media;
  const listener = {};
  let entry = cached;
  let input: AudioNode | undefined;
  let analyser: AnalyserNode | undefined;
  let connected = false;
  try {
    analyser = context.createAnalyser();
    analyser.fftSize = 2048;
    if (media && !entry) {
      entry = { input: (context as AudioContext).createMediaElementSource(media), monitoring: false, users: new Set(), audible: new Set() };
      mediaSources.set(media, entry);
    }
    input = node ?? entry?.input ?? (context as AudioContext).createMediaStreamSource(stream!);
    input.connect(analyser);
    connected = true;
    if (entry) {
      const audible = monitor || entry.audible.size > 0;
      if (audible !== entry.monitoring) {
        if (audible) input.connect(context.destination);
        else input.disconnect(context.destination);
        entry.monitoring = audible;
      }
      entry.users.add(listener);
      if (monitor) entry.audible.add(listener);
    } else if (monitor) analyser.connect(context.destination);
  } catch (error) {
    if (connected) input?.disconnect(analyser!);
    analyser?.disconnect();
    if (!media || !entry) void owned?.close().catch(() => undefined);
    throw error;
  }

  let gain = options.gain ?? 1;
  let detectVowels = options.detectVowels ?? true;
  let raf: number | undefined;
  let disconnected = false;
  let speakingUntil = -Infinity;
  const samples = new Float32Array(analyser.fftSize);
  const detector = createVowelDetector();

  const reset = () => {
    if (raf !== undefined) cancelAnimationFrame(raf);
    raf = undefined;
    speakingUntil = -Infinity;
    detector.reset();
    avatar.setSpeaking(false);
    avatar.setVoiceLevel(0);
    avatar.setVoiceVowel(null);
  };
  const frame = (now: number) => {
    raf = undefined;
    if (disconnected || (media && (media.paused || media.ended))) return;
    analyser.getFloatTimeDomainData(samples);
    const level = audioLevel(samples, gain);
    if (level >= (now < speakingUntil ? 0.035 : 0.075)) speakingUntil = now + 180;
    avatar.setSpeaking(now < speakingUntil);
    avatar.setVoiceLevel(level);
    if (detectVowels && level > 0.025) {
      const voice = detector.analyze(samples, context.sampleRate);
      // Unvoiced samples cast no vote. Null explicitly disables vowel driving.
      if (voice.vowel !== null) avatar.setVoiceVowel(voice.vowel, voice.confidence);
    }
    if (!disconnected && (!media || (!media.paused && !media.ended))) raf = requestAnimationFrame(frame);
  };
  const start = () => {
    if (disconnected) return;
    if (!node && context.state === 'suspended') void (context as AudioContext).resume().catch(() => undefined);
    if (raf === undefined) raf = requestAnimationFrame(frame);
  };
  media?.addEventListener('play', start);
  media?.addEventListener('pause', reset);
  media?.addEventListener('ended', reset);
  if (!detectVowels) avatar.setVoiceVowel(null);
  if (!media || (!media.paused && !media.ended)) start();

  return {
    setGain(value) { gain = value; },
    setDetectVowels(on) {
      if (disconnected || detectVowels === on) return;
      detectVowels = on;
      detector.reset();
      if (!on) avatar.setVoiceVowel(null);
    },
    disconnect() {
      if (disconnected) return;
      disconnected = true;
      media?.removeEventListener('play', start);
      media?.removeEventListener('pause', reset);
      media?.removeEventListener('ended', reset);
      try {
        try { input.disconnect(analyser); } catch { /* The caller may have disconnected its node. */ }
        analyser.disconnect();
        if (entry) {
          entry.users.delete(listener);
          entry.audible.delete(listener);
          // Keep an audible media element playing after the last tap is removed.
          if (entry.users.size && !entry.audible.size && entry.monitoring) {
            input.disconnect(context.destination);
            entry.monitoring = false;
          }
        } else if (owned?.state !== 'closed') {
          void owned?.close().catch(() => undefined);
        }
      } finally { reset(); }
    },
  };
}
