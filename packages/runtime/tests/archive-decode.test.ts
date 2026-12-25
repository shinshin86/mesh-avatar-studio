import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { createMeshAvatar, loadMeshAvatar, openAvatar, packAvatar } from 'mesh-avatar';
import { sampleFiles } from './avatar-fixture';
import { getArchiveAssets } from '../src/format/archive-assets';

const destroy = vi.fn(), addLayer = vi.fn(() => ({}));
vi.mock('../src/engine/renderer.js', () => ({
  createRenderer: () => ({
    Renderer: class { destroy = destroy; addLayer = addLayer; },
    buildGrid: () => ({ rest: [], pos: [] }),
  }),
}));

const archive = packAvatar(sampleFiles()), canvas = {} as HTMLCanvasElement;
const bitmap = () => ({ width: 1, height: 1, close: vi.fn() });
const decoded: ReturnType<typeof bitmap>[] = [];
const decode = vi.fn(async () => {
  const image = bitmap();
  decoded.push(image);
  return image;
});
beforeEach(() => {
  vi.stubGlobal('document', { createElement: () => ({
    getContext: () => ({ drawImage() {}, getImageData: () => ({ data: new Uint8Array(4) }) }),
  }) });
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  vi.stubGlobal('createImageBitmap', decode);
  vi.stubGlobal('fetch', vi.fn());
  vi.spyOn(URL, 'createObjectURL');
});
afterEach(() => {
  decoded.length = 0;
  vi.restoreAllMocks();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

test('direct and shared loads own independent premultiplied bitmaps and JSON', async () => {
  const pkg = await openAvatar(archive);
  const store = getArchiveAssets(pkg.assets)!;
  expect(store.readJson('layers.json')).not.toBe(store.readJson('layers.json'));
  const a = await createMeshAvatar(canvas, { rig: pkg.rig, assets: pkg.assets, manual: true });
  const count = decoded.length;
  expect(decode).toHaveBeenCalledWith(expect.objectContaining({ type: 'image/png' }),
    { imageOrientation: 'from-image', premultiplyAlpha: 'premultiply' });
  const b = await loadMeshAvatar(canvas, pkg, { manual: true });
  a.destroy(); a.destroy();
  decoded.forEach((image, i) => expect(image.close).toHaveBeenCalledTimes(i < count ? 1 : 0));
  const c = await loadMeshAvatar(canvas, pkg, { manual: true });
  expect(decoded).toHaveLength(count * 3);
  expect(fetch).not.toHaveBeenCalled();
  expect(URL.createObjectURL).not.toHaveBeenCalled();
  const url = pkg.assets['base.png'], revoke = vi.spyOn(URL, 'revokeObjectURL');
  b.destroy(); c.destroy(); pkg.release();
  expect(revoke).toHaveBeenCalledExactlyOnceWith(url);
  for (const image of decoded) expect(image.close).toHaveBeenCalledOnce();
  await expect(loadMeshAvatar(canvas, pkg)).rejects.toThrow(/released/);
});

test('fallback decodes full PNG data URLs without cached URL loads', async () => {
  vi.stubGlobal('createImageBitmap', undefined);
  const sources: string[] = [];
  vi.stubGlobal('Image', class {
    width = 1; height = 1;
    onload = () => {};
    set src(value: string) { sources.push(value); this.onload(); }
  });
  const avatar = await loadMeshAvatar(canvas, archive, { manual: true });
  avatar.destroy();
  expect(sources.every(src => src.startsWith('data:image/png;base64,'))).toBe(true);
  expect(Buffer.from(sources[0].split(',')[1], 'base64').equals(sampleFiles()['built/base.png'])).toBe(true);
  expect(fetch).not.toHaveBeenCalled();
  expect(URL.createObjectURL).not.toHaveBeenCalled();
});

test('fallback errors identify the archive entry without exposing the data URL', async () => {
  vi.stubGlobal('createImageBitmap', undefined);
  vi.stubGlobal('Image', class {
    onerror = () => {};
    set src(_value: string) { this.onerror(); }
  });
  await expect(loadMeshAvatar(canvas, archive)).rejects.toThrow(/^failed to load base\.png$/);
});

test('a rejected decode closes completed and in-flight siblings', async () => {
  const late = bitmap();
  let resolve!: (image: typeof late) => void;
  decode.mockImplementationOnce(() => new Promise(done => { resolve = done; }))
    .mockRejectedValueOnce(new Error('corrupt PNG'));
  await expect(loadMeshAvatar(canvas, archive)).rejects.toThrow('corrupt PNG');
  expect(decoded.length).toBeGreaterThan(0);
  for (const image of decoded) expect(image.close).toHaveBeenCalledOnce();
  resolve(late);
  await Promise.resolve();
  expect(late.close).toHaveBeenCalledOnce();
});

test('a renderer setup error destroys GL resources and closes decoded images', async () => {
  addLayer.mockImplementationOnce(() => { throw new Error('texture failed'); });
  await expect(loadMeshAvatar(canvas, archive)).rejects.toThrow('texture failed');
  expect(destroy).toHaveBeenCalledOnce();
  for (const image of decoded) expect(image.close).toHaveBeenCalledOnce();
});

test('a failed optional sprite batch releases only its images before avatar destruction', async () => {
  const pkg = await openAvatar(archive);
  const store = getArchiveAssets(pkg.assets)!;
  const read = store.readBytes;
  const sprites: typeof decoded = [];
  let spriteIndex = 0;
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(store, 'readBytes').mockImplementation(name => {
    if (name.startsWith('sprites/')) {
      if (spriteIndex++ === 1) {
        // The remaining sprite decodes still start in the same Promise.all batch.
        decode.mockRejectedValueOnce(new Error('bad sprite'));
      } else {
        const image = bitmap();
        sprites.push(image);
        decode.mockResolvedValueOnce(image);
      }
    }
    return read(name);
  });
  const avatar = await loadMeshAvatar(canvas, pkg, { manual: true });
  expect(warn).toHaveBeenCalledWith('eye / mouth sprites not loaded:', expect.any(Error));
  expect(sprites.length).toBeGreaterThan(2);
  for (const image of sprites) expect(image.close).toHaveBeenCalledOnce();
  for (const image of decoded) expect(image.close).not.toHaveBeenCalled();
  avatar.destroy();
  for (const image of [...sprites, ...decoded]) expect(image.close).toHaveBeenCalledOnce();
  pkg.release();
});
