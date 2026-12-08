import { describe, expect, it } from 'vitest';
import { dependents, describeCondition, labelIndex } from './logic';

const question = (code: string, extra: Record<string, unknown> = {}) => ({
  code,
  type: 'single_choice' as const,
  text: code,
  config: {
    options: [
      { id: '1', label: 'bestimmt' },
      { id: '2', label: 'wahrscheinlich' },
    ],
  },
  ...extra,
});

const definition = {
  blocks: [
    { code: 'A', title: 'A', questions: [question('A9'), question('A10')] },
    {
      code: 'G',
      title: 'G',
      displayLogic: { question: 'A9', op: 'in', value: ['1', '2'] },
      questions: [question('G1', { config: { options: [], pipeFrom: { question: 'A10' } } })],
    },
  ],
  quotas: [
    { name: 'Interessierte', target: 5, conditions: { question: 'A9', op: 'equals', value: '1' } },
  ],
};

describe('builder logic summaries', () => {
  it('describes conditions with option labels', () => {
    const labels = labelIndex(definition);
    expect(
      describeCondition(
        {
          any: [
            { question: 'A9', op: 'in', value: ['1', '2'] },
            { assignment: 'S', op: 'equals', value: 'A' },
          ],
        },
        labels,
      ),
    ).toBe('(A9 is „bestimmt“ or „wahrscheinlich“) or (split S is A)');
    expect(
      describeCondition({ question: 'A2', op: 'between', value: { min: 18, max: 69 } }, labels),
    ).toBe('A2 between 18 and 69');
    expect(describeCondition({ not: { assignment: 'S', op: 'equals', value: 'A' } }, labels)).toBe(
      'not (split S is A)',
    );
  });

  it('names the row and the column of a grid condition', () => {
    const grid = {
      blocks: [
        {
          code: 'A',
          title: 'A',
          questions: [
            {
              code: 'A7',
              type: 'grid_single' as const,
              text: 'A7',
              config: {
                rows: [{ id: '5', label: 'Proteinriegel' }],
                columns: [{ id: '1', label: 'wöchentlich' }],
              },
            },
          ],
        },
      ],
      quotas: [],
    };
    expect(
      describeCondition({ question: 'A7', row: '5', op: 'in', value: ['1'] }, labelIndex(grid)),
    ).toBe('A7 „Proteinriegel“ is „wöchentlich“');
  });

  it('lists what depends on each question: blocks, piping and quotas', () => {
    const used = dependents(definition);
    expect(used.get('A9')).toEqual(['block G', 'quota „Interessierte“']);
    expect(used.get('A10')).toEqual(['G1 (piping)']);
  });
});
