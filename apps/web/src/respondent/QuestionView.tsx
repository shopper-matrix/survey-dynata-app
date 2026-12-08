import { answerSchema, type AnswerValue } from '@survey-dynata/shared';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { ErrorMessage } from '@/components/survey/ErrorMessage';
import { PrimaryButton } from '@/components/survey/PrimaryButton';
import { SurveyLayout } from '@/components/survey/SurveyLayout';
import type { PresentedQuestion } from './api';
import type { Messages } from './messages';
import { QuestionRenderer } from './questions/QuestionRenderer';
import type { AnswerMeta } from './questions/types';

/** A friendly validation message for an incomplete or invalid answer of this type. */
function invalidMessage(type: string, t: Messages): string {
  const map: Record<string, string> = {
    single_choice: t.invalid.single_choice,
    timed_exposure: t.invalid.single_choice,
    multi_choice: t.invalid.multi_choice,
    grid_single: t.invalid.grid,
    grid_multi: t.invalid.grid,
    open_text: t.invalid.open_text,
    number: t.invalid.number,
    rating: t.invalid.rating,
    slider: t.invalid.scale,
    pair_rating: t.invalid.rating,
    semantic_differential: t.invalid.scale,
    mapping: t.invalid.scale,
    maxdiff: t.invalid.maxdiff,
    constant_sum: t.invalid.constant_sum,
    click_map: t.invalid.click_map,
    paired_comparison: t.invalid.paired_comparison,
  };
  return map[type] ?? t.invalid.other;
}

interface QuestionViewProps {
  question: PresentedQuestion;
  progress: number;
  busy: boolean;
  /** Error from the server (e.g. connection lost), shown below the question. */
  error: string | null;
  t: Messages;
  /** `honeypot` is the hidden field's content: empty for people. */
  onSubmit: (value: AnswerValue, meta: AnswerMeta, honeypot: string) => void;
  /** Language switch, shown when the survey has more than one language. */
  aside?: ReactNode;
}

/**
 * One question per screen (DSA-404): the answer is checked with the shared schema before it
 * is sent, so respondents get an immediate, friendly message; the server checks it again.
 */
export function QuestionView({
  question,
  progress,
  busy,
  error,
  t,
  onSubmit,
  aside,
}: QuestionViewProps) {
  const headingId = useId();
  const errorId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const [value, setValue] = useState<AnswerValue>();
  const [meta, setMeta] = useState<AnswerMeta>({});
  const [showError, setShowError] = useState(false);
  const [honeypot, setHoneypot] = useState('');

  // A new question starts empty and gets the focus, so screen readers announce it.
  useEffect(() => {
    heading.current?.focus();
  }, [question.code]);

  const valid =
    value !== undefined &&
    answerSchema(question.type as never, question.config).safeParse(value).success;
  const message = showError && !valid ? invalidMessage(question.type, t) : error;
  const { panel } = question;
  const columns = (question.config.columns as unknown[] | undefined)?.length ?? 0;
  const rows = (question.config.rows as unknown[] | undefined)?.length ?? 0;
  const options = (question.config.options as unknown[] | undefined)?.length ?? 0;
  // Tables get the widest page so rows fit on one line; panels, long answer lists (2 columns),
  // pictures on info screens, picture cards and picture pairs a wide one.
  const table =
    (question.type === 'grid_single' || question.type === 'grid_multi') &&
    question.config.display !== 'select';
  const wide =
    panel !== undefined ||
    (question.type === 'info' && question.config.imageUrl !== undefined) ||
    columns >= 5 ||
    rows >= 11 ||
    options >= 9 ||
    question.config.display === 'cards' ||
    question.type === 'pair_rating';

  return (
    <SurveyLayout
      width={table ? 'table' : wide ? 'wide' : 'narrow'}
      aside={aside}
      progress={progress}
      progressLabel={t.progress}
      footer={
        <div className="flex flex-col gap-2 sm:flex-row-reverse sm:items-center sm:justify-end sm:gap-4">
          <PrimaryButton
            busy={busy}
            onClick={() => {
              if (!valid) {
                setShowError(true);
                return;
              }
              onSubmit(value, meta, honeypot);
            }}
          >
            {t.next}
          </PrimaryButton>
          {question.config.skippable === true ? (
            <Button
              variant="ghost"
              size="lg"
              className="h-11 w-full sm:w-auto"
              disabled={busy}
              onClick={() => {
                onSubmit({ text: '' }, meta, honeypot);
              }}
            >
              {t.skip}
            </Button>
          ) : null}
        </div>
      }
    >
      <div className={panel ? panelLayout(panel.placement) : ''}>
        {panel ? <QuestionPanel panel={panel} /> : null}
        <div className={panel?.placement === 'right' ? 'md:order-first' : ''}>
          {question.lead ? (
            <p className="mb-3 leading-relaxed whitespace-pre-line text-muted-foreground">
              {question.lead}
            </p>
          ) : null}
          <h1
            id={headingId}
            ref={heading}
            tabIndex={-1}
            className="text-lg leading-snug font-semibold whitespace-pre-line outline-none sm:text-xl"
          >
            {question.text}
          </h1>
          <MultipleAnswersHint question={question} t={t} />
          <div className="mt-6">
            <QuestionRenderer
              question={question}
              value={value}
              onChange={(next, nextMeta) => {
                setValue(next);
                if (nextMeta) setMeta(nextMeta);
              }}
              labelledBy={headingId}
              describedBy={message ? errorId : undefined}
              t={t}
            />
          </div>
          {message ? <ErrorMessage id={errorId}>{message}</ErrorMessage> : null}
        </div>
      </div>
      {/* Honeypot (DSA-502): off-screen and skipped by keyboard and screen readers. */}
      <div aria-hidden="true" className="absolute -left-[9999px] h-px w-px overflow-hidden">
        <label>
          Website
          <input
            type="text"
            name="website"
            tabIndex={-1}
            autoComplete="off"
            value={honeypot}
            onChange={(event) => {
              setHoneypot(event.target.value);
            }}
          />
        </label>
      </div>
    </SurveyLayout>
  );
}

