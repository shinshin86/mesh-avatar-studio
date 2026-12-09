import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { PNG } from 'pngjs';
import type { AudioLipSyncHandle, InteractDetail, MeshAvatarElement, VoiceVowel } from '../packages/element/src/index';
import { formantSignal } from '../packages/runtime/tests/vowel-signals';
import { samplePresent, sampleSkipReason } from './sample';
import { pcmWav } from './voiced-audio';

const sample = `http://127.0.0.1:${process.env.PLAYWRIGHT_SITE_PORT ?? 5174}/mesh-avatar-studio/miko.mavatar`;
const defaultSrc = 'https://shinshin86.github.io/mesh-avatar-studio/miko.mavatar';
const outside = new WeakMap<Page, string[]>();

test.beforeEach(async ({ context, page }) => {
  test.skip(!samplePresent, sampleSkipReason);
  const requests: string[] = [];
  outside.set(page, requests);
  await context.route('**/*', route => {
    const url = route.request().url();
    if (url === defaultSrc) return route.fetch({ url: sample }).then(response => route.fulfill({ response }));
    const { hostname, protocol } = new URL(url);
    if (hostname !== '127.0.0.1' && protocol !== 'blob:') {
      requests.push(url);
      return route.abort();
    }
    return route.continue();
  });
});
test.afterEach(({ page }) => { expect(outside.get(page) ?? []).toEqual([]); });

async function open(page: Page) {
  await page.goto('/e2e/fixtures/embed.html');
  await expect.poll(() => page.evaluate(() => document.querySelector('mesh-avatar')?.avatar !== null &&
    !!document.querySelector('mesh-avatar')?.avatar)).toBe(true);
  await expect.poll(() => page.evaluate(() => Reflect.get(window, 'loads'))).toBe(1);
}
async function drawn(page: Page) {
  const png = PNG.sync.read(await page.locator('mesh-avatar canvas').screenshot({ omitBackground: true }));
  expect(png.data.some((value, index) => index % 4 === 3 && value > 0)).toBe(true);
}

test('default sample renders, emits load and follows expression attributes', async ({ page }) => {
  await open(page);
  expect(await page.evaluate(async () => {
    const el = document.querySelector('mesh-avatar')!;
    return await el.ready === el.avatar && el.avatar === Reflect.get(window, 'loadedAvatar');
  })).toBe(true);
  await drawn(page);
  expect(await page.evaluate(() => document.querySelector('mesh-avatar')!.avatar!.getExpression().name)).toBe('smile');
  await page.locator('mesh-avatar').evaluate(el => el.setAttribute('expression', 'wink'));
  expect(await page.evaluate(() => document.querySelector('mesh-avatar')!.avatar!.getExpression().name)).toBe('wink');
  await page.screenshot({ path: 'test-results/embed-element.png' });
});

test('connects local audio before the avatar loads, carries it across loads and disconnects cleanly', async ({ page }) => {
  await open(page);
  const rate = 48000;
  const voiced = new Float32Array(rate);
  voiced.set(formantSignal('i', 125, rate, rate * 0.88), rate * 0.06);
  await page.evaluate(async ({ src, wav }) => {
    const el = document.createElement('mesh-avatar');
    el.src = src;
    const audio = new Audio(URL.createObjectURL(new Blob([new Uint8Array(wav)], { type: 'audio/wav' })));
    audio.loop = true;
    const connection = el.connectAudio(audio, { connectToDestination: false });
    Reflect.set(window, 'lipConnection', connection);
    Reflect.set(window, 'lipAudio', audio);
    document.querySelector('#first')!.replaceChildren(el);
    await audio.play();
    await el.ready;
    const installProbe = () => {
      const avatar = el.avatar!;
      const seen = { speaking: false, level: 0, vowel: null as VoiceVowel | null };
      Reflect.set(window, 'lipProbe', seen);
      const speaking = avatar.setSpeaking.bind(avatar);
      const level = avatar.setVoiceLevel.bind(avatar);
      const vowel = avatar.setVoiceVowel.bind(avatar);
      avatar.setSpeaking = value => { seen.speaking = value; speaking(value); };
      avatar.setVoiceLevel = value => { seen.level = value; level(value); };
      avatar.setVoiceVowel = (value, confidence) => { seen.vowel = value; vowel(value, confidence); };
    };
    installProbe();
    el.addEventListener('load', installProbe);
  }, { src: sample, wav: Array.from(pcmWav(voiced, rate)) });
  const probe = () => page.evaluate(() => Reflect.get(window, 'lipProbe') as { speaking: boolean; level: number; vowel: VoiceVowel | null });
  const verifyVoice = async () => {
    await expect.poll(async () => (await probe()).vowel).toBe('i');
    await expect.poll(async () => (await probe()).speaking).toBe(true);
    await expect.poll(async () => (await probe()).level).toBeGreaterThan(0.15);
    await expect.poll(() => page.evaluate(() => document.querySelector('mesh-avatar')!.avatar!.getParameters().mouthForm)).toBeLessThan(-0.65);
  };
  await verifyVoice();
  await page.evaluate(async () => {
    const el = document.querySelector('mesh-avatar')!;
    el.fit = 'cover';
    await el.ready;
  });
  await verifyVoice();
  await page.evaluate(() => {
    (Reflect.get(window, 'lipConnection') as AudioLipSyncHandle).disconnect();
  });
  expect(await probe()).toEqual({ speaking: false, level: 0, vowel: null });
  await page.evaluate(() => {
    const audio = Reflect.get(window, 'lipAudio') as HTMLAudioElement;
    audio.pause();
    URL.revokeObjectURL(audio.src);
  });
});

