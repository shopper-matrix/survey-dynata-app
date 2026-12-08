import { chosenIds, translateQuestion } from '@survey-dynata/shared';
import { randomFromText } from '../lib/random.js';
import type { FlowQuestion, PanelContent, PresentedQuestion, RespondentState } from './types.js';

// Turns a stored question into what one respondent sees: piping filters the options or rows,
// randomisation shuffles them (the same way on every reload), split cells pick the stimulus.

interface Item {
  id: string;
  exclusive?: boolean;
  group?: string;
}

export type PresentResult =
  | { kind: 'question'; question: PresentedQuestion }
  /** Piping left nothing to ask: the question is skipped. */
  | { kind: 'empty' }
  /** The question depends on a test group the respondent has not been assigned to yet. */
  | { kind: 'needs_assignment'; name: string };

/**
 * Shuffles items; exclusive ones ("none of these") stay at the end. Neighbouring items of the
 * same `group` move as one unit and are shuffled inside it; `keepGroupOrder` shuffles only
 * inside the units.
 */
function shuffle<T extends Item>(items: T[], seed: string, keepGroupOrder = false): T[] {
  const random = randomFromText(seed);
  const regular = items.filter((item) => !item.exclusive);
  const exclusive = items.filter((item) => item.exclusive);
  if (!regular.some((item) => item.group !== undefined)) {
    return [...random.shuffle(regular), ...exclusive];
  }
  const units: T[][] = [];
  for (const item of regular) {
    const last = units[units.length - 1];
    if (item.group !== undefined && last?.[0]?.group === item.group) last.push(item);
    else units.push([item]);
  }
  const shuffled = units.map((unit) => random.shuffle(unit));
  return [...(keepGroupOrder ? shuffled : random.shuffle(shuffled)).flat(), ...exclusive];
}

/**
 * Ids picked in the source question. Grids: rows with at least one non-exclusive answer, or,
 * with `columns`, rows ticked in one of those columns.
 */
function pipedIds(
  source: FlowQuestion | undefined,
  state: RespondentState,
  columns?: string[],
  row?: string,
): Set<string> {
  if (!source) return new Set();
  const answer = state.answers.get(source.code);
  if (!answer) return new Set();
  const rows = answer.rows as Record<string, string | string[]> | undefined;
  if (rows && row !== undefined) {
    const value = rows[row];
    return new Set(value === undefined ? [] : Array.isArray(value) ? value : [value]);
  }
  if (rows) {
    const exclusive = new Set(
      ((source.config.columns as Item[] | undefined) ?? [])
        .filter((column) => column.exclusive)
        .map((column) => column.id),
    );
    return new Set(
      Object.entries(rows)
        .filter(([, value]) =>
          (Array.isArray(value) ? value : [value]).some((v) =>
            columns ? columns.includes(v) : !exclusive.has(v),
          ),
        )
        .map(([rowId]) => rowId),
    );
  }
  return new Set(chosenIds(answer));
}

interface Pipe {
  row?: string;
  question?: string;
  assignment?: string;
  columns?: string[];
  exclude?: boolean;
  top?: number;
  fill?: boolean;
}

/** The `count` grid rows answered with the earliest columns (ties shuffled by `seed`). */
function topRows(
  source: FlowQuestion | undefined,
  state: RespondentState,
  count: number,
  seed: string,
): Set<string> {
  const rows = (source ? state.answers.get(source.code)?.rows : undefined) as
    Record<string, string | string[]> | undefined;
  if (!source || !rows) return new Set();
  const columns = (source.config.columns as Item[] | undefined) ?? [];
  const rowPriority = new Map(
    ((source.config.rows as (Item & { tiePriority?: number })[] | undefined) ?? []).map((r) => [
      r.id,
      r.tiePriority ?? 0,
    ]),
  );
  const priority = (rowId: string) => rowPriority.get(rowId) ?? 0;
  const rank = (value: string | string[]) => {
    const first = Array.isArray(value) ? value[0] : value;
    const column = columns.findIndex((c) => c.id === first);
    return column === -1 || columns[column]?.exclusive ? Infinity : column;
  };
  const ranked = randomFromText(`${seed}:top`)
    .shuffle(Object.entries(rows))
    .filter(([, value]) => rank(value) !== Infinity)
    .sort(([idA, a], [idB, b]) => rank(a) - rank(b) || priority(idB) - priority(idA));
  return new Set(ranked.slice(0, count).map(([rowId]) => rowId));
}

/** Ids the pipe keeps; undefined when it needs a split value first. */
function pipeIds(
  pipe: Pipe,
  items: Item[],
  state: RespondentState,
  questionsByCode: Map<string, FlowQuestion>,
  seed: string,
): Set<string> | { needs: string } {
  if (pipe.assignment !== undefined) {
    const value = state.assignments[pipe.assignment];
    if (value === undefined) return { needs: pipe.assignment };
    return new Set((Array.isArray(value) ? value : [value]).map(String));
  }
  const source = questionsByCode.get(pipe.question ?? '');
  if (pipe.top === undefined) return pipedIds(source, state, pipe.columns, pipe.row);
  const keep = topRows(source, state, pipe.top, seed);
  if (pipe.fill === true && keep.size < pipe.top) {
    const others = items.filter((item) => !item.exclusive && !keep.has(item.id));
    for (const item of randomFromText(`${seed}:fill`).shuffle(others)) {
      if (keep.size >= pipe.top) break;
      keep.add(item.id);
    }
  }
  return keep;
}

