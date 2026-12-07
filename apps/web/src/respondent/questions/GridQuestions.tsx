import type { ReactNode } from 'react';
import { Checkbox } from '@/components/ui/checkbox';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { BIG_CHECKBOX, BIG_RADIO } from './controls';
import { field, without, type Item, type QuestionProps } from './types';

// Grids: below 640 px every row is a card with full-width answers; from 640 px a table with one
// column per answer (bold lines, zebra rows, large controls). Answer columns stay narrow so
// the statements get the width; many columns without pictures get slanted headers, columns
// with pictures (logos) an upright header. `display: 'select'` turns a single-answer grid into
// one drop-down per row.

interface Column extends Item {
  onlyOneRow?: boolean;
  implies?: string[];
}

interface GridValue {
  rows: Record<string, string | string[]>;
  none?: true;
}

/**
 * From this many columns the table headers are slanted, unless the columns have pictures;
 * fewer columns wrap their headers instead.
 */
const SLANTED_FROM = 9;
const isSlanted = (columns: Item[]) =>
  columns.length >= SLANTED_FROM && !columns.some((column) => column.imageUrl);
/** Longest slanted header in characters before it wraps onto a second line. */
const SLANT_WRAP = 18;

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

const TABLE = 'sm:overflow-hidden sm:rounded-xl sm:border-2 sm:border-foreground/25';
const MATRIX = 'sm:grid sm:items-center';
const baseCell =
  'flex min-h-12 cursor-pointer items-center gap-3 rounded-lg border-2 px-3 py-2 text-base has-[[data-state=checked]]:border-primary has-[[data-state=checked]]:bg-accent has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-ring/50 sm:justify-center sm:rounded-none sm:border-0 sm:px-1 sm:has-[[data-state=checked]]:bg-transparent';
const cellClass = (compact: boolean) => `${baseCell} ${compact ? 'sm:min-h-10' : 'sm:min-h-14'}`;
const rowClass = `rounded-xl border-2 bg-card p-4 sm:rounded-none sm:border-0 sm:border-t-2 sm:border-border sm:p-0 sm:odd:bg-muted/40 ${MATRIX}`;

function columnsTemplate(count: number, slanted: boolean) {
  // Answer columns grow to 6 rem at most (7 rem for fewer, 9 rem for up to four columns, so
  // their headers fit on one or two lines); the statements take the rest of the line.
  const widest = count <= 4 ? '9rem' : count < 7 ? '7rem' : '6rem';
  const answer = slanted ? '3.25rem' : `minmax(3.25rem, ${widest})`;
  return { gridTemplateColumns: `minmax(12rem, 1fr) repeat(${String(count)}, ${answer})` };
}

function Thumb({ item, className }: { item: Item; className: string }) {
  return item.imageUrl ? (
    <img src={item.imageUrl} alt="" className={`object-contain ${className}`} />
  ) : null;
}

/** From this many rows the table gets tighter rows so it fits one screen. */
const LONG_TABLE = 11;

/** Row label with optional picture and description. */
function RowLabel({ row, id, compact = false }: { row: Item; id: string; compact?: boolean }) {
  return (
    <div
      className={`mb-3 flex min-w-0 items-center gap-3 sm:mb-0 sm:px-4 ${compact ? 'sm:py-1' : 'sm:py-3'}`}
    >
      <Thumb
        item={row}
        className={`${compact ? 'size-8' : 'h-16 w-24 sm:h-20 sm:w-40'} shrink-0`}
      />
      <div className="min-w-0">
        <p id={id} className="text-lg leading-snug font-medium sm:text-base">
          {row.label}
        </p>
        {row.description ? (
          <p className="mt-0.5 text-sm text-muted-foreground">{row.description}</p>
        ) : null}
      </div>
    </div>
  );
}

function Header({ columns }: { columns: Item[] }) {
  const slanted = isSlanted(columns);
  // Tall enough for the longest (wrapped) header at 50°, so nothing is cut off at the top.
  const longest = Math.min(SLANT_WRAP, Math.max(...columns.map((c) => c.label.length)));
  const logo = columns.some((c) => c.imageUrl) ? 3 : 0;
  const height = `${String(Math.ceil((longest * 0.55 + logo + 1.5) * 0.77 + 1))}rem`;
  // Many upright headers get a smaller font so words like "Schokoriegel" stay whole.
  const size = columns.length >= 7 ? 'text-xs' : 'text-xs sm:text-sm';
  return (
    <div
      aria-hidden
      className={`hidden bg-muted text-center text-sm font-medium text-foreground ${MATRIX}`}
      style={columnsTemplate(columns.length, slanted)}
    >
      <span />
      {columns.map((column) =>
        slanted ? (
          <span key={column.id} className="relative" style={{ height }}>
            <span
              title={column.label}
              className="absolute bottom-2 left-1/2 flex w-max origin-bottom-left -rotate-50 items-center gap-2 text-left"
            >
              <Thumb item={column} className="h-7 w-12 shrink-0" />
              <span className="max-w-[10rem] text-sm leading-tight font-semibold">
                {column.label}
              </span>
            </span>
          </span>
        ) : (
          <span
            key={column.id}
            className={`flex flex-col items-center justify-end gap-1 px-0.5 py-3 leading-tight [overflow-wrap:anywhere] hyphens-auto ${size}`}
          >
            <Thumb item={column} className="h-10 w-full" />
            {column.label}
          </span>
        ),
      )}
    </div>
  );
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
    <label
      htmlFor={id}
      className="mt-4 flex min-h-14 cursor-pointer items-center gap-3 rounded-xl border-2 px-4 py-3 text-lg has-[[data-state=checked]]:border-primary has-[[data-state=checked]]:bg-accent sm:text-base"
    >
      <Checkbox
        id={id}
        className={BIG_CHECKBOX}
        checked={checked}
        onCheckedChange={(state) => {
          onChange(state === true);
        }}
      />
      <span>{option.label}</span>
    </label>
  );
}

