import { loadLiteRt, loadAndCompile, Tensor } from '@litertjs/core';
import { patchModel } from './gnm-patch';
import { GnmFailure, session } from './gnm-session';
import { SIZE, type Infer } from './gnm-tracker';

interface AdapterInfo {
  isFallbackAdapter?: boolean;
  description?: string;
  architecture?: string;
}
async function load(lost: () => void): Promise<Infer> {
  const gpu = (
    navigator as Navigator & { gpu?: { requestAdapter(): Promise<(AdapterInfo & { info?: AdapterInfo }) | null> } }
  ).gpu;
  const adapter = await gpu?.requestAdapter().catch(() => null);
  const info = adapter?.info;
  if (
    !adapter ||
    adapter.isFallbackAdapter ||
    info?.isFallbackAdapter ||
    /swiftshader|llvmpipe|software/i.test([info?.description, info?.architecture].join(' '))
  )
    throw new GnmFailure('gpu');
  const base = new URL('.', self.location.href);
  const response = await fetch(new URL('model.tflite', base));
  if (!response.ok) throw new GnmFailure('missing');
  const { bytes } = patchModel(new Uint8Array(await response.arrayBuffer()));
  const rt = await loadLiteRt(base.href, { threads: false, jspi: false });
  const model = await loadAndCompile(bytes, { accelerator: 'webgpu', gpuOptions: { precision: 'fp32' } });
  const device = rt.getWebGpuDevice();
  if (!device || !model.isFullyAccelerated) throw new GnmFailure('gpu');
  void device.lost.then(lost);
  return async (rgb) => {
    const input = new Tensor(rgb, [1, SIZE, SIZE, 3]);
    let out: Record<string, Tensor> | undefined;
    try {
      out = await model.run({ image: input });
      const [points, variances] = await Promise.all([out.landmarks_pixel.data(), out.landmarks_variances.data()]);
      if (!(points instanceof Float32Array && variances instanceof Float32Array))
        throw new Error('Unexpected GNM output');
      return { points: points.slice(), variances: variances.slice() };
    } finally {
      input.delete();
      if (out) for (const tensor of Object.values(out)) tensor.delete();
    }
  };
}
const receive = session(load, (message) => self.postMessage(message));
self.onmessage = (event) => receive(event.data);