/** Tells respondents when more than one answer is allowed (and how many, if limited). */
function MultipleAnswersHint({ question, t }: { question: PresentedQuestion; t: Messages }) {
  const max = question.config.maxSelected;
  let hint: string | null = null;
  if (question.type === 'multi_choice') {
    hint = typeof max === 'number' ? t.multipleAnswersUpTo(max) : t.multipleAnswers;
  } else if (question.type === 'grid_multi') {
    hint = t.multipleAnswersPerRow;
  }
  return hint ? <p className="mt-2 text-sm text-muted-foreground">{hint}</p> : null;
}

type Panel = NonNullable<PresentedQuestion['panel']>;

/**
 * Panel and question side by side on wide screens (a question with the panel on the right
 * keeps the larger share), or the panel above (`top`, phones).
 */
function panelLayout(placement: Panel['placement']): string {
  if (placement === 'top') return 'grid gap-6';
  const columns =
    placement === 'right' ? 'md:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]' : 'md:grid-cols-2';
  return `grid gap-6 md:items-start md:gap-10 ${columns}`;
}

/** Picture and/or text that stays next to the question (above it on phones). */
function QuestionPanel({ panel }: { panel: Panel }) {
  const top = panel.placement === 'top';
  return (
    <aside
      className={`grid gap-4 rounded-xl border-2 bg-muted/30 p-4 ${top ? '' : 'md:sticky md:top-6'}`}
    >
      {panel.imageUrl ? (
        // Tap or click to see the picture full size (e.g. the shelf variants on a phone).
        <a href={panel.imageUrl} target="_blank" rel="noreferrer" className="block cursor-zoom-in">
          <img
            src={panel.imageUrl}
            alt={panel.imageAlt ?? ''}
            className={`w-full rounded-lg object-contain ${top ? 'max-h-36' : 'max-h-[60svh]'}`}
          />
        </a>
      ) : null}
      {panel.legend ? (
        <ol className="gap-x-4 text-sm sm:columns-2">
          {panel.legend.map((entry, index) => (
            <li key={entry} className="flex break-inside-avoid gap-2 py-px">
              <span className="w-5 shrink-0 text-right font-semibold">{index + 1}</span>
              {entry}
            </li>
          ))}
        </ol>
      ) : null}
      {panel.text ? (
        <p className="text-base leading-relaxed whitespace-pre-line">{panel.text}</p>
      ) : null}
    </aside>
  );
}
