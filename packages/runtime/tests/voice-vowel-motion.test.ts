import { createHash } from 'node:crypto';
import { expect, test, vi } from 'vitest';
import { Motion } from '../src/engine/motion.js';
import type { VoiceVowel } from '../src/engine/vowel-detector';

test('loudness-only speech retains the seeded legacy samples and random draws', () => {
  const values = [0.15, 0.82, 0.53, 0.98];
  let draws = 0;
  const random = vi.spyOn(Math, 'random').mockImplementation(() => values[draws++ % values.length]);
  try {
    const motion = new Motion([0, 0]);
    const frames = Array.from({ length: 100 }, (_, frame) => {
      motion.setSpeaking(frame < 91);
      motion.setVoiceLevel(frame % 24 < 16 ? (frame % 2 === 0 ? 0.53 : 0.61) : 0);
      if (frame === 60) motion.setVoiceVowel(null);
      return motion.speechMouth(1 / 60);
    });
    expect(draws).toBe(4);
    expect(createHash('sha256').update(JSON.stringify(frames)).digest('hex'))
      .toBe('87e5ee474e7a3b85eb3052c2e4a9a388b422e467711bb804ffad46ce5de87ab0');
  } finally { random.mockRestore(); }
});

test('holds the chosen vowel through brief noise and votes again at the next onset', () => {
  const random = vi.spyOn(Math, 'random').mockReturnValue(0.15);
  try {
    const motion = new Motion([0, 0]);
    motion.setSpeaking(true);
    motion.setVoiceLevel(0.7);
    for (const [vowel, confidence] of [['i', 0.95], ['a', 0.3], ['i', 0.92]] as const) {
      motion.setVoiceVowel(vowel, confidence);
      motion.speechMouth(1 / 60);
    }
    for (let i = 0; i < 24; i++) {
      if (i % 3 === 0) motion.setVoiceVowel('a', 1);
      if (i % 3 === 1) motion.setVoiceVowel('o', 0.1);
      // A detector abstains by omitting a hint. Null explicitly disables hint mode.
      expect(motion.speechMouth(1 / 60)?.[1]).toBe(-0.85);
    }
    motion.setVoiceLevel(0);
    motion.speechMouth(1 / 60);
    motion.setVoiceLevel(0.7);
    for (let i = 0; i < 9; i++) {
      motion.setVoiceVowel('a', 0);
      expect(motion.speechMouth(1 / 60)?.[1]).toBe(-0.85);
    }
    motion.setVoiceLevel(0);
    motion.speechMouth(1 / 60);
    motion.setVoiceLevel(0.7);
    for (let i = 0; i < 2; i++) {
      motion.setVoiceVowel('o', 4);
      motion.speechMouth(1 / 60);
    }
    expect(motion.speechMouth(1 / 60)?.[1]).toBe(0.6);
    motion.setVoiceVowel(null);
    expect(motion.speechMouth(1 / 60)?.[1]).toBe(0);
  } finally { random.mockRestore(); }
});

test('follows five connected vowels at constant volume after sustained evidence', () => {
  const motion = new Motion([0, 0]);
  motion.setSpeaking(true);
  motion.setVoiceLevel(0.7);
  const heard: VoiceVowel[] = [];
  for (const [vowel, form] of [['a', 0], ['i', -0.85], ['u', 0.9], ['e', -0.4], ['o', 0.6]] as const) {
    for (let frame = 0; frame < 20; frame++) {
      // A detector may abstain for one frame while the new vowel continues.
      if (frame !== 4) motion.setVoiceVowel(vowel, 0.86);
      const mouth = motion.speechMouth(1 / 60);
      const current = motion.getVoiceVowel();
      if (current && heard.at(-1) !== current) heard.push(current);
      if (frame >= 12) expect(mouth?.[1]).toBe(form);
    }
    for (const competing of ['a', 'o', vowel, 'i', 'u', vowel] as const) {
      motion.setVoiceVowel(competing, 0.9);
      expect(motion.speechMouth(1 / 60)?.[1]).toBe(form);
    }
  }
  expect(heard).toEqual(['a', 'i', 'u', 'e', 'o']);
  motion.setVoiceLevel(0);
  motion.speechMouth(1 / 60);
  expect(motion.getVoiceVowel()).toBeNull();
});

test('switches from a loud i to quieter u and o below the relative onset threshold', () => {
  const motion = new Motion([0, 0]);
  motion.setSpeaking(true);
  const speak = (vowel: VoiceVowel, volume: number) => {
    motion.setVoiceLevel(volume);
    for (let i = 0; i < 24; i++) {
      motion.setVoiceVowel(vowel, 0.86);
      motion.speechMouth(1 / 60);
    }
    return motion.getVoiceVowel();
  };
  expect(speak('i', 0.98)).toBe('i');
  expect(speak('u', 0.22)).toBe('u');
  expect(speak('i', 0.98)).toBe('i');
  expect(speak('o', 0.28)).toBe('o');
  expect(motion.speechMouth(1 / 60)?.[1]).toBe(0.6);
  motion.setVoiceLevel(0);
  for (let i = 0; i < 24; i++) motion.speechMouth(1 / 60);
  expect(motion.getVoiceVowel()).toBeNull();
  expect(speak('u', 0.45)).toBe('u');
});
