import { checkGnm } from './gnm';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { PNG } from 'pngjs';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { samplePresent, sampleSkipReason } from './sample';
import { formantSignal } from '../packages/runtime/tests/vowel-signals';

test.beforeEach(() => { test.skip(!samplePresent, sampleSkipReason); });

async function guardNetwork(context: BrowserContext) {
  const outside: string[] = [];
  await context.route('**/*', route => {
    if (new URL(route.request().url()).hostname !== '127.0.0.1') { outside.push(route.request().url()); return route.abort(); }
    return route.continue();
  });
  const watchSockets = (page: Page) => page.on('websocket', socket => {
    if (new URL(socket.url()).hostname !== '127.0.0.1') outside.push(socket.url());
  });
  context.pages().forEach(watchSockets); context.on('page', watchSockets);
  return outside;
}
async function syntheticMedia(page: Page, vowel = false) {
  const rate = 48000;
  const mono = vowel ? new Float32Array(rate) : null;
  mono?.set(formantSignal('i', 125, rate, rate * 0.85), rate * 0.05);
  await page.addInitScript(({ samples, rate }) => {
    Object.defineProperty(navigator.mediaDevices, 'enumerateDevices', { value: async () => [] });
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { value: async (constraints: MediaStreamConstraints) => {
      if (constraints.audio) {
        const audio = new AudioContext(), gain = audio.createGain();
        const source = samples ? audio.createBufferSource() : audio.createOscillator();
        if (source instanceof AudioBufferSourceNode && samples) {
          source.buffer = audio.createBuffer(1, samples.length, rate);
          source.buffer.copyToChannel(new Float32Array(samples), 0);
          source.loop = true;
        }
        gain.gain.value = samples ? 1 : 0.3;
        const target = audio.createMediaStreamDestination();
        source.connect(gain).connect(target); source.start(); await audio.resume();
        const track = target.stream.getTracks()[0], stop = track.stop.bind(track);
        track.stop = () => { source.stop(); void audio.close(); stop(); };
        return target.stream;
      }
      const canvas = document.createElement('canvas'); canvas.width = 640; canvas.height = 480;
      const ctx = canvas.getContext('2d')!;
      const draw = () => { if ((window as Window & { freezeVideo?: boolean }).freezeVideo) return; ctx.fillStyle = '#999'; ctx.fillRect(0, 0, 640, 480); ctx.fillStyle = '#fff'; ctx.fillRect(Date.now() % 500, 100, 40, 40); };
      draw(); const timer = window.setInterval(draw, 33);
      const stream = canvas.captureStream(30), track = stream.getTracks()[0], stop = track.stop.bind(track);
      track.stop = () => { clearInterval(timer); stop(); };
      return stream;
    } });
  }, { samples: mono ? Array.from(mono) : null, rate });
}
async function stubTracker(page: Page, moving = false) {
  await page.context().route('**/mediapipe/vision_bundle.js', route => route.fulfill({ contentType: 'application/javascript', body: `
    self.exports.FilesetResolver = { forVisionTasks: async () => ({}) };
    self.exports.FaceLandmarker = { createFromOptions: async () => ({ close() {}, detectForVideo() {
      const a = ${moving ? 'Math.sin(performance.now() / 300) * 24' : '24'} * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
      return { faceLandmarks: [[]], facialTransformationMatrixes: [{ data: [c,0,-s,0,0,1,0,0,s,0,c,0,0,0,0,1] }],
        faceBlendshapes: [{ categories: [{ categoryName: 'mouthPucker', score: .8 }, { categoryName: 'jawOpen', score: .1 }] }] };
    } }) };` }));
}
async function ready(page: Page, url: string) {
  await page.goto(url); await expect(page.locator('canvas[data-state="ready"]')).toBeVisible();
}