test('follows a pointer across the window and clears its influence after idle or disable', async ({ page }) => {
  await page.clock.install();
  await open(page);
  await page.evaluate(() => {
    const el = document.querySelector('mesh-avatar')!, avatar = el.avatar!;
    avatar.setAutoIdle(false);
    avatar.setAutoMotion(false);
    // Keep the underlying idle pose fixed while the element's frame clock advances.
    avatar.advance = () => avatar.advanceParameters(0);
    const setParameters = avatar.setParameters.bind(avatar);
    const probe = { updates: 0, clears: 0 };
    Reflect.set(window, 'pointerProbe', probe);
    avatar.setParameters = (parameters, weight) => {
      if (Object.keys(parameters).length) probe.updates++;
      else probe.clears++;
      setParameters(parameters, weight);
    };
    el.followPointer = true;
  });
  const read = () => page.evaluate(() => ({
    ...Reflect.get(window, 'pointerProbe'),
    parameters: document.querySelector('mesh-avatar')!.avatar!.getParameters(),
  }));
  await page.evaluate(() => window.dispatchEvent(new PointerEvent('pointermove', { pointerType: 'touch', clientX: 600 })));
  await page.clock.runFor(50);
  const baseline = await read();
  expect(baseline).toMatchObject({ updates: 0, clears: 0 });
  await page.mouse.move(600, 20);
  await page.clock.runFor(450);
  const tracked = await read();
  expect(tracked.clears).toBe(0);
  expect(tracked.parameters.angleX).toBeGreaterThan(8);
  expect(tracked.parameters.angleY).toBeGreaterThan(4);
  expect(tracked.parameters.gazeX).toBeGreaterThan(0.5);
  expect(tracked.parameters.gazeY).toBeGreaterThan(0.25);

  await page.clock.fastForward(4000);
  await page.clock.runFor(850);
  expect(await read()).toMatchObject({ clears: 1, parameters: {
    angleX: baseline.parameters.angleX, gazeX: baseline.parameters.gazeX,
  } });

  await page.mouse.move(620, 40);
  await page.clock.runFor(250);
  await page.evaluate(() => {
    const el = document.querySelector('mesh-avatar')!;
    el.followPointer = false;
    el.avatar!.setParameters({ angleX: -5, gazeX: -0.4 });
  });
  const before = await read();
  await page.mouse.move(640, 20);
  await page.clock.runFor(250);
  expect(await read()).toMatchObject({
    updates: before.updates, clears: 2, parameters: { angleX: -5, gazeX: -0.4 },
  });
});

