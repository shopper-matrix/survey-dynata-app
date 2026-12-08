import type { AnswerValue } from '@survey-dynata/shared';
import { describe, expect, it } from 'vitest';
import { deepFreeze } from './load.js';
import { orderedBlocks, rotateBlocks, walkSurvey } from './next-screen.js';
import {
  BLOCK_ORDER_KEY,
  type FlowBlock,
  type FlowQuestion,
  type FlowSurvey,
  type RespondentState,
} from './types.js';

/**
 * Walks a frozen copy, as the API's survey cache shares one survey between requests: changing
 * it while presenting a question throws.
 */
const walkFrozen = (flow: FlowSurvey, respondent: RespondentState) =>
  walkSurvey(deepFreeze(structuredClone(flow)), respondent);

const options = (...ids: string[]) => ids.map((id) => ({ id, label: id.toUpperCase() }));

function question(code: string, overrides: Partial<FlowQuestion> = {}): FlowQuestion {
  return {
    id: code,
    code,
    type: 'single_choice',
    text: `${code}?`,
    config: { options: options('1', '2') },
    isScreener: false,
    displayLogic: null,
    screenOutRules: [],
    translations: {},
    leadBySplit: null,
    panel: null,
    ...overrides,
  };
}

function block(
  code: string,
  questions: FlowQuestion[],
  overrides: Partial<FlowBlock> = {},
): FlowBlock {
  return { code, rotationGroup: null, displayLogic: null, questions, ...overrides };
}

const survey: FlowSurvey = {
  id: 's',
  language: 'en',
  languages: ['de'],
  assignments: [{ name: 'cell', values: ['A', 'B'], pick: 1, stratifyBy: [] }],
  blocks: [
    block('A', [
      question('Q1', {
        type: 'multi_choice',
        config: {
          options: [...options('x', 'y', 'z'), { id: 'none', label: 'None', exclusive: true }],
          randomize: true,
        },
      }),
      // Piped: only the options picked in Q1.
      question('Q2', {
        config: { options: options('x', 'y', 'z'), pipeFrom: { question: 'Q1' } },
      }),
      question('Q3', { displayLogic: { question: 'Q1', op: 'includes_any', value: ['z'] } }),
    ]),
    block('B', [
      question('Q4', { displayLogic: { assignment: 'cell', op: 'equals', value: 'A' } }),
      question('Q5'),
    ]),
  ],
};

function state(
  answers: Record<string, AnswerValue> = {},
  assignments: Record<string, unknown> = {},
): RespondentState {
  return {
    respondentId: 'r1',
    language: null,
    answers: new Map(Object.entries(answers)),
    assignments: { [BLOCK_ORDER_KEY]: ['A', 'B'], ...assignments },
  };
}

const step = (s: RespondentState) => walkFrozen(survey, s).step;
const code = (s: RespondentState) => {
  const result = step(s);
  return result.kind === 'screen' ? result.question.code : result.kind;
};

