import { expect, test } from 'vitest';
import { createVowelDetector } from '../src/engine/vowel-detector';
import { formantSignal } from './vowel-signals';
import { bandNoise, microphoneSignal, microphoneVowels, roomNoise, speechSignal } from './microphone-signals';

for (const [pitch, rate] of [[95, 48000], [125, 48000], [220, 48000], [240, 44100], [300, 48000], [125, 16000]]) {
  test(`estimates the five vowels at ${pitch} Hz in ${rate} Hz audio`, () => {
    const detector = createVowelDetector();
    for (const vowel of ['a', 'i', 'u', 'e', 'o'] as const) {
      for (const phase of [0, 0.8, 2.4]) {
        const result = detector.analyze(formantSignal(vowel, pitch, rate, 2048, phase), rate);
        expect(result.vowel).toBe(vowel);
        expect(result.confidence).toBeGreaterThanOrEqual(0.25);
        expect(result.level).toBeGreaterThan(0.1);
      }
    }
  });
}

test('recognizes rounded vowels with broad resonances and 20 dB signal-to-noise ratio', () => {
  const detector = createVowelDetector();
  let state = 831;
  for (const pitch of [110, 125, 135]) {
    for (const vowel of ['o', 'u'] as const) {
      for (const phase of [0, 0.8, 2.4]) {
        const samples = vowel === 'o'
          ? formantSignal('o', pitch, 48000, 2048, phase, [480, 805], [190, 240])
          : formantSignal('u', pitch, 48000, 2048, phase, [315, 1510], [130, 215]);
        const noise = new Float32Array(samples.length);
        let signalPower = 0, noisePower = 0;
        for (const [index, sample] of samples.entries()) {
          state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
          noise[index] = state / 0x100000000 - 0.5;
          signalPower += sample * sample;
          noisePower += noise[index] ** 2;
        }
        const noiseGain = 0.1 * Math.sqrt(signalPower / noisePower);
        for (let index = 0; index < samples.length; index++) samples[index] += noise[index] * noiseGain;
        expect(detector.analyze(samples, 48000).vowel).toBe(vowel);
      }
    }
  }
});

test('distinguishes level from vowel confidence for silence and white noise', () => {
  let state = 593;
  const noise = Float32Array.from({ length: 2048 }, () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return 0.5 * (state / 0x100000000 - 0.5);
  });
  const detector = createVowelDetector({ gain: 0.5 });
  expect(detector.analyze(new Float32Array(2048), 48000)).toEqual({ level: 0, vowel: null, confidence: 0 });
  const result = detector.analyze(noise, 48000);
  expect(result).toMatchObject({ vowel: null, confidence: 0 });
  expect(result.level).toBeGreaterThan(0);
  expect(result.level).toBeLessThan(createVowelDetector().analyze(noise, 48000).level);
  const fricative = noise.map((value, index) => value - (noise[index - 1] ?? 0));
  expect(detector.analyze(fricative, 48000)).toMatchObject({ vowel: null, confidence: 0 });
  const tone = Float32Array.from({ length: 2048 }, (_, i) => 0.3 * Math.sin(i * 2 * Math.PI * 440 / 48000));
  expect(detector.analyze(tone, 48000).vowel).toBeNull();
  detector.reset();
  expect(detector.analyze(formantSignal('a', 125), 48000).vowel).toBe('a');
});

test('resolves all five vowels through a laptop mic response with wide formants and room noise', () => {
  const rate = 48000;
  for (const pitch of [110, 125, 235, 265]) {
    for (const vowel of ['a', 'i', 'u', 'e', 'o'] as const) {
      const model = microphoneVowels[vowel];
      const resonances = pitch < 180 ? model : [model[0] * 1.1, model[1] * 1.1, model[2] * 1.1, model[3]] as const;
      for (const phase of [0.3, 1.1]) {
        const speech = speechSignal(resonances, pitch, rate, 2304, { bandwidth: 300, phase });
        const mic = microphoneSignal(speech, rate, { laptop: true, snr: 15, seed: 101 + pitch });
        expect(createVowelDetector().analyze(mic.subarray(256), rate).vowel, `${vowel} at ${pitch} Hz, phase ${phase}`).toBe(vowel);
      }
    }
  }
});

test('rejects pitched-looking noise, sibilants and single tones across the voice spectrum', () => {
  const rate = 48000;
  const detector = createVowelDetector();
  for (const seed of [26, 50, 77, 115, 119, 124, 142, 172, 183, 191, 193]) {
    const samples = [roomNoise(2304, seed * 7919)];
    for (const [frequency, q] of [[260, 1.2], [800, 3], [2400, 1], [4500, 2]]) {
      samples.push(bandNoise(2304, rate, frequency, q, seed * 7919));
    }
    for (const input of samples) {
      expect(detector.analyze(input.subarray(256), rate)).toMatchObject({ vowel: null, confidence: 0 });
    }
  }
  for (const frequency of [63, 125, 245, 880, 1200, 2600, 4000, 6200]) {
    const input = Float32Array.from({ length: 2048 }, (_, i) => 0.4 * Math.sin(2 * Math.PI * frequency * i / rate));
    expect(detector.analyze(input, rate)).toMatchObject({ vowel: null, confidence: 0 });
  }
});