/**
 * Fills `{{top:A7}}` (or `{{top:A7|fallback}}`) with the label of the grid row answered with
 * the earliest column in A7, e.g. the bar type bought most often (ties: random, stable).
 */
function fillPlaceholders(
  text: string,
  state: RespondentState,
  questionsByCode: Map<string, FlowQuestion>,
  seed: string,
): string {
  return text.replace(
    /\{\{top:([^}|]+)(?:\|([^}]*))?\}\}/g,
    (_, code: string, fallback?: string) => {
      const source = questionsByCode.get(code);
      const [rowId] = topRows(source, state, 1, `${seed}:${code}`);
      const rows = (source?.config.rows as (Item & { label?: string })[] | undefined) ?? [];
      const label = rows.find((row) => row.id === rowId)?.label;
      return label ?? fallback ?? '';
    },
  );
}

export function presentQuestion(
  question: FlowQuestion,
  state: RespondentState,
  questionsByCode: Map<string, FlowQuestion>,
): PresentResult {
  const { pipeFrom, randomize, randomizeRows, assignment, ...config } = question.config as {
    pipeFrom?: Pipe;
    randomize?: boolean;
    randomizeRows?: boolean;
    assignment?: string;
  } & Record<string, unknown>;
  const seed = `${state.respondentId}:${question.code}`;
  const listKey = question.type.startsWith('grid_')
    ? 'rows'
    : question.type === 'mapping'
      ? 'stimuli'
      : 'options';

  if (pipeFrom) {
    const all = config[listKey] as Item[];
    const keep = pipeIds(pipeFrom, all, state, questionsByCode, seed);
    if (!(keep instanceof Set)) return { kind: 'needs_assignment', name: keep.needs };
    const items = all.filter(
      (item) => item.exclusive === true || keep.has(item.id) !== (pipeFrom.exclude === true),
    );
    if (!items.some((item) => !item.exclusive)) return { kind: 'empty' };
    config[listKey] = items;
  }
  if (randomize === true || randomizeRows === true) {
    config[listKey] = shuffle(config[listKey] as Item[], seed, config.keepGroupOrder === true);
  }

  if (question.type === 'pair_rating') {
    const stimuli = config.stimuli as Item[];
    let pairs: Item[][];
    if (assignment) {
      // The respondent's pairs from a balanced split ("a+b" ids): every pair is rated about
      // equally often.
      const value = state.assignments[assignment];
      if (value === undefined) return { kind: 'needs_assignment', name: assignment };
      const byId = new Map(stimuli.map((stimulus) => [stimulus.id, stimulus]));
      pairs = (Array.isArray(value) ? value : [value]).map((pair) =>
        String(pair)
          .split('+')
          .flatMap((id) => byId.get(id) ?? []),
      );
    } else {
      pairs = stimuli.flatMap((a, i) => stimuli.slice(i + 1).map((b) => [a, b]));
    }
    // One random order of the pairs per respondent and group: questions never repeat a pair.
    const random = randomFromText(`${state.respondentId}:pairs:${String(config.group)}`);
    const [a, b] = random.shuffle(pairs)[config.index as number] ?? [];
    if (!a || !b) return { kind: 'empty' };
    // Which picture is left is random too.
    config.pair = randomFromText(seed).next() < 0.5 ? [a, b] : [b, a];
  }

  if (question.type === 'group_naming') {
    const sourceCode = config.source as string;
    const source = questionsByCode.get(sourceCode);
    const groups = (state.answers.get(sourceCode)?.groups ?? []) as string[][];
    const labels = new Map(
      ((source?.config.stimuli as (Item & { label: string })[] | undefined) ?? []).map((s) => [
        s.id,
        s.label,
      ]),
    );
    if (groups.length === 0) return { kind: 'empty' };
    config.groups = groups.map((group) => group.map((id) => labels.get(id) ?? id));
  }

  if (question.type === 'timed_exposure') {
    const stimuli = config.stimuli as Item[];
    let shown = stimuli[0];
    if (assignment) {
      const value = state.assignments[assignment];
      if (value === undefined) return { kind: 'needs_assignment', name: assignment };
      shown = stimuli.find((stimulus) => stimulus.id === value) ?? shown;
    }
    config.stimuli = shown ? [shown] : [];
  }

  let lead: string | undefined;
  if (question.leadBySplit) {
    const value = state.assignments[question.leadBySplit.assignment];
    if (value === undefined) {
      return { kind: 'needs_assignment', name: question.leadBySplit.assignment };
    }
    const key = Array.isArray(value) ? String(value[0]) : typeof value === 'string' ? value : '';
    const own = state.language
      ? question.translations[state.language]?.labels[`lead.${key}`]
      : undefined;
    lead = own ?? question.leadBySplit.texts[key];
  }

  let panel: PanelContent | undefined;
  if (question.panel) {
    const { bySplit, ...fixed } = question.panel;
    panel = fixed;
    if (bySplit) {
      const value = state.assignments[bySplit.assignment];
      if (value === undefined) return { kind: 'needs_assignment', name: bySplit.assignment };
      panel = { ...fixed, ...bySplit.variants[typeof value === 'string' ? value : ''] };
    }
  }

  const translated = translateQuestion(
    question.text,
    config,
    question.translations,
    state.language,
  );
  translated.text = fillPlaceholders(translated.text, state, questionsByCode, seed);
  if (lead) lead = fillPlaceholders(lead, state, questionsByCode, seed);
  return {
    kind: 'question',
    question: {
      code: question.code,
      type: question.type,
      ...(lead ? { lead } : {}),
      ...(panel ? { panel } : {}),
      ...translated,
    },
  };
}
