import { createMeshAvatar, createVowelDetector, type CustomExpression, type LightingSettings, type LipSyncSettings, type MeshAvatar, type Rig } from 'mesh-avatar';
import { rmsLevel } from '../live/tracking';
import { openSampleAvatar } from './project';

export const MAX_AUDIO_SECONDS = 60;

export type RenderOptions = {
  rig: Rig;
  assets?: Record<string, string>;
  lighting: LightingSettings;
  shownOverlays: string[];
  lipSync?: LipSyncSettings;
  customExpressions?: CustomExpression[];
  parameters: Record<string, number>;
  height: number;
  background: string | null;
};

export type VideoSource =
  | { mode: 'idle'; duration: number }
  | { mode: 'motion'; motion: string }
  | { mode: 'kana'; text: string; speed: number }
  | { mode: 'audio'; file: File };

type Progress = (completed: number, total: number) => void;

export function exportDimensions(rig: Pick<Rig, 'image' | 'view'>, targetHeight: number) {
  const even = (value: number) => Math.max(2, 2 * Math.round(value / 2));
  const aspect = rig.image.width * (1 + 2 * rig.view.padSide) / (rig.image.height * (1 + 2 * rig.view.padTop));
  const height = even(targetHeight);
  return { width: even(height * aspect), height };
}

export function safeFileSlug(name: string) {
  const sanitized = name.normalize('NFKC').toLowerCase().replace(/[^\p{Letter}\p{Number}\p{Mark}_-]+/gu, '-');
  return Array.from(sanitized.replace(/^[-_]+/, '')).slice(0, 60).join('').replace(/[-_]+$/, '') || 'avatar';
}

export function audioEnvelope(channelData: Float32Array, sampleRate: number, fps: number) {
  const samplesPerFrame = sampleRate / fps;
  const levels = new Float32Array(Math.ceil(channelData.length * fps / sampleRate));
  for (let frame = 0; frame < levels.length; frame++) {
    const samples = channelData.subarray(Math.floor(frame * samplesPerFrame), Math.floor((frame + 1) * samplesPerFrame));
    levels[frame] = rmsLevel(samples, 1);
  }
  return levels;
}

function audioFrames(buffer: AudioBuffer, fps: number) {
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i));
  const envelopes = channels.map(channel => audioEnvelope(channel, buffer.sampleRate, fps));
  const detector = createVowelDetector();
  return Array.from(envelopes[0], (level, frame) => {
    let loudest = 0;
    for (let channel = 1; channel < envelopes.length; channel++) {
      if (envelopes[channel][frame] > level) {
        loudest = channel;
        level = envelopes[channel][frame];
      }
    }
    if (level <= 0.025) return { level, vowel: null, confidence: 0 };
    const end = Math.min(buffer.length, Math.floor((frame + 1) * buffer.sampleRate / fps));
    const voice = detector.analyze(channels[loudest].subarray(Math.max(0, end - 2048), end), buffer.sampleRate);
    return { ...voice, level };
  });
}

export function pickWebmMimeType(isTypeSupported: (mime: string) => boolean, options: { withAudio: boolean; transparent: boolean }) {
  const audio = options.withAudio ? ',opus' : '';
  // VP9 is preferred for both backgrounds. MIME detection alone cannot verify alpha encoding.
  return [`video/webm;codecs=vp9${audio}`, `video/webm;codecs=vp8${audio}`, 'video/webm'].find(isTypeSupported) ?? null;
}

export function videoMimeType(options: { withAudio: boolean; transparent: boolean }) {
  if (typeof globalThis.MediaRecorder?.isTypeSupported !== 'function' || typeof globalThis.HTMLCanvasElement?.prototype.captureStream !== 'function'
    || (options.withAudio && typeof AudioContext !== 'function')) return null;
  return pickWebmMimeType(type => MediaRecorder.isTypeSupported(type), options);
}

const crcTable = Uint32Array.from({ length: 256 }, (_, byte) => {
  let crc = byte;
  for (let bit = 0; bit < 8; bit++) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
  return crc;
});

