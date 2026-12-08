import type { PrismaClient } from '@survey-dynata/shared/db/client';
import type { PresentedQuestion } from './types.js';

// Open questions with `skippableAfter` must be answered until enough real (non-test)
// respondents wrote something; after that the respondent may leave them empty.

async function realAnswers(db: PrismaClient, surveyId: string, code: string): Promise<number> {
  const [row] = await db.$queryRaw<{ count: number }[]>`
    SELECT count(*)::int AS count
    FROM "Answer" a
    JOIN "Question" q ON q."id" = a."questionId"
    JOIN "Respondent" r ON r."id" = a."respondentId"
    WHERE q."surveyId" = ${surveyId}::uuid AND q."code" = ${code} AND NOT r."isTest"
      AND length(btrim(a."value" ->> 'text')) > 0`;
  return row?.count ?? 0;
}

/** The question as shown: skippable (empty answer allowed) once enough answers are in. */
export async function withSkip(
  db: PrismaClient,
  surveyId: string,
  question: PresentedQuestion,
): Promise<PresentedQuestion> {
  const after = question.config.skippableAfter;
  if (question.type !== 'open_text' || typeof after !== 'number') return question;
  if ((await realAnswers(db, surveyId, question.code)) < after) return question;
  return { ...question, config: { ...question.config, minLength: 0, skippable: true } };
}
