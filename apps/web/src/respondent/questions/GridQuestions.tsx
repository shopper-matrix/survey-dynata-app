import { Checkbox } from '@/components/ui/checkbox';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { field, without, type Item, type QuestionProps } from './types';

interface Column extends Item {
  onlyOneRow?: boolean;
  implies?: string[];
}

interface GridValue {
  rows: Record<string, string | string[]>;
  none?: true;
}

/** Removes `columnId` from every row except `keep` (columns that fit only one row). */
function clearColumnElsewhere<V extends string | string[]>(
  answers: Record<string, V>,
  columnId: string,
  keep: string,
): Record<string, V> {
  const next: Record<string, V> = {};
  for (const [rowId, value] of Object.entries(answers)) {
    if (rowId === keep) {
      next[rowId] = value;
      continue;
    }
    if (Array.isArray(value)) {
      const rest = value.filter((id) => id !== columnId);
      if (rest.length > 0) next[rowId] = rest as V;
    } else if (value !== columnId) {
      next[rowId] = value;
    }
  }
  return next;
}

/** "Not applicable" choice below a grid with optional rows (e.g. "I decide spontaneously"). */
function NoneOption({
  question,
  checked,
  onChange,
}: {
  question: QuestionProps['question'];
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  const option = field<{ label: string } | undefined>(question, 'noneOption');
  if (!option) return null;
  const id = `${question.code}-none`;
  return (
    <label htmlFor={id} className={`mt-4 ${cellClass} sm:justify-start sm:border sm:px-3`}>
      <Checkbox
        id={id}
        checked={checked}
        onCheckedChange={(state) => {
          onChange(state === true);
        }}
      />
      <span>{option.label}</span>
    </label>
  );
}

// Grids: below 640 px every row is a stacked card with full-width options; from 640 px a
// matrix with one column per answer. The same inputs serve both layouts.

const MATRIX = 'sm:grid sm:items-center sm:gap-2';
const cellClass =
  'flex min-h-11 cursor-pointer items-center gap-3 rounded-md border px-3 py-2 has-[[data-state=checked]]:border-primary has-[[data-state=checked]]:bg-accent has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-ring/50 sm:justify-center sm:border-0 sm:px-0 sm:has-[[data-state=checked]]:bg-transparent';

function columnsTemplate(count: number) {
  return { gridTemplateColumns: `minmax(8rem, 2fr) repeat(${String(count)}, minmax(0, 1fr))` };
}

function Header({ columns }: { columns: Item[] }) {
  return (
    <div
      aria-hidden
      className={`hidden pb-2 text-center text-sm text-muted-foreground ${MATRIX}`}
      style={columnsTemplate(columns.length)}
    >
      <span />
      {columns.map((column) => (
        <span key={column.id}>{column.label}</span>
      ))}
    </div>
  );
}

const rowClass = `rounded-lg border bg-card p-4 sm:rounded-none sm:border-0 sm:border-t sm:bg-transparent sm:px-0 sm:py-3 ${MATRIX}`;

export function GridSingle({ question, value, onChange, describedBy }: QuestionProps) {
  const rows = field<Item[]>(question, 'rows');
  const columns = field<Column[]>(question, 'columns');
  const current = value as GridValue | undefined;
  const answers = (current?.rows ?? {}) as Record<string, string>;
  const onlyOne = new Set(columns.filter((c) => c.onlyOneRow).map((c) => c.id));

  function pick(rowId: string, columnId: string) {
    const others = onlyOne.has(columnId) ? clearColumnElsewhere(answers, columnId, rowId) : answers;
    onChange({ rows: { ...others, [rowId]: columnId } });
  }

  return (
    <div className="grid gap-4 sm:gap-0">
      <Header columns={columns} />
      {rows.map((row) => {
        const labelId = `${question.code}-${row.id}-label`;
        return (
          <div key={row.id} className={rowClass} style={columnsTemplate(columns.length)}>
            <p id={labelId} className="mb-3 font-medium sm:mb-0 sm:pr-2">
              {row.label}
            </p>
            <RadioGroup
              value={answers[row.id] ?? ''}
              onValueChange={(columnId) => {
                pick(row.id, columnId);
              }}
              aria-labelledby={labelId}
              aria-describedby={describedBy && !answers[row.id] ? describedBy : undefined}
              className="gap-2 sm:contents"
            >
              {columns.map((column) => {
                const id = `${question.code}-${row.id}-${column.id}`;
                return (
                  <label key={column.id} htmlFor={id} className={cellClass}>
                    <RadioGroupItem id={id} value={column.id} aria-label={column.label} />
                    <span aria-hidden className="sm:hidden">
                      {column.label}
                    </span>
                  </label>
                );
              })}
            </RadioGroup>
          </div>
        );
      })}
      <NoneOption
        question={question}
        checked={current?.none === true}
        onChange={(checked) => {
          onChange(checked ? { rows: {}, none: true } : { rows: {} });
        }}
      />
    </div>
  );
}

export function GridMulti({ question, value, onChange, describedBy, t }: QuestionProps) {
  const rows = field<Item[]>(question, 'rows');
  const columns = field<Column[]>(question, 'columns');
  const current = value as GridValue | undefined;
  const answers = (current?.rows ?? {}) as Record<string, string[]>;
  const exclusive = new Set(columns.filter((c) => c.exclusive).map((c) => c.id));
  const onlyOne = new Set(columns.filter((c) => c.onlyOneRow).map((c) => c.id));
  const label = (id: string) => columns.find((c) => c.id === id)?.label ?? id;

  function toggle(rowId: string, columnId: string, checked: boolean) {
    const mine = answers[rowId] ?? [];
    let next = checked ? [...mine, columnId] : mine.filter((id) => id !== columnId);
    if (checked)
      next = exclusive.has(columnId) ? [columnId] : next.filter((id) => !exclusive.has(id));
    const others =
      checked && onlyOne.has(columnId) ? clearColumnElsewhere(answers, columnId, rowId) : answers;
    onChange({ rows: next.length === 0 ? without(others, rowId) : { ...others, [rowId]: next } });
  }

  /** Hint for a row whose ticks presuppose a column that is not ticked. */
  function missing(rowId: string): string | null {
    const ticked = answers[rowId] ?? [];
    for (const columnId of ticked) {
      const needed = (columns.find((c) => c.id === columnId)?.implies ?? []).filter(
        (id) => !ticked.includes(id),
      );
      if (needed.length > 0) return t.impliesHint(label(columnId), needed.map(label));
    }
    return null;
  }

  return (
    <div className="grid gap-4 sm:gap-0">
      <Header columns={columns} />
      {rows.map((row) => {
        const labelId = `${question.code}-${row.id}-label`;
        return (
          <div
            key={row.id}
            role="group"
            aria-labelledby={labelId}
            aria-describedby={describedBy && !answers[row.id] ? describedBy : undefined}
            className={rowClass}
            style={columnsTemplate(columns.length)}
          >
            <p id={labelId} className="mb-3 font-medium sm:mb-0 sm:pr-2">
              {row.label}
            </p>
            <div className="grid gap-2 sm:contents">
              {columns.map((column) => {
                const id = `${question.code}-${row.id}-${column.id}`;
                return (
                  <label key={column.id} htmlFor={id} className={cellClass}>
                    <Checkbox
                      id={id}
                      aria-label={column.label}
                      checked={(answers[row.id] ?? []).includes(column.id)}
                      onCheckedChange={(checked) => {
                        toggle(row.id, column.id, checked === true);
                      }}
                    />
                    <span aria-hidden className="sm:hidden">
                      {column.label}
                    </span>
                  </label>
                );
              })}
            </div>
            {missing(row.id) ? (
              <p
                role="status"
                className="mt-2 text-sm text-amber-700 sm:col-span-full dark:text-amber-400"
              >
                {missing(row.id)}
              </p>
            ) : null}
          </div>
        );
      })}
      <NoneOption
        question={question}
        checked={current?.none === true}
        onChange={(checked) => {
          onChange(checked ? { rows: {}, none: true } : { rows: {} });
        }}
      />
    </div>
  );
}
