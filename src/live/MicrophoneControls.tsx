import { useState } from 'react';
import type { VoiceVowel } from 'mesh-avatar';
import { liveText } from './i18n';
import type { MicState } from './media';

interface Props {
  language: keyof typeof liveText;
  ready: boolean;
  devices: MediaDeviceInfo[];
  state: MicState;
  gain: number;
  detectVowels: boolean;
  detectedVowel: VoiceVowel | null;
  onGainChange: (gain: number) => void;
  onDetectVowelsChange: (on: boolean) => void;
  onStart: (deviceId: string) => void;
  onStop: () => void;
}

const kana = { a: 'あ', i: 'い', u: 'う', e: 'え', o: 'お' };

export function MicrophoneControls({ language, ready, devices, state, gain, detectVowels, detectedVowel, onGainChange, onDetectVowelsChange, onStart, onStop }: Props) {
  const t = liveText[language];
  const [deviceId, setDeviceId] = useState('');
  const active = state === 'micStarting' || state === 'micOn';
  const inputs = devices.filter(device => device.kind === 'audioinput' && device.deviceId);
  const vowel = detectedVowel ? language === 'ja' ? kana[detectedVowel] : detectedVowel.toUpperCase() : '—';

  return <section>
    <h2>{t.microphone}</h2>
    <label>{t.device}<select value={deviceId} disabled={active} onChange={event => setDeviceId(event.target.value)}>
      <option value="">{t.defaultDevice}</option>
      {inputs.map((device, i) => <option key={device.deviceId} value={device.deviceId}>{device.label || `${t.microphone} ${i + 1}`}</option>)}
    </select></label>
    <div className="live-buttons">
      <button type="button" className="live-primary" disabled={!active && !ready} onClick={active ? onStop : () => onStart(deviceId)}>
        {active ? t.stopMicrophone : t.startMicrophone}
      </button>
    </div>
    <p role="status">{t[state]}</p>
    <label>{t.gain}<input type="range" min="0.25" max="5" step="0.05" value={gain} onChange={event => onGainChange(Number(event.target.value))} /></label>
    <div className="live-vowel-control">
      <label className="live-check"><input type="checkbox" checked={detectVowels} onChange={event => onDetectVowelsChange(event.target.checked)} />{t.detectVowels}</label>
      {state === 'micOn' && detectVowels && <output aria-label={t.detectedVowel} aria-live="off" data-testid="detected-vowel">{vowel}</output>}
    </div>
  </section>;
}
