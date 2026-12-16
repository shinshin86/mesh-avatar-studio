import { afterEach, expect, test, vi } from 'vitest';
import fixture from '../samples/miko-qipao/rig.json';
import { createMeshAvatar, loadMeshAvatar, parseRig, type AvatarPackage, type MeshAvatarViewport } from 'mesh-avatar';
import { parseViewport, viewTransform } from '../packages/runtime/src/engine/view.js';
import { createRig } from '../packages/runtime/src/engine/rig.js';

type Fit = 'contain' | 'cover';
interface FakeCanvas { clientWidth: number; clientHeight: number; width: number; height: number; getContext(): unknown }
interface TestRenderer {
  canvas: FakeCanvas; viewport: MeshAvatarViewport | null; pxScale: number; pxOff: [number, number];
  scale: [number, number]; offset: [number, number];
  resize(): void; setViewport(viewport: unknown): void; toImage(cx: number, cy: number): [number, number] | null;
}

const { renderers } = vi.hoisted(() => ({ renderers: [] as TestRenderer[] }));

// createMeshAvatar keeps the real Renderer (options, resize, setViewport, toImage); only uploading
// and drawing layers on the GPU is stubbed.
vi.mock('../packages/runtime/src/engine/renderer.js', async importOriginal => {
  const actual = await importOriginal<typeof import('../packages/runtime/src/engine/renderer.js')>();
  return {
    ...actual,
    createRenderer: (...args: Parameters<typeof actual.createRenderer>) => {
      const { Renderer } = actual.createRenderer(...args);
      return {
        buildGrid: () => ({ rest: [], pos: [] }),
        Renderer: function (...rendererArgs: ConstructorParameters<typeof Renderer>) {
          const renderer = new Renderer(...rendererArgs);
          Object.assign(renderer, {
            addLayer: (_name: string, _image: unknown, mesh: unknown) => ({ mesh, visible: true, alpha: 1 }),
            draw: () => renderer.resize(),
            destroy: () => {},
          });
          renderers.push(renderer as unknown as TestRenderer);
          return renderer;
        },
      };
    },
  };
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); renderers.length = 0; });

const rig = parseRig(fixture);
const IMG = { w: fixture.image.width, h: fixture.image.height };

// Renderer.resize() before the viewport option, copied unchanged.
function fitted(w: number, h: number, img: { w: number; h: number }, pad: { top: number; side: number }, fit: Fit | undefined) {
  const s = (fit === 'cover' ? Math.max : Math.min)(w / (img.w * (1 + 2 * pad.side)), h / (img.h * (1 + pad.top)));
  const ox = (w - img.w * s) / 2, oy = (h - img.h * s) / (fit === 'cover' ? 2 : 1);
  return { s, ox, oy };
}

