import { answerSchema, surveyTranslationsSchema, type AnswerValue } from '@survey-dynata/shared';
import type { Prisma, PrismaClient } from '@survey-dynata/shared/db/client';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { BotCheck } from '../bot-check/turnstile.js';
import { respondentIdFromSession } from '../http/session.js';
import type { SampleProvider } from '../providers/sample-provider.js';
import { inFullQuota } from '../quotas/quotas.js';
import { failsScreening } from '../screening/screening.js';
import { endSession, storedSessionEnd, type OutcomeHook } from '../session/end-session.js';
import { loadFlowSurvey, loadRespondentState, surveyLanguages } from '../survey-flow/load.js';
import type { FlowStep } from '../survey-flow/next-screen.js';
import { presentQuestion } from '../survey-flow/present.js';
import { resolveWalk } from '../survey-flow/resolve.js';
import { withSkip } from '../survey-flow/skip.js';
import type { FlowQuestion, RespondentState } from '../survey-flow/types.js';

// Respondent session API: the server decides what comes next and how the session ends; the
// browser only shows screens and follows the returned redirect.

const startBodySchema = z.strictObject({ botCheckToken: z.string().max(4096).optional() });

const languageBodySchema = z.strictObject({ language: z.string().min(2).max(10) });

/** Test respondents may end at once with any outcome, e.g. to check the provider's end links. */
const testEndBodySchema = z.strictObject({
  outcome: z.enum(['complete', 'screenout', 'overquota', 'quality']),
});

const answerBodySchema = z.strictObject({
  questionCode: z.string().min(1),
  value: z.unknown(),
  responseTimeMs: z
    .int()
    .min(0)
    .max(24 * 60 * 60 * 1000)
    .optional(),
  /** Hidden honeypot field: people never see it, bots fill it in. */
  hp: z.string().max(1000).optional(),
});

export interface SessionRouteOptions {
  db: PrismaClient;
  provider: SampleProvider;
  botCheck: BotCheck;
  /** Runs when a session ends, before the outcome is stored (quotas, quality checks). */
  beforeEnd?: OutcomeHook;
}

/** The next screen, with the language the respondent sees it in (for the interface texts). */
function screenResponse(step: FlowStep, language: string, languages: string[], test: boolean) {
  if (step.kind === 'screen') {
    const screen = { done: false, language, languages, question: step.question };
    return { ...screen, progress: step.progress, ...(test ? { test } : {}) };
  }
  return { done: true };
}

/** Stored quality flags as strings (the column is JSON). */
const flagsOf = (value: unknown) => (Array.isArray(value) ? value.map(String) : []);

const fail = (reply: FastifyReply, status: number, error: string, details?: unknown) =>
  reply.code(status).send({ error, ...(details === undefined ? {} : { details }) });

const conditionContext = (state: RespondentState) => ({
  answer: (code: string) => state.answers.get(code),
  assignment: (name: string) => state.assignments[name] as string | string[] | undefined,
});

