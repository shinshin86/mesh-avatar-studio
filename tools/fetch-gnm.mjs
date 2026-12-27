import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const url = 'https://huggingface.co/google/glr-v4/resolve/e7139c988ea7c1c6f0fc481fc0a5d7198f0f217a/v4_0/tflite/glr_head_small/model.tflite';
const sha256 = '3bc19356b095dd4973e9781c771eb0838787f7dc5c3e1544b56c7670d01cb174';
const valid = bytes => bytes.length === 33359088 && createHash('sha256').update(bytes).digest('hex') === sha256;

export async function fetchGnm(path = fileURLToPath(new URL('../vendor/gnm/model.tflite', import.meta.url)), request = fetch, pause = delay) {
  try { if (valid(await readFile(path))) return; }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  await mkdir(dirname(path), { recursive: true });
  const temp = path + '.' + randomUUID() + '.tmp';
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const response = await request(url, { signal: AbortSignal.timeout(120000) });
      if (!response.ok) throw new Error('GNM download failed, HTTP ' + response.status);
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (!valid(bytes)) throw new Error('Unexpected GNM model size or SHA-256');
      await writeFile(temp, bytes, { flag: 'wx' });
      await rename(temp, path);
      return;
    } catch (error) {
      await rm(temp, { force: true });
      if (attempt === 3) throw error;
      await pause(attempt * 1000);
    }
  }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await fetchGnm();