test('stream has actual alpha, exact green, no controls and no external requests', async ({ context, page }) => {
  const outside = await guardNetwork(context);
  for (const bg of ['transparent', 'green']) {
    await ready(page, `/stream.html?bg=${bg}&idle=0`);
    const image = PNG.sync.read(await page.screenshot({ omitBackground: true }));
    expect([...image.data.subarray(0, 4)]).toEqual(bg === 'transparent' ? [0, 0, 0, 0] : [0, 255, 0, 255]);
    expect(await page.locator('body > :not(canvas):not(script)').count()).toBe(0);
    expect(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight)).toBe(true);
  }
  expect(outside).toEqual([]);
});

test('relay changes only the matching stream and eases back after updates stop', async ({ context, page }) => {
  const outside = await guardNetwork(context);
  await ready(page, '/stream.html?idle=0');
  const sender = await context.newPage(); await ready(sender, '/stream.html?idle=0');
  const send = async (project: string, angleX: number) => sender.evaluate(async ({ project, angleX }) => {
    const path = '/src/live/relay.ts'; const { createLiveSender } = await import(path);
    createLiveSender(project, 'aaaaaaaa')({ angleX, angleZ: angleX / 2, mouthOpen: 0.8 }, performance.now());
  }, { project, angleX });
  const canvas = page.locator('#avatar');
  await send('another-project', 30);
  await expect(canvas).toHaveAttribute('data-live', 'idle');
  const before = PNG.sync.read(await canvas.screenshot());
  await send('sample-miko-qipao', 30);
  await expect(canvas).toHaveAttribute('data-live', 'active');
  const after = PNG.sync.read(await canvas.screenshot());
  let changed = 0;
  for (let i = 0; i < before.data.length; i += 4) if (Math.abs(before.data[i] - after.data[i]) > 15) changed++;
  expect(changed).toBeGreaterThan(500);
  await expect(canvas).toHaveAttribute('data-live', 'idle', { timeout: 2500 });
  expect(outside).toEqual([]);
});

test('live controls calibrate, mirror, compose mic mouth, localize and relay without a physical camera', async ({ context, page }) => {
  const outside = await guardNetwork(context), errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await syntheticMedia(page, true); await stubTracker(page); await ready(page, '/live.html');
  const stream = await context.newPage(); await ready(stream, '/stream.html');
  const startMic = page.getByRole('button', { name: 'Start microphone', exact: true });
  const vowels = page.getByRole('checkbox', { name: 'Detect vowels', exact: true });
  const detected = page.getByTestId('detected-vowel');
  await expect(vowels).toBeChecked();
  await expect(detected).toHaveCount(0);
  await expect(startMic).toBeEnabled();
  await page.getByRole('button', { name: 'Start camera', exact: true }).click();
  await expect(page.getByTestId('tracking-status')).toHaveAttribute('data-state', 'tracking');
  await expect(stream.locator('#avatar')).toHaveAttribute('data-live', 'active');
  const nextParams = () => page.evaluate(async () => {
    const path = '/src/live/relay.ts'; const { receiveLiveParameters } = await import(path);
    return await new Promise<Record<string, number>>(resolve => {
      const off = receiveLiveParameters((data: { params: Record<string, number> }) => { off(); resolve(data.params); });
    });
  });
  expect((await nextParams()).angleX).toBeLessThan(-10);
  await page.getByRole('checkbox', { name: 'Mirror', exact: true }).uncheck();
  await expect.poll(async () => (await nextParams()).angleX).toBeGreaterThan(15);
  await startMic.click();
  await expect(detected).toHaveText('I');
  await expect.poll(async () => (await nextParams()).mouthForm).toBeLessThan(-0.65);
  await page.getByRole('button', { name: '日本語', exact: true }).click();
  await expect(detected).toHaveText('い');
  await page.getByRole('button', { name: 'English', exact: true }).click();
  await vowels.uncheck();
  await expect(detected).toHaveCount(0);
  await expect.poll(async () => (await nextParams()).mouthOpen).toBeGreaterThan(0.5);
  await expect.poll(async () => (await nextParams()).mouthForm).toBeCloseTo(0.8, 1);
  await page.getByRole('button', { name: 'Stop microphone', exact: true }).click();
  await expect(detected).toHaveCount(0);
  await expect(startMic).toBeEnabled();
  await page.getByRole('button', { name: 'Calibrate', exact: true }).click();
  await expect(page.getByText('Neutral pose saved', { exact: true })).toBeVisible();
  await expect.poll(async () => Math.abs((await nextParams()).angleX)).toBeLessThan(0.5);
  await page.getByRole('checkbox', { name: 'Show camera preview' }).uncheck();
  await expect(page.locator('video')).toHaveClass(/camera-hidden/);
  await expect(page.getByTestId('background-hint')).toContainText('Browser Source');
  await expect(page.getByTestId('background-hint')).toContainText('Window Capture does not keep transparency');
  await page.getByLabel('Background', { exact: true }).selectOption('#00ff00');
  await expect(page.getByTestId('background-hint')).toContainText('Chroma Key');
  expect(await page.getByRole('textbox', { name: 'Copy OBS URL' }).inputValue()).toContain('bg=%2300ff00');
  await page.getByRole('button', { name: '日本語', exact: true }).click();
  await expect(page.getByRole('button', { name: '正面の姿勢を登録', exact: true })).toBeVisible();
  await expect(page.getByRole('checkbox', { name: '母音を検出する' })).not.toBeChecked();
  await page.getByRole('button', { name: '简体中文', exact: true }).click();
  await expect(page.getByRole('button', { name: '校准', exact: true })).toBeVisible();
  await expect(page.getByRole('checkbox', { name: '检测元音' })).toBeVisible();
  await page.getByRole('button', { name: '停止摄像头', exact: true }).click();
  await expect(stream.locator('#avatar')).toHaveAttribute('data-live', 'idle', { timeout: 2500 });
  expect(errors).toEqual([]); expect(outside).toEqual([]);
});

