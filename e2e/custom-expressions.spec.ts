import { cp, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import { PNG } from 'pngjs';
import { unzipSync } from 'fflate';
import { dismissGuide, samplePresent, sampleSkipReason } from './sample';

const sample = resolve('samples/miko-qipao');
const evidence = 'work/custom-expressions';

async function variant(name: string, draws: string[], source: Buffer) {
  const sheet = JSON.parse(await readFile(join(sample, 'built/sprites/sprites.json'), 'utf8'));
  const output = PNG.sync.read(source);
  for (const draw of draws) {
    const [left, top, width, height] = sheet.layers[draw];
    const part = PNG.sync.read(await readFile(join(sample, 'built/sprites', `${draw}.png`)));
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const dst = ((top + y) * output.width + left + x) * 4, src = (y * width + x) * 4;
      if (part.data[src + 3] && part.data[src + 3] >= output.data[dst + 3]) part.data.copy(output.data, dst, src, src + 3);
    }
  }
  return { name: `${name}.png`, mimeType: 'image/png', buffer: PNG.sync.write(output) };
}

test('Studio manages custom expressions, builds their drawings and exports them with the built-ins', async ({ page, request }) => {
  test.skip(!samplePresent, sampleSkipReason);
  test.setTimeout(150_000);
  await mkdir('projects', { recursive: true });
  const folder = await mkdtemp(resolve('projects/expression-check-'));
  const name = basename(folder);
  try {
    await Promise.all(['rig.json', 'avatar.json', 'source.png', 'built'].map(path => cp(join(sample, path), join(folder, path), { recursive: true })));
    await page.goto(`/?project=${name}`);
    await dismissGuide(page);
    await expect(page.getByTestId('project-location')).toContainText(name);
    const status = page.getByTestId('preview-status');
    await expect(status).toHaveAttribute('data-state', 'ready');
    await page.getByTestId('idle-toggle').click();
    await expect(status).toHaveAttribute('data-state', 'ready');

    const advanced = page.getByTestId('advanced-expressions-section');
    await expect(advanced).not.toHaveAttribute('open', '');
    await expect(advanced.getByRole('button', { name: '+ Add custom expression' })).toBeHidden();
    await mkdir(evidence, { recursive: true });
    await page.getByTestId('variants-panel').screenshot({ path: `${evidence}/studio-collapsed.png` });
    await advanced.locator(':scope > summary').click();
    await advanced.getByRole('checkbox', { name: 'Extended variants (optional)' }).check();
    await advanced.getByRole('button', { name: '+ Add custom expression' }).click();
    const id = advanced.getByRole('textbox', { name: 'Expression ID' });
    await id.fill('neutral');
    await expect(id).toHaveAttribute('aria-invalid', 'true');
    await expect(advanced.getByRole('button', { name: 'Save expression' })).toBeDisabled();
    await id.fill('sparkle');
    await advanced.getByRole('textbox', { name: 'Display label' }).fill('Starry eyes');
    await advanced.getByRole('checkbox', { name: 'Custom eye sprite' }).check();
    await advanced.getByRole('checkbox', { name: 'Custom mouth sprite' }).check();
    await advanced.getByRole('button', { name: 'Save expression' }).click();
    const preview = page.getByTestId('preview');
    await expect(preview).toHaveAttribute('data-expression', 'sparkle');
    await expect(advanced.getByRole('button', { name: 'Stop preview' })).toHaveAttribute('aria-pressed', 'true');
    const url = `/__studio/projects/${name}`;
    const metadata = async () => (await request.get(`${url}/avatar.json`)).json();
    expect((await metadata()).customExpressions).toEqual([{ name: 'sparkle', label: 'Starry eyes', eyes: 'eyes_sparkle', mouth: 'mouth_sparkle' }]);

    const requests = page.waitForResponse(response => response.url().endsWith(`${url}/variant-requests`) && response.request().method() === 'POST');
    await advanced.getByRole('button', { name: 'Prepare masks & prompts' }).click();
    const generated = await requests;
    expect(generated.ok(), await generated.text()).toBe(true);
    const result = await generated.json();
    expect(result.requests.map((item: { name: string }) => item.name)).toEqual(expect.arrayContaining(['mouth_e', 'eyes_shy', 'eyes_sparkle', 'mouth_sparkle']));
    const source = await readFile(join(folder, 'source.png'));
    const variants = await Promise.all([
      variant('eyes_sparkle', ['eyes_surprise_0', 'eyes_surprise_1'], source),
      variant('mouth_sparkle', ['mouth_sad'], source),
      variant('eyes_closed', ['eyes_closed_0', 'eyes_closed_1'], source),
      variant('eyes_half', ['eyes_half_0', 'eyes_half_1'], source),
      variant('mouth_a', ['mouth_a'], source),
      variant('mouth_e', ['mouth_a_half'], source),
    ]);
    const imported = page.waitForResponse(response => response.url().endsWith(`${url}/import-variants`));
    await page.getByLabel('Returned variant images').setInputFiles(variants);
    const resultImport = await imported;
    expect(resultImport.ok(), await resultImport.text()).toBe(true);
    await expect(advanced.getByText('eyes_sparkle', { exact: true }).locator('..')).toHaveText('eyes_sparkle ✓');
    await expect(advanced.getByText('mouth_sparkle', { exact: true }).locator('..')).toHaveText('mouth_sparkle ✓');
    await expect(status).toHaveAttribute('data-state', 'ready');
    await advanced.locator(':scope > summary').evaluate(summary => summary.scrollIntoView({ block: 'start' }));
    const panel = (await advanced.boundingBox())!;
    const manager = (await advanced.getByRole('region', { name: 'Custom expressions' }).boundingBox())!;
    await page.screenshot({ path: `${evidence}/studio-expanded.png`,
      clip: { x: panel.x, y: panel.y, width: panel.width, height: manager.y + manager.height - panel.y } });
    const open = await preview.screenshot({ path: `${evidence}/drawn-open.png` });

    const eyes = page.locator('.preview-panel').getByRole('slider', { name: 'Eyes open', exact: false });
    await eyes.press('Home');
    const closed = await preview.screenshot({ path: `${evidence}/drawn-blink.png` });
    await advanced.getByRole('button', { name: 'Edit', exact: true }).click();
    await advanced.getByRole('checkbox', { name: 'Keep blinking' }).uncheck();
    await advanced.getByRole('button', { name: 'Save expression' }).click();
    await expect(advanced.getByRole('button', { name: 'Edit', exact: true })).toBeVisible();
    await expect(status).toHaveAttribute('data-state', 'ready');
    expect((await metadata()).customExpressions[0].blink).toBe(false);
    const held = await preview.screenshot({ path: `${evidence}/drawn-held.png` });
    expect(held.equals(closed)).toBe(false);
    expect(held.equals(open)).toBe(true);

    await page.getByTestId('export-menu').locator(':scope > summary').click();
    await page.getByTestId('export-tab-media').click();
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Export all 9 expressions (ZIP)' }).click();
    const zip = unzipSync(await readFile((await (await download).path())!));
    expect(Object.keys(zip)).toHaveLength(9);
    expect(zip['01-neutral.png']).toBeDefined();
    expect(zip['08-wink.png']).toBeDefined();
    expect(zip['09-sparkle.png']).toBeDefined();
    expect(Buffer.from(zip['09-sparkle.png']).equals(Buffer.from(zip['01-neutral.png']))).toBe(false);
    await page.keyboard.press('Escape');
    await advanced.getByRole('button', { name: 'Stop preview' }).click();
    await expect(preview).toHaveAttribute('data-expression', 'neutral');
    await advanced.getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(advanced.getByText('Starry eyes')).toHaveCount(0);
    expect((await metadata()).customExpressions).toBeUndefined();
  } finally { await rm(folder, { recursive: true, force: true }); }
});
