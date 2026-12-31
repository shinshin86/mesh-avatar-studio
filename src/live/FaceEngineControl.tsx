import { useEffect, useState, type RefObject } from 'react';
import type { FaceEngine, GnmReason } from './face-tracker';
import type { CameraCapture, CameraState } from './media';
import type { liveEn } from './i18n';

export function useFaceEngine(reset: () => void) {
  const [engine, setEngine] = useState<FaceEngine>('mediapipe');
  const [reason, setReason] = useState<GnmReason | null>(null);
  function changed(next: FaceEngine, notice: GnmReason | null) {
    reset(); setEngine(next); setReason(notice);
  }
  return { engine, reason, changed };
}

interface Props {
  t: typeof liveEn;
  camera: RefObject<CameraCapture | null>;
  state: CameraState;
  selection: ReturnType<typeof useFaceEngine>;
  player?: boolean;
}

export function FaceEngineControl({ t, camera, state, selection: { engine, reason }, player }: Props) {
  const [ms, setMs] = useState<number>();
  useEffect(() => {
    setMs(undefined);
    const timing = camera.current?.timing;
    if (engine !== 'gnm' || state !== 'running' || !timing) return;
    let { frames, totalMs } = timing;
    const timer = setInterval(() => {
      if (timing.frames > frames) setMs((timing.totalMs - totalMs) / (timing.frames - frames));
      ({ frames, totalMs } = timing);
    }, 1000);
    return () => clearInterval(timer);
  }, [engine, state, camera]);
  return <>
    <label>{t.faceEngine}<select data-testid="face-engine" value={engine}
      onChange={event => camera.current?.setEngine(event.target.value as FaceEngine)}>
      <option value="mediapipe">{t.mediaPipe}</option><option value="gnm">{t.gnm}</option>
    </select></label>
    {engine === 'gnm' && <small style={{ marginBottom: 12 }}>{t.gnmHint} {state === 'running' && ms !== undefined && t.gnmTime.replace('{ms}', ms.toFixed(1))}</small>}
    {reason && <p role="alert" className="live-error" data-testid="face-engine-notice">
      {reason === 'missing' && player ? t.gnmMissingSite : t[reason]} {t.gnmFallback}
    </p>}
  </>;
}
