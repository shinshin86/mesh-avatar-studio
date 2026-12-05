const IDLE_MS = 4000;
const MIN_WEIGHT = 0.001;
const REACTIONS = ['nod', 'giggle', 'tilt', 'surprise'];

type Point = { x: number; y: number };
type Bounds = { left: number; top: number; width: number; height: number };
type PointerUpdate = { parameters: Record<string, number>; weight: number } | 'clear' | undefined;

export function normalizePointer(clientX: number, clientY: number, rect: Bounds): Point {
  const radius = Math.max(160, Math.max(rect.width, rect.height) * 0.5);
  const clamp = (value: number) => Math.max(-1, Math.min(1, value));
  return {
    x: clamp((clientX - rect.left - rect.width * 0.5) / radius),
    y: clamp((rect.top + rect.height * 0.5 - clientY) / radius),
  };
}

export function tracksPointer(pointerType: string, reducedMotion: boolean): boolean {
  return pointerType !== 'touch' && !reducedMotion;
}

/** Pointer samples and frames use the same monotonic clock. */
export class PointerFollow {
  #lastMove: number | null = null;
  #target = { x: 0, y: 0 };
  #smoothX = 0;
  #smoothY = 0;
  #weight = 0;
  #influencing = false;

  move(point: Point, now: number) {
    this.#target = point;
    this.#lastMove = now;
  }

  release() {
    this.#lastMove = null;
  }

  /** Clears the override only if tracking previously supplied parameters. */
  reset(): PointerUpdate {
    this.release();
    this.#smoothX = 0;
    this.#smoothY = 0;
    this.#weight = 0;
    if (this.#influencing) {
      this.#influencing = false;
      return 'clear';
    }
  }

  step(now: number, seconds: number): PointerUpdate {
    if (this.#lastMove === null && this.#weight === 0) return;
    if (this.#lastMove !== null && now - this.#lastMove >= IDLE_MS) this.release();
    const ease = 1 - Math.exp(-seconds * 9);
    this.#smoothX += (this.#target.x - this.#smoothX) * ease;
    this.#smoothY += (this.#target.y - this.#smoothY) * ease;
    this.#weight += ((this.#lastMove === null ? 0 : 1) - this.#weight) * ease;
    if (this.#weight <= MIN_WEIGHT) {
      if (this.#lastMove === null) return this.reset();
      return;
    }
    this.#influencing = true;
    return {
      parameters: {
        angleX: this.#smoothX * 12,
        angleY: this.#smoothY * 8,
        gazeX: this.#smoothX * 0.7,
        gazeY: this.#smoothY * 0.55,
      },
      weight: this.#weight,
    };
  }
}

export function nextReaction(motions: ReadonlyArray<{ id: string }>, previous: string | null): string | null {
  const available = REACTIONS.filter(id => motions.some(motion => motion.id === id));
  if (!available.length) return null;
  const index = previous === null ? -1 : available.indexOf(previous);
  return available[(index + 1) % available.length];
}