test('releases pointer tracking on exit and detaches listeners whenever rendering stops', async ({ page }) => {
  await page.clock.install();
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await open(page);
  await page.evaluate(() => {
    const el = document.querySelector('mesh-avatar')!, avatar = el.avatar!;
    const signals: AbortSignal[] = [];
    const add = window.addEventListener.bind(window);
    window.addEventListener = (type: string, listener: EventListenerOrEventListenerObject, options?: boolean | AddEventListenerOptions) => {
      if (type === 'pointermove' && typeof options === 'object' && options.signal) signals.push(options.signal);
      add(type, listener, options);
    };
    avatar.advance = () => {};
    const setParameters = avatar.setParameters.bind(avatar);
    const probe = { signals, updates: 0, clears: 0 };
    Reflect.set(window, 'pointerProbe', probe);
    avatar.setParameters = (parameters, weight) => {
      if (Object.keys(parameters).length) probe.updates++;
      else probe.clears++;
      setParameters(parameters, weight);
    };
    el.followPointer = true;
  });
  const read = () => page.evaluate(() => {
    const { signals, updates, clears } = Reflect.get(window, 'pointerProbe') as {
      signals: AbortSignal[]; updates: number; clears: number;
    };
    return { signals: signals.map(signal => signal.aborted), updates, clears };
  });
  const move = async () => {
    await page.evaluate(() => window.dispatchEvent(new PointerEvent('pointermove', { pointerType: 'pen', clientX: 600 })));
    await page.clock.runFor(50);
  };
  await expect.poll(async () => (await read()).signals).toEqual([false]);
  for (const [index, event] of ['mouseleave', 'blur', 'pointercancel'].entries()) {
    await move();
    await page.evaluate(type => {
      const target = type === 'mouseleave' ? document : window;
      target.dispatchEvent(new Event(type));
    }, event);
    await page.clock.runFor(850);
    expect((await read()).clears).toBe(index + 1);
  }
  await move();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect.poll(async () => (await read()).clears).toBe(4);
  const beforeReduced = await read();
  await move();
  expect(await read()).toEqual(beforeReduced);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await move();
  expect((await read()).updates).toBeGreaterThan(beforeReduced.updates);

  const avatar = page.locator('mesh-avatar');
  await avatar.evaluate(el => { (el as MeshAvatarElement).paused = true; });
  expect(await read()).toMatchObject({ signals: [true], clears: 5 });
  await avatar.evaluate(el => { (el as MeshAvatarElement).paused = false; });
  expect((await read()).signals).toEqual([true, false]);
  await avatar.evaluate(el => { (el as MeshAvatarElement).hidden = true; });
  expect((await read()).signals).toEqual([true, true]);
  await avatar.evaluate(el => { (el as MeshAvatarElement).hidden = false; });
  await expect.poll(async () => (await read()).signals).toEqual([true, true, false]);
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await expect.poll(async () => (await read()).signals).toEqual([true, true, true]);
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect.poll(async () => (await read()).signals).toEqual([true, true, true, false]);
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  expect((await read()).signals).toEqual([true, true, true, true]);
  await page.evaluate(() => {
    Reflect.deleteProperty(document, 'hidden');
    document.dispatchEvent(new Event('visibilitychange'));
  });
  expect((await read()).signals).toEqual([true, true, true, true, false]);
  await avatar.evaluate(el => el.remove());
  expect((await read()).signals).toEqual([true, true, true, true, true]);
});

test.describe('interactive avatar', () => {
  test.use({ hasTouch: true });

  test('emits a cancelable interaction before playing and supports keyboard and touch', async ({ page }) => {
    await open(page);
    await page.evaluate(() => {
      const el = document.querySelector('mesh-avatar')!, avatar = el.avatar!;
      const log: string[] = [];
      Reflect.set(window, 'interactions', log);
      avatar.setAutoMotion(false);
      const play = avatar.play.bind(avatar);
      avatar.play = motion => { log.push(`play:${motion}`); play(motion); };
      avatar.onMotion(motion => { if (motion) log.push(`motion:${motion}`); });
      document.addEventListener('interact', event => {
        const interaction = event as CustomEvent<InteractDetail>;
        const { motion, avatar: loaded } = interaction.detail;
        if (loaded === avatar && event.composed && event.bubbles && event.cancelable) log.push(`interact:${motion}`);
        if (motion === 'giggle') event.preventDefault();
      });
    });
    const el = page.locator('mesh-avatar');
    const canvas = el.locator('canvas');
    const log = () => page.evaluate(() => Reflect.get(window, 'interactions') as string[]);
    await expect(canvas).toHaveAttribute('role', 'img');
    await canvas.click();
    expect(await log()).toEqual([]);
    await el.evaluate(el => { (el as MeshAvatarElement).interactive = true; });
    await expect(canvas).toHaveAttribute('role', 'button');
    await expect(canvas).toHaveCSS('cursor', 'pointer');
    await canvas.tap();
    await canvas.press('Enter');
    await canvas.press('Space');
    await expect.poll(log).toEqual([
      'interact:nod', 'play:nod', 'motion:nod', 'interact:giggle',
      'interact:tilt', 'play:tilt', 'motion:tilt',
    ]);
    await el.evaluate(el => { (el as MeshAvatarElement).paused = true; });
    await canvas.click();
    expect(await log()).toHaveLength(7);
    await el.evaluate(el => { (el as MeshAvatarElement).interactive = false; });
    await expect(canvas).toHaveAttribute('role', 'img');
    await expect(canvas).not.toHaveAttribute('tabindex');
  });
});

