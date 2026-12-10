import { LipSyncSettings } from './LipSyncSettings';
import { LightingControls, LightHandle, lightingText } from '../lighting/Controls';
import { loadLighting, saveLighting } from '../lighting/storage';
import { useEffect, useRef, useState } from 'react';
import { createMeshAvatar, type MeshAvatar, type CustomExpression, PARAMS, type Rig, type LipSyncSettings as AudioSettings } from 'mesh-avatar';
import { VOWELS, skippedKanaCharacters } from '../../packages/runtime/src/engine/kana.js';
import { useI18n } from './i18n';
import { Icon } from './Icon';
import { openSampleAvatar } from './project';
import type { RenderOptions } from './media-export';

const defaults: Record<string, number> = Object.fromEntries(PARAMS.map(p => [p.id, p.def]));
const sliders = [
  { id: 'angleX', label: 'turn', min: -30, max: 30, def: 0 },
  { id: 'angleY', label: 'look', min: -30, max: 30, def: 0 },
  { id: 'angleZ', label: 'tilt', min: -30, max: 30, def: 0 },
  { id: 'EyeOpen', label: 'eyeOpen', min: 0, max: 1.25, def: 1 },
  { id: 'mouthOpen', label: 'mouthOpen', min: 0, max: 1, def: 0 },
  { id: 'weightShift', label: 'weightShift', min: -1, max: 1, def: 0 },
  { id: 'bodyAngleZ', label: 'bodyTilt', min: -10, max: 10, def: 0 },
] as const;
const armSliders = [
  { id: 'armSwingL', label: 'armSwingL', min: -1, max: 1, def: 0 },
  { id: 'armSwingR', label: 'armSwingR', min: -1, max: 1, def: 0 },
  { id: 'elbowBendL', label: 'elbowBendL', min: 0, max: 1, def: 0 },
  { id: 'elbowBendR', label: 'elbowBendR', min: 0, max: 1, def: 0 },
] as const;
type Vowel = 'a' | 'i' | 'u' | 'e' | 'o' | 'n';
type Lip = { kind: 'hold'; vowel: Vowel } | { kind: 'text'; text: string; speed: number; loop: boolean; source: 'user' | 'sample' } | null;
export type PreviewExportContext = Pick<RenderOptions, 'rig' | 'assets' | 'lighting' | 'shownOverlays' | 'parameters'> & {
  projectKey: string;
  motions: MeshAvatar['motions'] | undefined;
  ready: boolean;
};

