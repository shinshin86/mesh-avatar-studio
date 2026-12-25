import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { PNG } from 'pngjs';
import { packAvatar } from '../packages/runtime/src/format/zip';
import { sampleFiles } from '../packages/runtime/tests/avatar-fixture';
import { samplePresent, sampleSkipReason } from './sample';

function markedArchive() {
  const files = sampleFiles();
  const marker = new PNG({ width: 1254, height: 1254 });
  marker.data.fill(0);
  for (let y = 20; y < 140; y++) {
    for (let x = 20; x < 140; x++) {
      if (x < 80 && y < 80) marker.data.set([255, 0, 0, 255], (y * marker.width + x) * 4);
      if (x >= 80 && y >= 80) marker.data.set([0, 255, 0, 128], (y * marker.width + x) * 4);
    }
  }
  files['built/overlays/marker.png'] = PNG.sync.write(marker);
  files['built/overlays/overlays.json'] = new TextEncoder().encode(JSON.stringify({
    version: 1, overlays: [{ name: 'marker', file: 'marker.png' }],
  }));
  return Buffer.from(packAvatar(files)).toString('base64');
}

test('embedded archives render and release their images under connect-src none', async ({ page }) => {
  test.skip(!samplePresent, sampleSkipReason);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/archive-csp.html', route => route.fulfill({
    contentType: 'text/html', headers: { 'Content-Security-Policy': "connect-src 'none'" },
    body: '<!doctype html><style>canvas {width:627px;height:627px}</style><body></body>',
  }));
  await page.goto('/archive-csp.html');
  const result = await page.evaluate(async encoded => {
    const violations: string[] = [];
    document.addEventListener('securitypolicyviolation', event => violations.push(event.blockedURI));
    const path = '/packages/runtime/src/index.ts';
    const { loadMeshAvatar, openAvatar, createMeshAvatar }: typeof import('mesh-avatar') = await import(path);
    const bytes = Uint8Array.from(atob(encoded), c => c.charCodeAt(0));
    let fetches = 0, urls = 0, created = 0, closed = 0;
    const fetch = window.fetch, url = URL.createObjectURL, decode = window.createImageBitmap;
    window.fetch = (...args) => { fetches++; return fetch(...args); };
    URL.createObjectURL = input => { urls++; return url(input); };
    window.createImageBitmap = new Proxy(decode, {
      async apply(target, receiver, args) {
        const bitmap: ImageBitmap = await Reflect.apply(target, receiver, args);
        created++;
        const close = bitmap.close.bind(bitmap);
        bitmap.close = () => { closed++; close(); };
        return bitmap;
      },
    });
    const canvas = () => document.body.appendChild(document.createElement('canvas'));
    const options = { manual: true, viewport: { x: 0, y: 0, scale: 0.5 } };
    const c = canvas();
    function frame(avatar: import('mesh-avatar').MeshAvatar, element = c) {
      avatar.advance(0);
      const copy = document.createElement('canvas');
      copy.width = element.width; copy.height = element.height;
      const ctx = copy.getContext('2d')!;
      ctx.drawImage(element, 0, 0);
      return ctx;
    }
    const visible = (ctx: CanvasRenderingContext2D) =>
      ctx.getImageData(0, 0, ctx.canvas.width, ctx.canvas.height).data.some((v, i) => i % 4 === 3 && v === 255);
    const frames = [];
    for (const source of [bytes, bytes.buffer, new Blob([bytes])]) {
      const avatar = await loadMeshAvatar(c, source, options);
      frames.push(visible(frame(avatar)));
      avatar.destroy();
    }

    const pkg = await openAvatar(bytes);
    const a = await createMeshAvatar(c, { ...options, rig: pkg.rig, assets: pkg.assets });
    const second = canvas();
    const b = await loadMeshAvatar(second, pkg, options);
    const neutral = frame(a);
    const scale = neutral.canvas.width / 627;
    const pixel = (ctx: CanvasRenderingContext2D, x: number, y: number) =>
      [...ctx.getImageData(x * scale, y * scale, 1, 1).data];
    a.setOverlays(['marker']);
    const marked = frame(a);
    const colors = [pixel(marked, 25, 25), pixel(marked, 55, 55), pixel(marked, 55, 25), pixel(marked, 25, 55)];
    a.setOverlays([]);
    const hidden = pixel(frame(a), 25, 25);
    a.setParameters({ eyeROpen: 0, eyeLOpen: 0, mouthOpen: 1 });
    a.advance(0.15);
    const eyes = (ctx: CanvasRenderingContext2D) =>
      ctx.getImageData(200 * scale, 165 * scale, 200 * scale, 105 * scale).data;
    const before = eyes(neutral);
    const changed = eyes(frame(a)).filter((v, i) => Math.abs(v - before[i]) > 50).length;
    a.destroy();
    frames.push(visible(frame(b, second)));
    b.setLighting({ enabled: true });
    frames.push(visible(frame(b, second)));
    const third = await loadMeshAvatar(c, pkg, options);
    frames.push(visible(frame(third)));
    third.destroy(); b.destroy(); pkg.release();
    const shared = { created, closed };

    const invalid = canvas();
    invalid.getContext('2d'); // Prevent WebGL initialization after decoding the required PNGs.
    let failure = '';
    try { await loadMeshAvatar(invalid, bytes, options); }
    catch (err) { failure = String(err); }
    Object.defineProperty(window, 'createImageBitmap', { value: undefined });
    const fallback = await loadMeshAvatar(c, bytes, options);
    const fallbackFrame = frame(fallback);
    frames.push(visible(fallbackFrame));
    const { width, height } = neutral.canvas;
    const direct = neutral.getImageData(0, 0, width, height).data;
    const matchesNeutral = fallbackFrame.canvas.width === width && fallbackFrame.canvas.height === height &&
      fallbackFrame.getImageData(0, 0, width, height).data.every((value, i) => value === direct[i]);
    fallback.destroy();
    await new Promise(requestAnimationFrame);
    return { matchesNeutral, frames, shared, created, closed, failure, changed, colors, hidden, fetches, urls, violations };
  }, markedArchive());
  expect(errors).toEqual([]);
  expect(result).toMatchObject({ frames: Array(7).fill(true), fetches: 0, urls: 0, violations: [],
    colors: [[255, 0, 0, 255], [0, 255, 0, 128], [0, 0, 0, 0], [0, 0, 0, 0]], hidden: [0, 0, 0, 0] });
  expect(result.matchesNeutral).toBe(true);
  expect(result.changed).toBeGreaterThan(100);
  expect(result.shared.created).toBeGreaterThan(0);
  expect(result.shared.closed).toBe(result.shared.created);
  expect(result.failure).toContain('WebGL2 is not available');
  expect(result.created).toBeGreaterThan(result.shared.created);
  expect(result.closed).toBe(result.created);
});

