import type { VoiceVowel } from '../src/engine/vowel-detector';

const formants: Record<VoiceVowel, readonly [number, number]> = {
  a: [770, 1310], i: [285, 2260], u: [340, 1370], e: [520, 1910], o: [510, 900],
};

/** An impulse-like harmonic source filtered by two damped vocal-tract resonances. */
export function formantSignal(vowel: VoiceVowel, pitch: number, sampleRate = 48000, length = 2048, phase = 0,
  resonances = formants[vowel], bandwidths: readonly [number, number] = [90, 135]) {
  const scale = pitch > 180 ? 1.11 : 1;
  const [f1, f2] = resonances.map(frequency => frequency * scale);
  const resonance = (hz: number, formant: number, bandwidth: number) =>
    formant ** 2 / Math.hypot(formant ** 2 - hz ** 2, bandwidth * hz);
  const buffer = new Float32Array(length);
  const harmonics = Math.floor(3400 / pitch);
  for (let h = 1; h <= harmonics; h++) {
    const hz = pitch * h;
    const amp = resonance(hz, f1, bandwidths[0]) * resonance(hz, f2, bandwidths[1]) / Math.sqrt(h);
    for (let i = 0; i < length; i++) buffer[i] += amp * Math.sin(h * phase + i * 2 * Math.PI * hz / sampleRate);
  }
  const peak = buffer.reduce((max, value) => Math.max(max, Math.abs(value)), 0);
  for (let i = 0; i < length; i++) buffer[i] *= 0.6 / peak;
  return buffer;
}