function Table({ columns, children }: { columns: Item[]; children: ReactNode }) {
  // Slanted headers lean to the right: leave room so the last ones are not cut off.
  const room = isSlanted(columns) ? 'sm:pr-24' : '';
  return (
    <div className={`grid gap-4 sm:gap-0 ${TABLE} ${room}`}>
      <Header columns={columns} />
      {children}
    </div>
  );
}

/** One drop-down per row; the answers are listed (numbered) above the table. */
function SelectGrid({ question, value, onChange, describedBy, t }: QuestionProps) {
  const rows = field<Item[]>(question, 'rows');
  const columns = field<Column[]>(question, 'columns');
  const answers = ((value as GridValue | undefined)?.rows ?? {}) as Record<string, string>;
  const number = (index: number) => `${String(index + 1)}  `;
  // A panel legend (e.g. below a floor plan) already lists the numbered answers.
  const listed = question.panel?.legend !== undefined;
  return (
    <div className="grid gap-4">
      {listed ? null : (
        <ol className="grid gap-1 rounded-xl border-2 bg-muted/40 p-4 text-base sm:grid-cols-2">
          {columns.map((column, index) => (
            <li key={column.id}>
              <span className="font-medium">{number(index)}</span>
              {column.label}
            </li>
          ))}
        </ol>
      )}
      <div className={`grid gap-3 sm:gap-0 ${TABLE}`}>
        {rows.map((row) => {
          const id = `${question.code}-${row.id}`;
          return (
            <div
              key={row.id}
              className={`rounded-xl border-2 p-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)] sm:rounded-none sm:border-0 sm:border-t-2 sm:p-0 sm:first:border-t-0 sm:odd:bg-muted/40 ${MATRIX}`}
            >
              <label htmlFor={id} className="block">
                <RowLabel row={row} id={`${id}-label`} />
              </label>
              <select
                id={id}
                value={answers[row.id] ?? ''}
                aria-describedby={describedBy && !answers[row.id] ? describedBy : undefined}
                onChange={(event) => {
                  onChange({ rows: { ...answers, [row.id]: event.target.value } });
                }}
                className="h-12 w-full rounded-lg border-2 bg-background px-3 text-base sm:my-2 sm:mr-4 sm:w-auto"
              >
                <option value="" disabled>
                  {t.selectPlaceholder}
                </option>
                {columns.map((column, index) => (
                  <option key={column.id} value={column.id}>
                    {number(index)}
                    {column.label}
                  </option>
                ))}
              </select>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function GridSingle(props: QuestionProps) {
  const { question, value, onChange, describedBy } = props;
  const rows = field<Item[]>(question, 'rows');
  const columns = field<Column[]>(question, 'columns');
  const current = value as GridValue | undefined;
  const answers = (current?.rows ?? {}) as Record<string, string>;
  const onlyOne = new Set(columns.filter((c) => c.onlyOneRow).map((c) => c.id));
  const slanted = isSlanted(columns);
  const compact = rows.length >= LONG_TABLE;
  if (field<string | undefined>(question, 'display') === 'select') return <SelectGrid {...props} />;

  function pick(rowId: string, columnId: string) {
    const others = onlyOne.has(columnId) ? clearColumnElsewhere(answers, columnId, rowId) : answers;
    onChange({ rows: { ...others, [rowId]: columnId } });
  }

  return (
    <div>
      <Table columns={columns}>
        {rows.map((row) => {
          const labelId = `${question.code}-${row.id}-label`;
          return (
            <div key={row.id} className={rowClass} style={columnsTemplate(columns.length, slanted)}>
              <RowLabel row={row} id={labelId} compact={compact} />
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
                    <label key={column.id} htmlFor={id} className={cellClass(compact)}>
                      <RadioGroupItem
                        id={id}
                        value={column.id}
                        aria-label={column.label}
                        className={BIG_RADIO}
                      />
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
      </Table>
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
  const slanted = isSlanted(columns);
  const compact = rows.length >= LONG_TABLE;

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
    <div>
      <Table columns={columns}>
        {rows.map((row) => {
          const labelId = `${question.code}-${row.id}-label`;
          const hint = missing(row.id);
          return (
            <div
              key={row.id}
              role="group"
              aria-labelledby={labelId}
              aria-describedby={describedBy && !answers[row.id] ? describedBy : undefined}
              className={rowClass}
              style={columnsTemplate(columns.length, slanted)}
            >
              <RowLabel row={row} id={labelId} compact={compact} />
              <div className="grid gap-2 sm:contents">
                {columns.map((column) => {
                  const id = `${question.code}-${row.id}-${column.id}`;
                  return (
                    <label key={column.id} htmlFor={id} className={cellClass(compact)}>
                      <Checkbox
                        id={id}
                        aria-label={column.label}
                        className={BIG_CHECKBOX}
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
              {hint ? (
                <p
                  role="status"
                  className="mt-2 text-sm text-amber-700 sm:col-span-full sm:px-4 sm:pb-3 dark:text-amber-400"
                >
                  {hint}
                </p>
              ) : null}
            </div>
          );
        })}
      </Table>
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
