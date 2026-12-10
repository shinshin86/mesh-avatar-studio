import { OVERLAY_EXPRESSIONS } from './expression-overlay.js';

export const CUSTOM_EXPRESSION_NAME_RE = /^[A-Za-z][A-Za-z0-9_-]{0,31}$/;
export const CUSTOM_EYE_SPRITE_RE = /^eyes_[A-Za-z0-9_-]{1,58}$/;
export const CUSTOM_MOUTH_SPRITE_RE = /^mouth_[A-Za-z0-9_-]{1,58}$/;
export const MAX_CUSTOM_EXPRESSIONS = 64;

export interface CustomExpressionParameters {
  eyeOpen?: number;
  eyeOpenL?: number;
  eyeSmile?: number;
  eyeSmileL?: number;
  blush?: number;
  browY?: number;
  browAngle?: number;
  mouthOpen?: number;
  mouthForm?: number;
  gazeX?: number;
  gazeY?: number;
  pitch?: number;
}

export interface CustomExpression {
  name: string;
  label?: string;
  eyes?: string;
  blink?: boolean;
  mouth?: string;
  parameters?: CustomExpressionParameters;
  overlays?: string[];
}

export interface AvatarExpressionInfo {
  id: string;
  label: string;
  custom: boolean;
}

export const CUSTOM_EXPRESSION_PARAMETER_RANGES = {
  eyeOpen: [0, 1.3], eyeOpenL: [0, 1.3], eyeSmile: [0, 1], eyeSmileL: [0, 1],
  blush: [0, 1], browY: [-1, 1], browAngle: [-1, 1], mouthOpen: [0, 1],
  mouthForm: [-1, 1], gazeX: [-1, 1], gazeY: [-1, 1], pitch: [-30, 30],
} as const satisfies Record<keyof CustomExpressionParameters, readonly [number, number]>;

export function isCustomExpressionName(value: unknown): value is string {
  return typeof value === 'string' && CUSTOM_EXPRESSION_NAME_RE.test(value)
    && !Object.hasOwn(OVERLAY_EXPRESSIONS, value) && !Object.hasOwn(Object.prototype, value)
    && value !== 'prototype';
}

function plainObject(input: unknown, path: string): Record<string, unknown> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new TypeError(`${path}: expected an object`);
  const prototype = Object.getPrototypeOf(input);
  if (prototype !== Object.prototype && prototype !== null) throw new TypeError(`${path}: expected a plain object`);
  return input as Record<string, unknown>;
}

function parseParameters(input: unknown, path: string): CustomExpressionParameters {
  const raw = plainObject(input, path);
  const result: CustomExpressionParameters = {};
  for (const key of Object.keys(CUSTOM_EXPRESSION_PARAMETER_RANGES) as (keyof CustomExpressionParameters)[]) {
    if (!Object.hasOwn(raw, key)) continue;
    const value = raw[key], [min, max] = CUSTOM_EXPRESSION_PARAMETER_RANGES[key];
    if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
      throw new RangeError(`${path}.${key}: expected a number from ${min} to ${max}`);
    }
    result[key] = value;
  }
  return result;
}

export function parseCustomExpressions(input: unknown): CustomExpression[] {
  if (!Array.isArray(input) || input.length > MAX_CUSTOM_EXPRESSIONS) {
    throw new TypeError(`expected an array of up to ${MAX_CUSTOM_EXPRESSIONS} expressions`);
  }
  const names = new Set<string>();
  return Array.from(input, (entry, index) => {
    const path = `[${index}]`;
    const { name, label, eyes, blink, mouth, parameters, overlays } = plainObject(entry, path);
    if (!isCustomExpressionName(name)) throw new TypeError(`${path}.name: invalid or reserved expression ID`);
    if (names.has(name)) throw new TypeError(`${path}.name: duplicate expression ID "${name}"`);
    names.add(name);
    const result: CustomExpression = { name };
    if (label !== undefined) {
      if (typeof label !== 'string' || !label.trim() || label.trim().length > 64) {
        throw new TypeError(`${path}.label: expected 1–64 characters`);
      }
      result.label = label.trim();
    }
    if (eyes !== undefined) {
      if (typeof eyes !== 'string' || !CUSTOM_EYE_SPRITE_RE.test(eyes)) throw new TypeError(`${path}.eyes: invalid eye sprite name`);
      result.eyes = eyes;
    }
    if (blink !== undefined) {
      if (typeof blink !== 'boolean') throw new TypeError(`${path}.blink: expected a boolean`);
      result.blink = blink;
    }
    if (mouth !== undefined) {
      if (typeof mouth !== 'string' || !CUSTOM_MOUTH_SPRITE_RE.test(mouth)) throw new TypeError(`${path}.mouth: invalid mouth sprite name`);
      result.mouth = mouth;
    }
    if (parameters !== undefined) result.parameters = parseParameters(parameters, `${path}.parameters`);
    if (overlays !== undefined) {
      if (!Array.isArray(overlays) || overlays.length > 16) {
        throw new TypeError(`${path}.overlays: expected an array of up to 16 overlay names`);
      }
      const names = Array.from(overlays, (value: unknown) => {
        if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(value)) {
          throw new TypeError(`${path}.overlays: invalid overlay name`);
        }
        return value;
      });
      if (new Set(names).size !== names.length) throw new TypeError(`${path}.overlays: duplicate overlay name`);
      result.overlays = names;
    }
    return result;
  });
}