test('camera denial is explained without starting capture', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { value: async () => { throw new DOMException('Denied', 'NotAllowedError'); } });
  });
  await ready(page, '/live.html');
  await page.getByRole('button', { name: 'Start camera', exact: true }).click();
  await expect(page.getByTestId('tracking-status')).toHaveAttribute('data-state', 'cameraBlocked');
  await expect(page.getByRole('button', { name: 'Start camera', exact: true })).toBeEnabled();
});

test('real tracking runtime loads its model and WASM locally with synthetic video only', async ({ context, page }) => {
  test.setTimeout(60000);
  const outside = await guardNetwork(context), assets: string[] = [], errors: string[] = [];
  context.on('request', request => { if (request.url().includes('/mediapipe/')) assets.push(request.url()); });
  page.on('pageerror', error => errors.push(error.message));
  await syntheticMedia(page); await ready(page, '/live.html');
  await page.getByRole('button', { name: 'Start camera', exact: true }).click();
  await expect(page.getByTestId('tracking-status')).toHaveAttribute('data-state', 'lost', { timeout: 45000 });
  // Give the initialized runtime several inference frames to expose any outbound requests.
  await page.waitForTimeout(1200);
  await page.getByRole('button', { name: 'Stop camera', exact: true }).click();
  expect(assets.some(url => url.endsWith('/face_landmarker.task'))).toBe(true);
  expect(assets.some(url => url.endsWith('.wasm'))).toBe(true);
  expect(errors).toEqual([]); expect(outside).toEqual([]);
});

async function hideControls(page: Page) {
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    // Visibility alone does not pause RAF in a headless test. Also stop both painting callbacks.
    window.requestAnimationFrame = () => 0;
    HTMLVideoElement.prototype.requestVideoFrameCallback = () => 0;
    document.dispatchEvent(new Event('visibilitychange'));
  });
}

