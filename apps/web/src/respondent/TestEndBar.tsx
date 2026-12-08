import { Button } from '@/components/ui/button';
import type { TestOutcome } from './api';
import type { Messages } from './messages';

const OUTCOMES: TestOutcome[] = ['complete', 'screenout', 'overquota', 'quality'];

interface TestEndBarProps {
  t: Messages;
  busy: boolean;
  onEnd: (outcome: TestOutcome) => void;
}

/** Test respondents only: end the session at once to check the provider's end links. */
export function TestEndBar({ t, busy, onEnd }: TestEndBarProps) {
  return (
    <div
      role="group"
      aria-label={t.testEnd.label}
      className="flex flex-wrap items-center gap-1 rounded-md border border-dashed px-2 py-1 text-sm"
    >
      <span className="mr-1 text-muted-foreground">{t.testEnd.label}</span>
      {OUTCOMES.map((outcome) => (
        <Button
          key={outcome}
          variant="ghost"
          size="sm"
          disabled={busy}
          onClick={() => {
            onEnd(outcome);
          }}
        >
          {t.testEnd[outcome]}
        </Button>
      ))}
    </div>
  );
}
