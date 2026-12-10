import { afterEach, expect, test, vi } from 'vitest';
import { createMeshAvatar, LIVE_EXPRESSIONS, MAX_CUSTOM_EXPRESSIONS, parseCustomExpressions, parseManifest, parseRig } from 'mesh-avatar';
import { ExpressionOverlay, overlayTarget } from '../src/engine/expression-overlay.js';
import { createSpriteModule, expressionSpriteSpec } from '../src/engine/sprites.js';
import fixture from '../../../samples/miko-qipao/rig.json';

test('custom expressions validate and clone known fields while ignoring future fields', () => {
  const raw = { name: 'Sparkle-1', label: '  Sparkle  ', eyes: 'eyes_sparkle', blink: false,
    mouth: 'mouth_smug', parameters: { eyeOpen: 1.3, eyeSmileL: 0, gazeY: -1, pitch: -30, future: 'ignored' },
    overlays: ['tears', 'sweat'], future: true };
  const clean = parseCustomExpressions([raw]);
  expect(clean).toEqual([{ name: 'Sparkle-1', label: 'Sparkle', eyes: 'eyes_sparkle', blink: false, mouth: 'mouth_smug',
    parameters: { eyeOpen: 1.3, eyeSmileL: 0, gazeY: -1, pitch: -30 }, overlays: ['tears', 'sweat'] }]);
  raw.parameters.eyeOpen = 0;
  raw.overlays.push('glasses');
  expect(clean[0].parameters?.eyeOpen).toBe(1.3);
  expect(clean[0].overlays).toEqual(['tears', 'sweat']);
  expect(parseCustomExpressions([JSON.parse('{"name":"ok","__proto__":{"polluted":true}}')])).toEqual([{ name: 'ok' }]);
  expect(Object.prototype).not.toHaveProperty('polluted');
  expect(parseCustomExpressions(Array.from({ length: MAX_CUSTOM_EXPRESSIONS }, (_, i) => ({ name: `pose${i}` })))).toHaveLength(64);
});

test('invalid IDs, entries, sprite paths, values and array limits are rejected', () => {
  for (const name of [...LIVE_EXPRESSIONS, '__proto__', 'constructor', 'prototype', 'toString', 'valueOf', 'hasOwnProperty',
    '1pose', 'new pose', 'a'.repeat(33), 'path/pose']) {
    expect(() => parseCustomExpressions([{ name }])).toThrow(/\.name/);
  }
  for (const bad of [null, {}, 'sparkle', Array(65), Array(1), [new Date()], [Object.create({ name: 'pose' })],
    [{ name: 'one' }, { name: 'one' }]]) expect(() => parseCustomExpressions(bad)).toThrow();
  for (const bad of [
    { label: ' ' }, { label: 'a'.repeat(65) }, { eyes: 'eyes_../smile' }, { eyes: 'eyes_' + 'a'.repeat(59) },
    { mouth: 'mouth_smug.png' }, { blink: 1 }, { parameters: [] }, { parameters: { pitch: -31 } },
    { parameters: { eyeOpen: 1.31 } }, { parameters: { eyeSmileL: -0.1 } }, { parameters: { blush: Infinity } },
    { parameters: { browY: NaN } }, { parameters: { mouthOpen: '0.5' } }, { overlays: ['tears', 'tears'] },
    { overlays: ['../tears'] }, { overlays: Array.from({ length: 17 }, (_, i) => `item${i}`) },
  ]) expect(() => parseCustomExpressions([{ name: 'one', ...bad }])).toThrow();
  expect(() => parseManifest({ format: 'mesh-avatar', version: 1, name: 'Avatar', customExpressions: null }))
    .toThrow(/^avatar\.json\.customExpressions:/);
});

test('custom parameters blend from neutral, respect tracking, and fade on clear', () => {
  const expressions = [{ name: 'sparkle', parameters: { eyeOpen: 0.8, eyeSmile: 0.6, blush: 1, gazeY: -0.4, pitch: 12 } }];
  const overlay = new ExpressionOverlay({}, expressions);
  expect(overlayTarget('sparkle', {}, expressions)).toMatchObject({ eyeOpenL: 0.8, eyeSmileL: 0.6, gy: -0.4, pitch: 12 });
  const tracked = { eyeROpen: 0.3, eyeLOpen: 1, mouthOpen: 0.5, mouthForm: -0.8, angleY: 3 };
  overlay.set('sparkle');
  expect(overlay.activeCustom).toEqual(expressions[0]);
  expect(overlay.apply(tracked, 0.03).blush).toBeGreaterThan(0);
  expect(overlay.apply(tracked, 5)).toMatchObject({ eyeROpen: 0.24, eyeLOpen: 0.8, eyeSmileL: 0.6,
    mouthOpen: 0.5, mouthForm: -0.8, angleY: 15 });
  overlay.set('unknown');
  expect(overlay.activeCustom).toBeNull();
  overlay.apply(tracked, 5);
  expect(overlay.apply(tracked, 0)).toBe(tracked);
});

