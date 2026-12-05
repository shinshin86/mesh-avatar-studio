import { useId, useRef, useState } from 'react';
import { useI18n } from './i18n';
import { archiveText } from './archive-i18n';
import { Icon } from './Icon';
import { MediaExport, type MediaExportProps } from './MediaExport';

type ExportTab = 'archive' | 'media';

export function ExportAvatar({ busy, available, writable, dirty, stale, onExport, media }: {
  busy: boolean; available: boolean; writable: boolean; dirty: boolean; stale: boolean;
  onExport: (includeSource: boolean) => Promise<void>;
  media: Omit<MediaExportProps, 'onBusyChange'>;
}) {
  const { language } = useI18n(), text = archiveText[language];
  const [includeSource, setIncludeSource] = useState(true);
  const [tab, setTab] = useState<ExportTab>('archive');
  const [mediaBusy, setMediaBusy] = useState(false);
  const menu = useRef<HTMLDetailsElement>(null);
  const summary = useRef<HTMLElement>(null);
  const archiveTab = useRef<HTMLButtonElement>(null);
  const mediaTab = useRef<HTMLButtonElement>(null);
  const id = useId();
  const selectTab = (target: ExportTab) => {
    if ((target === 'archive' && mediaBusy) || (target === 'media' && busy)) return;
    setTab(target);
    (target === 'archive' ? archiveTab : mediaTab).current?.focus();
  };
  const close = () => {
    if (menu.current) menu.current.open = false;
    setTab('archive');
    summary.current?.focus();
  };
  return <details ref={menu} className="archive-menu" data-testid="export-menu" onKeyDown={event => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    if (!mediaBusy) close();
  }}>
    <summary ref={summary} onClick={event => {
      if (mediaBusy) event.preventDefault();
      else if (!menu.current?.open) setTab('archive');
    }}>{text.exportTitle}<Icon name="chevron" /></summary>
    <div className="archive-options">
      <div className="export-tabs" role="tablist" aria-label={text.exportTitle} onKeyDown={event => {
        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
        event.preventDefault();
        selectTab(event.key === 'Home' ? 'archive' : event.key === 'End' ? 'media' : tab === 'archive' ? 'media' : 'archive');
      }}>
        <button ref={archiveTab} type="button" role="tab" id={`${id}-archive-tab`} aria-controls={`${id}-archive`}
          aria-selected={tab === 'archive'} tabIndex={tab === 'archive' ? 0 : -1} disabled={mediaBusy}
          data-testid="export-tab-archive" onClick={() => selectTab('archive')}>.mavatar</button>
        <button ref={mediaTab} type="button" role="tab" id={`${id}-media-tab`} aria-controls={`${id}-media`}
          aria-selected={tab === 'media'} tabIndex={tab === 'media' ? 0 : -1} disabled={busy && tab !== 'media'}
          data-testid="export-tab-media" onClick={() => selectTab('media')}>{text.mediaTab}</button>
      </div>
      <div className="archive-panel" role="tabpanel" id={`${id}-archive`} aria-labelledby={`${id}-archive-tab`} hidden={tab !== 'archive'}>
        <p>{text.savedHelp}</p>
        <label><input type="checkbox" checked={includeSource} disabled={busy} onChange={event => setIncludeSource(event.target.checked)} />{text.includeSource}</label>
        <p>{text.sourceHelp}</p><small>{text.noSourceHelp}</small>
        {(dirty || (writable && stale)) && <p>{writable ? stale ? text.rebuildHelp : text.saveHelp : text.originalHelp}</p>}
        {!available && <p>{text.exportUnavailable}</p>}
        <button className="primary" disabled={busy || !available || (writable && stale)} onClick={() => {
          void onExport(includeSource).finally(close).catch(() => undefined);
        }}>{busy ? text.busy : writable && dirty ? text.saveExport : text.exportButton}</button>
      </div>
      <div role="tabpanel" id={`${id}-media`} aria-labelledby={`${id}-media-tab`} hidden={tab !== 'media'} data-testid="media-export-panel">
        <MediaExport key={media.projectKey} {...media} onBusyChange={setMediaBusy} />
      </div>
    </div>
  </details>;
}

export function ImportAvatar({ busy, available, onImport }: { busy: boolean; available: boolean; onImport: (file: File) => void }) {
  const { language } = useI18n(), text = archiveText[language];
  const input = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  return <div className={`archive-import${dragging ? ' dragging' : ''}`} data-testid="archive-import"
    onDragOver={event => { event.preventDefault(); event.stopPropagation(); if (!busy && available) setDragging(true); }}
    onDragLeave={() => setDragging(false)} onDrop={event => {
      event.preventDefault(); event.stopPropagation(); setDragging(false);
      const file = event.dataTransfer.files[0]; if (file && !busy && available) onImport(file);
    }}>
    <input ref={input} type="file" accept=".mavatar" hidden aria-label={text.archiveFile} onChange={event => { const file = event.target.files?.[0]; if (file) onImport(file); event.target.value = ''; }} />
    <button disabled={busy || !available} onClick={() => input.current?.click()}>{busy ? text.busy : text.importTitle}</button>
    <p>{available ? text.importHelp : text.importUnavailable}</p>
  </div>;
}