function crc32(bytes: Uint8Array) {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 0xff];
  return (crc ^ 0xffffffff) >>> 0;
}

/** Writes an uncompressed ZIP for files already compressed as PNG. */
export function buildStoredZip(entries: ReadonlyArray<{ name: string; bytes: Uint8Array }>) {
  const encode = new TextEncoder();
  const files = entries.map(({ name, bytes }) => ({ name: encode.encode(name), bytes, crc: crc32(bytes) }));
  const localSize = files.reduce((size, file) => size + 30 + file.name.length + file.bytes.length, 0);
  const directorySize = files.reduce((size, file) => size + 46 + file.name.length, 0);
  if (files.length >= 0xffff || files.some(file => file.name.length > 0xffff) || localSize + directorySize >= 0xffffffff) {
    throw new RangeError('ZIP exceeds the size supported by the stored archive writer.');
  }
  const zip = new Uint8Array(localSize + directorySize + 22);
  const fields = new DataView(zip.buffer);
  const short = (offset: number, value: number) => fields.setUint16(offset, value, true);
  const long = (offset: number, value: number) => fields.setUint32(offset, value, true);
  const utf8 = 0x0800, date = 0x0021; // DOS date for 1980-01-01.
  let local = 0, central = localSize;
  for (const { name, bytes, crc } of files) {
    long(local, 0x04034b50);
    short(local + 4, 20);
    short(local + 6, utf8);
    short(local + 12, date);
    long(local + 14, crc);
    long(local + 18, bytes.length);
    long(local + 22, bytes.length);
    short(local + 26, name.length);
    zip.set(name, local + 30);
    zip.set(bytes, local + 30 + name.length);

    long(central, 0x02014b50);
    short(central + 4, 20);
    short(central + 6, 20);
    short(central + 8, utf8);
    short(central + 14, date);
    long(central + 16, crc);
    long(central + 20, bytes.length);
    long(central + 24, bytes.length);
    short(central + 28, name.length);
    long(central + 42, local);
    zip.set(name, central + 46);
    local += 30 + name.length + bytes.length;
    central += 46 + name.length;
  }
  long(central, 0x06054b50);
  short(central + 8, files.length);
  short(central + 10, files.length);
  long(central + 12, directorySize);
  long(central + 16, localSize);
  return zip;
}

async function renderMedia<T>(options: RenderOptions, signal: AbortSignal, render: (
  avatar: MeshAvatar, output: HTMLCanvasElement, composite: () => void,
) => Promise<T>): Promise<T> {
  const { rig, lighting, shownOverlays, lipSync, customExpressions, parameters, background } = options;
  const assets = options.assets ?? (await openSampleAvatar()).assets;
  signal.throwIfAborted();
  const { width, height } = exportDimensions(rig, options.height);
  const output = document.createElement('canvas');
  output.width = width;
  output.height = height;
  const composite = output.getContext('2d', { alpha: background === null });
  if (!composite) throw new Error('Canvas 2D is unavailable.');

  const surface = document.createElement('canvas');
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  // The runtime multiplies the canvas's layout size by DPR. A detached canvas has no layout.
  Object.defineProperties(surface, {
    clientWidth: { value: width / dpr },
    clientHeight: { value: height / dpr },
  });
  const gl = surface.getContext('webgl2', { alpha: true, antialias: true, premultipliedAlpha: true, preserveDrawingBuffer: true });
  if (!gl) throw new Error('WebGL2 is unavailable.');
  let avatar: MeshAvatar | undefined;
  try {
    avatar = await createMeshAvatar(surface, { rig, assets, lipSync, customExpressions, manual: true });
    signal.throwIfAborted();
    avatar.setAutoIdle(false);
    avatar.setAutoMotion(false);
    avatar.setLighting(lighting);
    avatar.setOverlays(shownOverlays);
    avatar.setParameters(parameters);
    return await render(avatar, output, () => {
      composite.clearRect(0, 0, width, height);
      if (background !== null) {
        composite.fillStyle = background;
        composite.fillRect(0, 0, width, height);
      }
      composite.drawImage(surface, 0, 0, width, height);
    });
  } finally {
    avatar?.destroy();
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}

function pngBlob(output: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => output.toBlob(blob => {
    if (blob) resolve(blob);
    else reject(new Error('PNG encoding failed.'));
  }, 'image/png'));
}

