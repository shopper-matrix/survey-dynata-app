import type { ReactNode } from 'react';

interface OptionCardProps {
  htmlFor: string;
  control: ReactNode;
  label: ReactNode;
  description?: string | undefined;
  imageUrl?: string | undefined;
}

/** Full-width tappable answer row (at least 56 px high) wrapping a radio or checkbox. */
export function OptionCard({ htmlFor, control, label, description, imageUrl }: OptionCardProps) {
  return (
    <label
      htmlFor={htmlFor}
      className="flex min-h-14 cursor-pointer items-center gap-3 rounded-xl border-2 bg-card px-4 py-3 text-lg transition-colors hover:bg-accent has-[[data-state=checked]]:border-primary has-[[data-state=checked]]:bg-accent has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-ring/50 sm:text-base"
    >
      {control}
      {imageUrl ? <img src={imageUrl} alt="" className="size-14 shrink-0 object-contain" /> : null}
      <span>
        {label}
        {description ? (
          <span className="mt-0.5 block text-sm text-muted-foreground">{description}</span>
        ) : null}
      </span>
    </label>
  );
}