test('the documented embedded page renders with the standalone element under connect-src none', async ({ page }) => {
  test.skip(!samplePresent, sampleSkipReason);
  const read = (path: string) => readFile(new URL(`../${path}`, import.meta.url), 'utf8');
  const examples = await Promise.all(['skills/create-avatar/SKILL.md', 'docs/cloud-agents.md', 'docs/cloud-agents.ja.md',
    'docs/cloud-agents.zh.md'].map(async path => /```html\n([^`]*AVATAR_BASE64[^`]*)```/.exec(await read(path))?.[1]));
  expect(examples[0]).toBeTruthy();
  expect(new Set(examples).size).toBe(1);
  const bundle = await read('packages/element/dist/standalone.js');
  const requests: string[] = [];
  // Use the unpublished build at the documented CDN URL, without sending any requests outside.
  await page.route(/^https:/, route => {
    const url = route.request().url();
    requests.push(url);
    return url.endsWith('/dist/standalone.js') ? route.fulfill({
      contentType: 'text/javascript', headers: { 'access-control-allow-origin': '*' }, body: bundle,
    }) : route.abort();
  });
  await page.route('**/embedded-page.html', route => route.fulfill({
    contentType: 'text/html', headers: { 'Content-Security-Policy': "connect-src 'none'" },
    body: `<!doctype html><script>violations = [];
      document.addEventListener('securitypolicyviolation', event => violations.push(event.blockedURI));</script>
      <style>mesh-avatar { width: 400px; }</style>${examples[0]!.replace('AVATAR_BASE64', markedArchive())}`,
  }));
  await page.goto('/embedded-page.html');
  await expect.poll(() => page.evaluate(() => !!document.querySelector('mesh-avatar')?.avatar)).toBe(true);
  const png = PNG.sync.read(await page.locator('mesh-avatar canvas').screenshot({ omitBackground: true }));
  expect(png.data.some((value, index) => index % 4 === 3 && value > 0)).toBe(true);
  expect(requests).toHaveLength(1);
  expect(await page.evaluate(() => Reflect.get(window, 'violations'))).toEqual([]);
});
