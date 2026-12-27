import type { FaceResult } from './tracking';

// Centimetres from MediaPipe canonical_face_model.obj (Apache-2.0, see vendor/gnm).
// Positive X is the subject's left. Input is unmirrored, in image pixels.
export const anchors = [
  [5, 0, 3.271027, 5.236015],
  [8, 0, -1.126865, 7.475604],
  [175, 4.445859, 2.663991, 3.173422],
  [546, -4.445859, 2.663991, 3.173422],
  [197, 1.856432, 2.585245, 3.757904],
  [568, -1.856432, 2.585245, 3.757904],
  [147, 0, -2.089024, 6.058267],
  [86, 7.664182, 0.673132, -2.435867],
  [469, -7.664182, 0.673132, -2.435867],
  [67, 0, 8.261778, 4.481535],
];
const sum = (v: number[]) => v.reduce((a, b) => a + b, 0);
const mean = (v: number[]) => sum(v) / v.length;
const dot = (a: number[], b: number[]) => sum(a.map((x, i) => x * b[i]));
const cross = ([x, y, z]: number[], [a, b, c]: number[]) => [y * c - z * b, z * a - x * c, x * b - y * a];
const center = [1, 2, 3].map((j) => mean(anchors.map((row) => row[j])));
const Y = anchors.map((row) => row.slice(1).map((x, j) => x - center[j]));
// Precompute pinv(Y) = inverse(Y'Y) Y' using the reciprocal basis.
const columns = center.map((_, j) => Y.map((row) => row[j]));
const gram = columns.map((a) => columns.map((b) => dot(a, b)));
const pinv = gram.map((row, i) => {
  const cofactor = cross(gram[(i + 1) % 3], gram[(i + 2) % 3]);
  return Y.map((y) => dot(cofactor, y) / dot(cofactor, row));
});

function fit(q: (id: number) => number[], focal: number) {
  const points = anchors.map(([id]) => q(id));
  let weights = points.map(() => 1);
  let u: number[] = [],
    v: number[] = [],
    depth: number[] = [],
    t0: number[] = [],
    k = 0;
  for (let step = 0; step < 6; step++) {
    const t = [0, 1].map((j) => points.map((p, i) => p[j] * weights[i]));
    t0 = t.map(mean);
    const [a, b] = t.map((row, i) => {
      const delta = row.map((x) => x - t0[i]);
      return pinv.map((r) => dot(r, delta));
    });
    // Polar factor (AA')^(-1/2) A for a 2x3 matrix. d is the product of singular values.
    const aa = dot(a, a),
      ab = dot(a, b),
      bb = dot(b, b),
      d = Math.sqrt(aa * bb - ab * ab);
    k = Math.sqrt(aa + bb + 2 * d) / 2;
    if (!(k > 1e-6 && d > 1e-12 && Number.isFinite(k))) return null;
    u = a.map((x, j) => ((bb + d) * x - ab * b[j]) / (2 * k * d));
    v = b.map((x, j) => ((aa + d) * x - ab * a[j]) / (2 * k * d));
    depth = cross(u, v);
    weights = Y.map((y) => 1 - (dot(y, depth) * k) / focal);
  }
  const error =
    mean(
      Y.map((y, i) =>
        Math.hypot(
          (dot(y, u) * k + t0[0]) / weights[i] - points[i][0],
          (dot(y, v) * k + t0[1]) / weights[i] - points[i][1]
        )
      )
    ) / k;
  if (!(error <= 1.5) || Math.abs(depth[2]) < 1e-6 || ![...u, ...v, ...depth].every(Number.isFinite)) return null;

  function front(id: number, z: number) {
    const [px, py] = q(id),
      dz = z - center[2];
    let x = 0,
      y = 0;
    for (let step = 0; step < 4; step++) {
      const w = 1 - (dot(depth, [x, y, dz]) * k) / focal;
      const a = (px * w - t0[0]) / k - u[2] * dz,
        b = (py * w - t0[1]) / k - v[2] * dz;
      x = (a * v[1] - b * u[1]) / depth[2];
      y = (b * u[0] - a * v[0]) / depth[2];
    }
    return [x + center[0], y + center[1]];
  }
  return { front, data: [...u.flatMap((x, j) => [x, v[j], depth[j], 0]), 0, 0, 0, 1] };
}

