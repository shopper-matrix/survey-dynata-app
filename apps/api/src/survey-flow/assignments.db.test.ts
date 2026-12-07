// Integration test: balanced assignment counts every value in one query, per stratum.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb } from '../db.js';
import { loadEnv } from '../env.js';
import { assign } from './assignments.js';
import type { FlowAssignment, RespondentState } from './types.js';

try {
  process.loadEnvFile(new URL('../../../../.env', import.meta.url));
} catch {
  // No .env file: rely on the environment (CI).
}

const db = createDb(loadEnv().DATABASE_URL);
let surveyId = '';
let people = 0;

beforeAll(async () => {
  surveyId = (await db.survey.create({ data: { title: 'Assign', targetCompletes: 10 } })).id;
});

afterAll(async () => {
  await db.survey.deleteMany({ where: { id: surveyId } });
  await db.$disconnect();
});

async function assignNew(assignment: FlowAssignment, answers: RespondentState['answers']) {
  people += 1;
  const respondent = await db.respondent.create({
    data: { surveyId, panelRespondentId: `P-${String(people)}` },
  });
  const state: RespondentState = {
    respondentId: respondent.id,
    answers,
    assignments: {},
    language: null,
  };
  await assign(db, surveyId, assignment, state);
  return state.assignments[assignment.name];
}

describe('assign', () => {
  it('gives each respondent the values used least so far, several at once', async () => {
    const pairs: FlowAssignment = {
      name: 'K',
      values: ['a+b', 'a+c', 'a+d', 'b+c', 'b+d', 'c+d'],
      pick: 2,
      stratifyBy: [],
    };
    const given: string[] = [];
    for (let n = 0; n < 6; n += 1) {
      const picked = (await assignNew(pairs, new Map())) as string[];
      expect(picked).toHaveLength(2);
      expect(new Set(picked).size).toBe(2);
      given.push(...picked);
    }
    // 6 respondents × 2 = 12: every pair exactly twice.
    for (const value of pairs.values) expect(given.filter((v) => v === value)).toHaveLength(2);
  });

  it('balances single values within each stratum', async () => {
    const cell: FlowAssignment = { name: 'cell', values: ['A', 'B'], pick: 1, stratifyBy: ['S'] };
    const of = (s: string) => new Map([['S', { optionId: s }]]);
    const first = [await assignNew(cell, of('1')), await assignNew(cell, of('1'))];
    const other = [await assignNew(cell, of('2')), await assignNew(cell, of('2'))];
    expect(first.sort()).toEqual(['A', 'B']);
    expect(other.sort()).toEqual(['A', 'B']);
  });
});
