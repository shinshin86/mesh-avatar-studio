import { LIVE_EXPRESSIONS, type AvatarExpressionInfo, type LiveExpression } from 'mesh-avatar';

type Labels = Record<LiveExpression, string>;
const builtIns: ReadonlyArray<AvatarExpressionInfo> = LIVE_EXPRESSIONS.map(id => ({ id, label: id, custom: false }));

export function expressionLabel(id: string, expressions: ReadonlyArray<AvatarExpressionInfo> | undefined, labels: Labels) {
  if (Object.hasOwn(labels, id)) return labels[id as LiveExpression];
  return expressions?.find(item => item.id === id)?.label ?? id;
}

export function ExpressionButtons({ expressions, labels, title, selected, onSelect }: {
  expressions?: ReadonlyArray<AvatarExpressionInfo>;
  labels: Labels;
  title: string;
  selected: string;
  onSelect(name: string): void;
}) {
  return <div className="expression-buttons" role="group" aria-label={title}>
    {(expressions ?? builtIns).map(({ id, label, custom }, i) => <button key={id} type="button" aria-pressed={selected === id}
      aria-keyshortcuts={custom ? undefined : String(i + 1)} onClick={() => onSelect(id)}>
      {!custom && <kbd>{i + 1}</kbd>}{custom ? label : labels[id as LiveExpression]}
    </button>)}
  </div>;
}
