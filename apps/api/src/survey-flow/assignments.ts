import { randomInt } from 'node:crypto';
import { chosenIds } from '@survey-dynata/shared';
import type { Prisma, PrismaClient } from '@survey-dynata/shared/db/client';
import { STRATA_KEY, type FlowAssignment, type RespondentState } from './types.js';

// Balanced random assignment to test groups (split cells): each respondent gets the value(s)
// used least so far among respondents of the same stratum; ties are broken randomly.
// Balance is approximate under heavy concurrency, which is fine for split cells.

/** Stratum key from the answers to `stratifyBy`, e.g. "1" for H1 = "ja, regelmäßig". */
export function stratumOf(assignment: FlowAssignment, state: RespondentState): string {
  return assignment.stratifyBy
    .map((code) => {
      const answer = state.answers.get(code);
      const ids = chosenIds(answer);
      if (ids.length > 0) return ids.join('+');
      return answer && typeof answer.value === 'number' ? String(answer.value) : '-';
    })
    .join('|');
}

/**
 * How often each value was given so far in the stratum, in one query: an assignment can have
 * hundreds of values (e.g. 561 bar pairs), one count per value would be too slow.
 */
async function usage(
  db: PrismaClient,
  surveyId: string,
  assignment: FlowAssignment,
  stratum: string,
): Promise<Map<string, number>> {
  const rows = await db.$queryRaw<{ value: string; count: number }[]>`
    SELECT x.value, count(*)::int AS count
    FROM "Respondent" r,
      jsonb_array_elements_text(
        CASE jsonb_typeof(r."assignments" -> ${assignment.name})
          WHEN 'array' THEN r."assignments" -> ${assignment.name}
          ELSE jsonb_build_array(r."assignments" -> ${assignment.name})
        END
      ) AS x(value)
    WHERE r."surveyId" = ${surveyId}::uuid
      AND r."assignments" -> ${STRATA_KEY} ->> ${assignment.name} = ${stratum}
    GROUP BY x.value`;
  return new Map(rows.map((row) => [row.value, row.count]));
}

/** Picks the value(s) for one test group and stores them on the respondent. */
export async function assign(
  db: PrismaClient,
  surveyId: string,
  assignment: FlowAssignment,
  state: RespondentState,
): Promise<void> {
  const stratum = stratumOf(assignment, state);
  const used = await usage(db, surveyId, assignment, stratum);
  const counts = assignment.values.map((value) => ({
    value,
    count: used.get(value) ?? 0,
    tieBreak: randomInt(1_000_000),
  }));
  const chosen = counts
    .sort((a, b) => a.count - b.count || a.tieBreak - b.tieBreak)
    .slice(0, assignment.pick)
    .map((entry) => entry.value);

  const strata = (state.assignments[STRATA_KEY] ?? {}) as Record<string, string>;
  state.assignments[assignment.name] = assignment.pick > 1 ? chosen : chosen[0];
  state.assignments[STRATA_KEY] = { ...strata, [assignment.name]: stratum };
  await db.respondent.update({
    where: { id: state.respondentId },
    data: { assignments: state.assignments as Prisma.InputJsonValue },
  });
}