export function gnmFace(p: Float32Array, width: number, height: number, gaze = [0, 0]): FaceResult | null {
  if (p.length !== 1458 || !p.every(Number.isFinite) || !(width > 0 && height > 0)) return null;
  const pose = fit(
    (i) => [p[2 * i] - width / 2, height / 2 - p[2 * i + 1]],
    height / 2 / Math.tan((31.5 * Math.PI) / 180)
  );
  if (!pose) return null;
  const { front, data } = pose;
  const average = (first: number, count: number, z: number, axis: number) =>
    mean(Array.from({ length: count }, (_, i) => front(first + i, z)[axis]));
  const upper = front(311, 5.219482)[1],
    lower = front(320, 5.404754)[1];
  function side(
    outer: number,
    inner: number,
    top: number,
    bottom: number,
    iris: number,
    brow: number[],
    corner: number
  ) {
    const [x, y] = front(outer, 3.173422),
      [ix, iy] = front(inner, 3.757904);
    const width = Math.hypot(x - ix, y - iy);
    const gap = average(top, 3, 3.876973, 1) - average(bottom, 3, 3.775704, 1);
    // Soften natural squints while preserving full closure and wide-open eyes.
    const c = 1 - (gap / width - 0.01) / 0.28;
    const [inside, middle, outside] = brow.map(
      (id, i) => front(id, [5.106035, 4.550454, 3.363159][i])[1] - (y + iy) / 2
    );
    const [mx, my] = front(corner, 4.283884);
    return {
      blink: c > 0 ? c ** 1.5 : c,
      look: (average(iris, 8, 3.775704, 0) - (x + ix) / 2) / width / 0.35,
      inside,
      middle,
      outerUp: ((middle + outside) / 2 - 1.51) / 0.8,
      mouth: Math.abs(mx),
      smile: ((Math.abs(mx) - 2.65) / 0.6) * 0.6 + ((my - (upper + lower) / 2 + 0.3) / 0.6) * 0.4,
    };
  }
  const l = side(175, 197, 170, 177, 291, [44, 41, 13], 136),
    r = side(546, 568, 541, 548, 647, [429, 426, 399], 511);
  const hold = l.blink > 0.7 || r.blink > 0.7;
  // Keep measurement noise from switching just one half-closed eye sprite, but preserve winks.
  const difference = Math.abs(l.blink - r.blink);
  const share = Math.max(0, Math.min(1, (0.5 - difference) / 0.25));
  const sharedBlink = ((l.blink + r.blink) / 2) * share;
  // Vertical gaze has too little verified range. Cheek squint, lip closure,
  // funnel and stretch lack reliable measurements and stay neutral.
  const shapes = {
    eyeBlinkLeft: l.blink * (1 - share) + sharedBlink,
    eyeBlinkRight: r.blink * (1 - share) + sharedBlink,
    eyeLookOutLeft: hold ? gaze[0] : l.look,
    eyeLookInRight: hold ? gaze[1] : r.look,
    jawOpen: (upper - lower) / 3.2,
    mouthSmileLeft: l.smile,
    mouthSmileRight: r.smile,
    mouthPucker: Math.max(0, (2.3 - (l.mouth + r.mouth) / 2) / 0.7),
    browInnerUp: (mean([l.inside, l.middle, r.inside, r.middle]) - 1.27) / 0.75,
    browOuterUpLeft: l.outerUp,
    browOuterUpRight: r.outerUp,
  };
  if (!Object.values(shapes).every(Number.isFinite)) return null;
  const categories = Object.entries(shapes).map(([categoryName, value]) => ({
    categoryName,
    score: Math.max(-2, Math.min(2, value)),
  }));
  return {
    signedShapes: true,
    faceLandmarks: [[]],
    faceBlendshapes: [{ categories }],
    facialTransformationMatrixes: [{ data }],
  };
}