test('switching src replaces ready and destroys the old avatar; failed loads emit errors and recover', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await open(page);
  expect(await page.evaluate(async src => {
    const el = document.querySelector('mesh-avatar')!;
    const old = el.avatar!, ready = el.ready;
    let destroyed = 0;
    const destroy = old.destroy.bind(old);
    old.destroy = () => { destroyed++; destroy(); };
    el.src = src;
    const current = el.ready;
    const avatar = await current;
    return ready !== current && avatar !== old && el.avatar === avatar && destroyed === 1;
  }, sample + '?replacement')).toBe(true);
  for (const src of ['/missing-avatar.mavatar', '/broken-avatar.mavatar']) {
    await page.route('**' + src, route => route.fulfill({ status: src.includes('missing') ? 404 : 200, body: 'broken' }));
    const previous = await page.evaluate(() => Reflect.get(window, 'errors'));
    await page.locator('mesh-avatar').evaluate((el, src) => { (el as MeshAvatarElement).src = src; }, src);
    await expect.poll(() => page.evaluate(() => Reflect.get(window, 'errors'))).toBe(previous + 1);
    expect(await page.evaluate(async () => {
      try { await document.querySelector('mesh-avatar')!.ready; return false; } catch { return true; }
    })).toBe(true);
  }
  await page.locator('mesh-avatar').evaluate((el, src) => { (el as MeshAvatarElement).src = src; }, sample);
  await expect.poll(() => page.evaluate(() => !!document.querySelector('mesh-avatar')!.avatar)).toBe(true);
  expect(errors).toEqual([]);
});

test('offscreen and paused elements stop advancing and resume on return', async ({ page }) => {
  await open(page);
  await page.evaluate(() => {
    const avatar = document.querySelector('mesh-avatar')!.avatar!;
    const advance = avatar.advance.bind(avatar);
    Reflect.set(window, 'embedFrames', 0);
    avatar.advance = (...args) => { Reflect.set(window, 'embedFrames', Reflect.get(window, 'embedFrames') + 1); advance(...args); };
  });
  const frames = () => page.evaluate(() => Reflect.get(window, 'embedFrames') as number);
  const resumes = async () => { const count = await frames(); await expect.poll(frames).toBeGreaterThan(count); };
  const stops = async () => {
    // Allow the IntersectionObserver or pending animation frame to settle.
    await page.waitForTimeout(200);
    const count = await frames();
    await page.waitForTimeout(250);
    expect(await frames()).toBe(count);
  };
  await resumes();
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await stops();
  await page.evaluate(() => window.scrollTo(0, 0));
  await resumes();
  await page.locator('mesh-avatar').evaluate(el => el.setAttribute('paused', ''));
  await stops();
  await page.locator('mesh-avatar').evaluate(el => el.removeAttribute('paused'));
  await resumes();
});

test('moving preserves the avatar; removal destroys it and reconnecting reloads it', async ({ page }) => {
  await open(page);
  expect(await page.evaluate(async () => {
    const el = document.querySelector('mesh-avatar')!, avatar = el.avatar;
    document.querySelector('#second')!.appendChild(el);
    await Promise.resolve();
    return el.avatar === avatar;
  })).toBe(true);
  expect(await page.evaluate(() => Reflect.get(window, 'loads'))).toBe(1);
  expect(await page.evaluate(async () => {
    const el = document.querySelector('mesh-avatar')!, old = el.avatar!;
    let destroyed = 0;
    const destroy = old.destroy.bind(old);
    old.destroy = () => { destroyed++; destroy(); };
    el.remove();
    await Promise.resolve();
    const unloaded = el.avatar === null && destroyed === 1;
    document.querySelector('#first')!.appendChild(el);
    return unloaded && await el.ready !== old;
  })).toBe(true);
  await expect.poll(() => page.evaluate(() => Reflect.get(window, 'loads'))).toBe(2);
});

