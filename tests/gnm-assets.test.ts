import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { build } from 'vite';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { gnmAssets } from '../src/server/gnm-assets';
import { fetchGnm } from '../tools/fetch-gnm.mjs';

let root: string;
beforeEach(async () => {
  await mkdir('work', { recursive: true });
  root = await mkdtemp(resolve('work/gnm-assets-'));
});
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

test('download rejects corrupt data without leaving a model or temporary file', async () => {
  const request = vi.fn(async () => new Response('not a model'));
  await expect(fetchGnm(join(root, 'model.tflite'), request, vi.fn())).rejects.toThrow('SHA-256');
  expect(request).toHaveBeenCalledTimes(3);
  expect(await readdir(root)).toEqual([]);
});

test.each([true, false])('emit complete GNM assets or none with model present = %s', async present => {
  const vendor = join(root, 'vendor/gnm'), wasm = join(root, 'node_modules/@litertjs/core/wasm');
  const entry = join(root, 'src/live/gnm-worker.ts');
  await mkdir(join(root, 'src/live'), { recursive: true });
  await writeFile(entry, 'self.postMessage("worker")');
  if (present) {
    await mkdir(vendor, { recursive: true });
    await mkdir(wasm, { recursive: true });
    for (const name of ['model.tflite', 'LICENSE', 'LICENSE-LiteRT', 'THIRD_PARTY_NOTICES-LiteRT.txt', 'README.md']) await writeFile(join(vendor, name), name);
    for (const ext of ['js', 'wasm']) await writeFile(join(wasm, 'litert_wasm_internal.' + ext), ext);
  }
  const result = await build({ root, configFile: false, logLevel: 'silent', plugins: [gnmAssets(root)],
    build: { write: false, rollupOptions: { input: entry } } });
  if (Array.isArray(result) || !('output' in result)) throw new Error('Expected one bundle');
  const names = result.output.map(file => file.fileName).filter(name => name.startsWith('gnm/'));
  expect(names.sort()).toEqual(present ? ['gnm/LICENSE', 'gnm/LICENSE-LiteRT', 'gnm/README.md', 'gnm/THIRD_PARTY_NOTICES-LiteRT.txt', 'gnm/gnm-worker.js',
    'gnm/litert_wasm_internal.js', 'gnm/litert_wasm_internal.wasm', 'gnm/model.tflite'] : []);
});
