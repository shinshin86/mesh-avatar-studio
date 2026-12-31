import type { FaceResult } from './tracking';

export type FaceEngine = 'mediapipe' | 'gnm';
export type GnmReason = 'gpu' | 'missing' | 'load' | 'accuracy' | 'slow' | 'runtime';
export type TrackingWorkerMessage =
  | { type: 'ready' | 'delegate'; delegate: 'GPU' | 'CPU' }
  | { type: 'result'; result: FaceResult; elapsed: number }
  | { type: 'consumed' | 'tick' }
  | { type: 'error'; reason?: GnmReason };

// Classic worker: the pinned MediaPipe runtime loads its local WASM glue with importScripts.
// Studio serves the files at /mediapipe/; other sites pass their own worker URL.
export function createTrackingWorker(url = '/mediapipe/tracking-worker.js') { return new Worker(url); }
