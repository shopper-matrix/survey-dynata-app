// Integration test: the cached survey flow is read again exactly when its content changes.
import { randomUUID } from 'node:crypto';
import { surveyDefinitionSchema, type SurveyDefinitionInput } from '@survey-dynata/shared';
import { afterAll, describe, expect, it } from 'vitest';
import { createDb } from '../db.js';
import { loadEnv } from '../env.js';
import { importSurvey } from '../survey-import/import-survey.js';
import { loadFlowSurvey } from './load.js';

try {
  process.loadEnvFile(new URL('../../../../.env', import.meta.url));
} catch {
  // No .env file: rely on the environment (CI).
}

const db = createDb(loadEnv().DATABASE_URL);
const surveyId = randomUUID();

const definition = (text: string): SurveyDefinitionInput => ({
  survey: { id: surveyId, title: 'Cache', language: 'de', targetCompletes: 10 },
  assignments: [],
  blocks: [
    {
      code: 'A',
      title: 'A',
      questions: [
        {
          code: 'Q1',
          type: 'single_choice',
          text,
          config: {
            options: [
              { id: '1', label: 'Ja' },
              { id: '2', label: 'Nein' },
            ],
          },
        },
      ],
    },
  ],
  quotas: [],
});

const importText = (text: string) =>
  db.$transaction((tx) => importSurvey(tx, surveyDefinitionSchema.parse(definition(text))));
const firstQuestion = async () => (await loadFlowSurvey(db, surveyId)).blocks[0]?.questions[0];

afterAll(async () => {
  await db.survey.deleteMany({ where: { id: surveyId } });
  await db.$disconnect();
});

describe('loadFlowSurvey', () => {
  it('returns the cached, frozen survey while nothing changed', async () => {
    await importText('Erste Fassung');
    const first = await loadFlowSurvey(db, surveyId);
    expect(Object.isFrozen(first.blocks[0]?.questions[0]?.config)).toBe(true);
    // Status and title are not part of the flow.
    await db.survey.update({ where: { id: surveyId }, data: { status: 'test', title: 'Neu' } });
    expect(await loadFlowSurvey(db, surveyId)).toBe(first);
  });

  it('reads the survey again after a question, screening rule or block changes', async () => {
    await db.question.updateMany({ where: { surveyId }, data: { text: 'Geändert' } });
    expect((await firstQuestion())?.text).toBe('Geändert');

    const question = await db.question.findFirstOrThrow({ where: { surveyId } });
    await db.screeningRule.create({
      data: { questionId: question.id, condition: { question: 'Q1', op: 'equals', value: '2' } },
    });
    expect((await firstQuestion())?.screenOutRules).toHaveLength(1);

    await db.block.updateMany({ where: { surveyId }, data: { rotationGroup: 'R' } });
    expect((await loadFlowSurvey(db, surveyId)).blocks[0]?.rotationGroup).toBe('R');
  });

  it('reads the survey again after its language or translations change', async () => {
    await db.survey.update({
      where: { id: surveyId },
      data: { translations: { en: { title: 'Cache' } } },
    });
    expect((await loadFlowSurvey(db, surveyId)).languages).toEqual(['de', 'en']);
  });

  it('reads a re-imported survey with the same id again', async () => {
    await importText('Zweite Fassung');
    expect((await firstQuestion())?.text).toBe('Zweite Fassung');
  });
});
