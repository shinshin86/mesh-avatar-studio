import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { build, type Plugin } from 'vite';

async function bundleWorker(root: string) {
  const result = await build({
    root, configFile: false, publicDir: false, logLevel: 'error',
    esbuild: { legalComments: 'inline' },
    build: {
      write: false, target: 'es2022',
      rollupOptions: { input: resolve(root, 'src/live/gnm-worker.ts'), output: { format: 'iife', inlineDynamicImports: true } },
    },
  });
  if (Array.isArray(result) || !('output' in result) || result.output.length !== 1) throw new Error('Expected a single GNM worker');
  return result.output[0].code;
}

export function gnmAssets(root: string, prefix = '/'): Plugin {
  const model = resolve(root, 'vendor/gnm/model.tflite');
  const files = new Map<string, () => Promise<string | Buffer>>([['gnm-worker.js', () => bundleWorker(root)]]);
  for (const name of ['model.tflite', 'LICENSE', 'LICENSE-LiteRT', 'THIRD_PARTY_NOTICES-LiteRT.txt', 'README.md'])
    files.set(name, () => readFile(resolve(root, 'vendor/gnm', name)));
  for (const name of ['litert_wasm_internal.js', 'litert_wasm_internal.wasm'])
    files.set(name, () => readFile(resolve(root, 'node_modules/@litertjs/core/wasm', name)));
  const folder = prefix + 'gnm/';
  return {
    name: 'local-gnm-assets',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const url = req.url?.split('?')[0];
        if (!url?.startsWith(folder)) return next();
        const name = url.slice(folder.length), load = files.get(name);
        if (!load || !existsSync(model) || !['GET', 'HEAD'].includes(req.method ?? '')) {
          res.writeHead(404); res.end(); return;
        }
        try {
          // Rebuild on request so edits to any worker dependency are visible immediately.
          const data = await load();
          res.writeHead(200, { 'Content-Type': name.endsWith('.js') ? 'text/javascript' : name.endsWith('.wasm') ? 'application/wasm' : 'application/octet-stream', 'X-Content-Type-Options': 'nosniff' });
          res.end(req.method === 'HEAD' ? undefined : data);
        } catch (error) { next(error); }
      });
    },
    async generateBundle() {
      if (!existsSync(model)) { this.warn('GNM omitted. Run npm run fetch:gnm to include the model.'); return; }
      for (const [name, load] of files) this.emitFile({ type: 'asset', fileName: 'gnm/' + name, source: await load() });
    },
  };
}