export function exportPng(options: RenderOptions, expression: string, signal: AbortSignal) {
  return renderMedia(options, signal, async (avatar, output, composite) => {
    avatar.setExpression(expression);
    avatar.advance(1);
    composite();
    const png = await pngBlob(output);
    signal.throwIfAborted();
    return png;
  });
}

export function exportExpressions(options: RenderOptions, signal: AbortSignal, progress: Progress) {
  return renderMedia(options, signal, async (avatar, output, composite) => {
    const entries: { name: string; bytes: Uint8Array }[] = [];
    for (const { id } of avatar.expressions) {
      signal.throwIfAborted();
      avatar.setExpression(id);
      avatar.advance(1);
      composite();
      const png = await pngBlob(output);
      const number = String(entries.length + 1).padStart(2, '0');
      entries.push({ name: `${number}-${id}.png`, bytes: new Uint8Array(await png.arrayBuffer()) });
      signal.throwIfAborted();
      progress(entries.length, avatar.expressions.length);
    }
    return new Blob([buildStoredZip(entries)], { type: 'application/zip' });
  });
}

export class AudioTooLongError extends Error {}

function waitForFrame(deadline: number, signal: AbortSignal) {
  signal.throwIfAborted();
  return new Promise<void>((resolve, reject) => {
    const abort = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', abort);
      resolve();
    }, Math.max(0, deadline - performance.now()));
    signal.addEventListener('abort', abort, { once: true });
  });
}