export function Preview({ projectKey, rig, assets, lipSync, customExpressions, expression, onOverlayNames, onLipSyncChange, hasMouthSprites, onDrawMouth, onExportContext }: {
  projectKey: string; rig: Rig; assets?: Record<string, string>; lipSync?: AudioSettings;
  customExpressions: CustomExpression[]; expression: string; onOverlayNames(names: string[]): void;
  onLipSyncChange(value: AudioSettings): void; hasMouthSprites: boolean; onDrawMouth?: () => void;
  onExportContext(value: PreviewExportContext | undefined): void;
}) {
  const { t, language } = useI18n();
  const [lighting, setLighting] = useState(() => loadLighting(projectKey));
  const lightRef = useRef(lighting); lightRef.current = lighting;
  const canvas = useRef<HTMLCanvasElement>(null);
  const avatar = useRef<MeshAvatar | null>(null);
  const loadedFor = useRef<Pick<PreviewExportContext, 'rig' | 'assets'> & { customExpressions: CustomExpression[] } | undefined>(undefined);
  const [status, setStatus] = useState<'loading' | 'updating' | 'ready' | 'previewError'>('loading');
  const [revision, setRevision] = useState(0);
  const [idle, setIdle] = useState(true);
  const [stress, setStress] = useState(false);
  const [parameters, setParameters] = useState<Record<string, number>>({});
  const [audioActive, setAudioActive] = useState(false);
  const [lip, setLip] = useState<Lip>(null);
  const [text, setText] = useState('あいうえお、こんにちは');
  const [speed, setSpeed] = useState(7);
  const [loop, setLoop] = useState(false);
  const [liveMouth, setLiveMouth] = useState(0);
  const [tab, setTab] = useState<'pose' | 'lip'>('pose');
  const [lightingOpen, setLightingOpen] = useState(false);
  // Overlay layers (built/overlays, such as glasses) are listed from the avatar and start hidden.
  const [overlayNames, setOverlayNames] = useState<string[]>([]);
  const [shownOverlays, setShownOverlays] = useState<string[]>([]);
  const shownRef = useRef(shownOverlays); shownRef.current = shownOverlays;
  useEffect(() => {
    let cancelled = false;
    setOverlayNames([]); setShownOverlays([]);
    const url = assets?.['overlays/overlays.json'];
    if (url) fetch(url).then(response => response.json()).then(sheet => {
      if (!cancelled && Array.isArray(sheet?.overlays)) setOverlayNames(sheet.overlays.map((item: { name?: unknown }) => item?.name).filter((name: unknown): name is string => typeof name === 'string'));
    }).catch(() => undefined);
    return () => { cancelled = true; };
  }, [assets]);
  useEffect(() => { onOverlayNames(overlayNames); }, [onOverlayNames, overlayNames]);
  useEffect(() => { avatar.current?.setOverlays(shownOverlays); avatar.current?.advance(0); setRevision(current => current + 1); }, [shownOverlays]);
  const skipped = skippedKanaCharacters(text).join(' ');
  const controls = useRef({ idle, stress, parameters, lip, audioActive, expression });
  controls.current = { idle, stress, parameters, lip, audioActive, expression };
  useEffect(() => {
    const value = avatar.current;
    if (!value) return;
    value.setExpression(expression);
    const current = controls.current;
    if (!current.idle && !current.stress && !current.lip && !current.audioActive) value.advanceParameters(0.5);
    value.advance(0);
  }, [expression]);
  useEffect(() => {
    let cancelled = false;
    let instance: MeshAvatar | undefined;
    setStatus('updating');
    const timer = setTimeout(() => {
      Promise.resolve(assets ?? openSampleAvatar().then(value => value.assets))
        .then(loadedAssets => createMeshAvatar(canvas.current!, { rig, assets: loadedAssets, manual: true, customExpressions })).then(value => {
        if (cancelled) { value.destroy(); return; }
        instance = value;
        avatar.current = value;
        loadedFor.current = { rig, assets, customExpressions };
        value.setLighting(lightRef.current);
        value.setOverlays(shownRef.current);
        const control = controls.current;
        value.setExpression(control.expression);
        value.setAutoIdle(control.idle && !control.stress);
        value.setAutoMotion(control.idle && !control.stress);
        value.setParameters(control.idle && !control.stress ? control.parameters : { ...defaults, ...control.parameters });
        // A paused preview uses a fixed warm-up so edited rigs are compared at the same physics time.
        value.advance(control.idle && !control.stress ? 1 / 60 : 1);
        setRevision(current => current + 1);
        setStatus('ready');
      }).catch(() => { if (!cancelled) setStatus('previewError'); });
    }, 150);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      instance?.destroy();
      if (avatar.current === instance) {
        avatar.current = null;
        loadedFor.current = undefined;
      }
    };
  }, [rig, idle, stress, assets, customExpressions]);
  useEffect(() => {
    const value = avatar.current;
    if (!value) return;
    value.setAutoIdle(idle && !stress);
    value.setAutoMotion(idle && !stress);
    const pose = lip ? { ...parameters, mouthOpen: 0 } : parameters;
    value.setParameters(idle && !stress ? pose : { ...defaults, ...pose });
    value.stopLipSync();
    if (lip?.kind === 'hold') value.holdMouth(lip.vowel);
    if (lip?.kind === 'text') value.speakKana(lip.text, { speed: lip.speed, loop: lip.loop });
    value.advance(0);
    if (!idle && !stress && !lip && !audioActive) return;
    let raf = 0;
    const start = performance.now();
    let previous = start;
    const frame = (now: number) => {
      if (stress) {
        const t = (now - start) / 1000;
        value.setParameters({ ...defaults, ...parameters,
          angleX: Math.sin(t * 2) * 30, angleY: Math.cos(t * 1.3) * 25,
          angleZ: Math.sin(t * 1.1) * 25, bodyAngleZ: Math.cos(t * 0.7) * 8 });
        if (t >= 6) { setStress(false); return; }
      }
      value.advance(lip || audioActive ? Math.min(0.05, Math.max(0, (now - previous) / 1000)) : 1 / 60);
      previous = now;
      if (lip) {
        const state = value.getLipSyncState();
        setLiveMouth(Math.round(state.open * 100) / 100);
        if (!state.active) setLip(null);
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [rig, assets, idle, stress, parameters, revision, lip, audioActive]);
  useEffect(() => {
    saveLighting(projectKey, lighting);
    avatar.current?.setLighting(lighting);
    avatar.current?.advance(0);
  }, [lighting, projectKey]);
  const exportReady = status === 'ready' && loadedFor.current?.rig === rig && loadedFor.current.assets === assets && loadedFor.current.customExpressions === customExpressions;
  const motions = exportReady ? avatar.current?.motions : undefined;
  useEffect(() => {
    onExportContext({ projectKey, rig, assets, lighting, shownOverlays, parameters, motions, ready: exportReady });
  }, [onExportContext, projectKey, rig, assets, lighting, shownOverlays, parameters, motions, exportReady]);
  useEffect(() => () => onExportContext(undefined), [onExportContext]);
  return (
    <section className="panel preview-panel">
      <div className="panel-title"><h2>{t.preview}</h2><span role="status" data-testid="preview-status" data-state={status}>{t[status]}</span>{tab === 'lip' && <button className="icon-button lip-idle-toggle" aria-label={idle ? t.pause : t.play} title={idle ? t.pause : t.play} data-testid="idle-toggle" aria-pressed={idle} onClick={() => setIdle(current => !current)}><Icon name={idle ? 'pause' : 'play'} /></button>}</div>
      <div className="lighting-preview"><canvas ref={canvas} data-testid="preview" data-revision={revision} data-expression={expression} className="preview-canvas"
        style={{ aspectRatio: `${rig.image.width * (1 + 2 * rig.view.padSide)} / ${rig.image.height * (1 + rig.view.padTop)}` }} />
      {lightingOpen && <LightHandle value={lighting} onChange={setLighting} language={language} />}
      </div>
      <div className="preview-tools" hidden={tab === 'lip'}>
        <button className="icon-button" aria-label={idle ? t.pause : t.play} title={idle ? t.pause : t.play}
          data-testid={tab === 'pose' ? 'idle-toggle' : undefined} aria-pressed={idle} onClick={() => setIdle(current => !current)}><Icon name={idle ? 'pause' : 'play'} /></button><span>{t.idle}</span>
      </div>
      {overlayNames.length > 0 && <div className="overlay-tools" role="group" aria-label={t.overlays} data-testid="overlay-tools">
        <span>{t.overlays}</span>
        {overlayNames.map(name => <button key={name} aria-pressed={shownOverlays.includes(name)} title={`${t.overlayToggle}: ${name}`}
          onClick={() => setShownOverlays(current => current.includes(name) ? current.filter(item => item !== name) : [...current, name])}>{name}</button>)}
      </div>}
      <div className="preview-tabs" role="tablist" aria-label={t.preview}>
        <button id="pose-tab" role="tab" aria-selected={tab === 'pose'} aria-controls="pose-panel" onClick={() => setTab('pose')}><Icon name="pose" />{t.pose}</button>
        <button id="lip-tab" role="tab" aria-selected={tab === 'lip'} aria-controls="lip-panel" onClick={() => setTab('lip')}><Icon name="mouth" />{t.lipSync}</button>
      </div>
      <div className="pose-test" id="pose-panel" role="tabpanel" aria-labelledby="pose-tab" hidden={tab !== 'pose'}>
      <div className="sliders">
        {(rig.arms ? [...sliders, ...armSliders] : sliders).map(slider => (
          <label key={slider.id}>{t[slider.label]}
            <input type="range" aria-label={t[slider.label]} min={slider.min} max={slider.max} step="0.05"
              disabled={slider.id === 'mouthOpen' && lip !== null}
              value={slider.id === 'mouthOpen' && lip ? liveMouth : parameters[slider.id === 'EyeOpen' ? 'eyeLOpen' : slider.id] ?? slider.def}
              onChange={event => {
                const value = Number(event.target.value);
                setParameters(current => slider.id === 'EyeOpen'
                  ? { ...current, eyeLOpen: value, eyeROpen: value }
                  : { ...current, [slider.id]: value });
              }} />
            <output>{(slider.id === 'mouthOpen' && lip ? liveMouth : parameters[slider.id === 'EyeOpen' ? 'eyeLOpen' : slider.id] ?? slider.def).toFixed(2)}</output>
          </label>
        ))}
      </div>
      <div className="pose-actions"><button className="reset-pose" onClick={() => { setParameters({}); setStress(false); setLip(null); }}>{t.reset}</button>
      <button className="sweep-button" title={t.sweepTip} onClick={() => setStress(current => !current)}>{stress ? t.stopSweep : t.sweep}</button></div>
      </div>
      <div className="lip-sync" id="lip-panel" role="tabpanel" aria-labelledby="lip-tab" hidden={tab !== 'lip'}>
        <div className="lip-text-row"><input aria-label={t.lipText} value={text} onChange={event => setText(event.target.value)} />
          <button disabled={!text.trim()} onClick={() => setLip({ kind: 'text', text, speed, loop, source: 'user' })}>{t.lipPlay}</button>
          <button disabled={!lip} onClick={() => setLip(null)}>{t.lipStop}</button>
        </div>
        <div className="sliders lip-live"><label>{t.mouthOpen}<input type="range" aria-label={t.mouthOpen} min="0" max="1" step="0.01" disabled={lip !== null}
          value={lip ? liveMouth : parameters.mouthOpen ?? 0} onChange={event => setParameters(current => ({ ...current, mouthOpen: Number(event.target.value) }))} /><output>{(lip ? liveMouth : parameters.mouthOpen ?? 0).toFixed(2)}</output></label></div>
        <LipSyncSettings value={lipSync} onChange={onLipSyncChange} avatar={avatar.current} onDemo={() => {
          if (lip?.kind === 'text' && lip.source === 'user') return;
          avatar.current?.stopLipSync();
          setLip({ kind: 'text', text: 'あいうえお、こんにちは', speed, loop: false, source: 'sample' });
        }} onPreview={active => { if (active) setLip(null); setAudioActive(active); }} />
        <div className="vowel-buttons" role="group" aria-label={t.lipSync}>
          {(Object.keys(VOWELS) as Vowel[]).map(vowel => <button key={vowel} aria-pressed={lip?.kind === 'hold' && lip.vowel === vowel}
            onClick={() => setLip(current => current?.kind === 'hold' && current.vowel === vowel ? null : { kind: 'hold', vowel })}>{VOWELS[vowel].label}</button>)}
          <button onClick={() => setLip(null)}>{t.release}</button>
        </div>
        <div className="lip-options"><label className="lip-speed">{t.lipSpeed}<input type="range" min="4" max="12" step="1" value={speed} aria-label={t.lipSpeed}
          onChange={event => { const value = Number(event.target.value); setSpeed(value); setLip(current => current?.kind === 'text' ? { ...current, speed: value } : current); }} /><output>{speed}</output></label>
          <label><input type="checkbox" checked={loop} onChange={event => { const value = event.target.checked; setLoop(value); setLip(current => current?.kind === 'text' ? { ...current, loop: value } : current); }} />{t.lipLoop}</label>
        </div>
        {!hasMouthSprites && <p className="mouth-fallback">{t.mouthFallback} {onDrawMouth && <button type="button" onClick={onDrawMouth}>{t.drawMouth}</button>}</p>}
        <p className="lip-help">{t.lipHelp}</p>{skipped && <p className="lip-skipped">{t.skippedKana} {skipped}</p>}

      </div>
      <details className="lighting-section" data-testid="lighting-section" onToggle={event => setLightingOpen(event.currentTarget.open)}>
        <summary><Icon name="light" />{lightingText[language].title}{lighting.enabled && <span className="lighting-on">ON</span>}</summary>
        <LightingControls value={lighting} onChange={setLighting} language={language} />
      </details>
    </section>
  );
}
