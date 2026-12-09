import { CUSTOM_EYE_SPRITE_RE, CUSTOM_MOUTH_SPRITE_RE } from '../packages/runtime/src/engine/custom-expressions';

export const EXTENDED_VARIANTS = [
  'eyes_angry', 'eyes_half_lidded', 'eyes_shy', 'mouth_smile', 'mouth_shy', 'mouth_half_lidded', 'mouth_e', 'mouth_u',
] as const;
export const MAX_VARIANT_FILES = 64;

export function isAllowedVariantName(name: string) {
  return CUSTOM_EYE_SPRITE_RE.test(name) || CUSTOM_MOUTH_SPRITE_RE.test(name);
}

export function variantNamesInSheet(layers: Record<string, unknown> = {}) {
  const names = Object.keys(layers).flatMap(key => {
    if (key.startsWith('mouth_')) return isAllowedVariantName(key) ? [key] : [];
    const name = key.slice(0, -2);
    return key.startsWith('eyes_') && key.endsWith('_0') && isAllowedVariantName(name) && Object.hasOwn(layers, `${name}_1`)
      ? [name] : [];
  });
  return new Set(names);
}
