import { createRef } from 'react';
import { MeshAvatar, type InteractDetail, type MeshAvatarElement, type MeshAvatarInstance, type MeshAvatarProps } from '../src/index';
import type { AvatarExpressionInfo, CustomExpression, CustomExpressionParameters, AudioLipSyncHandle, AudioLipSyncOptions, AudioLipSyncSource, VoiceVowel } from '../src/index';

const ref = createRef<MeshAvatarElement>();
const props: MeshAvatarProps = { source: new Uint8Array(), expression: 'smile', emotion: 'happy', fit: 'cover', overlays: ['glasses'] };
export const example = <MeshAvatar {...props} ref={ref} id="avatar" aria-label="Character" data-character="miko"
  followPointer interactive
  onLoad={avatar => { const runtime: MeshAvatarInstance = avatar; runtime.setVoiceLevel(0.5); }}
  onError={error => { const value: unknown = error; void value; }}
  onMotion={id => { const motion: string | null = id; void motion; }}
  onInteract={({ motion, avatar }, event) => {
    const detail: InteractDetail = event.detail;
    const runtime: MeshAvatarInstance = avatar;
    if (detail.motion === motion && motion !== null) runtime.getParameters();
    event.preventDefault();
  }} />;
ref.current?.setVoiceLevel(0.5);
export function connect(source: AudioLipSyncSource, options?: AudioLipSyncOptions): AudioLipSyncHandle | undefined {
  const vowel: VoiceVowel = 'i';
  ref.current?.setVoiceVowel(vowel, 0.8);
  ref.current?.setVoiceVowel(null);
  return ref.current?.connectAudio(source, options);
}
const parameters: CustomExpressionParameters = { eyeOpen: 0.65 };
const custom: CustomExpression = { name: 'sparkle', eyes: 'eyes_sparkle', blink: false, parameters };
export const customExpression = <MeshAvatar expression={custom.name} onLoad={avatar => {
  const expressions: ReadonlyArray<AvatarExpressionInfo> = avatar.expressions;
  const match = expressions.find(entry => entry.id === custom.name);
  if (match) avatar.setExpression(match.id);
}} />;
// @ts-expect-error Expression IDs are strings.
export const invalidExpression = <MeshAvatar expression={42} />;
// @ts-expect-error The ref exposes the element, not a canvas.
export const invalidRef = <MeshAvatar ref={createRef<HTMLCanvasElement>()} />;
// @ts-expect-error Overlay names are a list.
export const invalidOverlays = <MeshAvatar overlays="glasses" />;
// @ts-expect-error The interaction props take booleans.
export const invalidFollowPointer = <MeshAvatar followPointer="true" />;
// @ts-expect-error The interaction props take booleans.
export const invalidInteractive = <MeshAvatar interactive="true" />;
