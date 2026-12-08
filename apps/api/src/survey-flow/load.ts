import {
  assignmentSchema,
  conditionSchema,
  questionTranslationsSchema,
  surveyTranslationsSchema,
  type AnswerValue,
} from '@survey-dynata/shared';
import type { PrismaClient } from '@survey-dynata/shared/db/client';
import { z } from 'zod';
import type { FlowQuestion, FlowSurvey, RespondentState } from './types.js';

/** The main language first, then every language the survey has a translation for. */
export function surveyLanguages(main: string, translations: unknown): string[] {
  const added = Object.keys(surveyTranslationsSchema.parse(translations ?? {}));
  return [main, ...added.filter((language) => language !== main)];
}

const condition = (value: unknown) => (value === null ? null : conditionSchema.parse(value));

/** Freezes the value and everything in it, so a cached survey can be shared safely. */
export function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

/** Flow surveys per database and survey id, with the content version they were read at. */
const cache = new WeakMap<PrismaClient, Map<string, { version: string; survey: FlowSurvey }>>();

/**
 * The survey as the flow engine sees it. Every answer needs it, so it is cached and read again
 * only when its content version changes (database triggers raise it on every edit and
 * re-import). The cached survey is frozen: callers must copy what they change.
 */
export async function loadFlowSurvey(db: PrismaClient, surveyId: string): Promise<FlowSurvey> {
  let surveys = cache.get(db);
  if (!surveys) {
    surveys = new Map();
    cache.set(db, surveys);
  }
  const cached = surveys.get(surveyId);
  if (cached) {
    const { contentVersion } = await db.survey.findUniqueOrThrow({
      where: { id: surveyId },
      select: { contentVersion: true },
    });
    if (contentVersion === cached.version) return cached.survey;
  }
  // The version is read before the blocks and questions, so a cached survey is never older
  // than its version says: an edit in between only causes one more reload.
  const { version, survey } = await readFlowSurvey(db, surveyId);
  surveys.set(surveyId, { version, survey: deepFreeze(survey) });
  return survey;
}

async function readFlowSurvey(
  db: PrismaClient,
  surveyId: string,
): Promise<{ version: string; survey: FlowSurvey }> {
  const survey = await db.survey.findUniqueOrThrow({
    where: { id: surveyId },
    select: {
      id: true,
      contentVersion: true,
      language: true,
      translations: true,
      assignments: true,
      blocks: {
        orderBy: { position: 'asc' },
        include: {
          questions: {
            orderBy: { position: 'asc' },
            include: { screeningRules: { select: { condition: true } } },
          },
        },
      },
    },
  });
  return {
    version: survey.contentVersion,
    survey: {
      id: survey.id,
      language: survey.language,
      languages: surveyLanguages(survey.language, survey.translations),
      assignments: z.array(assignmentSchema).parse(survey.assignments),
      blocks: survey.blocks.map((block) => ({
        code: block.code,
        rotationGroup: block.rotationGroup,
        displayLogic: condition(block.displayLogic),
        questions: block.questions.map((question) => ({
          id: question.id,
          code: question.code,
          type: question.type,
          text: question.text,
          config: question.config as Record<string, unknown>,
          isScreener: question.isScreener,
          displayLogic: condition(question.displayLogic),
          screenOutRules: question.screeningRules.map((rule) =>
            conditionSchema.parse(rule.condition),
          ),
          translations: questionTranslationsSchema.parse(question.translations),
          leadBySplit: question.leadBySplit as FlowQuestion['leadBySplit'],
          panel: question.panel as FlowQuestion['panel'],
        })),
      })),
    },
  };
}

export async function loadRespondentState(
  db: PrismaClient,
  respondent: { id: string; assignments: unknown; language?: string | null },
): Promise<RespondentState> {
  const answers = await db.answer.findMany({
    where: { respondentId: respondent.id },
    select: { value: true, question: { select: { code: true } } },
  });
  return {
    respondentId: respondent.id,
    answers: new Map(answers.map((answer) => [answer.question.code, answer.value as AnswerValue])),
    assignments: { ...(respondent.assignments as Record<string, unknown>) },
    language: respondent.language ?? null,
  };
}
