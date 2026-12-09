import { useEffect, useRef, useState } from 'react';
import type { CustomExpression } from 'mesh-avatar';
import { EXTENDED_VARIANTS, variantNamesInSheet } from '../variant-names';
import { CustomExpressions } from './CustomExpressions';
import { useI18n } from './i18n';
import { variantGroups, variantNames, projectVariantRequests, openSampleAvatar, ProjectJobError, type LocalProject, type ProjectJob, type VariantGroup, type VariantName, type JobResult, type VariantRequest } from './project';
import { AskAgent } from './AskAgent';
import { JobFeedback } from './JobFeedback';
import { CopyButton } from './CopyButton';
import { Icon } from './Icon';

const labels = {
  eyes_closed: 'eyesClosed', eyes_half: 'eyesHalf', eyes_smile: 'eyesSmile', eyes_sad: 'eyesSad', eyes_surprise: 'eyesSurprise',
  mouth_a: 'mouthA', mouth_a_half: 'mouthAHalf', mouth_i: 'mouthI', mouth_o: 'mouthO', mouth_angry: 'mouthAngry', mouth_sad: 'mouthSad',
  eyes_angry: 'eyesAngry', eyes_half_lidded: 'eyesHalfLidded', eyes_shy: 'eyesShy',
  mouth_smile: 'mouthSmile', mouth_shy: 'mouthShy', mouth_half_lidded: 'mouthHalfLidded', mouth_e: 'mouthE', mouth_u: 'mouthU',
} as const satisfies Record<VariantName | typeof EXTENDED_VARIANTS[number], string>;
const groupOf = (name: string) => (Object.keys(variantGroups) as VariantGroup[]).find(group => (variantGroups[group] as readonly string[]).includes(name));
export function VariantsPanel({ project, projectPath, assets, rootPath, busy, stale, onRun, mouthRequest, onMouthPresence, customExpressions, activeExpression, onPreviewExpression, onSaveExpressions, overlayNames }: {
  project: LocalProject | null; projectPath?: string; assets?: Record<string, string>; rootPath?: string; busy: boolean; stale: boolean;
  customExpressions: CustomExpression[]; activeExpression: string; overlayNames: string[];
  onPreviewExpression: (name: string) => void; onSaveExpressions: (expressions: CustomExpression[], active: string) => Promise<void>;
  onRun: (action: ProjectJob, files?: File[], extended?: boolean) => Promise<JobResult>; mouthRequest: number; onMouthPresence: (present: boolean) => void;
}) {
  const { t } = useI18n();
  const [present, setPresent] = useState<ReadonlySet<string>>(() => new Set()), [requests, setRequests] = useState<VariantRequest[]>([]);
  const [eyes, setEyes] = useState(false), [expression, setExpression] = useState(false), [mouth, setMouth] = useState(false);
  const [extended, setExtended] = useState(false);
  const customSprites = [...new Set(customExpressions.flatMap(({ eyes, mouth }) => [eyes, mouth].filter((name): name is string => name !== undefined)))];
  const target = ([['eyes', eyes], ['expression', expression], ['mouth', mouth]] as const).filter(([, on]) => on).map(([group]) => group);
  const panel = useRef<HTMLDetailsElement>(null), mouthCheckbox = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!mouthRequest) return;
    setMouth(true);
    if (panel.current) { panel.current.open = true; panel.current.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
    mouthCheckbox.current?.focus({ preventScroll: true });
  }, [mouthRequest]);
  const [error, setError] = useState<ProjectJobError | null>(null), [log, setLog] = useState(''), [accepted, setAccepted] = useState(false), [notice, setNotice] = useState('');
  const [lastAction, setLastAction] = useState<ProjectJob>('variant-requests');
  const input = useRef<HTMLInputElement>(null), current = useRef(0);
  const writable = !!project && !project.readOnly && project.hasSource !== false;
  // Loading metadata for the current project must not reset choices made during loading.
  const identity = project?.relativePath ?? projectPath;
  useEffect(() => { setEyes(false); setExpression(false); setMouth(false); setExtended(false); setError(null); setLog(''); setAccepted(false); setNotice(''); }, [identity]);
  useEffect(() => {
    const revision = ++current.current;
    setPresent(new Set()); setRequests([]);
    void Promise.resolve(assets ?? openSampleAvatar().then(value => value.assets)).then(loaded => {
      const url = loaded['sprites/sprites.json'];
      return url ? fetch(url).then(response => response.ok ? response.json() : null) : null;
    }).then(data => {
      if (revision !== current.current) return;
      const ready = variantNamesInSheet(data?.layers);
      setPresent(ready); onMouthPresence([...variantGroups.mouth, 'mouth_e', 'mouth_u'].some(name => ready.has(name)));
    }).catch(() => { if (revision === current.current) onMouthPresence(false); });
    if (project) void projectVariantRequests(project).then(value => { if (revision === current.current) setRequests(value); });
  }, [project?.name, assets, onMouthPresence]);
  const run = async (action: ProjectJob, files?: File[]) => {
    setLastAction(action);
    setError(null); setLog(''); setAccepted(false); setNotice('');
    try {
      const result = await onRun(action, files, extended);
      setLog(result.log); if (result.requests) { setRequests(result.requests); setNotice(t.requestsReady); }
      setAccepted(action === 'import-variants');
    } catch (error) { setError(error instanceof ProjectJobError ? error : new ProjectJobError('toolFailed')); }
  };
  const count = (names: readonly string[]) => t.variantCount
    .replace('COUNT', String(names.filter(name => present.has(name)).length)).replace('TOTAL', String(names.length));
  const label = (name: string) => Object.hasOwn(labels, name) ? t[labels[name as keyof typeof labels]] : name;
  const renderRequests = (list: VariantRequest[]) => list.length > 0 && <div className="variant-requests">{list.map(request => <details key={request.name}>
    <summary>{label(request.name)} · <code>{request.name}.png</code></summary>
    <img loading="lazy" src={request.maskUrl} alt={`${t.requestFiles}: ${label(request.name)}`} />
    <p><code>{project?.relativePath}/source.png</code><br /><code>{project?.relativePath}/variant-requests/{request.name}/mask.png</code></p>
    <div className="workflow-buttons"><CopyButton value={request.prompt} label={t.copyVariantPrompt} />
      <CopyButton value={`${project?.relativePath}/source.png\n${project?.relativePath}/variant-requests/${request.name}/mask.png\n${project?.relativePath}/variant-requests/${request.name}/prompt.md`} label={t.copyFilePaths} /></div>
    <pre>{request.prompt}</pre><p>{t.variantOutput} <code>{project?.relativePath}/variants/{request.name}.png</code></p>
  </details>)}</div>;
  const upload = (advanced: boolean) => writable && <div className="variant-drop" data-testid={advanced ? 'advanced-variant-drop' : 'variant-drop'} aria-disabled={busy || stale}
    onDragOver={event => { event.preventDefault(); event.stopPropagation(); }} onDrop={event => {
      event.preventDefault(); event.stopPropagation();
      if (!busy && !stale) void run('import-variants', Array.from(event.dataTransfer.files));
    }}>
    <strong>{t.dropVariants}</strong><p>{advanced ? t.extendedVariantFilenameHelp : t.variantFilenameHelp}</p>
    <button disabled={busy || stale} onClick={() => input.current?.click()}>{t.chooseVariants}</button>
  </div>;
  const askAgent = projectPath && (projectPath.startsWith('<') ? <p className="workflow-note">{t.agentUnknownPath}</p> :
    <AskAgent rootPath={rootPath} projectPath={project?.readOnly || projectPath === 'samples/miko-qipao' ? 'projects/miko-qipao-variants' : projectPath}
      readOnlySource={project?.readOnly || projectPath === 'samples/miko-qipao' ? projectPath : undefined}
      target={target} extended={extended} customSprites={customSprites} />);
  const basicRequests = requests.filter(request => {
    const group = groupOf(request.name);
    return group && (!target.length || target.includes(group));
  });
  const advancedRequests = requests.filter(request => !(variantNames as readonly string[]).includes(request.name)
    && ((EXTENDED_VARIANTS as readonly string[]).includes(request.name) || customSprites.includes(request.name)));
  return <details ref={panel} className="panel variants-panel" data-testid="variants-panel" open>
    <summary><Icon name="brush" />{t.variantsTitle}</summary>
    <div className="variants-content"><p>{t.variantsHelp}</p>
      <div className="variant-choices">
        <label><input type="checkbox" checked={eyes} onChange={event => setEyes(event.target.checked)} aria-label={t.targetEyes} /><span>{t.targetEyes}<small>{t.eyesKinds}</small></span><span className="variant-count">{count(variantGroups.eyes)}</span></label>
        <label><input type="checkbox" checked={expression} onChange={event => setExpression(event.target.checked)} aria-label={t.targetExpression} /><span>{t.targetExpression}<small>{t.expressionKinds}</small></span><span className="variant-count">{count(variantGroups.expression)}</span></label>
        <label><input ref={mouthCheckbox} type="checkbox" checked={mouth} onChange={event => setMouth(event.target.checked)} aria-label={t.targetMouth} /><span>{t.targetMouth}<small>{t.mouthKinds}</small></span><span className="variant-count">{count(variantGroups.mouth)}</span></label>
      </div>
      {target.length > 0 && askAgent}
      <details className="manual-variants"><summary>{t.manualVariants}</summary>
        <p>{t.manualHelp}</p>
        {writable ? <button disabled={busy || stale} onClick={() => { void run('variant-requests'); }}>{busy ? t.operationBusy : t.createRequests}</button> : <p className="workflow-note">{t.variantsUnavailable}</p>}
        {stale && <p className="workflow-note">{t.variantsNeedRebuild}</p>}
        {renderRequests(basicRequests)}
        {upload(false)}
      </details>
      <details className="advanced-variants" data-testid="advanced-expressions-section">
        <summary>{t.advancedExpressions}</summary>
        <div className="variant-choices"><label>
          <input type="checkbox" checked={extended} onChange={event => setExtended(event.target.checked)} aria-label={t.extendedVariants} />
          <span>{t.extendedVariants}</span><span className="extended-variant-count">{count(EXTENDED_VARIANTS)}</span>
        </label></div>
        <ul className="extended-variant-list">{EXTENDED_VARIANTS.map(name =>
          <li key={name} title={present.has(name) ? t.spriteReady : t.spriteMissing}>{label(name)} <code>{name}.png</code> {present.has(name) ? '✓' : '—'}</li>)}</ul>
        <CustomExpressions key={identity} expressions={customExpressions} active={activeExpression} present={present} overlayNames={overlayNames}
          writable={writable} busy={busy} onPreview={onPreviewExpression} onSave={onSaveExpressions} />
        {target.length === 0 && (extended || customSprites.length > 0) && <details className="advanced-agent">
          <summary>{t.askAgent}</summary>{askAgent}
        </details>}
        {writable && <button disabled={busy || stale} onClick={() => { void run('variant-requests'); }}>{busy ? t.operationBusy : t.prepareExpressionRequests}</button>}
        {stale && <p className="workflow-note">{t.variantsNeedRebuild}</p>}
        {renderRequests(advancedRequests)}
        {upload(true)}
      </details>
      {writable && <input ref={input} hidden multiple type="file" accept=".png,image/png" aria-label={t.variantFiles} disabled={busy || stale}
        onChange={event => { if (event.target.files?.length) void run('import-variants', Array.from(event.target.files)); event.target.value = ''; }} />}
      {notice && <p role="status">{notice}</p>}<JobFeedback error={error} log={log} accepted={accepted} importing={lastAction === 'import-variants'} />
    </div>
  </details>;
}
