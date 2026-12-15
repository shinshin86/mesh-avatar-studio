import type { LightingSettings } from '../lighting/settings';
import type { Rig, ClothTuning } from '../rig/types';
import { parseRig } from '../rig/validate';
import { createMeshAvatarImpl } from './createMeshAvatar.js';
import { OVERLAY_EXPRESSIONS } from './expression-overlay.js';
import type { LipSyncSettings } from './lip-sync';
import type { ExpressionSettings } from './expression-settings';
import type { AvatarExpressionInfo, CustomExpression } from './custom-expressions';
import type { VoiceVowel } from './vowel-detector';

export type LiveExpression = keyof typeof OVERLAY_EXPRESSIONS;
export const LIVE_EXPRESSIONS = Object.keys(OVERLAY_EXPRESSIONS) as LiveExpression[];

/**
 * Part of the source image to show: `scale` is canvas CSS pixels per source-image pixel, and
 * (`x`, `y`) is the source-image point at the canvas's top-left corner.
 */
export interface MeshAvatarViewport { scale: number; x: number; y: number }
export interface MeshAvatarOptions {
  rig: Rig;
  assetsBase?: string;
  assets?: Record<string, string>;
  manual?: boolean;
  padTop?: number;
  padSide?: number;
  fit?: 'contain' | 'cover';
  /** Show this part of the source image instead of the `fit`, `padTop` and `padSide` layout. */
  viewport?: MeshAvatarViewport | null;
  preserveMouthForm?: boolean;
  lipSync?: LipSyncSettings;
  /** Optional per-expression settings for live expressions, such as `{ surprise: { mouthOpen: 0.45 } }`. */
  expressions?: ExpressionSettings;
  customExpressions?: CustomExpression[];
}
export interface MeshAvatar {
  readonly expressions: ReadonlyArray<AvatarExpressionInfo>;
  readonly motions: { id: string; label: string; idle: boolean }[];
  setLighting(settings: Partial<LightingSettings>): void;
  /** Change the shown part of the source image from the next frame; null restores the configured `fit`, `padTop` and `padSide` layout. */
  setViewport(viewport: MeshAvatarViewport | null): void;
  getLightingStats(): { normalMs: number; computedLayers: number; cachedLayers: number };
  /** Optional per-parameter weights multiply weight and blend against underlying motion; null clears them. */
  setParameters(parameters: Record<string, number>, weight?: number, weights?: Record<string, number> | null): void;
  getParameters(): Record<string, number>;
  setVoiceLevel(value: number): void;
  setVoiceVowel(vowel: VoiceVowel | null, confidence?: number): void;
  /** Detected vowel currently driving the mouth, or null when inactive. */
  getVoiceVowel(): VoiceVowel | null;
  /** Partial mouth-movement settings; omitted fields retain their current values. */
  setLipSync(settings: LipSyncSettings): void;
  setSpeaking(on: boolean): void;
  setEmotion(tag: string | null, options?: { playMotion?: boolean }): void;
  /** parameters:false selects drawn expression sprites only, leaving numeric parameters unchanged. */
  setExpression(name: string, options?: { parameters?: boolean }): void;
  /** Show the named overlay layers from built/overlays/overlays.json and hide the rest; unknown names are ignored. */
  setOverlays(names: string[]): void;
  /** With includeCustom, name can also be an ID defined by the avatar. */
  getExpression(options: { includeCustom: true }): { name: string; active: boolean };
  getExpression(): { name: LiveExpression; active: boolean };
  setTalkGain(gain: number): void;
  play(id: string): void;
  speakKana(text: string, options?: { speed?: number; loop?: boolean }): void;
  holdMouth(vowel: 'a' | 'i' | 'u' | 'e' | 'o' | 'n'): void;
  stopLipSync(): void;
  getLipSyncState(): { active: boolean; open: number; form: number };
  setAutoIdle(on: boolean): void;
  setAutoMotion(on: boolean): void;
  setSwayGain(gain: number): void;
  /** Override garment physics without rebuilding layers; null applies to every garment. */
  setClothTuning(name: string | null, tuning: Partial<ClothTuning>): void;
  onMotion(listener: (id: string | null) => void): () => void;
  advance(seconds: number, fps?: number): void;
  advanceParameters(seconds: number): void;
  destroy(): void;
}

export async function createMeshAvatar(
  canvas: HTMLCanvasElement,
  options: MeshAvatarOptions,
): Promise<MeshAvatar> {
  return createMeshAvatarImpl(canvas, { ...options, rig: parseRig(options.rig) });
}