async function recordCanvas(avatar: MeshAvatar, output: HTMLCanvasElement, paint: () => void, source: VideoSource,
  fps: number, mimeType: string, signal: AbortSignal, progress: Progress, audio?: { context: AudioContext; buffer: AudioBuffer }) {
  let stream: MediaStream | undefined;
  let recorder: MediaRecorder | undefined;
  let player: AudioBufferSourceNode | undefined;
  let destination: MediaStreamAudioDestinationNode | undefined;
  let unsubscribe: (() => void) | undefined;
  try {
    stream = output.captureStream(0);
    let track = stream.getVideoTracks()[0] as CanvasCaptureMediaStreamTrack;
    if (typeof track.requestFrame !== 'function') {
      for (const track of stream.getTracks()) track.stop();
      stream = output.captureStream(fps);
      track = stream.getVideoTracks()[0] as CanvasCaptureMediaStreamTrack;
    }

    const voiceFrames = audio ? audioFrames(audio.buffer, fps) : undefined;
    const applyVoice = (frame: number) => {
      if (!voiceFrames) return;
      const voice = voiceFrames[frame - 1];
      avatar.setVoiceLevel(voice?.level ?? 0);
      if (voice?.vowel) avatar.setVoiceVowel(voice.vowel, voice.confidence);
    };
    if (audio) {
      const { context, buffer } = audio;
      destination = context.createMediaStreamDestination();
      player = context.createBufferSource();
      player.buffer = buffer;
      player.connect(destination);
      for (const track of destination.stream.getAudioTracks()) stream.addTrack(track);
      avatar.setSpeaking(true);
    }

    recorder = new MediaRecorder(stream, { mimeType });
    const recording = recorder;
    const isRecording = () => recording.state !== 'inactive';
    const chunks: Blob[] = [];
    const result = new Promise<Blob>((resolve, reject) => {
      recording.addEventListener('dataavailable', event => { if (event.data.size) chunks.push(event.data); });
      recording.addEventListener('error', () => reject(new Error('WebM recording failed.')), { once: true });
      recording.addEventListener('stop', () => resolve(new Blob(chunks, { type: 'video/webm' })), { once: true });
    });
    // An encoder error can arrive while a frame is awaiting its deadline.
    void result.catch(() => {});
    let motionFinished = false;
    if (source.mode === 'motion') {
      if (!avatar.motions.some(motion => motion.id === source.motion)) throw new Error('Motion is unavailable.');
      unsubscribe = avatar.onMotion(id => { if (id === null) motionFinished = true; });
      avatar.play(source.motion);
    } else if (source.mode === 'kana') {
      avatar.speakKana(source.text, { speed: source.speed, loop: false });
    }

    const limit = source.mode === 'idle' ? source.duration : source.mode === 'motion' ? 15
      : source.mode === 'kana' ? 30 : audio!.buffer.duration;
    const step = 1 / fps, interval = step * 1000;
    const maxFrames = Math.ceil(limit * fps);
    recording.start();
    player?.start();
    const start = performance.now();
    paint();
    track.requestFrame?.();
    progress(0, maxFrames);
    let lastFrame = maxFrames;
    for (let frame = 1; frame <= lastFrame; frame++) {
      await waitForFrame(start + frame * interval, signal);
      if (!isRecording()) break;
      // If rendering misses a deadline, advance motion without drawing the missed frames.
      // This keeps mouth motion on the same clock as the recorded audio.
      const due = Math.min(lastFrame, Math.max(frame, Math.floor((performance.now() - start) / interval)));
      for (; frame < due; frame++) {
        applyVoice(frame);
        avatar.advanceParameters(step);
      }
      applyVoice(frame);
      avatar.advance(step, fps);
      paint();
      track.requestFrame?.();
      if (source.mode === 'motion' && motionFinished) {
        lastFrame = Math.min(lastFrame, frame + Math.ceil(0.4 * fps));
        motionFinished = false;
      } else if (source.mode === 'kana' && !avatar.getLipSyncState().active) {
        lastFrame = Math.min(lastFrame, frame + Math.ceil(0.35 * fps));
      }
      progress(frame, lastFrame);
    }
    if (isRecording()) {
      await waitForFrame(performance.now() + interval, signal);
      if (isRecording()) recording.stop();
    }
    const blob = await result;
    signal.throwIfAborted();
    if (!blob.size) throw new Error('WebM encoding produced no data.');
    return blob;
  } finally {
    unsubscribe?.();
    if (recorder && recorder.state !== 'inactive') recorder.stop();
    if (player) {
      try { player.stop(); } catch { /* The source was not started. */ }
      player.disconnect();
    }
    for (const track of destination?.stream.getTracks() ?? []) track.stop();
    for (const track of stream?.getVideoTracks() ?? []) track.stop();
  }
}

export async function exportWebm(options: RenderOptions, expression: string, source: VideoSource, fps: number,
  signal: AbortSignal, progress: Progress) {
  signal.throwIfAborted();
  const mimeType = videoMimeType({ withAudio: source.mode === 'audio', transparent: options.background === null });
  if (!mimeType) throw new Error('WebM recording is unavailable.');
  let context: AudioContext | undefined;
  try {
    let audio: { context: AudioContext; buffer: AudioBuffer } | undefined;
    if (source.mode === 'audio') {
      context = new AudioContext();
      await context.resume();
      signal.throwIfAborted();
      const bytes = await source.file.arrayBuffer();
      signal.throwIfAborted();
      const buffer = await context.decodeAudioData(bytes);
      signal.throwIfAborted();
      if (buffer.duration > MAX_AUDIO_SECONDS) throw new AudioTooLongError();
      audio = { context, buffer };
    }
    return await renderMedia(options, signal, (avatar, output, composite) => {
      avatar.setExpression(expression);
      avatar.advance(1);
      composite();
      return recordCanvas(avatar, output, composite, source, fps, mimeType, signal, progress, audio);
    });
  } finally {
    await context?.close();
  }
}
