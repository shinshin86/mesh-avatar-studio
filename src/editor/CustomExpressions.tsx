import { useState, type FormEvent } from 'react';
import {
  CUSTOM_EXPRESSION_PARAMETER_RANGES, MAX_CUSTOM_EXPRESSIONS, isCustomExpressionName, parseCustomExpressions,
  type CustomExpression, type CustomExpressionParameters,
} from 'mesh-avatar';
import { useI18n } from './i18n';

type Parameter = keyof CustomExpressionParameters;
const parameters = Object.keys(CUSTOM_EXPRESSION_PARAMETER_RANGES) as Parameter[];
function defaultParameter(key: Parameter, values: CustomExpressionParameters) {
  if (key === 'eyeOpen') return 1;
  if (key === 'eyeOpenL') return values.eyeOpen ?? 1;
  if (key === 'eyeSmileL') return values.eyeSmile ?? 0;
  return 0;
}

export function CustomExpressions({ expressions, active, present, overlayNames, writable, busy, onPreview, onSave }: {
  expressions: CustomExpression[];
  active: string;
  present: ReadonlySet<string>;
  overlayNames: string[];
  writable: boolean;
  busy: boolean;
  onPreview(name: string): void;
  onSave(expressions: CustomExpression[], active: string): Promise<void>;
}) {
  const { t } = useI18n();
  const [editing, setEditing] = useState<string | null>(null);
  const [error, setError] = useState(false);
  const save = async (next: CustomExpression[], preview: string) => {
    setError(false);
    try { await onSave(next, preview); setEditing(null); }
    catch { setError(true); }
  };
  return <section className="custom-expressions" aria-label={t.customExpressions}>
    <p className="advanced-help">{t.customExpressionsHelp}</p>
    {expressions.length > 0 && <ul className="custom-expression-list">{expressions.map(item => <li key={item.name}>
      <div className="custom-expression-name"><strong>{item.label ?? item.name}</strong>{item.label && <code>{item.name}</code>}</div>
      {(item.eyes || item.mouth) && <div className="custom-sprite-status">{[item.eyes, item.mouth].map(sprite => sprite &&
        <span key={sprite}><code>{sprite}.png</code> <span className="sprite-status" data-ready={present.has(sprite)}>{present.has(sprite) ? `✓ ${t.spriteReady}` : t.spriteMissing}</span></span>)}</div>}
      <div className="workflow-buttons">
        <button type="button" aria-pressed={active === item.name} onClick={() => onPreview(active === item.name ? 'neutral' : item.name)}>
          {active === item.name ? t.stopCustomPreview : t.previewExpression}
        </button>
        {writable && <><button type="button" disabled={busy} onClick={() => { setEditing(item.name); setError(false); }}>{t.editExpression}</button>
          <button type="button" disabled={busy} onClick={() => { void save(expressions.filter(entry => entry.name !== item.name), active === item.name ? 'neutral' : active); }}>{t.deleteExpression}</button></>}
      </div>
    </li>)}</ul>}
    {writable && expressions.some(item => [item.eyes, item.mouth].some(sprite => sprite && !present.has(sprite)))
      && <p className="advanced-help">{t.customSpritesMissing}</p>}
    {writable ? editing === null ? <button type="button" disabled={busy || expressions.length >= MAX_CUSTOM_EXPRESSIONS}
      onClick={() => { setEditing(''); setError(false); }}>{t.addExpression}</button>
      : <CustomExpressionForm key={editing} initial={expressions.find(item => item.name === editing)}
          names={new Set(expressions.filter(item => item.name !== editing).map(item => item.name))} overlayNames={overlayNames} busy={busy}
          onCancel={() => { setEditing(null); setError(false); }}
          onSubmit={item => { void save(editing ? expressions.map(entry => entry.name === editing ? item : entry) : [...expressions, item], item.name); }} />
      : <p className="workflow-note">{t.customExpressionsReadOnly}</p>}
    {writable && expressions.length >= MAX_CUSTOM_EXPRESSIONS && <p className="workflow-note">{t.customExpressionsLimit.replace('COUNT', String(MAX_CUSTOM_EXPRESSIONS))}</p>}
    {error && <p role="alert">{t.customExpressionSaveFailed}</p>}
  </section>;
}

