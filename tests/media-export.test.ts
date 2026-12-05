import { unzipSync } from 'fflate';
import { expect, test } from 'vitest';
import { audioEnvelope, buildStoredZip, exportDimensions, pickWebmMimeType, safeFileSlug } from '../src/editor/media-export';

test('writes stored ZIP entries with UTF-8 names, correct CRC-32 and a central directory', () => {
  const known = new TextEncoder().encode('123456789');
  const bytes = new Uint8Array([0, 255, 65, 9]);
  const zip = buildStoredZip([{ name: 'neutral.png', bytes: known }, { name: '笑顔.png', bytes }]);
  expect(unzipSync(zip)).toEqual({ 'neutral.png': known, '笑顔.png': bytes });
  const header = new DataView(zip.buffer);
  expect(header.getUint16(6, true)).toBe(0x0800);
  expect(header.getUint16(8, true)).toBe(0);
  expect(header.getUint32(14, true)).toBe(0xcbf43926);
  const directory = header.getUint32(zip.length - 6, true);
  expect(header.getUint32(directory, true)).toBe(0x02014b50);
  expect(header.getUint16(directory + 8, true)).toBe(0x0800);
  expect(header.getUint16(directory + 10, true)).toBe(0);
  expect(header.getUint32(directory + 16, true)).toBe(0xcbf43926);
  expect(header.getUint16(zip.length - 12, true)).toBe(2);
});

test('rounds padded rig dimensions to even pixels while keeping the aspect ratio', () => {
  const rig = { image: { width: 720, height: 1000 }, view: { padSide: 0.2, padTop: -0.1 } };
  expect(exportDimensions(rig, 511)).toEqual({ width: 646, height: 512 });
  expect(exportDimensions(rig, 1080)).toEqual({ width: 1360, height: 1080 });
  expect(exportDimensions(rig, 0)).toEqual({ width: 2, height: 2 });
});

test('calculates clamped RMS for each frame, including the last partial frame', () => {
  expect(audioEnvelope(new Float32Array(48000), 48000, 30)).toEqual(new Float32Array(30));
  const samples = Float32Array.from([0, 0, 0, 0.1, -0.1, 0.1, 1]);
  const levels = audioEnvelope(samples, 90, 30);
  expect(levels).toHaveLength(3);
  expect(levels[0]).toBe(0);
  expect(levels[1]).toBeCloseTo((0.1 - 0.008) * 5);
  expect(levels[2]).toBe(1);
  expect(audioEnvelope(new Float32Array(44101), 44100, 60)).toHaveLength(61);
});

test('prefers VP9, includes Opus for audio and falls back to supported WebM types', () => {
  const prefer = { withAudio: false, transparent: true };
  expect(pickWebmMimeType(() => true, prefer)).toBe('video/webm;codecs=vp9');
  expect(pickWebmMimeType(() => true, { ...prefer, withAudio: true })).toBe('video/webm;codecs=vp9,opus');
  expect(pickWebmMimeType(type => type.includes('vp8'), prefer)).toBe('video/webm;codecs=vp8');
  expect(pickWebmMimeType(type => type.includes('vp8'), { ...prefer, withAudio: true })).toBe('video/webm;codecs=vp8,opus');
  expect(pickWebmMimeType(type => type === 'video/webm', { withAudio: false, transparent: false })).toBe('video/webm');
  expect(pickWebmMimeType(() => false, prefer)).toBeNull();
});

test('uses readable slugs with a safe fallback and bounded length', () => {
  expect(safeFileSlug(' ../My: Avatar?<冬> ')).toBe('my-avatar-冬');
  expect(safeFileSlug('  Café　ミコ  ')).toBe('café-ミコ');
  expect(safeFileSlug(' /\\"<>|?* . ')).toBe('avatar');
  expect(safeFileSlug('A'.repeat(300))).toBe('a'.repeat(60));
});
