import { describe, expect, test } from 'vitest';
import { nextReaction, normalizePointer, PointerFollow, tracksPointer } from '../src/interaction';

describe('pointer follow', () => {
  test('normalizes around the element center with inverted Y, a minimum radius, and clamping', () => {
    const rect = { left: 20, top: 40, width: 200, height: 100 };
    expect(normalizePointer(120, 90, rect)).toEqual({ x: 0, y: 0 });
    expect(normalizePointer(200, 10, rect)).toEqual({ x: 0.5, y: 0.5 });
    expect(normalizePointer(-200, 900, rect)).toEqual({ x: -1, y: -1 });
    expect(normalizePointer(420, 240, { ...rect, width: 400, height: 400 })).toEqual({ x: 1, y: 0 });
  });

  test('eases head position, gaze and blend weight with frame time', () => {
    const follow = new PointerFollow();
    expect(follow.step(0, 0.05)).toBeUndefined();
    follow.move({ x: 1, y: -1 }, 0);
    const ease = 1 - Math.exp(-0.05 * 9);
    expect(follow.step(50, 0.05)).toEqual({
      parameters: { angleX: 12 * ease, angleY: -8 * ease, gazeX: 0.7 * ease, gazeY: -0.55 * ease },
      weight: ease,
    });
    follow.move({ x: -1, y: 1 }, 50);
    expect(follow.step(100, 0.05)).toMatchObject({
      parameters: { angleX: expect.closeTo(-12 * ease ** 2), angleY: expect.closeTo(8 * ease ** 2) },
      weight: expect.closeTo(ease + (1 - ease) * ease),
    });
  });

  test('uses the latest sample for idle decay and emits exactly one clear', () => {
    const follow = new PointerFollow();
    follow.move({ x: 1, y: 1 }, 0);
    follow.move({ x: 1, y: 1 }, 500);
    const active = follow.step(4499, 0.05);
    const released = follow.step(4500, 0.05);
    expect(active).toMatchObject({ weight: expect.closeTo(1 - Math.exp(-0.45)) });
    expect(released).toMatchObject({ weight: expect.closeTo((1 - Math.exp(-0.45)) * Math.exp(-0.45)) });
    expect(follow.step(5500, 1)).toBe('clear');
    expect(follow.step(5550, 0.05)).toBeUndefined();
    expect(follow.reset()).toBeUndefined();
  });

  test('release fades, while reset immediately clears an owned override', () => {
    const follow = new PointerFollow();
    follow.move({ x: -1, y: 1 }, 0);
    follow.release();
    expect(follow.step(50, 0.05)).toBeUndefined();
    follow.move({ x: -1, y: 1 }, 50);
    expect(follow.step(100, 0.05)).toMatchObject({ weight: expect.closeTo(1 - Math.exp(-0.45)) });
    follow.release();
    expect(follow.step(150, 0.05)).toMatchObject({ weight: expect.closeTo((1 - Math.exp(-0.45)) * Math.exp(-0.45)) });
    expect(follow.reset()).toBe('clear');
    expect(follow.reset()).toBeUndefined();
    expect(follow.step(200, 0.05)).toBeUndefined();
  });

  test('accepts mouse and pen without reduced motion and ignores touch movement', () => {
    expect(tracksPointer('mouse', false)).toBe(true);
    expect(tracksPointer('pen', false)).toBe(true);
    expect(tracksPointer('touch', false)).toBe(false);
    expect(tracksPointer('mouse', true)).toBe(false);
  });
});

test('cycles through the available friendly motions in a predictable order', () => {
  const motions = [{ id: 'surprise' }, { id: 'wave' }, { id: 'giggle' }, { id: 'nod' }];
  expect(nextReaction(motions, null)).toBe('nod');
  expect(nextReaction(motions, 'nod')).toBe('giggle');
  expect(nextReaction(motions, 'giggle')).toBe('surprise');
  expect(nextReaction(motions, 'surprise')).toBe('nod');
  expect(nextReaction([{ id: 'tilt' }], 'tilt')).toBe('tilt');
  expect(nextReaction([{ id: 'wave' }], null)).toBeNull();
});