function CustomExpressionForm({ initial, names, overlayNames, busy, onCancel, onSubmit }: {
  initial?: CustomExpression;
  names: ReadonlySet<string>;
  overlayNames: string[];
  busy: boolean;
  onCancel(): void;
  onSubmit(value: CustomExpression): void;
}) {
  const { t } = useI18n();
  const [name, setName] = useState(initial?.name ?? ''), [label, setLabel] = useState(initial?.label ?? '');
  const [eyes, setEyes] = useState(initial?.eyes !== undefined), [blink, setBlink] = useState(initial?.blink !== false);
  const [mouth, setMouth] = useState(initial?.mouth !== undefined);
  const [values, setValues] = useState<CustomExpressionParameters>(initial?.parameters ?? {});
  const [linked, setLinked] = useState<string[]>(initial?.overlays ?? []);
  const validID = isCustomExpressionName(name) && !names.has(name);
  const eyeName = initial?.eyes ?? `eyes_${name}`;
  const mouthName = initial?.mouth ?? `mouth_${name}`;
  const options = Array.from(new Set([...overlayNames.filter(item => /^[A-Za-z0-9_-]{1,64}$/.test(item)), ...linked]));
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!validID || busy) return;
    const nonDefault = Object.fromEntries(parameters.flatMap(key => values[key] === undefined || values[key] === defaultParameter(key, values)
      ? [] : [[key, values[key]]]));
    const [entry] = parseCustomExpressions([{
      name, label: label.trim() || undefined, eyes: eyes ? eyeName : undefined, blink: eyes && !blink ? false : undefined,
      mouth: mouth ? mouthName : undefined, parameters: Object.keys(nonDefault).length ? nonDefault : undefined,
      overlays: linked.length ? linked : undefined,
    }]);
    onSubmit(entry);
  }
  return <form className="custom-expression-form" onSubmit={submit}>
    <fieldset disabled={busy}>
      <div className="custom-expression-fields">
        <label>{t.expressionId}<input required maxLength={32} value={name} placeholder="sparkle" aria-invalid={!!name && !validID} onChange={event => setName(event.target.value)} /></label>
        <label>{t.expressionLabel}<input maxLength={64} value={label} onChange={event => setLabel(event.target.value)} /></label>
      </div>
      {!!name && !validID && <p role="alert">{names.has(name) ? t.expressionDuplicate : t.expressionInvalidId}</p>}
      <label className="custom-expression-check"><input type="checkbox" checked={eyes} onChange={event => setEyes(event.target.checked)} />{t.customEyeSprite} {eyes && name && <code>{eyeName}.png</code>}</label>
      {eyes && <label className="custom-expression-check keep-blinking"><input type="checkbox" checked={blink} onChange={event => setBlink(event.target.checked)} />{t.keepBlinking}</label>}
      <label className="custom-expression-check"><input type="checkbox" checked={mouth} onChange={event => setMouth(event.target.checked)} />{t.customMouthSprite} {mouth && name && <code>{mouthName}.png</code>}</label>
      <details className="custom-expression-parameters">
        <summary>{t.faceParameters}</summary>
        {parameters.map(key => {
          const [min, max] = CUSTOM_EXPRESSION_PARAMETER_RANGES[key], fallback = defaultParameter(key, values);
          const value = values[key] ?? fallback;
          return <label className="custom-expression-range" key={key}>{t.expressionParameters[key]}
            <input type="range" min={min} max={max} step={key === 'pitch' ? 1 : 0.01} value={value}
              onChange={event => { const next = Number(event.target.value); setValues({ ...values, [key]: next === fallback ? undefined : next }); }} />
            <output>{value}</output>
          </label>;
        })}
      </details>
      {options.length > 0 && <fieldset className="linked-expression-overlays"><legend>{t.linkedOverlays}</legend>
        {options.map(item => <label className="custom-expression-check" key={item}>
          <input type="checkbox" checked={linked.includes(item)} disabled={!linked.includes(item) && linked.length >= 16}
            onChange={event => setLinked(event.target.checked ? [...linked, item] : linked.filter(name => name !== item))} />{item}</label>)}
      </fieldset>}
      <div className="workflow-buttons"><button type="submit" disabled={!validID}>{t.saveExpression}</button>
        <button type="button" onClick={onCancel}>{t.renameCancel}</button></div>
    </fieldset>
  </form>;
}