for (const source of ['processor', 'video-callback', 'worker-timer']) {
  test(`hidden control page relays fresh poses at 15 fps or more using ${source}`, async ({ context, page }) => {
    const outside = await guardNetwork(context);
    if (source !== 'processor') await page.addInitScript(source => {
      Object.defineProperty(window, 'MediaStreamTrackProcessor', { value: undefined });
      if (source === 'worker-timer') Object.defineProperty(HTMLVideoElement.prototype, 'requestVideoFrameCallback', { value: undefined, writable: true });
    }, source);
    await syntheticMedia(page); await stubTracker(page, true); await ready(page, '/live.html');
    const stream = await context.newPage(); await ready(stream, '/stream.html');
    await page.getByRole('button', { name: 'Start camera', exact: true }).click();
    await expect(page.getByTestId('tracking-status')).toHaveAttribute('data-state', 'tracking');
    await hideControls(page); await stream.bringToFront();
    const metrics = await stream.evaluate(async () => {
      const path = '/src/live/relay.ts', { receiveLiveParameters } = await import(path);
      const samples: { time: number; angle: number }[] = [], start = performance.now();
      const off = receiveLiveParameters((data: { params: Record<string, number> }) => { samples.push({ time: performance.now(), angle: data.params.angleX }); });
      await new Promise(resolve => setTimeout(resolve, 4000)); off();
      return { fps: samples.length / ((performance.now() - start) / 1000), range: Math.max(...samples.map(p => p.angle)) - Math.min(...samples.map(p => p.angle)), maxGap: Math.max(...samples.slice(1).map((p, i) => p.time - samples[i].time)) };
    });
    expect(metrics.fps).toBeGreaterThanOrEqual(15); expect(metrics.range).toBeGreaterThan(15); expect(metrics.maxGap).toBeLessThan(1000);
    await expect(stream.locator('#avatar')).toHaveAttribute('data-live', 'active');
    await expect(page.getByTestId('background-status')).toHaveCount(0);
    expect(outside).toEqual([]);
    console.log(`Hidden ${source}: ${JSON.stringify(metrics)}`);
  });
}

test('hidden tracking stall warns in all languages and clears when fresh frames resume', async ({ page }) => {
  await syntheticMedia(page); await stubTracker(page); await ready(page, '/live.html');
  await page.getByRole('button', { name: 'Start camera', exact: true }).click();
  await expect(page.getByTestId('tracking-status')).toHaveAttribute('data-state', 'tracking');
  await hideControls(page);
  await page.evaluate(() => { (window as Window & { freezeVideo?: boolean }).freezeVideo = true; });
  await expect(page.getByTestId('background-status')).toContainText('Tracking has stopped', { timeout: 5000 });
  await page.getByRole('button', { name: '日本語', exact: true }).click();
  await expect(page.getByTestId('background-status')).toContainText('この画面が隠れているため追跡が止まっています');
  await page.getByRole('button', { name: '简体中文', exact: true }).click();
  await expect(page.getByTestId('background-status')).toContainText('面部追踪已停止');
  await page.evaluate(() => { (window as Window & { freezeVideo?: boolean }).freezeVideo = false; });
  await expect(page.getByTestId('background-status')).toHaveCount(0, { timeout: 5000 });
});

