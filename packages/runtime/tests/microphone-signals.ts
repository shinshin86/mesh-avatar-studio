import type { VoiceVowel } from '../src/engine/vowel-detector';

export type Resonances = readonly [number, number, number, number];

export const microphoneVowels: Record<VoiceVowel, Resonances> = {
  a: [750, 1250, 2650, 3700], i: [285, 2180, 2980, 3870], u: [320, 1200, 2530, 3690],
  e: [480, 1930, 2660, 3790], o: [380, 750, 2580, 3560],
};

/** Harmonic glottal source filtered by four damped vocal-tract resonances. */
export function speechSignal(formants: Resonances, pitch: number, sampleRate: number, length: number,
  { bandwidth = 120, breathy = false, phase = 0 }: { bandwidth?: number; breathy?: boolean; phase?: number } = {}) {
  const result = new Float32Array(length);
  const widths = [85, bandwidth, 185, 235];
  for (let harmonic = 1; harmonic * pitch < Math.min(sampleRate / 2, 8500); harmonic++) {
    const hz = pitch * harmonic;
    const response = formants.reduce((amplitude, frequency, i) =>
      amplitude * frequency ** 2 / Math.hypot(frequency ** 2 - hz ** 2, widths[i] * hz), 1);
    const amplitude = response / harmonic ** (breathy ? 2 : 0.8);
    for (let i = 0; i < length; i++) result[i] += amplitude * Math.sin(2 * Math.PI * hz * i / sampleRate + phase * harmonic);
  }
  const peak = result.reduce((largest, x) => Math.max(largest, Math.abs(x)), 0);
  return result.map(x => 0.65 * x / peak);
}

type Filter = readonly [b0: number, b1: number, b2: number, a0: number, a1: number, a2: number];
function filter(input: Float32Array, [b0, b1, b2, a0, a1, a2]: Filter) {
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  return input.map(value => {
    const output = (b0 * value + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0;
    x2 = x1; x1 = value; y2 = y1; y1 = output;
    return output;
  });
}

export function roomNoise(length: number, seed = 98341) {
  let state = seed, low = 0, mid = 0;
  return Float32Array.from({ length }, () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    const white = state / 0x100000000 - 0.5;
    low = 0.993 * low + 0.071 * white;
    mid = 0.88 * mid + 0.15 * white;
    return 0.26 * white + mid + low;
  });
}

export function bandNoise(length: number, sampleRate: number, frequency: number, q: number, seed: number) {
  const omega = 2 * Math.PI * frequency / sampleRate;
  const alpha = Math.sin(omega) / (2 * q);
  return filter(roomNoise(length, seed), [alpha, 0, -alpha, 1 + alpha, -2 * Math.cos(omega), 1 - alpha]);
}

/** Models bass roll-off, microphone presence, a rising response and additive room noise. */
export function microphoneSignal(input: Float32Array, sampleRate: number,
  { laptop = false, tilt = false, snr = Infinity, seed }: { laptop?: boolean; tilt?: boolean; snr?: number; seed?: number } = {}) {
  let samples = input;
  if (laptop) {
    const w = 2 * Math.PI * 200 / sampleRate, c = Math.cos(w), s = Math.sin(w) / Math.SQRT2;
    samples = filter(samples, [(1 + c) / 2, -1 - c, (1 + c) / 2, 1 + s, -2 * c, 1 - s]);
    const center = 2 * Math.PI * 2600 / sampleRate, a = Math.sqrt(2), t = Math.sin(center) / 2;
    const middle = -2 * Math.cos(center);
    samples = filter(samples, [1 + t * a, middle, 1 - t * a, 1 + t / a, middle, 1 - t / a]);
  }
  if (tilt) {
    // A first-order rising response, with a 6 dB/octave slope above the corner.
    const pole = Math.exp(-2 * Math.PI * 300 / sampleRate);
    samples = samples.map((x, i) => (x - pole * (samples[i - 1] ?? x)) / (1 - pole));
  }
  const power = (signal: Float32Array) => signal.reduce((sum, value) => sum + value * value, 0);
  if (samples !== input) {
    const gain = Math.sqrt(power(input) / (power(samples) || 1));
    samples = samples.map(value => value * gain);
  }
  if (!Number.isFinite(snr)) return samples;
  const noise = roomNoise(samples.length, seed);
  const gain = 10 ** (-snr / 20) * Math.sqrt(power(samples) / (power(noise) || 1));
  return samples.map((value, i) => value + gain * noise[i]);
}
