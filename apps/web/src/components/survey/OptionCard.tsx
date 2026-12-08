import type { ReactNode } from 'react';

interface OptionCardProps {
  htmlFor: string;
  control: ReactNode;
  label: ReactNode;
  description?: string | undefined;
  imageUrl?: string | undefined;
  /** Smaller card for long lists, so they fit on one screen. */
  compact?: boolean;
}

/** Full-width tappable answer row (at least 56 px high) wrapping a radio or checkbox. */
export function OptionCard({
  htmlFor,
  control,
  label,
  description,
  imageUrl,
  compact = false,
}: OptionCardProps) {
  const size = compact
    ? 'min-h-11 px-3 py-1.5 text-base sm:text-sm'
    : 'min-h-14 px-4 py-3 text-lg sm:text-base';
  return (
    <label
      htmlFor={htmlFor}
      className={`flex ${size} cursor-pointer items-center gap-3 rounded-xl border-2 bg-card transition-colors hover:bg-accent has-[[data-state=checked]]:border-primary has-[[data-state=checked]]:bg-accent has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-ring/50`}
    >
      {control}
      {imageUrl ? (
        <img
          src={imageUrl}
          alt=""
          className={`${compact ? 'size-9' : 'size-14'} shrink-0 object-contain`}
        />
      ) : null}
      <span>
        {label}
        {description ? (
          <span className="mt-0.5 block text-sm text-muted-foreground">{description}</span>
        ) : null}
      </span>
    </label>
  );
}