test('overlay switches on the Live page reach the stream view and its OBS URL', async ({ context, page }) => {
  const outside = await guardNetwork(context);
  // A copy of the sample with one synthetic overlay: a full-size transparent PNG with a dark block on the face.
  const rig = JSON.parse(await readFile(resolve('samples/miko-qipao/rig.json'), 'utf8'));
  await mkdir(resolve('projects'), { recursive: true });
  const directory = await mkdtemp(join(resolve('projects'), 'live-overlay-')), name = basename(directory);
  try {
    await cp(resolve('samples/miko-qipao'), directory, { recursive: true, filter: path => !path.includes(join(resolve('samples/miko-qipao'), 'review')) });
    const { width, height } = rig.image, overlay = new PNG({ width, height });
    const [x0, y0] = [Math.round(rig.face.nose.cx) - 80, Math.round(rig.face.nose.cy) - 30];
    for (let y = y0; y < y0 + 60; y++) for (let x = x0; x < x0 + 160; x++) overlay.data.set([20, 20, 20, 255], (y * width + x) * 4);
    await mkdir(join(directory, 'built/overlays'), { recursive: true });
    await writeFile(join(directory, 'built/overlays/glasses.png'), PNG.sync.write(overlay));
    await writeFile(join(directory, 'built/overlays/overlays.json'), JSON.stringify({ version: 1, overlays: [{ name: 'glasses', file: 'glasses.png' }] }));

    await ready(page, `/stream.html?project=${name}&bg=green&idle=0`);
    const live = await context.newPage(); await ready(live, `/live.html?project=${name}`);
    const section = live.getByTestId('overlay-section'), toggle = section.getByRole('button', { name: 'glasses', exact: true });
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    const canvas = page.locator('#avatar');
    const shot = async () => PNG.sync.read(await canvas.screenshot());
    // Pixels the dark overlay block turns near-black; the swinging tassels are red, so they never count.
    const dark = (image: PNG, i: number) => image.data[i] < 45 && image.data[i + 1] < 45 && image.data[i + 2] < 45;
    const before = await shot();
    let block: number[] = [];
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(async () => {
      const on = await shot();
      block = [];
      for (let i = 0; i < on.data.length; i += 4) if (dark(on, i) && !dark(before, i)) block.push(i);
      return block.length;
    }).toBeGreaterThan(500);
    const stillDark = async (page: Page) => { const image = PNG.sync.read(await page.locator('#avatar').screenshot()); return block.filter(i => dark(image, i)).length; };
    expect(new URL(await live.locator('.obs-url').inputValue()).searchParams.get('overlays')).toBe('glasses');
    // a stream view opened from that URL starts with the overlay shown
    const fromUrl = await context.newPage();
    await ready(fromUrl, `/stream.html?project=${name}&bg=green&idle=0&overlays=glasses`);
    await expect.poll(() => stillDark(fromUrl)).toBeGreaterThan(block.length * 0.8);
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await expect.poll(() => stillDark(page)).toBeLessThan(block.length * 0.1);
    // the choice is remembered for the project
    await live.reload(); await expect(live.locator('canvas[data-state="ready"]')).toBeVisible();
    await expect(live.getByTestId('overlay-section').getByRole('button', { name: 'glasses', exact: true })).toHaveAttribute('aria-pressed', 'false');
    // the sample has no overlays, so the section is not shown
    const sample = await context.newPage(); await ready(sample, '/live.html');
    await expect(sample.getByTestId('overlay-section')).toHaveCount(0);
  } finally { await rm(directory, { recursive: true, force: true }); }
  expect(outside).toEqual([]);
});

