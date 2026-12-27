import { expect, test } from 'vitest';
import { anchors, gnmFace } from '../src/live/gnm-face';
import { FacePose, mapFace, readFace } from '../src/live/tracking';

const options = { mirror: false, smoothing: 0, sensitivity: 1 };
function project(yaw = 0, pitch = 0, roll = 0, scale = 18, leftGap = 0.75, rightGap = 0.75) {
  const p = new Float32Array(1458);
  const rotate = (a: number, b: number, degrees: number) => {
    const c = Math.cos((degrees * Math.PI) / 180),
      s = Math.sin((degrees * Math.PI) / 180);
    return [c * a - s * b, s * a + c * b];
  };
  const point = (id: number, x: number, y: number, z: number) => {
    [x, y] = rotate(x, y, roll);
    [y, z] = rotate(y, z, pitch);
    [z, x] = rotate(z, x, yaw);
    const k = scale / (1 - (z * scale * Math.tan((31.5 * Math.PI) / 180)) / 240);
    p[2 * id] = 320 + k * (x + 1.25);
    p[2 * id + 1] = 240 - k * (y - 2);
  };
  for (const [id, x, y, z] of anchors) point(id, x, y, z);
  point(311, 0, -3, 5.219482);
  point(320, 0, -3, 5.404754);
  for (const [sign, top, iris, corner, ...brows] of [
    [1, 170, 291, 136, 44, 41, 13],
    [-1, 541, 647, 511, 429, 426, 399],
  ]) {
    for (let i = 0; i < 3; i++) {
      point(top + i, 3.15 * sign, 2.25 + (sign === 1 ? leftGap : rightGap), 3.876973);
      point(top + 7 + i, 3.15 * sign, 2.25, 3.775704);
      point(brows[i], sign * (2 + i), 4, [5.106035, 4.550454, 3.363159][i]);
    }
    for (let i = 0; i < 8; i++) point(iris + i, 3.15 * sign, 2.62, 3.775704);
    point(corner, sign * 2.65, -3.3, 4.283884);
  }
  return p;
}
const face = (p: Float32Array) => readFace(gnmFace(p, 640, 480)!)!;
test.each([
  [19, -12, 14, 12],
  [-21, 15, -11, 18],
  [0, 0, 0, 21],
])('perspective pose %d %d %d', (yaw, pitch, roll, k) => {
  const f = face(project(yaw, pitch, roll, k));
  for (const [value, want] of [
    [f.yaw, yaw],
    [f.pitch, pitch],
    [f.roll, roll],
  ])
    expect(Math.abs(value - want)).toBeLessThan(0.15);
});
test('calibrated eyelids soften a partial squint but retain closure and widening', () => {
  const pose = new FacePose();
  pose.update(gnmFace(project(), 640, 480)!, 0);
  expect(pose.calibrate(0)).toBe(true);
  const width = Math.hypot(4.445859 - 1.856432, 2.663991 - 2.585245);
  function openness(gap: number, now: number) {
    pose.update(gnmFace(project(0, 0, 0, 18, gap, gap), 640, 480)!, now);
    return pose.sample(now, 1, options).params.eyeLOpen;
  }
  const partial = openness(width * 0.15, 1);
  expect(partial).toBeGreaterThan(0.5);
  expect(partial).toBeCloseTo(1 - 0.5 ** 1.5, 2);
  expect(openness(0, 2)).toBe(0);
  expect(openness(0.9, 3)).toBeGreaterThan(1);
});
function blinkPair(left: number, right: number) {
  const width = Math.hypot(4.445859 - 1.856432, 2.663991 - 2.585245);
  const gap = (blink: number) => width * (0.01 + 0.28 * (1 - blink ** (2 / 3)));
  return project(0, 0, 0, 18, gap(left), gap(right));
}
test('small blink differences share the mean but gaze uses the original eyelids', () => {
  const { shapes } = readFace(gnmFace(blinkPair(0.73, 0.63), 640, 480, [0.4, -0.2])!)!;
  expect(shapes.eyeBlinkLeft).toBeCloseTo(0.68, 4);
  expect(shapes.eyeBlinkRight).toBe(shapes.eyeBlinkLeft);
  expect(shapes).toMatchObject({ eyeLookOutLeft: 0.4, eyeLookInRight: -0.2 });
});
test('a blink difference of 0.25 gives both eyes the same value', () => {
  const { shapes } = face(blinkPair(0.5, 0.25));
  expect(shapes.eyeBlinkLeft).toBeCloseTo(0.375, 4);
  expect(shapes.eyeBlinkRight).toBe(shapes.eyeBlinkLeft);
});
test('a blink difference of 0.28 leaves only 12 percent of the original gap', () => {
  const { shapes } = face(blinkPair(0.53, 0.25));
  // Projection and iterative pose recovery slightly perturb the input gap.
  expect(Math.abs(shapes.eyeBlinkLeft - shapes.eyeBlinkRight - 0.0336)).toBeLessThan(0.0001);
});
test('a wink leaves the opposite eye fully open', () => {
  const neutral = face(blinkPair(0, 0));
  const wink = mapFace(face(blinkPair(1, 0)), neutral, options);
  expect(wink.eyeLOpen).toBe(0);
  expect(wink.eyeROpen).toBeCloseTo(1, 4);
});
test('expressions, mirrored landmarks and held gaze', () => {
  const neutral = face(project());
  function moved(ids: number[], dx: number, dy: number) {
    const p = project();
    for (const id of ids) {
      p[2 * id] += dx;
      p[2 * id + 1] += dy;
    }
    return mapFace(face(p), neutral, options);
  }
  expect(moved([320], 0, 32).mouthOpen).toBeGreaterThan(0.3);
  expect(moved([136, 511], 0, -14).eyeSmile).toBeGreaterThan(0.08);
  expect(moved([136, 511], 0, -14).mouthForm).toBeLessThan(-0.2);
  const brows = [44, 41, 13, 429, 426, 399];
  expect(moved(brows, 0, -10).browY).toBeGreaterThan(0.5);
  expect(moved(brows, 0, 10).browY).toBeLessThan(-0.5);
  expect(moved([291, 292, 293, 294, 295, 296, 297, 298], 8, 0).gazeX).toBeLessThan(-0.2);
  const p = project();
  for (const id of [170, 171, 172]) p[2 * id + 1] += 17;
  const wink = mapFace(face(p), neutral, options);
  expect(wink.eyeLOpen).toBe(0);
  expect(wink.eyeROpen).toBeCloseTo(1, 5);
  expect(readFace(gnmFace(p, 640, 480, [0.3, -0.1])!)!.shapes).toMatchObject({
    eyeLookOutLeft: 0.3,
    eyeLookInRight: -0.1,
  });
  const mirrored = p.slice();
  for (let i = 0; i < 729; i++) mirrored[2 * i] = 640 - p[2 * i];
  for (const [a, b] of [
    [170, 541],
    [171, 542],
    [172, 543],
    [177, 548],
    [178, 549],
    [179, 550],
    [175, 546],
    [197, 568],
    [86, 469],
    [44, 429],
    [41, 426],
    [13, 399],
    [136, 511],
    ...Array.from({ length: 8 }, (_, i) => [291 + i, 647 + i]),
  ]) {
    for (const [i, j] of [
      [a, b],
      [b, a],
    ]) {
      mirrored[2 * i] = 640 - p[2 * j];
      mirrored[2 * i + 1] = p[2 * j + 1];
    }
  }
  const m = mapFace(face(mirrored), neutral, options);
  expect(m.eyeLOpen).toBeCloseTo(1);
  expect(m.eyeROpen).toBe(0);
});
test('calibration and signed shapes leave legacy clamping intact', () => {
  const result = gnmFace(project(15, 5, 3), 640, 480)!;
  const pose = new FacePose();
  pose.update(result, 0);
  expect(pose.calibrate(0)).toBe(true);
  expect(pose.sample(1, 1, options).params).toMatchObject({ angleX: 0, browY: 0, gazeX: 0, mouthOpen: 0 });
  result.faceBlendshapes[0].categories = [
    { categoryName: 'a', score: -3 },
    { categoryName: 'b', score: 3 },
  ];
  expect(readFace(result)?.shapes).toEqual({ a: -2, b: 2 });
  delete result.signedShapes;
  expect(readFace(result)?.shapes).toEqual({ a: 0, b: 1 });
});
test('reject invalid and inconsistent points', () => {
  for (const offset of [NaN, Infinity, 300]) {
    const p = project();
    p[10] += offset;
    expect(gnmFace(p, 640, 480)).toBeNull();
  }
  expect(gnmFace(new Float32Array(1458), 640, 480)).toBeNull();
});
