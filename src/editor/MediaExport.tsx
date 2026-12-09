import { useEffect, useRef, useState } from 'react';
import { LIVE_EXPRESSIONS, type MeshAvatar } from 'mesh-avatar';
import { useI18n } from './i18n';
import { localizedMotion, mediaExportText } from './media-export-i18n';
import { AudioTooLongError, exportExpressions, exportPng, exportWebm, safeFileSlug, videoMimeType, type RenderOptions, type VideoSource } from './media-export';

const heights = [512, 768, 1080];
const modes = ['idle', 'motion', 'kana', 'audio'] as const;
const backgrounds = { transparent: null, green: '#00ff00', white: '#ffffff' };
type Background = keyof typeof backgrounds | 'custom';
type Format = 'png' | 'zip' | 'webm';
type Status = 'exporting' | 'canceling' | 'canceled' | 'done' | 'failed' | 'audioTooLong';

function saveDownload(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export type MediaExportProps = Omit<RenderOptions, 'height' | 'background'> & {
  motions: MeshAvatar['motions'] | undefined;
  projectKey: string;
  ready: boolean;
  onBusyChange(busy: boolean): void;
};

export function MediaExport({ motions, projectKey, ready, onBusyChange, ...preview }: MediaExportProps) {
  const { language } = useI18n();
  const t = mediaExportText[language];
  const [height, setHeight] = useState(512);
  const [background, setBackground] = useState<Background>('transparent');
  const [color, setColor] = useState('#000000');
  const [expression, setExpression] = useState('neutral');
  const [mode, setMode] = useState<VideoSource['mode']>('idle');
  const [duration, setDuration] = useState(3);
  const [motion, setMotion] = useState('');
  const [text, setText] = useState('こんにちは');
  const [speed, setSpeed] = useState(7);
  const [file, setFile] = useState<File | null>(null);
  const [fps, setFps] = useState(30);
  const [status, setStatus] = useState<Status | null>(null);
  const [progress, setProgress] = useState<{ completed: number; total: number } | null>(null);
  const job = useRef<AbortController | null>(null);
  useEffect(() => () => {
    if (!job.current) return;
    job.current.abort();
    job.current = null;
    onBusyChange(false);
  }, [onBusyChange]);

  const customs = preview.customExpressions ?? [];
  const selected = (LIVE_EXPRESSIONS as readonly string[]).includes(expression) || customs.some(item => item.name === expression)
    ? expression : 'neutral';
  const total = LIVE_EXPRESSIONS.length + customs.length;
  const busy = status === 'exporting' || status === 'canceling';
  const videoSupported = videoMimeType({ withAudio: mode === 'audio', transparent: background === 'transparent' }) !== null;
  const motionId = motions?.some(item => item.id === motion) ? motion : motions?.[0]?.id ?? '';
  const source: VideoSource | null = mode === 'idle' ? { mode, duration }
    : mode === 'motion' ? motionId ? { mode, motion: motionId } : null
    : mode === 'kana' ? text.trim() ? { mode, text, speed } : null
    : file ? { mode, file } : null;

  async function start(format: Format) {
    if (!ready || job.current || (format === 'webm' && (!videoSupported || !source))) return;
    const controller = new AbortController();
    const { signal } = controller;
    job.current = controller;
    onBusyChange(true);
    setProgress(null);
    setStatus('exporting');
    const options = { ...preview, height, background: background === 'custom' ? color : backgrounds[background] };
    const project = safeFileSlug(projectKey);
    const showProgress = (completed: number, total: number) => {
      if (job.current === controller && !signal.aborted) setProgress({ completed, total });
    };
    try {
      const blob = format === 'png' ? await exportPng(options, selected, signal)
        : format === 'zip' ? await exportExpressions(options, signal, showProgress)
        : await exportWebm(options, selected, source!, fps, signal, showProgress);
      signal.throwIfAborted();
      const suffix = format === 'png' ? `${selected}.png` : format === 'zip' ? 'expressions.zip' : `${source!.mode}.webm`;
      saveDownload(blob, `${project}-${suffix}`);
      setStatus('done');
    } catch (error) {
      if (job.current === controller) setStatus(signal.aborted ? 'canceled' : error instanceof AudioTooLongError ? 'audioTooLong' : 'failed');
    } finally {
      if (job.current === controller) {
        job.current = null;
        onBusyChange(false);
      }
    }
  }

  return <div className="media-export-controls">
    <fieldset disabled={busy} className="media-export-settings">
      <label>{t.resolution}<select value={height} onChange={event => setHeight(Number(event.target.value))}>
        {heights.map(px => <option key={px} value={px}>{px} px</option>)}
      </select></label>
      <label>{t.background}<select value={background} onChange={event => setBackground(event.target.value as Background)}>
        <option value="transparent">{t.transparent}</option><option value="green">{t.green}</option>
        <option value="white">{t.white}</option><option value="custom">{t.custom}</option>
      </select></label>
      {background === 'custom' && <label>{t.color}<input type="color" value={color} onChange={event => setColor(event.target.value)} /></label>}
      <label>{t.expression}<select value={selected} onChange={event => setExpression(event.target.value)}>
        {LIVE_EXPRESSIONS.map(id => <option key={id} value={id}>{t.expressions[id]}</option>)}
        {customs.map(({ name, label }) => <option key={name} value={name}>{label ?? name}</option>)}
      </select></label>
    </fieldset>
    <p className="media-export-hint">{t.settings}</p>
    <fieldset disabled={busy || !ready}>
      <legend>{t.images}</legend>
      <div className="media-export-actions">
        <button type="button" onClick={() => void start('png')}>{t.png}</button>
        <button type="button" onClick={() => void start('zip')}>{t.zip.replace('COUNT', String(total))}</button>
      </div>
    </fieldset>
    <fieldset disabled={busy} className="media-export-settings">
      <legend>{t.video}</legend>
      <label>{t.mode}<select value={mode} onChange={event => setMode(event.target.value as VideoSource['mode'])}>
        {modes.map(id => <option key={id} value={id}>{t[id]}</option>)}
      </select></label>
      <label>{t.fps}<select value={fps} onChange={event => setFps(Number(event.target.value))}>
        <option value={30}>30 fps</option><option value={60}>60 fps</option>
      </select></label>
      {mode === 'idle' && <label>{t.duration}<select value={duration} onChange={event => setDuration(Number(event.target.value))}>
        {Array.from({ length: 9 }, (_, index) => index + 2).map(value => <option key={value}>{value}</option>)}
      </select></label>}
      {mode === 'motion' && <label>{t.motionName}<select value={motionId} onChange={event => setMotion(event.target.value)}>
        {motions?.map(({ id, label }) => <option key={id} value={id}>{localizedMotion[language][id] ?? label}</option>)}
      </select></label>}
      {mode === 'kana' && <>
        <label className="media-export-full">{t.text}<input type="text" value={text} onChange={event => setText(event.target.value)} /></label>
        <label>{t.speed}<select value={speed} onChange={event => setSpeed(Number(event.target.value))}>
          {Array.from({ length: 9 }, (_, index) => index + 4).map(value => <option key={value}>{value}</option>)}
        </select></label>
      </>}
      {mode === 'audio' && <>
        <label className="media-export-full">{t.file}<input type="file" accept="audio/*,.wav,.mp3,.ogg,.m4a,.aac"
          onChange={event => setFile(event.target.files?.[0] ?? null)} /></label>
        <p className="media-export-hint media-export-full">{t.audioLimit}</p>
      </>}
    </fieldset>
    <div className="media-export-actions">
      <button type="button" className="primary" disabled={busy || !ready || !videoSupported || !source}
        onClick={() => void start('webm')}>{t.webm}</button>
      {busy && <button type="button" disabled={status === 'canceling'} onClick={() => {
        job.current?.abort(); setStatus('canceling');
      }}>{t.cancel}</button>}
    </div>
    <p className="media-export-hint">{videoSupported ? t.compatibility : t.unsupported}</p>
    {busy && <div className="media-export-progress">
      <progress aria-label={t.progress} value={progress?.completed} max={progress?.total ?? 1} />
      {progress && <span aria-hidden="true">{progress.completed} / {progress.total}</span>}
    </div>}
    {status && <p className="media-export-hint" role={status === 'failed' || status === 'audioTooLong' ? 'alert' : 'status'}>{t[status]}</p>}
  </div>;
}
