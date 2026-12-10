import { attachAudioLipSync, loadMeshAvatar, parseManifest, type AudioLipSyncHandle, type AudioLipSyncOptions,
  type AudioLipSyncSource, type AvatarSource, type MeshAvatar, type LipSyncSettings, type VoiceVowel } from 'mesh-avatar';
import { DEFAULT_SRC, frameSeconds, parseEmotion, parseExpression, parseFit, parseOverlays, ReadySignal, resolveExpression, type Fit } from './attributes.js';
import { nextReaction, normalizePointer, PointerFollow, tracksPointer } from './interaction.js';

export { DEFAULT_SRC, EMOTIONS } from './attributes.js';
export type { Emotion, Fit } from './attributes.js';
export type { AvatarSource, MeshAvatar, LiveExpression, LipSyncSettings, ClothTuning, CustomExpression, CustomExpressionParameters, AvatarExpressionInfo } from 'mesh-avatar';
export type { AudioLipSyncSource, AudioLipSyncOptions, AudioLipSyncHandle, VoiceVowel } from 'mesh-avatar';

export interface InteractDetail {
  motion: string | null;
  avatar: MeshAvatar;
}

const STYLE = `
:host { display: block; position: relative; aspect-ratio: 1 / 1; }
:host([hidden]) { display: none; }
canvas { display: block; width: 100%; height: 100%; }
:host([interactive]) canvas { cursor: pointer; }
`;
const REDUCED_MOTION = '(prefers-reduced-motion: reduce)';

// Server-side rendering has no HTMLElement; the class is defined but never registered there.
const Base = (typeof HTMLElement === 'undefined' ? class {} : HTMLElement) as typeof HTMLElement;

/**
 * `<mesh-avatar>`: shows a Mesh Avatar Studio avatar. Without `src` it shows the Miko sample.
 * Animation pauses while the element is off screen, the tab is hidden or `paused` is set.
 */
export class MeshAvatarElement extends Base {
  static observedAttributes = [
    'src', 'fit', 'expression', 'emotion', 'paused', 'no-idle', 'label', 'overlays',
    'follow-pointer', 'interactive', 'hidden',
  ];

  #canvas: HTMLCanvasElement;
  #avatar: MeshAvatar | null = null;
  #ready = new ReadySignal<MeshAvatar>();
  #loadId = 0;
  #loading = false;
  #scheduled: object | null = null;
  #source: AvatarSource | undefined;
  #raf = 0;
  #previous = 0;
  #onScreen = true;
  #observer: IntersectionObserver | null = null;
  #voiceLevel: number | null = null;
  #voiceVowel: { vowel: VoiceVowel; confidence?: number } | null = null;
  #speaking = false;
  #audio: AudioLipSyncHandle | null = null;
  #lipSync: LipSyncSettings = {};
  #warned = new Set<string>();
  #pointer = new PointerFollow();
  #pointerListeners: AbortController | null = null;
  #reducedMotion: MediaQueryList | undefined;
  #lastReaction: string | null = null;

