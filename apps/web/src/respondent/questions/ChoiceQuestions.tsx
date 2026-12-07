import type { ReactNode } from 'react';
import { Checkbox } from '@/components/ui/checkbox';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { OptionCard } from '@/components/survey/OptionCard';
import { PictureCard } from '@/components/survey/PictureCard';
import { BIG_CHECKBOX, BIG_RADIO } from './controls';
import { field, type Item, type QuestionProps } from './types';

const optionId = (question: QuestionProps['question'], id: string) => `${question.code}-${id}`;

/** From this many answers the list gets two columns and smaller cards (fits one screen). */
const LONG_LIST = 9;
const cards = (question: QuestionProps['question']) => question.config.display === 'cards';
const listClass = (question: QuestionProps['question'], count: number) => {
  if (cards(question)) return 'grid gap-4 sm:grid-cols-2';
  return count >= LONG_LIST ? 'grid gap-2 sm:grid-cols-2' : 'grid gap-3';
};

/** One answer: a picture card (`display: 'cards'`) or a row in the answer list. */
function Answer({
  question,
  option,
  count,
  control,
}: {
  question: QuestionProps['question'];
  option: Item;
  count: number;
  control: ReactNode;
}) {
  const props = {
    htmlFor: optionId(question, option.id),
    label: option.label,
    description: option.description,
    imageUrl: option.imageUrl,
    control,
  };
  return cards(question) ? (
    <PictureCard {...props} />
  ) : (
    <OptionCard {...props} compact={count >= LONG_LIST} />
  );
}

export function SingleChoice({
  question,
  value,
  onChange,
  labelledBy,
  describedBy,
}: QuestionProps) {
  const options = field<Item[]>(question, 'options');
  return (
    <RadioGroup
      value={typeof value?.optionId === 'string' ? value.optionId : ''}
      onValueChange={(id) => {
        onChange({ optionId: id });
      }}
      aria-labelledby={labelledBy}
      aria-describedby={describedBy}
      aria-invalid={describedBy !== undefined}
      className={listClass(question, options.length)}
    >
      {options.map((option) => (
        <Answer
          key={option.id}
          question={question}
          option={option}
          count={options.length}
          control={
            <RadioGroupItem
              id={optionId(question, option.id)}
              value={option.id}
              className={BIG_RADIO}
            />
          }
        />
      ))}
    </RadioGroup>
  );
}

/** Multiple choice; an exclusive option ("none of these") clears the others and vice versa. */
export function MultiChoice({ question, value, onChange, labelledBy, describedBy }: QuestionProps) {
  const options = field<Item[]>(question, 'options');
  const selected = Array.isArray(value?.optionIds) ? (value.optionIds as string[]) : [];
  const exclusive = new Set(options.filter((o) => o.exclusive).map((o) => o.id));

  function toggle(id: string, checked: boolean) {
    let next = checked ? [...selected, id] : selected.filter((item) => item !== id);
    if (checked) next = exclusive.has(id) ? [id] : next.filter((item) => !exclusive.has(item));
    onChange({ optionIds: next });
  }

  return (
    <div
      role="group"
      aria-labelledby={labelledBy}
      aria-describedby={describedBy}
      className={listClass(question, options.length)}
    >
      {options.map((option) => (
        <Answer
          key={option.id}
          question={question}
          option={option}
          count={options.length}
          control={
            <Checkbox
              id={optionId(question, option.id)}
              className={BIG_CHECKBOX}
              checked={selected.includes(option.id)}
              onCheckedChange={(checked) => {
                toggle(option.id, checked === true);
              }}
            />
          }
        />
      ))}
    </div>
  );
}