const baseRig = parseRig(fixture);
function spriteSheet(names: string[]) {
  const area = baseRig.mouth.area;
  const engine = {
    MOUTH: { cx: area.cx, cy: area.cy, angle: area.angle },
    baseWeights: () => ({}),
    deformBase: (x: number, y: number, _weights: unknown, _parameters: unknown, _physics: unknown, out: number[]) => { out[0] = x; out[1] = y; },
  };
  const layers = new Map<string, { mesh: { rest: number[]; pos: number[] }; visible: boolean; alpha: number }>();
  const renderer = { addLayer: (name: string, _image: unknown, mesh: { rest: number[]; pos: number[] }) => {
    const layer = { mesh, visible: true, alpha: 1 };
    layers.set(name, layer);
    return layer;
  } };
  const { createSprites } = createSpriteModule(engine as unknown as Parameters<typeof createSpriteModule>[0], baseRig);
  const sprites = createSprites(renderer, { layers: Object.fromEntries(names.map(name => [name, [0, 0, 1, 1]])) },
    Object.fromEntries(names.map(name => [name, { width: 1 } as HTMLImageElement])),
    () => ({ rest: [area.cx + 1, area.cy], pos: [0, 0] }), () => null);
  const update = (changes: Record<string, number>, spec: Parameters<typeof sprites.update>[3] = null, dt = 0) =>
    sprites.update({ eyeROpen: 1, eyeLOpen: 1, eyeSmile: 0, mouthOpen: 0, mouthForm: 0, ...changes }, {}, dt, spec);
  const visible = () => Array.from(layers).filter(([, layer]) => layer.visible).map(([name]) => name);
  return { update, visible, layers };
}

test('E and U select the optional drawings while legacy fallbacks retain their width', () => {
  const old = spriteSheet(['mouth_a_half', 'mouth_o']), current = spriteSheet(['mouth_a_half', 'mouth_o', 'mouth_e', 'mouth_u']);
  for (const [form, open, fallback, extended, width] of [
    [-0.35, 0.65, 'mouth_a_half', 'mouth_e', 1.06], [0.9, 0.75, 'mouth_o', 'mouth_u', 0.78],
  ] as const) {
    old.update({ mouthForm: form, mouthOpen: open });
    current.update({ mouthForm: form, mouthOpen: open });
    expect(old.visible()).toEqual([fallback]);
    expect(current.visible()).toEqual([extended]);
    expect(old.layers.get(fallback)?.mesh.pos[0]).toBe(baseRig.mouth.area.cx + width);
    expect(current.layers.get(extended)?.mesh.pos[0]).toBe(baseRig.mouth.area.cx + 1);
  }
});

test('optional built-in moods use their sprites when available with exact drawing fallback', () => {
  const old = spriteSheet(['eyes_half_0', 'eyes_half_1', 'eyes_closed_0', 'eyes_closed_1', 'mouth_angry']);
  const extended = spriteSheet(['eyes_half_lidded_0', 'eyes_half_lidded_1', 'eyes_angry_0', 'eyes_angry_1',
    'eyes_shy_0', 'eyes_shy_1', 'eyes_closed_0', 'eyes_closed_1', 'mouth_angry', 'mouth_smile', 'mouth_shy', 'mouth_half_lidded']);
  for (const [id, motion, eyes, mouth] of [
    ['angry', 'angryTalk', 'eyes_angry', 'mouth_angry'], ['shy', 'shy', 'eyes_shy', 'mouth_shy'],
    ['halfLidded', 'jito', 'eyes_half_lidded', 'mouth_half_lidded'], ['smile', 'happyTalk', null, 'mouth_smile'],
  ] as const) {
    const mood = expressionSpriteSpec(null, id, null);
    expect(expressionSpriteSpec(null, 'neutral', motion)).toBe(mood);
    old.update({ eyeROpen: 0.6, eyeLOpen: 0.6 }, mood);
    expect(old.visible()).toEqual(['eyes_half_0', 'eyes_half_1', ...(id === 'angry' ? ['mouth_angry'] : [])]);
    extended.update({ eyeROpen: 0.6, eyeLOpen: 0.6 }, mood);
    expect(extended.visible()).toEqual(eyes ? [`${eyes}_0`, `${eyes}_1`, mouth] : [mouth]);
  }
});