test('standalone bundle renders with one module script and no dev-server transformation', async ({ page }) => {
  const bundle = await readFile(new URL('../packages/element/dist/standalone.js', import.meta.url)).catch(error => {
    if (error.code === 'ENOENT') {
      throw new Error('Standalone bundle is missing. Run `npm run build:element` before running this test.', { cause: error });
    }
    throw error;
  });
  await page.route('**/element-standalone.js', route => route.fulfill({ contentType: 'text/javascript', body: bundle }));
  await page.route('**/e2e/fixtures/embed.html', async route => {
    const fixture = await readFile(new URL('./fixtures/embed.html', import.meta.url), 'utf8');
    await route.fulfill({ contentType: 'text/html', body: fixture.replace('/packages/element/src/index.ts', '/element-standalone.js') });
  });
  await open(page);
  expect(await page.evaluate(async () => await document.querySelector('mesh-avatar')!.ready ===
    Reflect.get(window, 'loadedAvatar'))).toBe(true);
  await drawn(page);
});

test('overlays attribute and property show overlay layers on the loaded avatar', async ({ page }) => {
  await open(page);
  const calls = await page.evaluate(() => {
    const el = document.querySelector('mesh-avatar')!, avatar = el.avatar!, seen: string[][] = [];
    const original = avatar.setOverlays.bind(avatar);
    avatar.setOverlays = names => { seen.push([...names]); original(names); };
    el.setAttribute('overlays', 'glasses  hat');
    const fromAttribute = el.overlays;
    el.overlays = ['glasses'];
    const reflected = el.getAttribute('overlays');
    el.overlays = [];
    return { seen, fromAttribute, reflected, removed: el.hasAttribute('overlays') };
  });
  expect(calls).toEqual({ seen: [['glasses', 'hat'], ['glasses'], []], fromAttribute: ['glasses', 'hat'], reflected: 'glasses', removed: false });
  await drawn(page);
});

test('unknown expression warns once without throwing or changing the expression', async ({ page }) => {
  const warnings: string[] = [], errors: string[] = [];
  page.on('console', message => { if (message.type() === 'warning' && message.text().includes('<mesh-avatar>')) warnings.push(message.text()); });
  page.on('pageerror', error => errors.push(error.message));
  await open(page);
  await page.locator('mesh-avatar').evaluate(el => {
    el.setAttribute('expression', 'grin');
    el.setAttribute('expression', 'smile');
    el.setAttribute('expression', 'grin');
  });
  await expect.poll(() => warnings.length).toBe(1);
  // Console events can arrive asynchronously; repeated values must not warn again.
  await page.waitForTimeout(250);
  expect(warnings).toEqual(['<mesh-avatar> ignores expression="grin".']);
  expect(errors).toEqual([]);
  expect(await page.evaluate(() => document.querySelector('mesh-avatar')!.avatar!.getExpression().name)).toBe('smile');
});

test('load accepts a File, retains it for fit and reconnection, and src restores URL loading', async ({ page }) => {
  await open(page);
  const before = await page.evaluate(() => Reflect.get(window, 'loads'));
  expect(await page.evaluate(async url => {
    const el = document.querySelector('mesh-avatar')!;
    const old = el.avatar;
    const blob = await (await fetch(url)).blob();
    const pending = el.load(new File([blob], 'chosen.mavatar'));
    return pending === el.ready && await pending !== old && el.getAttribute('src') === null;
  }, sample)).toBe(true);
  await drawn(page);
  // If fit or reconnection forgets the File, a fallback URL load will now fail.
  await page.route(defaultSrc, route => route.abort());
  await page.locator('mesh-avatar').evaluate(async el => {
    const avatar = el as MeshAvatarElement;
    avatar.fit = 'cover';
    await avatar.ready;
    avatar.remove();
    await Promise.resolve();
    document.querySelector('#first')!.appendChild(avatar);
    await avatar.ready;
  });
  await expect.poll(() => page.evaluate(() => Reflect.get(window, 'loads'))).toBe(before + 3);
  expect(await page.evaluate(async url => {
    const el = document.querySelector('mesh-avatar')!;
    const old = el.avatar;
    el.src = url;
    return await el.ready !== old && el.src === url;
  }, sample + '?after-file')).toBe(true);
  await drawn(page);
});

