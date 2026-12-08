// Integration test: an open question becomes skippable once enough real respondents answered it.
import { randomUUID } from 'node:crypto';
import { surveyDefinitionSchema } from '@survey-dynata/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb } from '../db.js';
import { loadEnv } from '../env.js';
import { importSurvey } from '../survey-import/import-survey.js';
import { withSkip } from './skip.js';
import type { PresentedQuestion } from './types.js';

try {
  process.loadEnvFile(new URL('../../../../.env', import.meta.url));
} catch {
  // No .env file: rely on the environment (CI).
}

const db = createDb(loadEnv().DATABASE_URL);
const surveyId = randomUUID();
let questionId = '';

const question: PresentedQuestion = {
  code: 'D1',
  type: 'open_text',
  text: 'Why?',
  config: { minLength: 1, maxLength: 100, skippableAfter: 2 },
};

beforeAll(async () => {
  const definition = surveyDefinitionSchema.parse({
    survey: { id: surveyId, title: 'Skip', language: 'de', targetCompletes: 10 },
    blocks: [{ code: 'D', title: 'D', questions: [{ ...question, config: question.config }] }],
  });
  await db.$transaction((tx) => importSurvey(tx, definition));
  questionId = (await db.question.findFirstOrThrow({ where: { surveyId, code: 'D1' } })).id;
});

afterAll(async () => {
  await db.respondent.deleteMany({ where: { surveyId } });
  await db.survey.deleteMany({ where: { id: surveyId } });
  await db.$disconnect();
});

async function answer(text: string, isTest = false) {
  const respondent = await db.respondent.create({
    data: { surveyId, panelRespondentId: randomUUID(), isTest },
  });
  await db.answer.create({ data: { respondentId: respondent.id, questionId, value: { text } } });
}

describe('withSkip', () => {
  it('counts only non-empty answers of real respondents', async () => {
    await answer('Lecker');
    await answer('   ');
    await answer('Test', true);
    expect((await withSkip(db, surveyId, question)).config.skippable).toBeUndefined();

    await answer('Praktisch');
    const shown = await withSkip(db, surveyId, question);
    expect(shown.config).toMatchObject({ minLength: 0, skippable: true });
  });

  it('leaves other questions alone', async () => {
    const plain = { ...question, config: { minLength: 1, maxLength: 100 } };
    expect(await withSkip(db, surveyId, plain)).toBe(plain);
  });
});