describe('walkSurvey', () => {
  it('starts with the first question and reports progress', () => {
    const first = step(state());
    expect(first).toMatchObject({ kind: 'screen', progress: 0, question: { code: 'Q1' } });
  });

  it('pipes only the chosen options and skips a question whose piped list is empty', () => {
    const piped = step(state({ Q1: { optionIds: ['y', 'z'] } }));
    expect(piped.kind === 'screen' && piped.question.config.options).toEqual(options('y', 'z'));
    expect(code(state({ Q1: { optionIds: ['none'] } }))).toBe('needs_assignment');
  });

  it('pipes grid rows from one column only when the source names columns', () => {
    const grid = question('G', {
      type: 'grid_multi',
      config: { rows: options('a', 'b', 'c'), columns: options('know', 'recent') },
    });
    const target = (columns?: string[]) =>
      question('T', {
        type: 'grid_single',
        config: {
          rows: options('a', 'b', 'c'),
          columns: options('1', '2'),
          pipeFrom: columns ? { question: 'G', columns } : { question: 'G' },
        },
      });
    const answers = { G: { rows: { a: ['know'], b: ['know', 'recent'] } } };
    const rows = (columns?: string[]) => {
      const flow = { ...survey, blocks: [block('A', [grid, target(columns)])] };
      const result = walkFrozen(flow, state(answers, { [BLOCK_ORDER_KEY]: ['A'] })).step;
      return result.kind === 'screen' ? result.question.config.rows : result.kind;
    };
    expect(rows(['recent'])).toEqual(options('b'));
    expect(rows()).toEqual(options('a', 'b'));
  });

  it("shows the lead text of the respondent's split, translated when available", () => {
    const lead = question('L', {
      leadBySplit: { assignment: 'cell', texts: { A: 'Situation A', B: 'Situation B' } },
      translations: { en: { labels: { 'lead.B': 'Situation B (EN)' } } },
    });
    const flow = { ...survey, blocks: [block('A', [lead])] };
    const shown = (assignments: Record<string, unknown>, language: string | null = null) => {
      const s = { ...state({}, { [BLOCK_ORDER_KEY]: ['A'], ...assignments }), language };
      const result = walkFrozen(flow, s).step;
      return result.kind === 'screen' ? result.question.lead : result.kind;
    };
    expect(shown({ cell: 'A' })).toBe('Situation A');
    expect(shown({ cell: 'B' }, 'en')).toBe('Situation B (EN)');
    expect(shown({})).toBe('needs_assignment');
  });

  it('shows the groups of the sorting map for naming, skipped without groups', () => {
    const sorting = question('S', {
      type: 'mapping',
      config: { stimuli: options('a', 'b', 'c'), mobile: 'sorting' },
    });
    const naming = question('N', { type: 'group_naming', config: { source: 'S' } });
    const flow = { ...survey, blocks: [block('A', [sorting, naming])] };
    const at = (answers: Record<string, AnswerValue>) =>
      walkFrozen(flow, state(answers, { [BLOCK_ORDER_KEY]: ['A'] })).step;
    const shown = at({ S: { groups: [['a', 'c'], ['b']] } });
    expect(shown.kind === 'screen' && shown.question.config.groups).toEqual([['A', 'C'], ['B']]);
    expect(at({ S: { positions: {} } }).kind).toBe('done');
  });

  it('keeps a panel next to the question, picked by split when it varies', () => {
    const shelf = question('P', {
      panel: {
        text: 'Shelf variants',
        bySplit: { assignment: 'cell', variants: { A: { imageUrl: '/a.webp' }, B: {} } },
      },
    });
    const flow = { ...survey, blocks: [block('A', [shelf])] };
    const panel = (assignments: Record<string, unknown>) => {
      const s = state({}, { [BLOCK_ORDER_KEY]: ['A'], ...assignments });
      const result = walkFrozen(flow, s).step;
      return result.kind === 'screen' ? result.question.panel : result.kind;
    };
    expect(panel({ cell: 'A' })).toEqual({ text: 'Shelf variants', imageUrl: '/a.webp' });
    expect(panel({ cell: 'B' })).toEqual({ text: 'Shelf variants' });
    expect(panel({})).toBe('needs_assignment');
  });

  it('pipes the options not chosen, the split items, and the top rows of a grid', () => {
    const first = question('H7a', { config: { options: options('a', 'b', 'c') } });
    const more = question('H7b', {
      type: 'multi_choice',
      config: {
        options: [...options('a', 'b', 'c'), { id: 'none', label: 'None', exclusive: true }],
        pipeFrom: { question: 'H7a', exclude: true },
      },
    });
    const freq = question('D3', {
      type: 'grid_single',
      config: { rows: options('s1', 's2', 's3', 's4'), columns: options('weekly', 'rarely') },
    });
    const top = (fill: boolean) =>
      question('D4', {
        type: 'grid_multi',
        config: {
          rows: options('s1', 's2', 's3', 's4'),
          columns: options('x', 'y'),
          pipeFrom: { question: 'D3', top: 2, fill },
        },
      });
    const split = question('E4', {
      type: 'grid_multi',
      config: {
        rows: options('p1', 'p2', 'p3'),
        columns: options('x', 'y'),
        pipeFrom: { assignment: 'cell' },
      },
    });
    const shown = (q: FlowQuestion, answers: Record<string, AnswerValue>, extra = {}) => {
      const flow = { ...survey, blocks: [block('A', [q])] };
      const result = walkFrozen(flow, state(answers, { [BLOCK_ORDER_KEY]: ['A'], ...extra })).step;
      if (result.kind !== 'screen') return result.kind;
      const list = (result.question.config.rows ?? result.question.config.options) as {
        id: string;
      }[];
      return list.map((item) => item.id).sort();
    };
    const flowWith = (q: FlowQuestion) => ({ ...survey, blocks: [block('A', [first, freq, q])] });
    expect(
      walkFrozen(
        flowWith(more),
        state({ H7a: { optionId: 'b' }, D3: { rows: {} } }, { [BLOCK_ORDER_KEY]: ['A'] }),
      ).step,
    ).toMatchObject({
      question: { config: { options: [{ id: 'a' }, { id: 'c' }, { id: 'none' }] } },
    });
    const d3 = { D3: { rows: { s1: 'rarely', s2: 'weekly', s3: 'rarely' } } };
    const topOf = (fill: boolean) => {
      const result = walkFrozen(
        flowWith(top(fill)),
        state({ H7a: { optionId: 'a' }, ...d3 }, { [BLOCK_ORDER_KEY]: ['A'] }),
      ).step;
      return result.kind === 'screen'
        ? (result.question.config.rows as { id: string }[]).map((r) => r.id)
        : [];
    };
    expect(topOf(false)).toContain('s2');
    expect(topOf(false)).toHaveLength(2);
    expect(shown(split, {}, { cell: ['p1', 'p3'] })).toEqual(['p1', 'p3']);
    expect(shown(split, {})).toBe('needs_assignment');
  });

  it('shows a mapping only the stimuli of its split, e.g. 16 of 34 bars', () => {
    const mapping = question('E3', {
      type: 'mapping',
      config: {
        stimuli: options('b1', 'b2', 'b3', 'b4'),
        mobile: 'sliders',
        pipeFrom: { assignment: 'cell' },
      },
    });
    const flow = { ...survey, blocks: [block('A', [mapping])] };
    const result = walkFrozen(
      flow,
      state({}, { [BLOCK_ORDER_KEY]: ['A'], cell: ['b2', 'b4'] }),
    ).step;
    expect(result).toMatchObject({
      kind: 'screen',
      question: { config: { stimuli: [{ id: 'b2' }, { id: 'b4' }] } },
    });
  });

  it('tops up a top-N pipe with random other rows', () => {
    const freq = question('D3', {
      type: 'grid_single',
      config: { rows: options('s1', 's2', 's3'), columns: options('weekly', 'rarely') },
    });
    const top = question('D4', {
      type: 'grid_multi',
      config: {
        rows: options('s1', 's2', 's3'),
        columns: options('x', 'y'),
        pipeFrom: { question: 'D3', top: 2, fill: true },
      },
    });
    const flow = { ...survey, blocks: [block('A', [freq, top])] };
    const result = walkFrozen(
      flow,
      state({ D3: { rows: { s3: 'rarely' } } }, { [BLOCK_ORDER_KEY]: ['A'] }),
    ).step;
    const rows =
      result.kind === 'screen'
        ? (result.question.config.rows as { id: string }[]).map((r) => r.id)
        : [];
    expect(rows).toHaveLength(2);
    expect(rows).toContain('s3');
  });

  it('fills {{top:…}} with the row answered with the earliest column', () => {
    const freq = question('A7', {
      type: 'grid_single',
      config: {
        rows: [
          { id: '1', label: 'Schokoriegel' },
          { id: '5', label: 'Proteinriegel' },
        ],
        columns: options('weekly', 'monthly'),
      },
    });
    const usual = question('B10', { text: 'Ihr üblicher {{top:A7|Riegel}} fehlt.' });
    const flow = { ...survey, blocks: [block('A', [freq, usual])] };
    const text = (answers: Record<string, AnswerValue>) => {
      const result = walkFrozen(flow, state(answers, { [BLOCK_ORDER_KEY]: ['A'] })).step;
      return result.kind === 'screen' ? result.question.text : result.kind;
    };
    expect(text({ A7: { rows: { '1': 'monthly', '5': 'weekly' } } })).toBe(
      'Ihr üblicher Proteinriegel fehlt.',
    );
    expect(text({ A7: { rows: {} } })).toBe('Ihr üblicher Riegel fehlt.');
  });

  it('shows a different pair on every pair-rating question of a group', () => {
    const stimuli = options('a', 'b', 'c', 'd', 'e');
    const pairQuestions = Array.from({ length: 10 }, (_, index) =>
      question(`P${String(index)}`, {
        type: 'pair_rating',
        config: { stimuli, group: 'sim', index, min: 1, max: 20, lowLabel: 'x', highLabel: 'y' },
      }),
    );
    const flow = { ...survey, blocks: [block('A', pairQuestions)] };
    const shown = new Set<string>();
    const answers: Record<string, AnswerValue> = {};
    for (const q of pairQuestions) {
      const result = walkFrozen(flow, state(answers, { [BLOCK_ORDER_KEY]: ['A'] })).step;
      expect(result.kind === 'screen' && result.question.code).toBe(q.code);
      const pair =
        result.kind === 'screen' ? (result.question.config.pair as { id: string }[]) : [];
      shown.add(
        pair
          .map((item) => item.id)
          .sort()
          .join('+'),
      );
      answers[q.code] = { pair: pair.map((item) => item.id), value: 10 };
    }
    // 5 pictures have exactly 10 pairs: every one shown once.
    expect(shown.size).toBe(10);
  });

  it('shows the pairs of a balanced split when the pair rating names one', () => {
    const stimuli = options('a', 'b', 'c', 'd');
    const pairQuestions = [0, 1].map((index) =>
      question(`P${String(index)}`, {
        type: 'pair_rating',
        config: {
          stimuli,
          group: 'sim',
          index,
          assignment: 'pairs',
          min: 0,
          max: 20,
          lowLabel: 'x',
          highLabel: 'y',
        },
      }),
    );
    const flow = { ...survey, blocks: [block('A', pairQuestions)] };
    expect(walkFrozen(flow, state({}, { [BLOCK_ORDER_KEY]: ['A'] })).step).toEqual({
      kind: 'needs_assignment',
      name: 'pairs',
    });
    const shown: string[] = [];
    const answers: Record<string, AnswerValue> = {};
    for (const q of pairQuestions) {
      const result = walkFrozen(
        flow,
        state(answers, { [BLOCK_ORDER_KEY]: ['A'], pairs: ['a+c', 'b+d'] }),
      ).step;
      const pair =
        result.kind === 'screen' ? (result.question.config.pair as { id: string }[]) : [];
      shown.push(
        pair
          .map((item) => item.id)
          .sort()
          .join('+'),
      );
      answers[q.code] = { pair: pair.map((item) => item.id), value: 0 };
    }
    expect(shown.sort()).toEqual(['a+c', 'b+d']);
  });

  it('keeps grouped items together when shuffling', () => {
    const grouped = [
      { id: 'a', label: 'A' },
      { id: 'm', label: 'M', group: 'healthy' },
      { id: 'h', label: 'H', group: 'healthy' },
      { id: 'f', label: 'F', group: 'healthy' },
      { id: 'p', label: 'P' },
    ];
    for (const keepGroupOrder of [false, true]) {
      for (const respondent of ['r1', 'r2', 'r3', 'r4', 'r5']) {
        const q = question('Q', {
          type: 'multi_choice',
          config: { options: grouped, randomize: true, keepGroupOrder },
        });
        const flow = { ...survey, blocks: [block('A', [q])] };
        const s = { ...state({}, { [BLOCK_ORDER_KEY]: ['A'] }), respondentId: respondent };
        const result = walkFrozen(flow, s).step;
        const ids =
          result.kind === 'screen'
            ? (result.question.config.options as { id: string }[]).map((o) => o.id)
            : [];
        const at = ids.map((id) => ['m', 'h', 'f'].includes(id));
        // The three healthy items are next to each other.
        expect(at.join('')).toMatch(/^(false)*(true){3}(false)*$/);
        if (keepGroupOrder) {
          expect(ids[0]).toBe('a');
          expect(ids[4]).toBe('p');
        }
      }
    }
  });

  it('pipes from one row of a grid, e.g. every area except the one chosen for protein', () => {
    const first = question('F5', {
      type: 'grid_single',
      config: { rows: options('choco', 'protein'), columns: options('a1', 'a2', 'a3') },
    });
    const second = question('F6a', {
      config: {
        options: options('a1', 'a2', 'a3'),
        pipeFrom: { question: 'F5', row: 'protein', exclude: true },
      },
    });
    const flow = { ...survey, blocks: [block('A', [first, second])] };
    const answers = { F5: { rows: { choco: 'a1', protein: 'a2' } } };
    const result = walkFrozen(flow, state(answers, { [BLOCK_ORDER_KEY]: ['A'] })).step;
    expect(result.kind === 'screen' && result.question.config.options).toEqual(options('a1', 'a3'));
  });

  it('prefers rows with a tie priority when picking the top row', () => {
    const freq = question('A7', {
      type: 'grid_single',
      config: {
        rows: [
          { id: '1', label: 'Schokoriegel' },
          { id: '7', label: 'Bites', tiePriority: 1 },
        ],
        columns: options('weekly', 'monthly'),
      },
    });
    const usual = question('B10', { text: '{{top:A7}}' });
    const flow = { ...survey, blocks: [block('A', [freq, usual])] };
    for (const respondent of ['r1', 'r2', 'r3', 'r4']) {
      const s = {
        ...state({ A7: { rows: { '1': 'weekly', '7': 'weekly' } } }, { [BLOCK_ORDER_KEY]: ['A'] }),
        respondentId: respondent,
      };
      const result = walkFrozen(flow, s).step;
      expect(result.kind === 'screen' && result.question.text).toBe('Bites');
    }
  });

  it('applies display logic on earlier answers', () => {
    expect(code(state({ Q1: { optionIds: ['z'] }, Q2: { optionId: 'z' } }))).toBe('Q3');
    expect(code(state({ Q1: { optionIds: ['x'] }, Q2: { optionId: 'x' } }))).toBe(
      'needs_assignment',
    );
  });

  it('asks for a test group only when the next question depends on it', () => {
    const answered = { Q1: { optionIds: ['x'] }, Q2: { optionId: 'x' } };
    expect(step(state(answered))).toEqual({ kind: 'needs_assignment', name: 'cell' });
    expect(code(state(answered, { cell: 'A' }))).toBe('Q4');
    expect(code(state(answered, { cell: 'B' }))).toBe('Q5');
  });

  it('is done when nothing is left, and lists answered visible questions', () => {
    const walk = walkFrozen(
      survey,
      state(
        { Q1: { optionIds: ['x'] }, Q2: { optionId: 'x' }, Q5: { optionId: '1' } },
        { cell: 'B' },
      ),
    );
    expect(walk.step).toEqual({ kind: 'done' });
    expect([...walk.answeredVisible]).toEqual(['Q1', 'Q2', 'Q5']);
  });

  it('randomises options the same way on every reload, exclusive options last', () => {
    const order = () => {
      const result = step(state());
      return result.kind === 'screen'
        ? (result.question.config.options as { id: string }[]).map((o) => o.id)
        : [];
    };
    expect(order()).toEqual(order());
    expect(order().at(-1)).toBe('none');
    expect(order().slice(0, 3).sort()).toEqual(['x', 'y', 'z']);
  });

  it('never sends internal fields such as pipeFrom or randomize', () => {
    const result = step(state({ Q1: { optionIds: ['x'] } }));
    expect(result.kind === 'screen' && Object.keys(result.question.config)).toEqual(['options']);
  });
});

describe('block order', () => {
  const blocks = [
    block('A', []),
    block('D', [], { rotationGroup: 'DE' }),
    block('E', [], { rotationGroup: 'DE' }),
    block('F', []),
  ];

  it('shuffles only blocks of a rotation group, within their positions', () => {
    expect(rotateBlocks(blocks, (items) => [...items].reverse())).toEqual(['A', 'E', 'D', 'F']);
  });

  it('follows the stored order and keeps unknown blocks in place', () => {
    const s = state({}, { [BLOCK_ORDER_KEY]: ['A', 'E', 'D'] });
    const ordered = orderedBlocks(
      { id: 's', language: 'en', languages: ['en'], assignments: [], blocks },
      s,
    );
    expect(ordered.map((b) => b.code)).toEqual(['A', 'E', 'D', 'F']);
  });
});
