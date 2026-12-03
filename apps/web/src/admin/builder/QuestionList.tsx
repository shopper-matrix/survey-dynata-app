import { ArrowDown, ArrowUp, GripVertical, Plus, Trash2 } from 'lucide-react';
import { Fragment, useMemo, useState, type ReactNode } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import type { SurveyDetails } from '../api';
import { dependents, describeCondition, labelIndex } from './logic';

type Block = SurveyDetails['definition']['blocks'][number];

interface QuestionListProps {
  blocks: Block[];
  quotas: SurveyDetails['definition']['quotas'];
  /** The open question editor, shown right below the question it edits. */
  editor: ReactNode;
  /** The question being edited, or the block a new question is added to. */
  editing: { blockCode: string; code: string | null } | null;
  canEdit: boolean;
  selected: string | null;
  onSelect: (code: string) => void;
  onAdd: (blockCode: string) => void;
  onReorder: (blockCode: string, codes: string[]) => void;
  onDeleteBlock: (blockCode: string) => void;
}

const move = <T,>(list: T[], from: number, to: number) => {
  const next = [...list];
  const [item] = next.splice(from, 1);
  if (item !== undefined) next.splice(to, 0, item);
  return next;
};

/** Blocks with their questions; drag to reorder, or use the arrow buttons (keyboard). */
export function QuestionList({
  blocks,
  quotas,
  editor,
  editing,
  canEdit,
  selected,
  onSelect,
  onAdd,
  onReorder,
  onDeleteBlock,
}: QuestionListProps) {
  const [dragging, setDragging] = useState<{ block: string; index: number } | null>(null);
  const labels = useMemo(() => labelIndex({ blocks, quotas }), [blocks, quotas]);
  const usedBy = useMemo(() => dependents({ blocks, quotas }), [blocks, quotas]);

  return (
    <div className="grid gap-6">
      {blocks.map((block) => {
        const codes = block.questions.map((q) => q.code);
        return (
          <section
            key={block.code}
            aria-labelledby={`block-${block.code}`}
            className="rounded-lg border"
          >
            <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b px-4 py-2">
              <h3 id={`block-${block.code}`} className="font-semibold">
                {block.code} · {block.title}
                {block.rotationGroup ? (
                  <span className="ml-2 text-sm font-normal text-muted-foreground">
                    rotated ({block.rotationGroup})
                  </span>
                ) : null}
              </h3>
              {block.displayLogic ? (
                <p className="text-sm text-muted-foreground">
                  Shown only if {describeCondition(block.displayLogic, labels)}
                </p>
              ) : null}
              {canEdit && block.questions.length === 0 ? (
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`Delete block ${block.code}`}
                  onClick={() => {
                    onDeleteBlock(block.code);
                  }}
                >
                  <Trash2 />
                </Button>
              ) : null}
            </header>
            <ol className="divide-y">
              {block.questions.map((question, index) => (
                <Fragment key={question.code}>
                  <li
                    draggable={canEdit}
                    onDragStart={() => {
                      setDragging({ block: block.code, index });
                    }}
                    onDragOver={(event) => {
                      if (dragging?.block === block.code) event.preventDefault();
                    }}
                    onDrop={() => {
                      if (dragging?.block === block.code && dragging.index !== index) {
                        onReorder(block.code, move(codes, dragging.index, index));
                      }
                      setDragging(null);
                    }}
                    className={`flex items-start gap-2 px-2 py-1 ${selected === question.code ? 'bg-accent' : ''}`}
                  >
                    {canEdit ? (
                      <GripVertical
                        aria-hidden
                        className="size-4 shrink-0 cursor-grab text-muted-foreground"
                      />
                    ) : null}
                    <button
                      type="button"
                      onClick={() => {
                        onSelect(question.code);
                      }}
                      aria-expanded={selected === question.code}
                      className="flex min-h-11 min-w-0 flex-1 flex-col justify-center gap-0.5 py-1 text-left"
                    >
                      <span className="flex w-full items-center gap-2">
                        <span className="w-16 shrink-0 font-mono text-sm">{question.code}</span>
                        <span className="truncate">{question.text}</span>
                        <span className="ml-auto flex shrink-0 gap-1">
                          <Badge variant="outline">{question.type.replace(/_/g, ' ')}</Badge>
                          {question.isScreener ? <Badge variant="outline">screener</Badge> : null}
                          {question.isAttentionCheck ? (
                            <Badge variant="outline">attention</Badge>
                          ) : null}
                        </span>
                      </span>
                      <QuestionLogic
                        question={question}
                        labels={labels}
                        usedBy={usedBy.get(question.code) ?? []}
                      />
                    </button>
                    {canEdit ? (
                      <span className="flex shrink-0">
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label={`Move ${question.code} up`}
                          disabled={index === 0}
                          onClick={() => {
                            onReorder(block.code, move(codes, index, index - 1));
                          }}
                        >
                          <ArrowUp />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label={`Move ${question.code} down`}
                          disabled={index === codes.length - 1}
                          onClick={() => {
                            onReorder(block.code, move(codes, index, index + 1));
                          }}
                        >
                          <ArrowDown />
                        </Button>
                      </span>
                    ) : null}
                  </li>
                  {editing?.code === question.code ? (
                    <li className="bg-muted/30 p-4">{editor}</li>
                  ) : null}
                </Fragment>
              ))}
              {editing?.code === null && editing.blockCode === block.code ? (
                <li className="bg-muted/30 p-4">{editor}</li>
              ) : null}
            </ol>
            {canEdit ? (
              <div className="px-2 py-2">
                <Button
                  variant="ghost"
                  className="h-11"
                  onClick={() => {
                    onAdd(block.code);
                  }}
                >
                  <Plus aria-hidden />
                  Add question
                </Button>
              </div>
            ) : null}
          </section>
        );
      })}
    </div>
  );
}

type Labels = ReturnType<typeof labelIndex>;

/** Display logic, screen-out rule, piping and dependents of one question, as short lines. */
function QuestionLogic({
  question,
  labels,
  usedBy,
}: {
  question: Block['questions'][number];
  labels: Labels;
  usedBy: string[];
}) {
  const pipe = (question.config as { pipeFrom?: { question?: string; assignment?: string } })
    .pipeFrom;
  const piped = pipe?.question ?? (pipe?.assignment ? `split ${pipe.assignment}` : undefined);
  const lines = [
    question.displayLogic && `Shown only if ${describeCondition(question.displayLogic, labels)}`,
    question.screenOut && `Screen-out if ${describeCondition(question.screenOut, labels)}`,
    piped && `Answers from ${piped}`,
    usedBy.length > 0 && `→ affects ${usedBy.join(', ')}`,
  ].filter((line): line is string => typeof line === 'string');
  if (lines.length === 0) return null;
  return (
    <span className="flex flex-col pl-[4.5rem] text-xs text-muted-foreground">
      {lines.map((line) => (
        <span key={line}>{line}</span>
      ))}
    </span>
  );
}
