import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { readFile, readdir, realpath, stat, writeFile, rename, unlink, mkdir, cp, lstat, rm } from 'node:fs/promises';
import { resolve, relative, extname, sep, isAbsolute, dirname } from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Plugin } from 'vite';
// Vite bundles its config before applying aliases, so use the public source entry here.
import { validateRig, unpackAvatar, validateAvatarFiles, parseCustomExpressions, parseManifest } from '../../packages/runtime/src/index';
import { packProjectAvatar } from '../../packages/runtime/src/format/project-archive';
import { checkEntryName } from '../../packages/runtime/src/format/zip';
import type { LocalProject, LocalProjectEntry } from '../project-types';
import { declaredVariants, decodeVariants, EXTENDED_VARIANTS, JobError, projectJob, renameResilient, runTool, variantState, VARIANTS, type Runner } from './project-jobs';

const SAMPLE = 'sample-miko-qipao';
const displayPath = (path: string) => path === homedir() ? '~' : path.startsWith(`${homedir()}${sep}`) ? `~${path.slice(homedir().length)}` : path;
const safeName = /^[A-Za-z0-9._-]+$/;
// New project names follow tools/new-project.py: no leading dot, so never hidden or a job folder.
const projectName = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
class HttpError extends Error { constructor(public status: number, message: string) { super(message); } }
const inside = (base: string, path: string) => { const rel = relative(base, path); return rel === '' || (!rel.startsWith(`..${sep}`) && rel !== '..' && !isAbsolute(rel)); };
function fileSystemError(root: string, error: unknown, fallback = 'projects') {
  const failure = error as NodeJS.ErrnoException | null;
  if (!failure?.code || !/^E[A-Z0-9]+$/.test(failure.code)) return;
  const code = failure.code;
  const path = typeof failure.path === 'string' && isAbsolute(failure.path) && inside(root, failure.path)
    ? relative(root, failure.path).split(sep).join('/') || '.' : fallback;
  const status = ['EPERM', 'EACCES', 'EROFS'].includes(code) ? 403 : code === 'EBUSY' ? 409 : ['ENOENT', 'ENOTDIR'].includes(code) ? 404 : 500;
  const reason = status === 403 ? 'Permission denied' : status === 409 ? 'File or folder is in use' : status === 404 ? 'Project or file not found' : 'Local project operation failed';
  return { status, body: { error: `${reason} (${code}): ${path}`, code, path } };
}
async function exists(path: string) { try { await stat(path); return true; } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false; throw error; } }
async function checked(base: string, path: string) {
  if (!inside(base, resolve(path)) || !inside(base, await realpath(path))) throw new HttpError(400, 'Path must stay inside the project.');
  return path;
}
async function projectFolder(root: string, name: string) {
  if (!safeName.test(name) || name === '.' || name === '..' || name.startsWith('.studio-job-')) throw new HttpError(400, 'Invalid project name.');
  const parent = resolve(root, name === SAMPLE ? 'samples/miko-qipao' : 'projects');
  const path = name === SAMPLE ? parent : resolve(parent, name);
  // The root itself and every nested symlink must stay under the intended physical folder.
  if (await realpath(parent) !== parent) throw new HttpError(400, 'Project root cannot redirect elsewhere.');
  await checked(parent, path);
  if (!(await stat(path)).isDirectory()) throw new HttpError(404, 'Project not found.');
  return path;
}
export async function readProjectManifest(root: string, name: string) {
  const path = await projectFolder(root, name);
  const file = await checked(path, resolve(path, 'avatar.json'));
  if (!(await stat(file)).isFile()) throw new HttpError(400, 'avatar.json: expected a regular file');
  return parseManifest(JSON.parse(await readFile(file, 'utf8')));
}
export function revealFolder(path: string): Promise<void> {
  const command = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'explorer' : 'xdg-open';
  return new Promise((done, reject) => execFile(command, [path], error => error ? reject(error) : done()));
}
export function localProjectMiddleware(root: string, reveal = revealFolder, runner: Runner = runTool) {
  root = resolve(root);
  const base = resolve(root, 'projects'), sample = resolve(root, 'samples/miko-qipao');
  const saving = new Set<string>();
  async function readBytes(req: IncomingMessage, limit: number) {
    if (Number(req.headers['content-length']) > limit) throw new HttpError(413, 'Request is too large.');
    const chunks: Buffer[] = []; let size = 0;
    for await (const chunk of req) { size += chunk.length; if (size > limit) throw new HttpError(413, 'Request is too large.'); chunks.push(chunk); }
    return Buffer.concat(chunks);
  }
  async function readBody(req: IncomingMessage, limit = 1024 * 1024) {
    if (req.headers['content-type']?.split(';')[0] !== 'application/json') throw new HttpError(400, 'Send application/json.');
    const bytes = await readBytes(req, limit);
    try { return JSON.parse(bytes.toString('utf8')); } catch { throw new HttpError(400, 'Invalid JSON.'); }
  }
  async function readSelected(path: string, names: Set<string>) {
    const files: Record<string, Uint8Array> = Object.create(null);
    for (const name of names) {
      checkEntryName(name);
      const file = resolve(path, name);
      if (!inside(path, file)) throw new HttpError(400, 'Path must stay inside the project.');
      try {
        await checked(path, file);
        if (!(await stat(file)).isFile()) throw new HttpError(400, `${name}: expected a regular file`);
        files[name] = await readFile(file);
      } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    }
    return files;
  }
  async function sourceFile(path: string) {
    const metadata = await readSelected(path, new Set(['avatar.json']));
    let name = 'source.png';
    if (metadata['avatar.json']) {
      try { name = parseManifest(JSON.parse(new TextDecoder().decode(metadata['avatar.json']))).source ?? name; checkEntryName(name); }
      catch (error) { throw new HttpError(400, (error as Error).message); }
    }
    const file = resolve(path, name);
    if (!inside(path, file)) throw new HttpError(400, 'Path must stay inside the project.');
    if (!await exists(file)) return null;
    await checked(path, file);
    return (await stat(file)).isFile() ? file : null;
  }
  async function importArchive(bytes: Uint8Array) {
    let files: Record<string, Uint8Array>, title: string;
    try {
      files = unpackAvatar(bytes);
      const errors = validateAvatarFiles(files);
      if (!files['avatar.json']) errors.unshift('avatar.json: required in a .mavatar archive');
      if (errors.length) throw new Error(errors.join('\n'));
      const metadata = JSON.parse(new TextDecoder().decode(files['avatar.json']));
      const manifest = parseManifest(metadata);
      title = manifest.name;
      const paths = new Map<string, boolean>();
      for (const name of Object.keys(files)) {
        const parts = name.replace(/\/$/, '').split('/');
        if (parts.some(part => !part || part === '.' || /[:<>"|?*]/.test(part) || [...part].some(char => char.charCodeAt(0) < 32) || /[. ]$/.test(part) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part))) throw new Error(`ZIP entry ${JSON.stringify(name)}: invalid filesystem path`);
        const normalized = parts.join('/').normalize('NFC').toLowerCase();
        if (paths.has(normalized)) throw new Error(`ZIP entry ${JSON.stringify(name)}: conflicting filesystem path`);
        paths.set(normalized, name.endsWith('/'));
      }
      for (const name of paths.keys()) {
        const parts = name.split('/');
        for (let i = 1; i < parts.length; i++) if (paths.get(parts.slice(0, i).join('/')) === false) throw new Error(`ZIP entry ${JSON.stringify(name)}: parent is a file`);
      }
      if (manifest.source) {
        checkEntryName(manifest.source);
        const source = manifest.source.split('/').filter(part => part && part !== '.').join('/');
        if (files[source] && manifest.source !== 'source.png') {
          files['source.png'] = files[source];
          // Built images may also be used as the original; retain their playback paths.
          if (source !== 'source.png' && !source.startsWith('built/')) delete files[source];
          metadata.source = 'source.png';
          if (metadata.thumbnail === manifest.source) metadata.thumbnail = 'source.png';
          files['avatar.json'] = new TextEncoder().encode(JSON.stringify(metadata, null, 2) + '\n');
          const normalizedErrors = validateAvatarFiles(files);
          if (normalizedErrors.length) throw new Error(normalizedErrors.join('\n'));
        }
      }
    } catch (error) { throw new HttpError(400, (error as Error).message); }
    await mkdir(base, { recursive: true });
    if (await realpath(base) !== base) throw new HttpError(400, 'Project root cannot redirect elsewhere.');
    let stem = title.normalize('NFKD').replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^[^A-Za-z0-9]+|[. -]+$/g, '').slice(0, 80) || 'avatar';
    if (stem === SAMPLE || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(stem)) stem = `avatar-${stem}`;
    let name = stem, path = resolve(base, name);
    for (let index = 1; ; index++) {
      try { await mkdir(path); break; }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; name = `${stem}-${index}`; path = resolve(base, name); }
    }
    try {
      // Write the rig last so an in-progress import cannot appear as an openable project.
      const names = Object.keys(files).filter(name => !name.endsWith('/')).sort((a, b) => Number(a === 'rig.json') - Number(b === 'rig.json'));
      for (const name of names) {
        const file = resolve(path, name);
        if (!inside(path, file)) throw new HttpError(400, 'Path must stay inside the project.');
        await mkdir(dirname(file), { recursive: true });
        await checked(base, path); await checked(path, dirname(file));
        await writeFile(file, files[name], { flag: 'wx' });
      }
      return await info(name);
    } catch (error) { await checked(base, path); await rm(path, { recursive: true, force: true }); throw error; }
  }
  async function saveRig(path: string, rig: unknown) {
    const errors = validateRig(rig);
    if (errors.length) throw new HttpError(400, `Invalid rig: ${errors.join(', ')}`);
    const target = resolve(path, 'rig.json'), temporary = resolve(path, `.rig-${randomUUID()}.tmp`), backup = `${temporary}.bak`;
    try {
      if (await exists(target)) {
        const previous = await readFile(await checked(path, target));
        await writeFile(backup, previous, { flag: 'wx' }); await rename(backup, `${target}.bak`);
      }
      await writeFile(temporary, JSON.stringify(rig, null, 2) + '\n', { flag: 'wx' }); await rename(temporary, target);
    } finally { await Promise.all([temporary, backup].map(file => unlink(file).catch(() => undefined))); }
  }
  async function saveManifest(path: string, name: string, update: (raw: Record<string, unknown>) => Record<string, unknown>) {
    const target = resolve(path, 'avatar.json'), temporary = resolve(path, `.avatar-${randomUUID()}.tmp`);
    const raw = await exists(target) ? JSON.parse(await readFile(await checked(path, target), 'utf8'))
      : { format: 'mesh-avatar', version: 1, name };
    const manifest = update(raw);
    try { await writeFile(temporary, JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' }); await rename(temporary, target); }
    finally { await unlink(temporary).catch(() => undefined); }
    return relative(root, target).split(sep).join('/');
  }
  async function allowedVariants(path: string) {
    const manifest = resolve(path, 'avatar.json');
    if (await exists(manifest)) await checked(path, manifest);
    return new Set<string>([...VARIANTS, ...EXTENDED_VARIANTS, ...await declaredVariants(path)]);
  }
  async function requests(path: string, name: string) {
    const items = [];
    for (const variant of await allowedVariants(path)) {
      const prompt = resolve(path, 'variant-requests', variant, 'prompt.md');
      if (await exists(prompt)) {
        await checked(path, resolve(path, 'variant-requests', variant, 'mask.png'));
        items.push({ name: variant, prompt: await readFile(await checked(path, prompt), 'utf8'),
          maskUrl: `/__studio/projects/${encodeURIComponent(name)}/variant-requests/${variant}/mask.png?v=${Date.now()}` });
      }
    }
    return items;
  }
  const folder = (name: string) => projectFolder(root, name);
  async function info(name: string): Promise<LocalProject | null> {
    const path = await folder(name), rigPath = resolve(path, 'rig.json');
    const draft = resolve(path, 'rig.draft.json');
    if (!await exists(rigPath) && !(await exists(draft) && await exists(resolve(path, 'built')))) return null;
    const file = await checked(path, await exists(rigPath) ? rigPath : draft);
    return { name, relativePath: relative(root, path).split(sep).join('/'), absolutePath: path, displayPath: displayPath(path),
      rigFile: await exists(rigPath) ? 'rig.json' : 'rig.draft.json',
      updatedAt: (await stat(file)).mtime.toISOString(), hasSprites: await exists(resolve(path, 'built/sprites/sprites.json')),
      hasVariants: await exists(resolve(path, 'variants')), hasSource: !!await sourceFile(path), readOnly: name === SAMPLE };
  }
  return async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    if (!req.url?.startsWith('/__studio/')) { next(); return; }
    const json = (status: number, value: unknown) => { res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }); res.end(JSON.stringify(value)); };
    let errorPath = 'projects';
    try {
      // Reject cross-origin browser requests, including writes triggered by another website.
      if (req.headers.origin && req.headers.origin !== `http://${req.headers.host}`) throw new HttpError(403, 'Use the local studio origin.');
      const host = req.headers.host?.split(':')[0];
      if (host !== '127.0.0.1' && host !== 'localhost') throw new HttpError(403, 'Local requests only.');
      const raw = req.url.split('?')[0].slice('/__studio/'.length).split('/');
      const parts = raw.map(part => {
        let value; try { value = decodeURIComponent(part); } catch { throw new HttpError(400, 'Invalid path encoding.'); }
        if (!safeName.test(value) || value === '.' || value === '..') throw new HttpError(400, 'Invalid path segment.');
        return value;
      });
      if (parts.length === 1 && parts[0] === 'context' && req.method === 'GET') { json(200, { rootPath: root, displayRootPath: displayPath(root) }); return; }
      if (parts.length === 1 && parts[0] === 'reveal' && req.method === 'POST') { await reveal(root); json(200, { path: root }); return; }
      if (parts.length === 1 && parts[0] === 'export' && req.method === 'POST') {
        const body = await readBody(req);
        if (!body || typeof body.project !== 'string' || (body.includeSource !== undefined && typeof body.includeSource !== 'boolean')) throw new HttpError(400, 'Expected project and includeSource.');
        const path = await folder(body.project);
        if (saving.has(path)) throw new HttpError(409, 'A project operation is already in progress.');
        saving.add(path);
        try {
          let bytes: Uint8Array;
          try { bytes = await packProjectAvatar(names => readSelected(path, names), { name: body.project, includeSource: body.includeSource ?? true, lipSync: body.lipSync }); }
          catch (error) { if (error instanceof HttpError || (error as NodeJS.ErrnoException).code) throw error; throw new HttpError(400, (error as Error).message); }
          res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Disposition': `attachment; filename="${body.project}.mavatar"`, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
          res.end(Buffer.from(bytes));
        } finally { saving.delete(path); }
        return;
      }
      if (parts.length === 1 && parts[0] === 'import' && req.method === 'POST') {
        if (req.headers['content-type']?.split(';')[0] !== 'application/octet-stream') throw new HttpError(400, 'Send application/octet-stream.');
        json(200, await importArchive(await readBytes(req, 128 * 1024 * 1024))); return;
      }
      if (parts.length === 1 && parts[0] === 'copy-sample' && req.method === 'POST') {
        const rig = await readBody(req), errors = validateRig(rig);
        if (errors.length) throw new HttpError(400, `Invalid rig: ${errors.join(', ')}`);
        await folder(SAMPLE);
        await mkdir(base, { recursive: true });
        if (await realpath(base) !== base) throw new HttpError(400, 'Project root cannot redirect elsewhere.');
        let name = 'miko-qipao-copy', path = resolve(base, name);
        for (let index = 1; ; index++) {
          try { await mkdir(path); break; }
          catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
            name = `miko-qipao-copy-${index}`; path = resolve(base, name);
          }
        }
        try {
          // The name is reserved with an exclusive mkdir above, so the target is a fresh empty
          // folder; copy into it without errorOnExist, which Node 24+ throws for that very folder.
          await cp(sample, path, { recursive: true, force: false, filter: async source => {
            if ((await lstat(source)).isSymbolicLink()) throw new HttpError(400, 'Sample contains redirected files.');
            return true;
          } });
          await saveRig(path, rig);
          json(200, await info(name));
        } catch (error) { await rm(path, { recursive: true, force: true }); throw error; }
        return;
      }
      if (parts[0] !== 'projects') throw new HttpError(404, 'Not found.');
      if (parts.length === 1 && req.method === 'GET') {
        if (await exists(base) && await realpath(base) !== base) throw new HttpError(400, 'Project root cannot redirect elsewhere.');
        const entries = await exists(base) ? await readdir(base, { withFileTypes: true }) : [];
        const list: LocalProjectEntry[] = [];
        const add = async (name: string, isSample = false) => {
          try {
            if (isSample && (!await exists(resolve(sample, 'source.png')) || !await exists(resolve(sample, 'built/base.png')))) return;
            const value = await info(name); if (value) list.push(value);
          } catch (error) {
            if (error instanceof HttpError) return;
            const relativePath = isSample ? 'samples/miko-qipao' : `projects/${name}`;
            const failure = fileSystemError(root, error, relativePath);
            if (!failure) throw error;
            // A folder removed during the scan is no longer a project.
            if (failure.body.code === 'ENOENT') return;
            list.push({ name, relativePath, readOnly: isSample, error: { code: failure.body.code, path: failure.body.path } });
          }
        };
        for (const entry of entries) if (entry.isDirectory() && !entry.name.startsWith('.') && safeName.test(entry.name) && entry.name !== SAMPLE) {
          await add(entry.name);
        }
        await add(SAMPLE, true);
        list.sort((a, b) => (b.error ? '' : b.updatedAt).localeCompare(a.error ? '' : a.updatedAt));
        json(200, list); return;
      }
      if (parts.length === 2 && parts[0] === 'projects' && parts[1].endsWith('.mavatar') && req.method === 'GET') {
        errorPath = `projects/${parts[1]}`;
        if (await realpath(base) !== base) throw new HttpError(400, 'Project root cannot redirect elsewhere.');
        const file = await checked(base, resolve(base, parts[1]));
        if (!(await stat(file)).isFile()) throw new HttpError(404, 'Archive not found.');
        const bytes = await readFile(file);
        res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
        res.end(bytes); return;
      }
      if (parts.length < 3) throw new HttpError(404, 'Not found.');
      errorPath = parts[1] === SAMPLE ? 'samples/miko-qipao' : `projects/${parts[1]}`;
      const name = parts[1], path = await folder(name), tail = parts.slice(2);
      if (req.method === 'POST' && tail.length === 1 && tail[0] === 'reveal') {
        await reveal(path); json(200, { path }); return;
      }
      if (req.method === 'POST' && tail.length === 1 && tail[0] === 'rename') {
        if (name === SAMPLE) throw new HttpError(403, 'The sample is read-only.');
        const body = await readBody(req), next = body?.name;
        if (typeof next !== 'string' || !projectName.test(next) || next === SAMPLE) throw new HttpError(400, 'Use letters, digits, hyphens or underscores, starting with a letter or digit.');
        if (next === name) { json(200, await info(name)); return; }
        const target = resolve(base, next);
        // On a case-insensitive disk a change of case finds the project itself, which is fine.
        if (await exists(target) && await realpath(target) !== path) throw new HttpError(409, 'A project with this name already exists.');
        if (saving.has(path)) throw new HttpError(409, 'A project operation is already in progress.');
        saving.add(path);
        try {
          await renameResilient(path, target);
          // The manifest carries the avatar's name into exported archives, so it follows the folder.
          const manifest = resolve(target, 'avatar.json');
          if (await exists(manifest)) {
            const raw = JSON.parse(await readFile(await checked(target, manifest), 'utf8'));
            if (raw && typeof raw === 'object' && !Array.isArray(raw) && raw.name === name) {
              const temporary = resolve(target, `.avatar-${randomUUID()}.tmp`);
              try { await writeFile(temporary, JSON.stringify({ ...raw, name: next }, null, 2) + '\n', { flag: 'wx' }); await rename(temporary, manifest); }
              finally { await unlink(temporary).catch(() => undefined); }
            }
          }
          json(200, await info(next));
        } finally { saving.delete(path); }
        return;
      }
      if (req.method === 'GET' && tail.length === 1 && tail[0] === 'variants') {
        const manifest = resolve(path, 'built/sprites/sprites.json'); if (await exists(manifest)) await checked(path, manifest);
        const avatarManifest = resolve(path, 'avatar.json');
        if (await exists(avatarManifest)) await checked(path, avatarManifest);
        json(200, { variants: await variantState(path), requests: await requests(path, name) }); return;
      }
      if (req.method === 'POST' && tail.length === 1 && ['rig', 'lip-sync', 'expressions', 'rebuild', 'variant-requests', 'import-variants'].includes(tail[0])) {
        if (name === SAMPLE) throw new HttpError(403, 'The sample is read-only.');
        if (!await sourceFile(path)) throw new HttpError(403, 'Source image is missing. This avatar is playback-only.');
        const action = tail[0], body = await readBody(req, action === 'import-variants' ? 36 * 1024 * 1024 : 1024 * 1024);
        if (saving.has(path)) throw new HttpError(409, 'A project operation is already in progress.');
        saving.add(path);
        try {
          if (action === 'lip-sync' || action === 'expressions') {
            const saved = await saveManifest(path, name, raw => {
              const manifest = { ...raw };
              try {
                if (action === 'lip-sync') manifest.lipSync = parseManifest({ ...raw, lipSync: body }).lipSync;
                else {
                  const expressions = parseCustomExpressions(Array.isArray(body) ? body : body?.customExpressions);
                  if (expressions.length) manifest.customExpressions = expressions;
                  else delete manifest.customExpressions;
                }
              } catch (error) { throw new HttpError(400, (error as Error).message); }
              return manifest;
            });
            json(200, { path: saved });
          }
          else if (action === 'rig') { await saveRig(path, body); json(200, { path: relative(root, resolve(path, 'rig.json')).split(sep).join('/') }); }
          else {
            let files: ReturnType<typeof decodeVariants> = [];
            if (action === 'import-variants') {
              const allowedNames = await allowedVariants(path);
              try { files = decodeVariants(body, allowedNames); }
              catch (error) { throw new HttpError(400, (error as Error).message); }
            }
            if (action === 'rebuild' || action === 'variant-requests') await saveRig(path, body?.rig);
            const args = action === 'variant-requests' && body.extended === true ? ['--extended'] : undefined;
            const result = await projectJob(root, path, action === 'rebuild' ? 'build-layers' : action === 'variant-requests' ? 'variant-requests' : 'build-sprites', files, runner, args);
            json(200, { ...result, ...(action === 'variant-requests' ? { requests: await requests(path, name) } : {}) });
          }
        } finally { saving.delete(path); }
        return;
      }
      if (req.method !== 'GET') throw new HttpError(405, 'Method not allowed.');
      const fileName = tail.join('/');
      const requestMask = tail.length === 3 && tail[0] === 'variant-requests' && tail[2] === 'mask.png';
      const projectFile = ['avatar.json', 'rig.json', 'rig.draft.json', 'source.png'].includes(fileName) || ['built', 'variants'].includes(tail[0]);
      if (!projectFile && !(requestMask && (await allowedVariants(path)).has(tail[1]))) throw new HttpError(404, 'File not available.');
      const mime: Record<string, string> = { '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' };
      const contentType = mime[extname(fileName)];
      if (!contentType) throw new HttpError(404, 'File not available.');
      const file = fileName === 'source.png' ? await sourceFile(path) : await checked(path, resolve(path, ...tail));
      if (!file) throw new HttpError(404, 'Source image is missing.');
      const bytes = await readFile(file);
      res.writeHead(200, { 'Content-Type': contentType, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
      res.end(bytes);
    } catch (error) {
      if (error instanceof JobError) { json(422, { error: error.code, code: error.code, log: error.log }); return; }
      const failure = fileSystemError(root, error, errorPath);
      if (failure) { json(failure.status, failure.body); return; }
      const status = error instanceof HttpError ? error.status : (error as NodeJS.ErrnoException).code === 'ENOENT' ? 404 : 500;
      json(status, { error: error instanceof HttpError ? error.message : status === 404 ? 'Project or file not found.' : 'Local project operation failed.' });
    }
  };
}
export function localProjectsPlugin(root: string): Plugin {
  const base = resolve(root, 'projects');
  const variantProject = (file: string) => {
    const parts = relative(base, file).split(sep);
    if (!safeName.test(parts[0]) || parts[0].startsWith('.') || parts[0] === SAMPLE) return;
    if (parts[1] === 'variants' || (parts[1] === 'built' && parts[2] === 'sprites')) return parts[0];
  };
  return { name: 'local-studio-projects', apply: 'serve', config(config) {
    if (config.server?.watch === null) return;
    // Configure this before Vite starts watching the root, not only after add().
    return { server: { watch: { ignored: [(file: string) => inside(base, file) && relative(base, file).split(sep).some(part => part.startsWith('.'))] } } };
  }, configureServer(server) {
    server.middlewares.use(localProjectMiddleware(root));
    const timers = new Map<string, ReturnType<typeof setTimeout>>();
    const changed = (file: string) => {
      const name = variantProject(file);
      if (!name) return;
      clearTimeout(timers.get(name));
      timers.set(name, setTimeout(() => {
        timers.delete(name);
        server.ws.send({ type: 'custom', event: 'studio:variants-changed', data: { name } });
      }, 800));
    };
    server.watcher.on('error', error => {
      const failure = fileSystemError(root, error);
      server.config.logger.warn(`[local-studio-projects] Watch error: ${failure?.body.error ?? 'File watcher failed.'}`);
    });
    server.watcher.add(base);
    server.watcher.on('all', (_event, file) => changed(file));
    server.httpServer?.once('close', () => { for (const timer of timers.values()) clearTimeout(timer); });
  }, handleHotUpdate(context) {
    // Only the current project's assets change; keep the editor and its history mounted.
    if (variantProject(context.file)) return [];
  } };
}