// Repeatable pseudo-random numbers.
function random(seed: number) {
  let x = seed >>> 0;
  return () => ((x = (x * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

function fakeCanvas(clientWidth: number, clientHeight: number): FakeCanvas {
  // Every WebGL call succeeds and does nothing; constants are 0.
  const gl = new Proxy({}, { get: (_target, key) => (typeof key === 'string' && /^[A-Z0-9_]+$/.test(key) ? 0 : () => ({})) });
  return { clientWidth, clientHeight, width: 0, height: 0, getContext: () => gl };
}

async function newRenderer(canvas: FakeCanvas, options: { padTop?: number; padSide?: number; fit?: Fit; viewport?: MeshAvatarViewport | null } = {}) {
  const { createRenderer } = await vi.importActual<typeof import('../packages/runtime/src/engine/renderer.js')>('../packages/runtime/src/engine/renderer.js');
  const { Renderer } = createRenderer(createRig(rig), rig);
  return new Renderer(canvas as unknown as HTMLCanvasElement, options) as unknown as TestRenderer;
}

function stubBrowser(devicePixelRatio = 1) {
  vi.stubGlobal('window', { devicePixelRatio });
  vi.stubGlobal('Image', class {
    width = 1; height = 1; onload = () => {};
    set src(_value: string) { queueMicrotask(() => this.onload()); }
  });
  vi.stubGlobal('document', { createElement: () => ({ getContext: () => ({
    drawImage() {}, getImageData: () => ({ data: new Uint8Array(4) }),
  }) }) });
  vi.stubGlobal('fetch', vi.fn(async (url: string) => url.endsWith('layers.json')
    ? new Response(JSON.stringify({ layers: {} })) : new Response('', { status: 404 })));
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  vi.spyOn(console, 'warn').mockImplementation(() => {});
}

// Canvas CSS px of a source-image point, from the transform the renderer uses for drawing.
function cssOf(r: TestRenderer, [ix, iy]: [number, number]) {
  const k = r.canvas.width / r.canvas.clientWidth;
  return [(ix * r.pxScale + r.pxOff[0]) / k, (iy * r.pxScale + r.pxOff[1]) / k];
}

test('without a viewport the transform is exactly the previous fit and padding calculation', () => {
  const rnd = random(20261216);
  const fits = ['contain', 'cover', undefined] as const;
  for (let i = 0; i < 2000; i++) {
    const w = 1 + Math.round(rnd() * 3000), h = 1 + Math.round(rnd() * 3000);
    const img = { w: 200 + Math.round(rnd() * 3000), h: 200 + Math.round(rnd() * 5000) };
    const pad = { top: -0.3 + rnd() * 0.6, side: -0.45 + rnd() * 0.9 };
    const fit = fits[i % 3], cssWidth = w / (1 + rnd());
    expect(viewTransform(w, h, cssWidth, img, pad, fit, null)).toEqual(fitted(w, h, img, pad, fit));
  }
});

test('a renderer without a viewport keeps the previous scale and offset for each device pixel ratio', async () => {
  for (const dpr of [1, 1.25, 1.5, 2, 3]) {
    vi.stubGlobal('window', { devicePixelRatio: dpr });
    for (const fit of ['contain', 'cover'] as const) for (const [cw, ch] of [[640, 480], [333, 517], [1, 1]]) {
      const canvas = fakeCanvas(cw, ch), r = await newRenderer(canvas, { padTop: rig.view.padTop, padSide: rig.view.padSide, fit });
      r.resize();
      const used = Math.min(dpr, 2), w = Math.round(cw * used), h = Math.round(ch * used);
      const { s, ox, oy } = fitted(w, h, IMG, { top: rig.view.padTop, side: rig.view.padSide }, fit);
      expect([canvas.width, canvas.height]).toEqual([w, h]);
      expect(r.pxScale).toBe(s);
      expect(r.pxOff).toEqual([ox, oy]);
      expect(r.scale).toEqual([2 * s / w, -2 * s / h]);
      expect(r.offset).toEqual([-1 + 2 * ox / w, 1 - 2 * oy / h]);
    }
  }
});

test('a viewport puts (x, y) at the top-left corner and shows one image pixel at scale CSS pixels', () => {
  // A 400 x 800 CSS px canvas at a device pixel ratio of 2 (800 x 1600 canvas px).
  const { s, ox, oy } = viewTransform(800, 1600, 400, IMG, { top: 0, side: 0 }, 'contain', { scale: 0.5, x: 100, y: 200 });
  expect(s).toBe(1);
  expect([100 * s + ox, 200 * s + oy]).toEqual([0, 0]);
  expect([(900 * s + ox) / 2, (1000 * s + oy) / 2]).toEqual([400, 400]);
  // fit and padding do not change a viewport.
  expect(viewTransform(800, 1600, 400, IMG, { top: 0.2, side: -0.3 }, 'cover', { scale: 0.5, x: 100, y: 200 })).toEqual({ s, ox, oy });
});

test('viewport mapping and toImage are inverse for fractional and rounded device pixel ratios', async () => {
  const viewport = { scale: 0.37, x: 412.5, y: -31.25 };
  const points: [number, number][] = [[412.5, -31.25], [0, 0], [627, 640], [1254, 1254], [-50, 2000]];
  for (const dpr of [1, 1.25, 1.5, 1.75, 2, 2.625]) for (const [cw, ch] of [[333, 517], [401, 299], [1080, 1342]]) {
    vi.stubGlobal('window', { devicePixelRatio: dpr });
    const canvas = fakeCanvas(cw, ch), r = await newRenderer(canvas, { viewport });
    r.resize();
    // The rounded canvas size gives a ratio that is not exactly the device pixel ratio (e.g. 333 x 1.5).
    expect(canvas.width).toBe(Math.round(cw * Math.min(dpr, 2)));
    for (const point of points) {
      const [cx, cy] = cssOf(r, point);
      expect(cx).toBeCloseTo((point[0] - viewport.x) * viewport.scale, 9);
      expect(cy).toBeCloseTo((point[1] - viewport.y) * viewport.scale, 9);
      const back = r.toImage(cx, cy)!;
      expect(back[0]).toBeCloseTo(point[0], 9);
      expect(back[1]).toBeCloseTo(point[1], 9);
    }
    // The drawing transform (clip space) puts (x, y) at the top-left corner.
    expect(viewport.x * r.scale[0] + r.offset[0]).toBeCloseTo(-1, 12);
    expect(viewport.y * r.scale[1] + r.offset[1]).toBeCloseTo(1, 12);
  }
});

test('setViewport switches, follows canvas resizes, and null restores the exact fitted transform', async () => {
  vi.stubGlobal('window', { devicePixelRatio: 1.5 });
  const canvas = fakeCanvas(500, 700), r = await newRenderer(canvas, { padTop: -0.05, padSide: 0.1, fit: 'cover' });
  r.resize();
  const before = { pxScale: r.pxScale, pxOff: r.pxOff, scale: r.scale, offset: r.offset };
  r.setViewport({ scale: 2, x: 300, y: 120 });
  r.resize();
  expect(cssOf(r, [300, 120])).toEqual([0, 0]);
  expect(r.toImage(0, 0)).toEqual([300, 120]);
  r.setViewport({ scale: 0.25, x: -100, y: 50 });
  r.resize();
  expect(cssOf(r, [-100, 50])).toEqual([0, 0]);
  expect(cssOf(r, [300, 450])[0]).toBeCloseTo(100, 9);
  // A layout change keeps the viewport in CSS px; only the canvas size changes.
  canvas.clientWidth = 801; canvas.clientHeight = 333;
  r.resize();
  expect(canvas.width).toBe(Math.round(801 * 1.5));
  expect(cssOf(r, [300, 450])[0]).toBeCloseTo(100, 9);
  expect(cssOf(r, [300, 450])[1]).toBeCloseTo(100, 9);
  canvas.clientWidth = 500; canvas.clientHeight = 700;
  r.setViewport(null);
  r.resize();
  expect({ pxScale: r.pxScale, pxOff: r.pxOff, scale: r.scale, offset: r.offset }).toEqual(before);
  r.setViewport({ scale: 1, x: 0, y: 0 });
  r.setViewport(undefined);
  r.resize();
  expect(r.pxScale).toBe(before.pxScale);
});

test('a canvas with zero width still gets a finite image scale and offset, and the viewport applies once it has a size', async () => {
  // Only viewTransform, pxScale and pxOff are covered here. With a zero-size canvas the clip-space scale
  // (divided by the canvas size) and toImage (divided by clientWidth) behave as they did before this change.
  expect(viewTransform(0, 0, 0, IMG, { top: 0, side: 0 }, 'contain', { scale: 2, x: 10, y: 5 })).toEqual({ s: 2, ox: -20, oy: -10 });
  vi.stubGlobal('window', { devicePixelRatio: 2 });
  const canvas = fakeCanvas(0, 0), r = await newRenderer(canvas, { viewport: { scale: 2, x: 10, y: 5 } });
  r.resize();
  expect([r.pxScale, ...r.pxOff].every(Number.isFinite)).toBe(true);
  canvas.clientWidth = 300; canvas.clientHeight = 200;
  r.resize();
  expect(cssOf(r, [10, 5])).toEqual([0, 0]);
  expect(cssOf(r, [20, 5])[0]).toBeCloseTo(20, 12);
});

test('invalid viewports are rejected and leave the current viewport in place', async () => {
  expect(parseViewport(null)).toBeNull();
  expect(parseViewport(undefined)).toBeNull();
  expect(parseViewport({ scale: 1.5, x: -2, y: 3.25, extra: true })).toEqual({ scale: 1.5, x: -2, y: 3.25 });
  for (const value of [
    { scale: 0, x: 0, y: 0 }, { scale: -1, x: 0, y: 0 }, { scale: NaN, x: 0, y: 0 }, { scale: Infinity, x: 0, y: 0 },
    { scale: '1', x: 0, y: 0 }, { x: 0, y: 0 }, { scale: 1, x: NaN, y: 0 }, { scale: 1, x: 0, y: -Infinity },
    { scale: 1, x: '0', y: 0 }, { scale: 1, x: 0 }, 1, 'viewport', true,
  ]) expect(() => parseViewport(value), JSON.stringify(value)).toThrow(/viewport/);
  vi.stubGlobal('window', { devicePixelRatio: 1 });
  await expect(newRenderer(fakeCanvas(100, 100), { viewport: { scale: 0, x: 0, y: 0 } })).rejects.toThrow('viewport.scale');
  const r = await newRenderer(fakeCanvas(100, 100), { viewport: { scale: 2, x: 1, y: 1 } });
  expect(() => r.setViewport({ scale: 1, x: Infinity, y: 0 })).toThrow('viewport.x and viewport.y');
  expect(r.viewport).toEqual({ scale: 2, x: 1, y: 1 });
});

test('createMeshAvatar and loadMeshAvatar accept a viewport, and avatar.setViewport changes and clears it', async () => {
  stubBrowser(1.5);
  const options = { rig, assetsBase: 'https://example.test/viewport/', manual: true } as const;
  const plain = await createMeshAvatar(fakeCanvas(480, 640) as unknown as HTMLCanvasElement, options);
  const fit = renderers.at(-1)!;
  fit.resize();
  const fittedTransform = { pxScale: fit.pxScale, pxOff: fit.pxOff };
  expect(fit.viewport).toBeNull();
  plain.destroy();

  const viewport = { scale: 0.8, x: 200, y: 90 };
  const avatar = await createMeshAvatar(fakeCanvas(480, 640) as unknown as HTMLCanvasElement, { ...options, viewport });
  try {
    const r = renderers.at(-1)!;
    expect(r.viewport).toEqual(viewport);
    avatar.advance(0);
    expect(cssOf(r, [200, 90])).toEqual([0, 0]);
    avatar.setViewport({ scale: 1, x: 10, y: 20 });
    avatar.advance(0);
    expect(cssOf(r, [10, 20])).toEqual([0, 0]);
    expect(r.toImage(30, 40)![0]).toBeCloseTo(40, 9);
    expect(() => avatar.setViewport({ scale: -1, x: 0, y: 0 })).toThrow('viewport.scale');
    expect(r.viewport).toEqual({ scale: 1, x: 10, y: 20 });
    avatar.setViewport(null);
    avatar.advance(0);
    expect({ pxScale: r.pxScale, pxOff: r.pxOff }).toEqual(fittedTransform);
  } finally { avatar.destroy(); }
  await expect(createMeshAvatar(fakeCanvas(480, 640) as unknown as HTMLCanvasElement, { ...options, viewport: { scale: 0, x: 0, y: 0 } }))
    .rejects.toThrow('viewport.scale');

  // loadMeshAvatar passes the option through to createMeshAvatar.
  const assets = new Proxy({}, { get: (_target, name) => `https://example.test/package/${String(name)}` }) as Record<string, string>;
  const pkg = { manifest: {}, rig, assets, release() {} } as unknown as AvatarPackage;
  const loaded = await loadMeshAvatar(fakeCanvas(480, 640) as unknown as HTMLCanvasElement, pkg, { manual: true, viewport });
  try { expect(renderers.at(-1)!.viewport).toEqual(viewport); } finally { loaded.destroy(); }
});