test('optional body and arm tracking maps mirrored joints, calibrates and releases hidden sides to idle', async ({ context, page }, testInfo) => {
  test.setTimeout(60_000);
  const outside = await guardNetwork(context), errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  const project = await mkdtemp(resolve('projects/e2e-tracked-arms-'));
  try {
    await cp(resolve('samples/miko-qipao/built'), join(project, 'built'), { recursive: true });
    const rig = JSON.parse(await readFile(resolve('samples/miko-qipao/rig.json'), 'utf8'));
    rig.arms = {
      left: { shoulder: [250, 650], elbow: [200, 800], wrist: [150, 950], split: [[265, 680], [235, 800], [200, 1030]] },
      right: { shoulder: [1004, 650], elbow: [1054, 800], wrist: [1104, 950], split: [[989, 680], [1019, 800], [1054, 1030]] },
    };
    rig.legs = { pelvis: [627, 900], band: [700, 940], shift: 12, tilt: .04, bend: 4,
      left: { hip: [570, 930], knee: [560, 1080], ankle: [550, 1210] },
      right: { hip: [680, 930], knee: [690, 1080], ankle: [700, 1210] }, split: [[627, 950], [627, 1250]] };
    await writeFile(join(project, 'rig.json'), JSON.stringify(rig));
    await syntheticMedia(page);
    await page.addInitScript(() => {
      const NativeWorker = window.Worker;
      const stats = { poses: 0, closed: 0, results: 0, mode: '' };
      Object.assign(window, { bodyWorkerStats: stats });
      window.Worker = class extends NativeWorker {
        constructor(url: string | URL, options?: WorkerOptions) {
          super(url, options);
          if (String(url).includes('tracking-worker')) Object.assign(window, { bodyTestWorker: this });
          this.addEventListener('message', ({ data }) => {
            if (!data || typeof data.type !== 'string') return;
            if (data.type === 'pose-test') { stats.poses++; stats.mode = data.mode; }
            if (data.type === 'pose-close-test') stats.closed++;
            if (data.type === 'result') stats.results++;
          });
        }
      };
    });
    await context.route('**/mediapipe/vision_bundle.js', route => route.fulfill({ contentType: 'application/javascript', body: `
      let mode='neutral';self.addEventListener('message',({data})=>{if(data.type==='body-test')mode=data.mode;});
      self.exports.FilesetResolver={forVisionTasks:async()=>({})};
      self.exports.FaceLandmarker={createFromOptions:async()=>({close(){},setOptions:async()=>{},detectForVideo(){
        const a=(self.bodyTestClosed?34:24)*Math.PI/180,c=Math.cos(a),s=Math.sin(a);return {faceLandmarks:[[]],faceBlendshapes:[],facialTransformationMatrixes:[{data:[c,0,-s,0,0,1,0,0,s,0,c,0,0,0,0,1]}]};
      }})};
      self.exports.PoseLandmarker={createFromOptions:async()=>({close(){self.bodyTestClosed=true;self.postMessage({type:'pose-close-test'});},setOptions:async()=>{},detectForVideo(){
        self.postMessage({type:'pose-test',mode});if(mode==='lost')return {landmarks:[]};
        const moved=mode!=='neutral',armOnly=['arm-only','hips-hidden'].includes(mode),shift=moved&&!armOnly?.1:0,point=(x,y,visibility=1)=>({x,y,visibility,presence:1});
        const l=Array.from({length:33},()=>point(.5,.5,0));l[11]=point(.65+shift,.3);l[12]=point(.35+shift,.3);
        l[23]=point(.6+shift,.7);l[24]=point(.4+shift,.7);
        for(let i=0;i<2;i++){
          const sign=i===0?1:-1,a=(moved&&i===0?(armOnly?60:30):0)*Math.PI/180,b=a-(moved&&i===0?90:0)*Math.PI/180;
          const s=l[11+i],e=point(s.x+Math.sin(a)*.2/(4/3),s.y+Math.cos(a)*.2);
          l[13+i]=e;l[15+i]=point(e.x+Math.sin(b)*.2/(4/3),e.y+Math.cos(b)*.2);
        }
        if(armOnly){l[11].x+=.01;l[11].y-=.02;}
        if(mode==='hips-hidden'){l[23].visibility=0;l[24].visibility=0;}
        if(mode==='wrist-hidden')l[15].visibility=0;
        if(mode==='elbow-hidden')l[13].visibility=0;
        return {landmarks:[l]};
      }})};` }));
    await ready(page, `/live.html?project=${basename(project)}`);
    await expect(page.getByTestId('body-follows')).toHaveText('Follows: upper body · legs · arms');
    await expect(page.getByTestId('body-missing')).toHaveCount(0);
    // Inspect actual tracking weights so loss tests wait for state instead of wall time
    // or a particular random idle pose.
    await page.evaluate(async () => {
      const path = '/src/live/tracking.ts'; const { FacePose } = await import(path);
      const sample = FacePose.prototype.sample;
      FacePose.prototype.sample = function (...args: unknown[]) {
        const result = sample.apply(this, args); Object.assign(window, { bodyTrackingSample: result }); return result;
      };
    });
    const sample = () => page.evaluate(() => (window as Window & { bodyTrackingSample?: { params: Record<string, number>; parameterWeights: Record<string, number> } }).bodyTrackingSample!);
    const stats = () => page.evaluate(() => (window as Window & { bodyWorkerStats?: { poses: number; closed: number; results: number; mode: string } }).bodyWorkerStats!);
    const mode = async (value: string) => {
      await page.evaluate(mode => (window as Window & { bodyTestWorker?: Worker }).bodyTestWorker!.postMessage({ type: 'body-test', mode }), value);
      await expect.poll(async () => (await stats()).mode).toBe(value);
    };
    const nextParams = () => page.evaluate(async () => {
      const path = '/src/live/relay.ts'; const { receiveLiveParameters } = await import(path);
      return new Promise<Record<string, number>>(resolve => { const off = receiveLiveParameters((d: { params: Record<string, number> }) => { off(); resolve(d.params); }); });
    });
    const toggle = page.getByTestId('body-tracking-toggle'); await expect(toggle).not.toBeChecked();
    const mirror = page.getByRole('checkbox', { name: 'Mirror', exact: true }); await mirror.uncheck();
    await page.getByRole('button', { name: 'Start camera', exact: true }).click();
    await expect(page.getByTestId('tracking-status')).toHaveAttribute('data-state', 'tracking');
    await expect.poll(async () => (await stats()).results).toBeGreaterThan(5); expect((await stats()).poses).toBe(0);
    await toggle.check();
    await expect.poll(async () => (await sample()).parameterWeights.armSwingR ?? 0).toBeGreaterThan(.9);
    await mode('arm-only');
    await expect.poll(async () => (await nextParams()).armSwingR).toBeGreaterThan(.9);
    await expect.poll(async () => Math.abs((await nextParams()).bodyAngleX)).toBeLessThan(.05);
    await expect.poll(async () => Math.abs((await nextParams()).bodyAngleZ)).toBeLessThan(.05);
    expect(Math.abs((await nextParams()).weightShift)).toBeLessThan(.01);
    expect((await sample()).parameterWeights.weightShift).toBeGreaterThan(.99);
    await mode('hips-hidden');
    await expect.poll(async () => (await sample()).parameterWeights.weightShift).toBeUndefined();
    expect(Math.abs((await sample()).params.bodyAngleX)).toBeLessThan(.05);
    await mode('neutral');
    await expect.poll(async () => (await sample()).parameterWeights.weightShift ?? 0).toBeGreaterThan(.99);
    await mode('move');
    await expect.poll(async () => (await nextParams()).bodyAngleX).toBeGreaterThan(5);
    await expect.poll(async () => (await nextParams()).armSwingR).toBeGreaterThan(.6);
    await expect.poll(async () => (await nextParams()).elbowBendR).toBeGreaterThan(.5);
    expect((await nextParams()).elbowBendR).toBeLessThan(.65);
    const count = await stats(); expect(count.poses).toBeLessThan(count.results * .6);
    await mirror.check();
    await expect.poll(async () => (await nextParams()).armSwingL).toBeGreaterThan(.6);
    await expect.poll(async () => Math.abs((await nextParams()).armSwingR)).toBeLessThan(.1);
    await mirror.uncheck(); await mode('wrist-hidden');
    await expect.poll(async () => (await sample()).parameterWeights.elbowBendR).toBeUndefined();
    expect((await nextParams()).armSwingR).toBeGreaterThan(.6);
    expect((await sample()).parameterWeights.armSwingL).toBeGreaterThan(.9);
    await mode('elbow-hidden');
    await expect.poll(async () => (await sample()).parameterWeights.armSwingR).toBeUndefined();
    expect((await sample()).parameterWeights.armSwingL).toBeGreaterThan(.9);
    await mode('move');
    await expect.poll(async () => (await sample()).parameterWeights.elbowBendR ?? 0).toBeGreaterThan(.9);
    await page.getByRole('button', { name: 'Calibrate', exact: true }).click();
    await expect.poll(async () => Math.abs((await nextParams()).bodyAngleX)).toBeLessThan(.5);
    await expect.poll(async () => Math.abs((await nextParams()).armSwingR)).toBeLessThan(.05);
    await expect.poll(async () => (await nextParams()).elbowBendR).toBeLessThan(.05);
    await mode('lost');
    await expect.poll(async () => (await sample()).parameterWeights.armSwingL).toBeUndefined();
    await mode('neutral');
    await expect.poll(async () => (await sample()).parameterWeights.armSwingL ?? 0).toBeGreaterThan(.9);
    await page.evaluate(async () => {
      const path = '/src/live/relay.ts'; const { receiveLiveParameters } = await import(path);
      const values: number[] = [];
      Object.assign(window, { bodyReturnValues: values, bodyReturnOff: receiveLiveParameters((d: { params: Record<string, number> }) => { if (values.length < 500) values.push(d.params.weightShift); }) });
    });
    await toggle.uncheck(); await expect.poll(async () => (await stats()).closed).toBe(1);
    await expect.poll(async () => (await sample()).parameterWeights.weightShift).toBeUndefined();
    await expect.poll(async () => (await sample()).parameterWeights.armSwingL).toBeUndefined();
    const fade = await page.evaluate(() => {
      const w = window as Window & { bodyReturnValues?: number[]; bodyReturnOff?: () => void }; w.bodyReturnOff!(); return w.bodyReturnValues!;
    });
    expect(fade.length).toBeGreaterThan(3);
    expect(Math.max(...fade.slice(1).map((x, i) => Math.abs(x - fade[i])))).toBeLessThan(.45);
    await page.screenshot({ path: testInfo.outputPath('body-controls-en.png') });
    await page.getByRole('button', { name: '日本語', exact: true }).click();
    await expect(page.getByTestId('body-follows')).toHaveText('追従する部位: 上半身 · 脚 · 腕');
    await page.screenshot({ path: testInfo.outputPath('body-controls-ja.png') });
    await page.getByRole('button', { name: '简体中文', exact: true }).click();
    await expect(page.getByTestId('body-follows')).toHaveText('跟随部位: 上半身 · 腿部 · 手臂');
    await page.screenshot({ path: testInfo.outputPath('body-controls-zh.png') });
    await page.getByRole('button', { name: '停止摄像头', exact: true }).click();
    await ready(page, '/live.html');
    await expect(page.getByTestId('body-follows')).toHaveText('跟随部位: 上半身');
    await expect(page.getByTestId('body-missing')).toContainText('腿部 · 手臂');
    expect(errors).toEqual([]); expect(outside).toEqual([]);
  } finally { await rm(project, { recursive: true, force: true }); }
});