export function registerSessionRoutes(app: FastifyInstance, options: SessionRouteOptions): void {
  const { db, provider, botCheck, beforeEnd } = options;

  async function sessionRespondent(request: FastifyRequest) {
    const respondentId = respondentIdFromSession(request);
    return respondentId
      ? db.respondent.findUnique({
          where: { id: respondentId },
          select: {
            id: true,
            surveyId: true,
            status: true,
            assignments: true,
            consentedAt: true,
            language: true,
            qualityFlags: true,
            isTest: true,
          },
        })
      : null;
  }

  /** A finished respondent gets the same redirect again (refresh, back button). */
  async function finished(reply: FastifyReply, respondentId: string) {
    const end = await storedSessionEnd(db, respondentId);
    return end ? { done: true, ...end } : fail(reply, 409, 'finished');
  }

  /** The welcome / consent screen, shown until the respondent starts (DSA-402). */
  async function welcome(surveyId: string, chosen: string | null) {
    const { translations, ...survey } = await db.survey.findUniqueOrThrow({
      where: { id: surveyId },
      select: {
        title: true,
        language: true,
        intro: true,
        estimatedMinutes: true,
        privacyNotice: true,
        privacyPolicyUrl: true,
        translations: true,
      },
    });
    const language = chosen ?? survey.language;
    const translated = surveyTranslationsSchema.parse(translations)[language] ?? {};
    return {
      done: false,
      language,
      languages: surveyLanguages(survey.language, translations),
      welcome: {
        ...survey,
        ...translated,
        language,
        botCheckSiteKey: botCheck.siteKey,
      },
    };
  }

  app.get('/api/session/questions', async (request, reply) => {
    const respondent = await sessionRespondent(request);
    if (!respondent) return fail(reply, 401, 'no_session');
    if (respondent.status !== 'started') return finished(reply, respondent.id);
    if (!respondent.consentedAt) return welcome(respondent.surveyId, respondent.language);

    const survey = await loadFlowSurvey(db, respondent.surveyId);
    const walk = await resolveWalk(db, survey, await loadRespondentState(db, respondent));
    return screenResponse(
      walk.step,
      respondent.language ?? survey.language,
      survey.languages,
      respondent.isTest,
    );
  });

  /** Switches the language of an unfinished session; returns the current screen in it. */
  app.post('/api/session/language', async (request, reply) => {
    const respondent = await sessionRespondent(request);
    if (!respondent) return fail(reply, 401, 'no_session');
    if (respondent.status !== 'started') return finished(reply, respondent.id);
    const body = languageBodySchema.safeParse(request.body);
    if (!body.success) return fail(reply, 400, 'invalid_request');

    const survey = await loadFlowSurvey(db, respondent.surveyId);
    const language = body.data.language.toLowerCase();
    if (!survey.languages.includes(language)) return fail(reply, 400, 'unknown_language');
    await db.respondent.update({ where: { id: respondent.id }, data: { language } });

    if (!respondent.consentedAt) return welcome(respondent.surveyId, language);
    const state = await loadRespondentState(db, { ...respondent, language });
    const { step } = await resolveWalk(db, survey, state);
    return screenResponse(step, language, survey.languages, respondent.isTest);
  });

  /** Accepts the welcome screen after the bot check; returns the first question. */
  app.post('/api/session/start', async (request, reply) => {
    const respondent = await sessionRespondent(request);
    if (!respondent) return fail(reply, 401, 'no_session');
    if (respondent.status !== 'started') return finished(reply, respondent.id);
    if (!respondent.consentedAt) {
      const body = startBodySchema.safeParse(request.body ?? {});
      if (!body.success) return fail(reply, 400, 'invalid_request');
      if (!(await botCheck.verify(body.data.botCheckToken, request.ip))) {
        return fail(reply, 403, 'bot_check_failed');
      }
      await db.respondent.update({
        where: { id: respondent.id },
        data: { consentedAt: new Date() },
      });
    }
    const survey = await loadFlowSurvey(db, respondent.surveyId);
    const walk = await resolveWalk(db, survey, await loadRespondentState(db, respondent));
    return screenResponse(
      walk.step,
      respondent.language ?? survey.language,
      survey.languages,
      respondent.isTest,
    );
  });

  /** Declining on the welcome screen ends the survey as a screen-out. */
  app.post('/api/session/decline', async (request, reply) => {
    const respondent = await sessionRespondent(request);
    if (!respondent) return fail(reply, 401, 'no_session');
    if (respondent.status !== 'started') return finished(reply, respondent.id);
    if (respondent.consentedAt) return fail(reply, 409, 'already_started');
    return { done: true, ...(await endSession(db, provider, respondent.id, 'screenout')) };
  });

  app.post('/api/session/answers', async (request, reply) => {
    const respondent = await sessionRespondent(request);
    if (!respondent) return fail(reply, 401, 'no_session');
    if (respondent.status !== 'started') return fail(reply, 409, 'finished');
    if (!respondent.consentedAt) return fail(reply, 409, 'consent_required');

    const body = answerBodySchema.safeParse(request.body);
    if (!body.success) return fail(reply, 400, 'invalid_request', body.error.issues);

    if (body.data.hp) {
      await db.respondent.update({
        where: { id: respondent.id },
        data: { qualityFlags: [...flagsOf(respondent.qualityFlags), 'honeypot'] },
      });
      return { done: true, ...(await endSession(db, provider, respondent.id, 'quality')) };
    }

    const survey = await loadFlowSurvey(db, respondent.surveyId);
    const state = await loadRespondentState(db, respondent);
    const questions = new Map<string, FlowQuestion>(
      survey.blocks.flatMap((block) => block.questions.map((q) => [q.code, q])),
    );
    const question = questions.get(body.data.questionCode);
    if (!question) return fail(reply, 404, 'unknown_question');

    // Validate against what this respondent is shown (piped options, assigned stimulus).
    const walk = await resolveWalk(db, survey, state);
    let config: Record<string, unknown>;
    if (walk.step.kind === 'screen' && walk.step.question.code === question.code) {
      config = walk.step.question.config;
    } else {
      // Only earlier, still visible answers may change, and never a screener's.
      if (!walk.answeredVisible.has(question.code)) return fail(reply, 409, 'not_current');
      if (question.isScreener) return fail(reply, 409, 'screener_locked');
      const presented = presentQuestion(question, state, questions);
      if (presented.kind !== 'question') return fail(reply, 409, 'not_current');
      config = (await withSkip(db, survey.id, presented.question)).config;
    }
    const value = answerSchema(question.type, config).safeParse(body.data.value);
    if (!value.success) return fail(reply, 400, 'invalid_answer', value.error.issues);

    const data = {
      value: value.data as Prisma.InputJsonValue,
      responseTimeMs: body.data.responseTimeMs ?? null,
      answeredAt: new Date(),
    };
    await db.answer.upsert({
      where: { respondentId_questionId: { respondentId: respondent.id, questionId: question.id } },
      create: { respondentId: respondent.id, questionId: question.id, ...data },
      update: data,
    });
    state.answers.set(question.code, value.data as AnswerValue);

    const ctx = conditionContext(state);
    if (failsScreening(question.screenOutRules, ctx)) {
      return { done: true, ...(await endSession(db, provider, respondent.id, 'screenout')) };
    }
    if (await inFullQuota(db, respondent.surveyId, ctx)) {
      return { done: true, ...(await endSession(db, provider, respondent.id, 'overquota')) };
    }
    return screenResponse(
      (await resolveWalk(db, survey, state)).step,
      respondent.language ?? survey.language,
      survey.languages,
      respondent.isTest,
    );
  });

  /** Ends a test respondent at once with the chosen outcome, through the normal end link. */
  app.post('/api/session/test-end', async (request, reply) => {
    const respondent = await sessionRespondent(request);
    if (!respondent) return fail(reply, 401, 'no_session');
    if (!respondent.isTest) return fail(reply, 403, 'not_a_test_respondent');
    if (respondent.status !== 'started') return finished(reply, respondent.id);
    const body = testEndBodySchema.safeParse(request.body);
    if (!body.success) return fail(reply, 400, 'invalid_request');
    return { done: true, ...(await endSession(db, provider, respondent.id, body.data.outcome)) };
  });

  /** Ends a respondent who answered everything; idempotent (same link on every call). */
  app.post('/api/session/finish', async (request, reply) => {
    const respondent = await sessionRespondent(request);
    if (!respondent) return fail(reply, 401, 'no_session');
    if (respondent.status !== 'started') return finished(reply, respondent.id);

    const survey = await loadFlowSurvey(db, respondent.surveyId);
    const walk = await resolveWalk(db, survey, await loadRespondentState(db, respondent));
    if (walk.step.kind !== 'done') return fail(reply, 409, 'not_finished');

    return {
      done: true,
      ...(await endSession(db, provider, respondent.id, 'complete', beforeEnd)),
    };
  });
}
