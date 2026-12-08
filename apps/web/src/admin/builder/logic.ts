import type { Condition, SurveyDefinitionInput } from '@survey-dynata/shared';

// Plain-language summaries of the survey's logic for the builder: conditions as sentences and,
// per question, which questions, blocks and quotas depend on it.

type Definition = Pick<SurveyDefinitionInput, 'blocks' | 'quotas'>;
type Question = Definition['blocks'][number]['questions'][number];

interface Labeled {
  id: string;
  label?: string;
}

/** Option, row or column labels by id, per question code (for "A7a contains Proteinriegel"). */
export function labelIndex(definition: Definition): Map<string, Map<string, string>> {
  const index = new Map<string, Map<string, string>>();
  for (const question of definition.blocks.flatMap((block) => block.questions)) {
    const config = question.config as Record<string, unknown>;
    const labels = new Map<string, string>();
    for (const key of ['options', 'rows', 'columns', 'items', 'stimuli']) {
      const list = config[key];
      if (!Array.isArray(list)) continue;
      for (const item of list as Labeled[]) {
        if (item.label !== undefined && !labels.has(item.id)) labels.set(item.id, item.label);
      }
    }
    index.set(question.code, labels);
    for (const key of ['rows', 'columns'] as const) {
      const list = config[key];
      if (Array.isArray(list)) {
        index.set(
          `${question.code}#${key}`,
          new Map((list as Labeled[]).map((item) => [item.id, item.label ?? item.id])),
        );
      }
    }
  }
  return index;
}

const quote = (text: string) => `„${text.length > 40 ? `${text.slice(0, 39)}…` : text}“`;

/** One condition as a sentence, e.g. `A9 is „bestimmt“ or „wahrscheinlich“`. */
export function describeCondition(
  input: unknown,
  labels: Map<string, Map<string, string>>,
): string {
  // Stored conditions were validated on save; the definition type only knows them as unknown.
  const condition = input as Condition;
  if ('all' in condition) {
    return condition.all.map((part) => describeCondition(part, labels)).join(' and ');
  }
  if ('any' in condition) {
    return condition.any.map((part) => `(${describeCondition(part, labels)})`).join(' or ');
  }
  if ('not' in condition) return `not (${describeCondition(condition.not, labels)})`;
  if ('assignment' in condition) {
    const values = Array.isArray(condition.value) ? condition.value : [condition.value];
    return `split ${condition.assignment} is ${values.join(' or ')}`;
  }
  const inRow = condition.row !== undefined;
  const names = labels.get(inRow ? `${condition.question}#columns` : condition.question);
  const name = (value: string | number) => quote(names?.get(String(value)) ?? String(value));
  const list = (values: (string | number)[]) => values.map(name).join(' or ');
  const rowName = inRow
    ? quote(
        labels.get(`${condition.question}#rows`)?.get(condition.row ?? '') ?? condition.row ?? '',
      )
    : '';
  const q = inRow ? `${condition.question} ${rowName}` : condition.question;
  switch (condition.op) {
    case 'equals':
      return `${q} is ${name(condition.value)}`;
    case 'not_equals':
      return `${q} is not ${name(condition.value)}`;
    case 'in':
      return `${q} is ${list(condition.value)}`;
    case 'not_in':
      return `${q} is not ${list(condition.value)}`;
    case 'lt':
      return `${q} < ${String(condition.value)}`;
    case 'gt':
      return `${q} > ${String(condition.value)}`;
    case 'between':
      return `${q} between ${String(condition.value.min)} and ${String(condition.value.max)}`;
    case 'includes_any':
      return `${q} includes ${list(condition.value)}`;
    case 'includes_none':
      return `${q} includes none of ${list(condition.value)}`;
  }
}

function questionsIn(input: unknown): string[] {
  const condition = input as Condition | undefined;
  if (!condition) return [];
  if ('all' in condition) return condition.all.flatMap(questionsIn);
  if ('any' in condition) return condition.any.flatMap(questionsIn);
  if ('not' in condition) return questionsIn(condition.not);
  return 'question' in condition ? [condition.question] : [];
}

const pipeSource = (question: Question) =>
  (question.config as { pipeFrom?: { question?: string } } | undefined)?.pipeFrom?.question;

/** For each question code: what uses its answer (shown questions, blocks, piping, quotas). */
export function dependents(definition: Definition): Map<string, string[]> {
  const result = new Map<string, Set<string>>();
  const add = (source: string, target: string) => {
    if (!result.has(source)) result.set(source, new Set());
    result.get(source)?.add(target);
  };
  for (const block of definition.blocks) {
    for (const source of questionsIn(block.displayLogic)) add(source, `block ${block.code}`);
    for (const question of block.questions) {
      for (const source of questionsIn(question.displayLogic)) add(source, question.code);
      const piped = pipeSource(question);
      if (piped) add(piped, `${question.code} (piping)`);
    }
  }
  for (const quota of definition.quotas ?? []) {
    for (const source of questionsIn(quota.conditions)) add(source, `quota „${quota.name}“`);
  }
  return new Map([...result].map(([source, targets]) => [source, [...targets]]));
}