test('load rejects broken archive data, emits error and recovers from a subsequent load', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await open(page);
  expect(await page.evaluate(async url => {
    const el = document.querySelector('mesh-avatar')!;
    let rejected = false;
    try { await el.load(new Blob(['broken'])); } catch { rejected = true; }
    const empty = el.avatar === null;
    await el.load(new URL(url));
    return rejected && empty && !!el.avatar;
  }, sample)).toBe(true);
  expect(await page.evaluate(() => Reflect.get(window, 'errors'))).toBe(1);
  expect(errors).toEqual([]);
  await drawn(page);
});

test('coalesces connection, src and fit changes and exposes a pending ready immediately', async ({ page }) => {
  await open(page);
  let defaults = 0;
  let explicit = 0;
  page.on('request', request => {
    if (request.url() === defaultSrc) defaults++;
    if (request.url() === sample + '?coalesced') explicit++;
  });
  expect(await page.evaluate(async url => {
    const el = document.createElement('mesh-avatar');
    let loads = 0;
    el.addEventListener('load', () => loads++);
    document.querySelector('#second')!.append(el);
    el.src = url;
    el.fit = 'cover';
    await el.ready;
    const old = el.avatar;
    el.src = url + '&again';
    el.fit = 'contain';
    const pending = el.ready;
    const avatar = await pending;
    return loads === 2 && avatar !== old && avatar === el.avatar;
  }, sample + '?coalesced')).toBe(true);
  expect(defaults).toBe(0);
  expect(explicit).toBe(1);
});


test('mouth settings apply before loading, merge partial updates and survive fit and source reloads', async ({ page }) => {
  await open(page);
  const result = await page.evaluate(async src => {
    const el = document.createElement('mesh-avatar');
    el.paused = true;
    el.lipSync = { granularity: 0, openness: 0 };
    el.setLipSync({ closeSpeed: 0 });
    document.body.append(el);
    const opening = async () => {
      const avatar = await el.ready;
      avatar.setAutoIdle(false); avatar.setAutoMotion(false); avatar.holdMouth('a');
      for (let i = 0; i < 60; i++) avatar.advance(1 / 60);
      return avatar.getParameters().mouthOpen;
    };
    const before = await opening();
    el.setLipSync({ openness: 1 });
    const large = await opening();
    const overrides = el.lipSync;
    overrides.openness = 0; // The getter must not expose retained mutable state.
    let rejected = false;
    try { el.setLipSync({ openness: 2 }); } catch { rejected = true; }
    const retained = el.lipSync;
    el.fit = 'cover';
    const fit = await opening();
    el.src = src + '?settings-reload';
    const source = await opening();
    el.remove();
    return { before, large, fit, source, rejected, retained };
  }, sample);
  expect(result.before).toBeCloseTo(0.495, 5);
  for (const value of [result.large, result.fit, result.source]) expect(value).toBeCloseTo(1, 5);
  expect(result.rejected).toBe(true);
  expect(result.retained).toEqual({ granularity: 0, openness: 1, closeSpeed: 0 });
});

test('applies an initial custom expression once its avatar is loaded without warning', async ({ context, page, request }) => {
  const { archiveWithSparkle } = await import('./custom-expression-fixture');
  const custom = archiveWithSparkle(await (await request.get(sample)).body());
  await context.route('**/sparkle.mavatar', route => route.fulfill({ contentType: 'application/octet-stream', body: custom }));
  await page.goto('/e2e/fixtures/embed.html');
  const warnings: string[] = [];
  page.on('console', message => { if (message.type() === 'warning' && message.text().includes('ignores expression')) warnings.push(message.text()); });
  await page.locator('mesh-avatar').evaluate(el => {
    (el as MeshAvatarElement).src = '/sparkle.mavatar';
    el.setAttribute('expression', 'sparkle');
  });
  await expect.poll(() => page.locator('mesh-avatar').evaluate(async el => {
    const avatar = await (el as MeshAvatarElement).ready;
    return avatar.getExpression({ includeCustom: true }).name;
  })).toBe('sparkle');
  await drawn(page);
  expect(warnings).toEqual([]);
});
