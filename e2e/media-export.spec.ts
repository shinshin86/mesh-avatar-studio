import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { expect, test, type Download, type Page } from '@playwright/test';
import { unzipSync } from 'fflate';
import { PNG } from 'pngjs';
import { dismissGuide, samplePresent, sampleSkipReason } from './sample';
import fixture from '../samples/miko-qipao/rig.json' with { type: 'json' };

const webmSignature = Uint8Array.from([0x1a, 0x45, 0xdf, 0xa3]);
const events = new WeakMap<Page, { outside: string[]; errors: string[] }>();

test.beforeEach(async ({ context, page }) => {
  test.skip(!samplePresent, sampleSkipReason);
  const observed = { outside: [] as string[], errors: [] as string[] };
  events.set(page, observed);
  page.on('pageerror', error => observed.errors.push(error.message));
  await context.route('**/*', route => {
    const { hostname, protocol } = new URL(route.request().url());
    if (hostname === '127.0.0.1' || protocol === 'blob:' || protocol === 'data:') return route.continue();
    observed.outside.push(route.request().url());
    return route.abort();
  });
});
test.afterEach(({ page }) => { expect(events.get(page) ?? { outside: [], errors: [] }).toEqual({ outside: [], errors: [] }); });

async function openPreview(page: Page, project?: string) {
  await page.goto('/');
  await dismissGuide(page);
  if (project) {
    await page.locator('.open-menu > summary').click();
    await page.getByTestId(`project-${project}`).click();
    await expect(page.getByTestId('project-location')).toContainText(project);
  }
  const status = page.getByTestId('preview-status');
  await expect(status).toHaveAttribute('data-state', 'ready');
  await page.getByTestId('idle-toggle').click();
  await expect(status).toHaveAttribute('data-state', 'ready');
}

async function openMediaMenu(page: Page) {
  const menu = page.getByTestId('export-menu');
  await menu.locator('summary').click();
  await menu.getByTestId('export-tab-media').click();
  return menu.getByTestId('media-export-panel');
}

async function openExport(page: Page) {
  await openPreview(page);
  const preview = page.getByTestId('preview');
  const previewHeight = (await preview.boundingBox())!.height;
  const panel = await openMediaMenu(page);
  await expect(panel).toBeVisible();
  expect((await preview.boundingBox())!.height).toBe(previewHeight);
  return panel;
}

async function downloadFile(page: Page, trigger: () => Promise<void>, fileName: RegExp) {
  const [download] = await Promise.all([page.waitForEvent('download'), trigger()]);
  expect(download.suggestedFilename()).toMatch(fileName);
  return readDownload(download);
}

async function readDownload(download: Download) {
  expect(await download.failure()).toBeNull();
  return readFile((await download.path())!);
}

test('opens the archive tab by default and switches tabs with the keyboard', async ({ page }) => {
  await openPreview(page);
  const menu = page.getByTestId('export-menu');
  const summary = menu.locator('summary');
  const archive = menu.getByTestId('export-tab-archive');
  const media = menu.getByTestId('export-tab-media');
  await expect(summary).toHaveText('Export');
  await summary.click();
  await expect(archive).toHaveAttribute('aria-selected', 'true');
  await expect(menu.getByRole('checkbox', { name: 'Include source image' })).toBeVisible();
  await archive.press('ArrowRight');
  await expect(media).toBeFocused();
  await expect(media).toHaveAttribute('aria-selected', 'true');
  await expect(menu.getByTestId('media-export-panel')).toBeVisible();
  await expect(menu.getByRole('checkbox', { name: 'Include source image' })).toBeHidden();
  await media.press('Home');
  await expect(archive).toBeFocused();
  await expect(archive).toHaveAttribute('aria-selected', 'true');
  await archive.press('End');
  await media.press('Escape');
  await expect(menu).not.toHaveAttribute('open');
  await expect(summary).toBeFocused();
  await summary.click();
  await expect(archive).toHaveAttribute('aria-selected', 'true');
});

test('disables media exports when no project is open', async ({ page }) => {
  await page.route('**/miko-qipao/source.png', route => route.abort());
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Open a project' })).toBeVisible();
  const panel = await openMediaMenu(page);
  for (const name of ['Export PNG', 'Export all 8 expressions (ZIP)', 'Export WebM']) {
    await expect(panel.getByRole('button', { name, exact: true })).toBeDisabled();
  }
});