  constructor() {
    super();
    const root = this.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = STYLE;
    this.#canvas = document.createElement('canvas');
    this.#canvas.setAttribute('role', 'img');
    this.#canvas.setAttribute('aria-label', 'Avatar');
    root.append(style, this.#canvas);
    this.#ready.start();
    this.#canvas.addEventListener('webglcontextlost', event => { event.preventDefault(); this.#stopLoop(); });
    this.#canvas.addEventListener('webglcontextrestored', () => this.#load());
  }

  /** The loaded runtime avatar, or null while loading. Every `mesh-avatar` method is available on it. */
  get avatar() { return this.#avatar; }
  /** Resolves with the avatar once the current source has loaded. */
  get ready() { return this.#ready.promise; }

  /** Loads a file, archive or URL without changing `src`. A changed `src` replaces this source. */
  load(source: AvatarSource): Promise<MeshAvatar> {
    this.#scheduled = null;
    this.#source = source;
    void this.#load();
    return this.ready;
  }

  get src() { return this.getAttribute('src') ?? ''; }
  set src(value: string) { this.setAttribute('src', value); }
  get fit(): Fit { return parseFit(this.getAttribute('fit')) ?? 'contain'; }
  set fit(value: Fit) { this.setAttribute('fit', value); }
  get expression() { return this.getAttribute('expression') ?? 'neutral'; }
  set expression(value: string) { this.setAttribute('expression', value); }
  get emotion() { return this.getAttribute('emotion'); }
  set emotion(value: string | null) { if (value === null) this.removeAttribute('emotion'); else this.setAttribute('emotion', value); }
  get paused() { return this.hasAttribute('paused'); }
  set paused(value: boolean) { this.toggleAttribute('paused', value); }
  get followPointer() { return this.hasAttribute('follow-pointer'); }
  set followPointer(value: boolean) { this.toggleAttribute('follow-pointer', value); }
  get interactive() { return this.hasAttribute('interactive'); }
  set interactive(value: boolean) { this.toggleAttribute('interactive', value); }
  /** Overlay layers to show, such as glasses (the avatar's built/overlays). Kept across loads. */
  get overlays(): string[] { return parseOverlays(this.getAttribute('overlays')); }
  set overlays(names: string[]) { if (names.length) this.setAttribute('overlays', names.join(' ')); else this.removeAttribute('overlays'); }

  /** Mouth opening from the voice loudness, 0 to 1. Kept until the avatar loads. */
  setVoiceLevel(value: number) {
    this.#voiceLevel = value;
    this.#avatar?.setVoiceLevel(value);
  }

  /** Supplies a vowel hint. Null switches back to loudness-only mouth shapes. */
  setVoiceVowel(vowel: VoiceVowel | null, confidence?: number): void {
    if (vowel !== null && vowel !== 'a' && vowel !== 'i' && vowel !== 'u' && vowel !== 'e' && vowel !== 'o') return;
    this.#voiceVowel = vowel === null ? null : { vowel, confidence };
    this.#avatar?.setVoiceVowel(vowel, confidence);
  }

  /** Drives lip sync from audio, including across avatar loads. */
  connectAudio(source: AudioLipSyncSource, options?: AudioLipSyncOptions): AudioLipSyncHandle {
    this.#audio?.disconnect();
    const connection = attachAudioLipSync({
      setSpeaking: on => { this.#speaking = on; this.#avatar?.setSpeaking(on); },
      setVoiceLevel: value => this.setVoiceLevel(value),
      setVoiceVowel: (vowel, confidence) => this.setVoiceVowel(vowel, confidence),
    }, source, options);
    const handle: AudioLipSyncHandle = {
      ...connection,
      disconnect: () => {
        if (this.#audio === handle) this.#audio = null;
        connection.disconnect();
      },
    };
    return this.#audio = handle;
  }

  /** Explicit mouth-movement overrides, retained across loads. Assignment is a partial update. */
  get lipSync(): LipSyncSettings { return { ...this.#lipSync }; }
  set lipSync(settings: LipSyncSettings) { this.setLipSync(settings); }

  /** Partial overrides of the avatar's saved mouth-movement settings, retained across loads. */
  setLipSync(settings: LipSyncSettings): void {
    // Validate before updating either the loaded avatar or the retained overrides.
    const updates = parseManifest({ format: 'mesh-avatar', version: 1, name: 'Avatar', lipSync: settings }).lipSync!;
    this.#avatar?.setLipSync(updates);
    this.#lipSync = { ...this.#lipSync, ...updates };
  }

  /** Moves the mouth to Japanese text without audio. Waits for the avatar to load. */
  async speak(text: string, options?: { speed?: number; loop?: boolean }) {
    (await this.ready).speakKana(text, options);
  }

  /** Plays a motion by id (see `avatar.motions`). Waits for the avatar to load. */
  async play(id: string) {
    (await this.ready).play(id);
  }

  connectedCallback() {
    this.#observer ??= new IntersectionObserver(entries => {
      this.#onScreen = entries.at(-1)?.isIntersecting ?? true;
      this.#updateLoop();
    });
    this.#observer.observe(this);
    document.addEventListener('visibilitychange', this.#updateLoop);
    if (!this.#avatar && !this.#loading) this.#scheduleLoad();
    else this.#updateLoop();
  }

  disconnectedCallback() {
    this.#observer?.disconnect();
    document.removeEventListener('visibilitychange', this.#updateLoop);
    this.#stopLoop();
    // Moving the element elsewhere in the page reconnects it at once; keep the avatar then.
    queueMicrotask(() => {
      if (this.isConnected) return;
      this.#audio?.disconnect();
      this.#unload();
    });
  }

  attributeChangedCallback(name: string, old: string | null, value: string | null) {
    if (old === value) return;
    if (name === 'src' || name === 'fit') {
      if (name === 'src') this.#source = undefined;
      if (name === 'fit' && parseFit(value) === undefined) this.#warn(name, value);
      if (this.isConnected) this.#scheduleLoad();
    } else if (name === 'label') {
      this.#canvas.setAttribute('aria-label', value || 'Avatar');
    } else if (name === 'paused') {
      this.#updateLoop();
    } else if (name === 'follow-pointer' || name === 'hidden') {
      this.#updatePointer();
    } else if (name === 'interactive') {
      this.#updateInteractive();
    } else if (this.#avatar) {
      // A pending source change may load an avatar that knows this custom name.
      if (name === 'expression' && this.#scheduled && !parseExpression(value)) return;
      this.#apply(this.#avatar, name);
    }
  }

  #apply(avatar: MeshAvatar, name: string) {
    if (name === 'expression') {
      const expression = resolveExpression(this.getAttribute('expression'), avatar.expressions);
      if (expression) avatar.setExpression(expression); else this.#warn(name, this.getAttribute(name));
    } else if (name === 'emotion') {
      const emotion = parseEmotion(this.getAttribute('emotion'));
      if (emotion !== undefined) avatar.setEmotion(emotion); else this.#warn(name, this.getAttribute(name));
    } else if (name === 'no-idle') {
      avatar.setAutoIdle(!this.hasAttribute('no-idle'));
    } else if (name === 'overlays') {
      avatar.setOverlays(this.overlays);
    }
  }

  #scheduleLoad() {
    this.#ready.start();
    if (this.#scheduled) return;
    const reservation = this.#scheduled = {};
    queueMicrotask(() => {
      if (this.#scheduled !== reservation) return;
      this.#scheduled = null;
      if (this.isConnected) void this.#load();
    });
  }

  async #load(source: AvatarSource = this.#source ?? (this.getAttribute('src') || DEFAULT_SRC)) {
    const id = ++this.#loadId;
    this.#unload(false);
    this.#loading = true;
    this.#ready.start();
    try {
      const avatar = await loadMeshAvatar(this.#canvas, source, { manual: true, fit: this.fit });
      if (id !== this.#loadId) { avatar.destroy(); return; }
      this.#loading = false;
      this.#avatar = avatar;
      for (const name of ['expression', 'emotion', 'no-idle', 'overlays']) {
        if (name !== 'emotion' || this.hasAttribute(name)) this.#apply(avatar, name);
      }
      if (this.#speaking) avatar.setSpeaking(true);
      if (this.#voiceLevel !== null) avatar.setVoiceLevel(this.#voiceLevel);
      if (this.#voiceVowel) avatar.setVoiceVowel(this.#voiceVowel.vowel, this.#voiceVowel.confidence);
      avatar.setLipSync(this.#lipSync);
      // Hair moves less for people who ask for reduced motion; the avatar itself still moves.
      if (window.matchMedia?.(REDUCED_MOTION).matches) avatar.setSwayGain(0.5);
      avatar.onMotion(motion => this.dispatchEvent(new CustomEvent('motion', { detail: { id: motion } })));
      avatar.advance(0);
      this.#ready.resolve(avatar);
      this.dispatchEvent(new CustomEvent('load', { detail: { avatar } }));
      this.#updateLoop();
    } catch (error) {
      if (id !== this.#loadId) return;
      this.#loading = false;
      this.#ready.reject(error);
      this.dispatchEvent(new CustomEvent('error', { detail: { error } }));
    }
  }

  /** Destroys the avatar. Without `cancel = false` it also abandons a load in progress. */
  #unload(cancel = true) {
    if (cancel) { this.#loadId++; this.#loading = false; }
    this.#stopLoop();
    this.#avatar?.destroy();
    this.#avatar = null;
    this.#lastReaction = null;
  }

  #updateLoop = () => {
    const run = this.#avatar && this.isConnected && this.#onScreen && !document.hidden && !this.paused;
    if (run && !this.#raf) {
      this.#previous = performance.now();
      this.#raf = requestAnimationFrame(this.#frame);
      this.#updatePointer();
    } else if (!run) {
      this.#stopLoop();
    }
  };

  #frame = (now: number) => {
    const frame = this.#raf;
    const seconds = frameSeconds(now, this.#previous);
    this.#previous = now;
    if (this.#pointerListeners) {
      const update = this.#reducedMotion?.matches ? this.#pointer.reset() : this.#pointer.step(now, seconds);
      if (update === 'clear') this.#avatar?.setParameters({});
      else if (update) this.#avatar?.setParameters(update.parameters, update.weight);
    }
    this.#avatar?.advance(seconds, 1 / seconds);
    // A motion listener can pause, remove or reload the element during advance().
    if (this.#raf === frame) this.#raf = requestAnimationFrame(this.#frame);
  };

  #stopLoop() {
    cancelAnimationFrame(this.#raf);
    this.#raf = 0;
    this.#updatePointer();
  }

  #updatePointer() {
    if (!this.#raf || this.hidden || !this.followPointer) {
      this.#pointerListeners?.abort();
      this.#pointerListeners = null;
      this.#reducedMotion = undefined;
      this.#clearPointer();
      return;
    }
    if (this.#pointerListeners) return;
    this.#pointerListeners = new AbortController();
    const { signal } = this.#pointerListeners;
    this.#reducedMotion = window.matchMedia?.(REDUCED_MOTION);
    this.#reducedMotion?.addEventListener?.('change', event => {
      if (event.matches) this.#clearPointer();
    }, { signal });
    window.addEventListener('pointermove', this.#movePointer, { signal, capture: true, passive: true });
    window.addEventListener('pointercancel', this.#releasePointer, { signal, capture: true });
    window.addEventListener('blur', this.#releasePointer, { signal });
    document.addEventListener('mouseleave', this.#releasePointer, { signal });
  }

  #movePointer = (event: PointerEvent) => {
    if (!tracksPointer(event.pointerType, this.#reducedMotion?.matches ?? false)) return;
    this.#pointer.move(normalizePointer(event.clientX, event.clientY, this.getBoundingClientRect()), performance.now());
  };

  #releasePointer = () => { this.#pointer.release(); };

  #clearPointer() {
    if (this.#pointer.reset() === 'clear') this.#avatar?.setParameters({});
  }

  #updateInteractive() {
    this.#canvas.setAttribute('role', this.interactive ? 'button' : 'img');
    if (this.interactive) {
      this.#canvas.tabIndex = 0;
      this.#canvas.addEventListener('click', this.#interact);
      this.#canvas.addEventListener('keydown', this.#interactKey);
    } else {
      this.#canvas.removeAttribute('tabindex');
      this.#canvas.removeEventListener('click', this.#interact);
      this.#canvas.removeEventListener('keydown', this.#interactKey);
    }
  }

  #interactKey = (event: KeyboardEvent) => {
    if (event.defaultPrevented || (event.key !== 'Enter' && event.key !== ' ')) return;
    event.preventDefault();
    if (!event.repeat) this.#interact();
  };

  #interact = () => {
    const avatar = this.#avatar;
    if (!avatar || !this.isConnected || this.paused) return;
    const motion = this.#lastReaction = nextReaction(avatar.motions, this.#lastReaction);
    const accepted = this.dispatchEvent(new CustomEvent<InteractDetail>('interact', {
      detail: { motion, avatar }, bubbles: true, composed: true, cancelable: true,
    }));
    if (accepted && motion !== null && this.#avatar === avatar && this.isConnected) avatar.play(motion);
  };

  #warn(name: string, value: string | null) {
    const key = `${name}=${value}`;
    if (this.#warned.has(key)) return;
    this.#warned.add(key);
    console.warn(`<mesh-avatar> ignores ${name}="${value}".`);
  }
}

if (typeof customElements !== 'undefined' && !customElements.get('mesh-avatar')) {
  customElements.define('mesh-avatar', MeshAvatarElement);
}

declare global {
  interface HTMLElementTagNameMap { 'mesh-avatar': MeshAvatarElement }
}
