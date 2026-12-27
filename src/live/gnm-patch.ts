// Load-time workaround for GLR-Small on LiteRT.js 2.6.0 WebGPU.
// Only the in-memory copy changes. The distributed model and weight values stay intact.
//
// Two products with the same 28x10 constant reduce 28x28 features to 10x10, vertically then horizontally.
//   RESHAPE → MATMUL → TRANSPOSE → RESHAPE → MATMUL → RESHAPE → TRANSPOSE
// Both MATMUL operations can silently produce incorrect values on WebGPU.
//   1. A constant 2-D right operand causes adj_x to be ignored (google-ai-edge/LiteRT#12978).
//   2. Even with a [1,28,10] right operand, a left batch size of 10 produces incorrect values.
// Use 3-D operands with batch size one for both products. Only shapes and axis order change.
const BATCH_MATMUL = 126,
  RESHAPE = 22,
  TRANSPOSE = 39;
function reader(bytes: Uint8Array) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength),
    u32 = (p: number) => v.getUint32(p, true);
  const field = (t: number, i: number) => {
    const vt = t - v.getInt32(t, true),
      o = 4 + 2 * i;
    const f = o < v.getUint16(vt, true) ? v.getUint16(vt + o, true) : 0;
    return f ? t + f : 0;
  };
  const ref = (p: number) => p && p + u32(p);
  const vec = (p: number) => {
    const s = ref(p);
    return s ? { start: s + 4, length: u32(s) } : { start: 0, length: 0 };
  };
  const tables = (p: number) => {
    const { start, length } = vec(p);
    return Array.from({ length }, (_, i) => ref(start + 4 * i));
  };
  const ints = (p: number) => {
    const { start, length } = vec(p);
    return Array.from({ length }, (_, i) => v.getInt32(start + 4 * i, true));
  };
  return { v, u32, field, ref, vec, tables, ints };
}
export function inspect(bytes: Uint8Array) {
  const { v, u32, field, ref, vec, tables, ints } = reader(bytes),
    model = u32(0);
  const codes = tables(field(model, 1)).map((c) => {
    const a = field(c, 3),
      b = field(c, 0);
    return Math.max(a ? v.getInt32(a, true) : 0, b ? v.getInt8(b) : 0);
  });
  const buffers = tables(field(model, 4));
  return tables(field(model, 2)).map((graph) => {
    const tensors = tables(field(graph, 0)).map((t) => {
      const s = field(t, 0),
        b = field(t, 2),
        sig = field(t, 7),
        buf = buffers[b ? u32(b) : 0];
      const off = buf && field(buf, 1);
      return {
        table: t,
        shapeField: s,
        sigField: sig,
        shape: s ? ints(s) : [],
        constant: !!buf && (vec(field(buf, 0)).length > 0 || (!!off && v.getBigUint64(off, true) > 1n)),
      };
    });
    const ops = tables(field(graph, 3)).map((o) => {
      const c = field(o, 0),
        code = codes[c ? u32(c) : 0],
        opt = ref(field(o, 4));
      const flag = (i: number) => {
        const p = opt && field(opt, i);
        return !!p && v.getUint8(p) !== 0;
      };
      return {
        code,
        inputs: ints(field(o, 1)),
        outputs: ints(field(o, 2)),
        ...(code === BATCH_MATMUL ? { adjX: flag(0), adjY: flag(1) } : {}),
      };
    });
    return { tensors, ops };
  });
}
export function patchModel(bytes: Uint8Array) {
  const { u32, field, tables } = reader(bytes),
    shapes = new Map<number, number[]>(),
    datas = new Map<number, number[]>(),
    buffers = tables(field(u32(0), 4));
  let patched = 0;
  for (const { tensors, ops } of inspect(bytes)) {
    const users = (id: number) => ops.filter((o) => o.inputs.includes(id));
    type Op = (typeof ops)[number];
    const isTarget = (o: Op) =>
      o.code === BATCH_MATMUL &&
      (o.adjX || o.adjY) &&
      tensors[o.inputs[1]].constant &&
      tensors[o.inputs[1]].shape.length === 2;
    const targets = ops.filter(isTarget);
    if (!targets.length) continue;
    const unexpected = () => {
      throw new Error('Unexpected GNM graph layout');
    };
    const first = targets[0],
      chain = [ops.find((o) => o.outputs.includes(first.inputs[0]))!, first];
    while (chain[0] && chain.length < 7) {
      const next = users(chain.at(-1)!.outputs[0]);
      if (next.length !== 1) unexpected();
      chain.push(next[0]);
    }
    if (
      chain.map((o) => o?.code).join() !==
      [RESHAPE, BATCH_MATMUL, TRANSPOSE, RESHAPE, BATCH_MATMUL, RESHAPE, TRANSPOSE].join()
    )
      unexpected();
    const second = chain[4],
      rhs = first.inputs[1],
      shapeOf = (o: Op) => tensors[o.outputs[0]].shape;
    if (
      targets.length !== 2 ||
      targets[1] !== second ||
      second.inputs[1] !== rhs ||
      users(rhs).length !== 2 ||
      targets.some((o) => !o.adjX || o.adjY)
    )
      unexpected();
    const [k, n] = tensors[rhs].shape,
      [m, rest] = shapeOf(chain[0]),
      c = rest / k;
    if (
      JSON.stringify(chain.map(shapeOf)) !==
        JSON.stringify([
          [k, k * c],
          [k * c, n],
          [n, k * c],
          [n, k, c],
          [n, c, n],
          [n, 1, c, n],
          [1, n, n, c],
        ]) ||
      k !== 28 ||
      n !== 10 ||
      m !== k
    )
      unexpected();
    const setShape = (id: number, shape: number[]) => {
      if (tensors[id].sigField) unexpected();
      shapes.set(tensors[id].shapeField, shape);
    };
    const bufferOf = (t: (typeof tensors)[number]) => {
      const p = field(t.table, 2);
      return p ? u32(p) : 0;
    };
    // Rewrite shape and permutation constants only if no other operation shares them.
    const setInts = (id: number, values: number[]) => {
      const b = bufferOf(tensors[id]);
      if (users(id).length !== 1 || tensors.filter((t) => bufferOf(t) === b).length !== 1) unexpected();
      setShape(id, [values.length]);
      datas.set(field(buffers[b], 0), values);
    };
    setShape(rhs, [1, k, n]);
    // [operation index, output shape, optional shape or permutation constant]
    for (const [i, shape, ints] of [
      [0, [1, k, k * c], [1, k, k * c]],
      [1, [1, k * c, n]],
      [2, [1, k * c, n], [0, 1, 2]],
      [3, [1, k, c * n], [1, k, c * n]],
      [4, [1, c * n, n]],
      [5, [1, c, n, n], [1, c, n, n]],
      [6, [1, n, n, c], [0, 2, 3, 1]],
    ] as [number, number[], number[]?][]) {
      setShape(chain[i].outputs[0], shape);
      if (ints) setInts(chain[i].inputs[1], ints);
    }
    patched += 2;
  }
  if (patched !== 2) throw new Error('Unexpected GNM matrix operations');
  // FlatBuffers references point forward. Append the new arrays on 16-byte boundaries and redirect references.
  const jobs = [
    ...[...shapes].map(([f, a]) => [f, a, a.length] as const),
    ...[...datas].map(([f, a]) => [f, a, a.length * 4] as const),
  ];
  const base = Math.ceil(bytes.length / 16) * 16,
    out = new Uint8Array(base + 32 * jobs.length);
  out.set(bytes);
  const v = new DataView(out.buffer);
  jobs.forEach(([f, values, length], i) => {
    const at = base + 32 * i + 12;
    v.setUint32(at, length, true);
    values.forEach((x, j) => v.setInt32(at + 4 + 4 * j, x, true));
    v.setUint32(f, at - f, true);
  });
  return { bytes: out, patched };
}