test('exports a transparent PNG and a solid green PNG at the selected size', async ({ page }) => {
  const section = await openExport(page);
  const png = section.getByRole('button', { name: 'Export PNG', exact: true });
  const transparent = PNG.sync.read(await downloadFile(page, () => png.click(), /-neutral\.png$/));
  expect(transparent.height).toBe(512);
  expect(transparent.width % 2).toBe(0);
  expect(transparent.data[3]).toBe(0);
  expect(transparent.data.some((alpha, index) => index % 4 === 3 && alpha === 255)).toBe(true);
  await expect(page.getByTestId('export-menu')).toHaveAttribute('open', '');
  await section.getByRole('combobox', { name: 'Background', exact: true }).selectOption('green');
  await section.getByRole('combobox', { name: 'Height', exact: true }).selectOption('768');
  const green = PNG.sync.read(await downloadFile(page, () => png.click(), /-neutral\.png$/));
  expect(green.height).toBe(768);
  expect([...green.data.subarray(0, 4)]).toEqual([0, 255, 0, 255]);
});

test('exports live pose, overlay and lighting settings without recreating the preview renderer', async ({ page }) => {
  test.setTimeout(60_000);
  await mkdir(resolve('projects'), { recursive: true });
  const directory = await mkdtemp(join(resolve('projects'), 'header-export-'));
  try {
    await cp(resolve('samples/miko-qipao'), directory, { recursive: true });
    const { width, height } = fixture.image;
    const overlay = new PNG({ width, height });
    const x0 = Math.round(fixture.face.nose.cx) - 40, y0 = Math.round(fixture.face.nose.cy) - 20;
    for (let y = y0; y < y0 + 40; y++) {
      for (let x = x0; x < x0 + 80; x++) overlay.data.set([0, 255, 255, 255], (y * width + x) * 4);
    }
    await mkdir(join(directory, 'built/overlays'), { recursive: true });
    await writeFile(join(directory, 'built/overlays/marker.png'), PNG.sync.write(overlay));
    await writeFile(join(directory, 'built/overlays/overlays.json'), JSON.stringify({
      version: 1, overlays: [{ name: 'marker', file: 'marker.png' }],
    }));
    await openPreview(page, basename(directory));
    const preview = page.getByTestId('preview');
    await preview.evaluate(element => {
      const canvas = element as HTMLCanvasElement;
      canvas.dataset.contextCreations = '0';
      canvas.getContext = new Proxy(canvas.getContext, {
        apply(getContext, owner, args) {
          if (args[0] === 'webgl2') canvas.dataset.contextCreations = String(Number(canvas.dataset.contextCreations) + 1);
          return Reflect.apply(getContext, owner, args);
        },
      });
    });
    const panel = await openMediaMenu(page);
    const png = panel.getByRole('button', { name: 'Export PNG', exact: true });
    const exportImage = async () => {
      await page.evaluate(() => { Math.random = () => 0.5; });
      return PNG.sync.read(await downloadFile(page, () => png.click(), /-neutral\.png$/));
    };
    const base = await exportImage();

    await page.getByRole('slider', { name: 'Turn left/right', exact: true }).fill('25');
    const posed = await exportImage();
    expect(posed.data.equals(base.data)).toBe(false);

    const cyanPixels = (image: PNG) => image.data.reduce((count, red, index) =>
      count + Number(index % 4 === 0 && red === 0 && image.data[index + 1] === 255 && image.data[index + 2] === 255 && image.data[index + 3] === 255), 0);
    expect(cyanPixels(posed)).toBe(0);
    await page.getByTestId('overlay-tools').getByRole('button', { name: 'marker', exact: true }).click();
    const withOverlay = await exportImage();
    expect(cyanPixels(withOverlay)).toBeGreaterThan(100);

    const lighting = page.getByTestId('lighting-section');
    await lighting.locator('summary').click();
    await lighting.getByRole('checkbox', { name: 'Enable lighting', exact: true }).check();
    const lit = await exportImage();
    expect(lit.data.equals(withOverlay.data)).toBe(false);
    await expect(preview).toHaveAttribute('data-context-creations', '0');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('exports eight individually rendered expression PNGs in a ZIP', async ({ page }) => {
  test.setTimeout(90_000);
  const section = await openExport(page);
  const zip = unzipSync(await downloadFile(page, () => section.getByRole('button', { name: 'Export all 8 expressions (ZIP)', exact: true }).click(),
    /-expressions\.zip$/));
  expect(Object.keys(zip)).toEqual(['neutral.png', 'smile.png', 'shy.png', 'surprise.png', 'halfLidded.png', 'angry.png', 'sad.png', 'wink.png']);
  const images = Object.fromEntries(Object.entries(zip).map(([name, bytes]) => [name, PNG.sync.read(Buffer.from(bytes))]));
  for (const image of Object.values(images)) {
    expect(image.height).toBe(512);
    expect(image.data[3]).toBe(0);
  }
  expect(images['smile.png'].data.equals(images['neutral.png'].data)).toBe(false);
  expect(images['wink.png'].data.equals(images['neutral.png'].data)).toBe(false);
});

test('records kana WebM and can cancel a recording without downloading it', async ({ page }) => {
  const section = await openExport(page);
  const video = section.getByRole('button', { name: 'Export WebM', exact: true });
  await section.getByRole('combobox', { name: 'Source', exact: true }).selectOption('kana');
  await section.getByLabel('Japanese kana').fill('あい');
  const recorded = await downloadFile(page, () => video.click(), /-kana\.webm$/);
  expect(recorded.subarray(0, 4)).toEqual(Buffer.from(webmSignature));
  expect(recorded.length).toBeGreaterThan(1000);

  const downloads: string[] = [];
  page.on('download', download => { downloads.push(download.suggestedFilename()); });
  await section.getByRole('combobox', { name: 'Source', exact: true }).selectOption('idle');
  await section.getByRole('combobox', { name: 'Duration (seconds)', exact: true }).selectOption('10');
  await video.click();
  // A determinate progress value means the recorder has already started.
  await expect(section.getByRole('progressbar')).toHaveAttribute('value');
  const menu = page.getByTestId('export-menu');
  await expect(menu.getByTestId('export-tab-archive')).toBeDisabled();
  await menu.locator('summary').press('Escape');
  await menu.locator('summary').click();
  await expect(menu).toHaveAttribute('open', '');
  await expect(section).toBeVisible();
  await section.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(section.getByRole('status')).toHaveText('Export canceled.');
  await expect(video).toBeEnabled();
  await expect(section.getByRole('progressbar')).toHaveCount(0);
  expect(downloads).toEqual([]);
});

test('exports an Opus track with a locally selected audio file', async ({ page }) => {
  const section = await openExport(page);
  await section.getByRole('combobox', { name: 'Source', exact: true }).selectOption('audio');
  const video = section.getByRole('button', { name: 'Export WebM', exact: true });
  await expect(video).toBeDisabled();
  const sampleRate = 16_000;
  const wav = Buffer.alloc(44 + sampleRate * 2);
  wav.write('RIFF');
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(sampleRate, 24);
  wav.writeUInt32LE(sampleRate * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(wav.length - 44, 40);
  for (let i = 0; i < sampleRate; i++) wav.writeInt16LE(Math.round(8000 * Math.sin(i * 2 * Math.PI * 440 / sampleRate)), 44 + i * 2);
  await section.getByLabel('Audio file', { exact: true }).setInputFiles({ name: 'tone.wav', mimeType: 'audio/wav', buffer: wav });
  const recorded = await downloadFile(page, () => video.click(), /-audio\.webm$/);
  expect(recorded.subarray(0, 4)).toEqual(Buffer.from(webmSignature));
  expect(recorded.includes('A_OPUS')).toBe(true);
});

test('leaves image exports enabled when the browser cannot record WebM', async ({ page }) => {
  await page.addInitScript(() => { Reflect.deleteProperty(window, 'MediaRecorder'); });
  const section = await openExport(page);
  await expect(section.getByRole('button', { name: 'Export WebM', exact: true })).toBeDisabled();
  await expect(section.getByRole('button', { name: 'Export PNG', exact: true })).toBeEnabled();
  await expect(section.getByRole('button', { name: 'Export all 8 expressions (ZIP)', exact: true })).toBeEnabled();
  await expect(section.getByText('This browser cannot record WebM', { exact: false })).toBeVisible();
});
