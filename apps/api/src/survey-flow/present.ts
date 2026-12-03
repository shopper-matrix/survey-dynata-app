import { chosenIds, translateQuestion } from '@survey-dynata/shared';
import { randomFromText } from '../lib/random.js';
import type { FlowQuestion, PanelContent, PresentedQuestion, RespondentState } from './types.js';

// Turns a stored question into what one respondent sees: piping filters the options or rows,
// randomisation shuffles them (the same way on every reload), split cells pick the stimulus.

interface Item {
  id: string;
  exclusive?: boolean;
}

export type PresentResult =
  | { kind: 'question'; question: PresentedQuestion }
  /** Piping left nothing to ask: the question is skipped. */
  | { kind: 'empty' }
  /** The question depends on a test group the respondent has not been assigned to yet. */
  | { kind: 'needs_assignment'; name: string };

/** Shuffles items; exclusive ones ("none of these") stay at the end. */
function shuffle<T extends Item>(items: T[], seed: string): T[] {
  const regular = items.filter((item) => !item.exclusive);
  const exclusive = items.filter((item) => item.exclusive);
  return [...randomFromText(seed).shuffle(regular), ...exclusive];
}

/**
 * Ids picked in the source question. Grids: rows with at least one non-exclusive answer, or,
 * with `columns`, rows ticked in one of those columns.
 */
function pipedIds(
  source: FlowQuestion | undefined,
  state: RespondentState,
  columns?: string[],
): Set<string> {
  if (!source) return new Set();
  const answer = state.answers.get(source.code);
  if (!answer) return new Set();
  const rows = answer.rows as Record<string, string | string[]> | undefined;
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

export function presentQuestion(
  question: FlowQuestion,
  state: RespondentState,
  questionsByCode: Map<string, FlowQuestion>,
): PresentResult {
  const { pipeFrom, randomize, randomizeRows, assignment, ...config } = question.config as {
    pipeFrom?: { question: string; columns?: string[] };
    randomize?: boolean;
    randomizeRows?: boolean;
    assignment?: string;
  } & Record<string, unknown>;
  const seed = `${state.respondentId}:${question.code}`;
  const listKey = question.type.startsWith('grid_') ? 'rows' : 'options';

  if (pipeFrom) {
    const keep = pipedIds(questionsByCode.get(pipeFrom.question), state, pipeFrom.columns);
    const items = (config[listKey] as Item[]).filter(
      (item) => item.exclusive === true || keep.has(item.id),
    );
    if (!items.some((item) => !item.exclusive)) return { kind: 'empty' };
    config[listKey] = items;
  }
  if (randomize === true || randomizeRows === true) {
    config[listKey] = shuffle(config[listKey] as Item[], seed);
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