test('custom eyes can blink or hold their shape and the closed mouth yields to vowels', () => {
  const sprites = spriteSheet(['mouth_a', 'mouth_smug', 'eyes_closed_0', 'eyes_closed_1', 'eyes_sparkle_0', 'eyes_sparkle_1']);
  const spec = expressionSpriteSpec({ name: 'sparkle', eyes: 'eyes_sparkle', mouth: 'mouth_smug' }, 'sparkle', null);
  expect(sprites.update({}, spec).mouthDrawn).toBe(true);
  expect(sprites.visible()).toEqual(['eyes_sparkle_0', 'eyes_sparkle_1', 'mouth_smug']);
  const blink = { eyeROpen: 0, eyeLOpen: 0 };
  sprites.update(blink, spec);
  expect(sprites.visible()).toEqual(['eyes_closed_0', 'eyes_closed_1', 'mouth_smug']);
  const hold = { eyes: 'eyes_sparkle', blink: false, mouth: 'mouth_smug' };
  sprites.update(blink, hold, 0.03);
  expect(sprites.layers.get('eyes_closed_0')?.alpha).toBeCloseTo(0.5);
  expect(sprites.layers.get('eyes_sparkle_0')?.alpha).toBe(1);
  sprites.update({ ...blink, mouthOpen: 0.9 }, hold, 0.04);
  expect(sprites.visible()).toEqual(['eyes_sparkle_0', 'eyes_sparkle_1', 'mouth_a']);
  sprites.update(blink, spec, 0.03);
  expect(sprites.layers.get('eyes_closed_0')?.alpha).toBeCloseTo(0.5);
  expect(sprites.layers.get('eyes_sparkle_0')?.alpha).toBe(1);
});

const { rendered } = vi.hoisted(() => ({ rendered: new Map<string, { visible: boolean }>() }));
vi.mock('../src/engine/renderer.js', () => ({ createRenderer: () => ({
  buildGrid: () => ({ rest: [], pos: [] }),
  Renderer: class {
    addLayer(name: string) { const layer = { visible: true }; rendered.set(name, layer); return layer; }
    draw() {}
    destroy() {}
  },
}) }));
afterEach(() => { vi.unstubAllGlobals(); rendered.clear(); });

test('the avatar exposes custom IDs and joins linked overlays with independently selected overlays', async () => {
  vi.stubGlobal('Image', class {
    width = baseRig.image.width; height = baseRig.image.height; onload = () => {};
    set src(_value: string) { queueMicrotask(() => this.onload()); }
  });
  vi.stubGlobal('document', { createElement: () => ({ getContext: () => ({
    drawImage() {}, getImageData: () => ({ data: Uint8Array.of(0, 0, 0, 255) }),
  }) }) });
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  vi.stubGlobal('fetch', async (url: string) => {
    if (url.endsWith('/layers.json') || url.endsWith('/sprites.json')) return Response.json({ layers: {} });
    if (url.endsWith('/overlays.json')) return Response.json({ overlays: ['glasses', 'tears', 'sweat'].map(name => ({ name, file: `${name}.png` })) });
    return new Response('', { status: 404 });
  });
  const avatar = await createMeshAvatar({} as HTMLCanvasElement, { rig: baseRig, assetsBase: '/overlay-union/', manual: true,
    customExpressions: [{ name: 'cry', label: 'Crying', overlays: ['tears', 'glasses'] }, { name: 'hot', overlays: ['sweat'] }] });
  try {
    expect(avatar.expressions.slice(0, 8).map(item => item.id)).toEqual(LIVE_EXPRESSIONS);
    expect(avatar.expressions.slice(8)).toEqual([{ id: 'cry', label: 'Crying', custom: true }, { id: 'hot', label: 'hot', custom: true }]);
    const shown = () => [...rendered].filter(([name, layer]) => name.startsWith('overlay_') && layer.visible).map(([name]) => name);
    avatar.setOverlays(['glasses', 'unknown']);
    avatar.setExpression('cry');
    expect(avatar.getExpression({ includeCustom: true }).name).toBe('cry');
    expect(shown()).toEqual(['overlay_glasses', 'overlay_tears']);
    avatar.setOverlays(['sweat']);
    expect(shown()).toEqual(['overlay_glasses', 'overlay_tears', 'overlay_sweat']);
    avatar.setExpression('hot');
    expect(shown()).toEqual(['overlay_sweat']);
    avatar.setExpression('neutral');
    expect(shown()).toEqual(['overlay_sweat']);
    avatar.setOverlays([]);
    expect(shown()).toEqual([]);
  } finally { avatar.destroy(); }
});
