import { packAvatar, unpackAvatar } from '../packages/runtime/src/format/zip';

export const sparkle = { name: 'sparkle', label: 'Starry eyes', eyes: 'eyes_sparkle', mouth: 'mouth_smug', blink: false, parameters: { blush: 0.8 } };

export function archiveWithSparkle(archive: Uint8Array) {
  const files = unpackAvatar(archive);
  const path = 'built/sprites/sprites.json';
  const sheet = JSON.parse(new TextDecoder().decode(files[path]));
  for (const [from, to] of [
    ['eyes_surprise_0', 'eyes_sparkle_0'], ['eyes_surprise_1', 'eyes_sparkle_1'], ['mouth_sad', 'mouth_smug'],
  ]) {
    sheet.layers[to] = sheet.layers[from];
    files[`built/sprites/${to}.png`] = files[`built/sprites/${from}.png`];
  }
  files[path] = new TextEncoder().encode(JSON.stringify(sheet));
  return Buffer.from(packAvatar(files, { manifest: { customExpressions: [sparkle] } }));
}
