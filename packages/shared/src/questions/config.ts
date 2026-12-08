import { z } from 'zod';
import type { QuestionType } from '../generated/prisma/enums.js';

// Shape of Question.config per question type. Shared by the API (validation on save), the
// builder UI and the respondent UI, so every type is defined exactly once.

const id = z.string().min(1);
const text = z.string().min(1);

export const optionSchema = z.object({
  id,
  label: text,
  /** Smaller explanatory text under the label (e.g. what a bar type is). */
  description: z.string().min(1).optional(),
  /** Picture next to the label: a packshot, a logo (served from /media/…). */
  imageUrl: z.string().min(1).optional(),
  /**
   * Neighbouring items with the same group stay together when the list is randomised (they
   * move as one unit and are shuffled inside it).
   */
  group: z.string().min(1).optional(),
  /** Grid rows: wins ties when picking the top row (e.g. prefer small bar types in B10). */
  tiePriority: z.int().optional(),
  /** Selecting it clears and blocks all other options ("None of these"). */
  exclusive: z.boolean().optional(),
});

/** A product, pack or picture shown to the respondent. */
export const stimulusSchema = z.object({
  id,
  label: text,
  imageUrl: z.string().min(1).optional(),
});

const uniqueIds = (items: { id: string }[]) =>
  new Set(items.map((item) => item.id)).size === items.length;
const options = z.array(optionSchema).min(2).refine(uniqueIds, 'Option ids must be unique');
const stimuli = z.array(stimulusSchema).min(1).refine(uniqueIds, 'Stimulus ids must be unique');

/**
 * Piping: show only the options (or grid rows) whose ids the respondent chose in an earlier
 * question (for a grid source: rows with at least one non-exclusive answer). Exclusive options
 * ("none of these") are always shown.
 */
export const pipeSchema = z
  .object({
    /** Source question: its chosen options, or a grid's answered rows. */
    question: z.string().min(1).optional(),
    /** Or a split: keep the items whose ids are the respondent's values (e.g. 6 of 18 bars). */
    assignment: z.string().min(1).optional(),
    /** Grid source only: keep the rows ticked in one of these columns (default: any column). */
    columns: z.array(id).min(1).optional(),
    /** Grid source only: use the answer in this row (its column ids) as the chosen ids. */
    row: id.optional(),
    /** Keep the items NOT chosen in the source (e.g. "where else?" without the first answer). */
    exclude: z.boolean().optional(),
    /**
     * Grid source only: keep the `top` rows ranked by their column (first column = highest,
     * e.g. most frequent), ties in random order; `fill` tops up with random other items.
     */
    top: z.int().min(1).optional(),
    fill: z.boolean().optional(),
  })
  .refine(
    (pipe) => (pipe.question === undefined) !== (pipe.assignment === undefined),
    'Pipe from either a question or an assignment',
  );

/** A grid column; `onlyOneRow` and `implies` shape multi-answer grids (e.g. a brand funnel). */
export const gridColumnSchema = optionSchema.extend({
  /** At most one row may have this column, e.g. "buy most often". */
  onlyOneRow: z.boolean().optional(),
  /** Column ids this one presupposes; the respondent sees a hint if they are missing. */
  implies: z.array(id).optional(),
});

// At least one option: piping can leave a single one on screen. Authoring requires two
// (checked in survey-definition.ts).
const choice = z.object({
  options: z.array(optionSchema).min(1).refine(uniqueIds, 'Option ids must be unique'),
  randomize: z.boolean().default(false),
  /** With groups: shuffle only inside each group, keep the groups in their order. */
  keepGroupOrder: z.boolean().optional(),
  pipeFrom: pipeSchema.optional(),
  /**
   * `cards`: large selectable pictures (each option's imageUrl) with label and description
   * under each, two per row, e.g. shelf variants to compare. Default: a list of answer rows.
   */
  display: z.enum(['list', 'cards']).optional(),
});

const grid = z.object({
  rows: z.array(optionSchema).min(1).refine(uniqueIds, 'Row ids must be unique'),
  columns: z.array(gridColumnSchema).min(2).refine(uniqueIds, 'Column ids must be unique'),
  randomizeRows: z.boolean().default(false),
  keepGroupOrder: z.boolean().optional(),
  pipeFrom: pipeSchema.optional(),
  /** Rows may stay empty; at least one row must be answered (unless `noneOption` is picked). */
  optionalRows: z.boolean().default(false),
  /**
   * An extra choice below the grid that replaces all rows, e.g. "I decide spontaneously" in a
   * ranking. Only with optionalRows.
   */
  noneOption: z.object({ label: text }).optional(),
  /** `select`: single-answer grids show one drop-down per row, answers listed above. */
  display: z.enum(['table', 'select']).default('table'),
});

const scaleEnds = { lowLabel: text, highLabel: text };

const range = z
  .object({ min: z.number(), max: z.number() })
  .refine(({ min, max }) => min < max, 'min must be below max');