test('live expression sprites reach late and reloaded streams and expire after Live closes', async ({ context, page }, testInfo) => {
  const outside = await guardNetwork(context);
  await ready(page, '/live.html');
  const stream = await context.newPage(); await ready(stream, '/stream.html?idle=0');
  const canvas = stream.locator('#avatar');
  await expect(canvas).toHaveAttribute('data-expression', 'neutral');
  await canvas.screenshot({ path: testInfo.outputPath('expression-neutral.png') });
  await page.locator('body').press('4');
  await expect(canvas).toHaveAttribute('data-expression', 'surprise');
  await expect(canvas).toHaveAttribute('data-live', 'active');
  await canvas.screenshot({ path: testInfo.outputPath('expression-surprise.png') });
  await stream.reload(); await expect(canvas).toHaveAttribute('data-state', 'ready');
  await expect(canvas).toHaveAttribute('data-expression', 'surprise');
  // External switches use the same Live state and stream delivery path as buttons and keys.
  const section = page.getByTestId('expression-section'); await section.locator('summary').click();
  const token = await section.getByRole('textbox', { name: /Token/ }).inputValue();
  const url = await section.getByRole('textbox', { name: 'Request URL' }).inputValue();
  const response = await page.request.post(url, { headers: { 'X-Studio-Token': token }, data: { expression: 'sad' } });
  expect(response.ok()).toBe(true);
  await expect(canvas).toHaveAttribute('data-expression', 'sad');
  await canvas.screenshot({ path: testInfo.outputPath('expression-sad.png') });
  const late = await context.newPage(); await ready(late, '/stream.html?idle=0');
  await expect(late.locator('#avatar')).toHaveAttribute('data-expression', 'sad');
  await page.locator('body').press('6');
  await expect(canvas).toHaveAttribute('data-expression', 'angry');
  await canvas.screenshot({ path: testInfo.outputPath('expression-angry.png') });
  await page.close();
  await expect(canvas).toHaveAttribute('data-expression', 'neutral');
  await expect(late.locator('#avatar')).toHaveAttribute('data-expression', 'neutral');
  expect(outside).toEqual([]);
});

test('GNM loads on demand and returns to MediaPipe on accuracy failure', async ({ page, context }) => {
  const outside = await guardNetwork(context);
  await syntheticMedia(page); await stubTracker(page);
  await checkGnm(page, () => ready(page, '/live.html'), true);
  expect(outside).toEqual([]);
});