export const questionConfigSchemas = {
  info: z.object({ body: text, imageUrl: z.string().min(1).optional() }),

  single_choice: choice,

  multi_choice: choice.extend({
    minSelected: z.int().min(1).default(1),
    maxSelected: z.int().min(1).optional(),
  }),

  grid_single: grid,

  grid_multi: grid,

  open_text: z.object({
    minLength: z.int().min(0).default(1),
    maxLength: z.int().min(1).max(5000),
    /** Respondents may skip once this many real respondents gave a non-empty answer. */
    skippableAfter: z.int().min(1).optional(),
  }),

  number: range.and(z.object({ integer: z.boolean().default(true), unit: z.string().optional() })),

  rating: range.and(z.object(scaleEnds)),

  /** One slider per item (e.g. per product); without items a single slider. */
  slider: range.and(
    z.object({
      ...scaleEnds,
      step: z.number().positive().default(1),
      items: stimuli.optional(),
      allowNotApplicable: z.boolean().default(false),
    }),
  ),

  semantic_differential: z.object({
    pairs: z
      .array(z.object({ id, left: text, right: text }))
      .min(1)
      .refine(uniqueIds, 'Pair ids must be unique'),
    points: z.int().min(3).max(11),
    stimulus: stimulusSchema.optional(),
  }),

  /** Best-worst scaling: `sets` is the experimental design, a list of item-id groups. */
  maxdiff: z
    .object({
      items: options,
      itemsPerSet: z.int().min(3),
      sets: z.array(z.array(id)).min(1),
    })
    .superRefine(({ items, itemsPerSet, sets }, ctx) => {
      const known = new Set(items.map((item) => item.id));
      sets.forEach((set, index) => {
        if (set.length !== itemsPerSet || new Set(set).size !== set.length) {
          ctx.addIssue({
            code: 'custom',
            message: `Set ${String(index + 1)} must have ${String(itemsPerSet)} distinct items`,
          });
        }
        if (set.some((itemId) => !known.has(itemId))) {
          ctx.addIssue({
            code: 'custom',
            message: `Set ${String(index + 1)} references an unknown item`,
          });
        }
      });
    }),

  constant_sum: z.object({ options, total: z.int().min(1) }),

  /**
   * Place stimuli on a canvas. With axes it is an anchored map; without, free projective
   * mapping. On phones the `mobile` variant is used instead of drag-and-drop.
   */
  mapping: z.object({
    stimuli: stimuli.refine((list) => list.length >= 2, 'At least two stimuli'),
    xAxis: z.object({ left: text, right: text }).optional(),
    yAxis: z.object({ bottom: text, top: text }).optional(),
    mobile: z.enum(['sorting', 'sliders']),
    groups: z.object({ min: z.int().min(2), max: z.int().min(2) }).optional(),
    /** Show only some stimuli, e.g. 16 of 34 bars per respondent from a balanced split. */
    pipeFrom: pipeSchema.optional(),
  }),

  /** Click a zone on an image, once per target (e.g. "where do you look for X?"). */
  click_map: z.object({
    imageUrl: z.string().min(1),
    imageAlt: text,
    /** Zone rectangles in percent of the image size. */
    zones: z
      .array(
        z.object({
          id,
          label: text,
          x: z.number().min(0).max(100),
          y: z.number().min(0).max(100),
          width: z.number().positive().max(100),
          height: z.number().positive().max(100),
        }),
      )
      .min(1)
      .refine(uniqueIds, 'Zone ids must be unique'),
    targets: z.array(optionSchema).min(1).refine(uniqueIds, 'Target ids must be unique'),
  }),

  paired_comparison: z
    .object({
      items: stimuli,
      pairs: z.array(z.tuple([id, id])).min(1),
      /** Asked for every pair; the answer is one of the two items. */
      questions: z.array(optionSchema).min(1),
      randomizeSides: z.boolean().default(true),
    })
    .refine(({ items, pairs }) => {
      const known = new Set(items.map((item) => item.id));
      return pairs.every(([a, b]) => a !== b && known.has(a) && known.has(b));
    }, 'Pairs must reference two different known items'),

  /**
   * Show one stimulus for `exposureMs`, then ask a single-choice question and record the
   * response time. Several stimuli = split cells: `assignment` names the test group whose
   * value is the stimulus id to show (without it, the first stimulus is shown).
   */
  timed_exposure: z.object({
    stimuli,
    exposureMs: z.int().min(500).max(30_000),
    options,
    assignment: z.string().min(1).optional(),
  }),

  /**
   * Shows the groups the respondent formed in an earlier sorting map (`source`, a mapping
   * without axes) and asks for a name per group. `maxGroups` sizes the export (one column per
   * group); names may stay empty.
   */
  /**
   * Two pictures side by side rated on a scale (e.g. 1 = very different … 20 = very similar).
   * Every respondent gets their own random order of all distinct pairs of `stimuli` per
   * `group`; question number `index` shows the pair at that position, so several questions of
   * one group never repeat a pair. The response time is recorded with the answer.
   */
  pair_rating: z
    .object({
      stimuli: stimuli.refine((list) => list.length >= 2, 'At least two stimuli'),
      group: z.string().min(1),
      index: z.int().min(0),
      /**
       * Pairs from a balanced split (each value "a+b", two stimulus ids) instead of a random
       * draw from all pairs, so every pair is rated about equally often. `index` picks one of
       * the respondent's pairs.
       */
      assignment: z.string().min(1).optional(),
      min: z.int().default(1),
      max: z.int().default(20),
      lowLabel: text,
      highLabel: text,
    })
    .refine(
      ({ stimuli: list, index }) => index < (list.length * (list.length - 1)) / 2,
      'index must be below the number of pairs',
    )
    .refine(({ min, max }) => min < max, 'min must be below max'),

  group_naming: z.object({
    source: z.string().min(1),
    maxGroups: z.int().min(1).max(20).default(6),
    maxLength: z.int().min(1).max(500).default(80),
  }),
} satisfies Record<QuestionType, z.ZodType>;

export type QuestionConfig<T extends QuestionType> = z.infer<(typeof questionConfigSchemas)[T]>;
/** What may be written before defaults are applied. */
export type QuestionConfigInput<T extends QuestionType> = z.input<
  (typeof questionConfigSchemas)[T]
>;

/** Validates a stored or submitted config against its question type. */
export function parseQuestionConfig<T extends QuestionType>(
  type: T,
  config: unknown,
): QuestionConfig<T> {
  return questionConfigSchemas[type].parse(config) as QuestionConfig<T>;
}
