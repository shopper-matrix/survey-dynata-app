import type { ReactNode } from 'react';

interface PictureCardProps {
  htmlFor: string;
  control: ReactNode;
  label: ReactNode;
  description?: string | undefined;
  imageUrl?: string | undefined;
}

/**
 * Selectable picture answer: a large picture with the radio or checkbox, label and
 * description under it. The whole card is the tap target; the chosen card gets a strong border.
 */
export function PictureCard({ htmlFor, control, label, description, imageUrl }: PictureCardProps) {
  return (
    <label
      htmlFor={htmlFor}
      className="flex cursor-pointer flex-col overflow-hidden rounded-xl border-2 bg-card transition-colors hover:bg-accent has-[[data-state=checked]]:border-primary has-[[data-state=checked]]:bg-accent has-[[data-state=checked]]:ring-3 has-[[data-state=checked]]:ring-primary/30 has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-ring/50"
    >
      {imageUrl ? <img src={imageUrl} alt="" className="w-full bg-white object-contain" /> : null}
      <span className="flex items-start gap-3 p-4">
        {control}
        <span className="text-lg sm:text-base">
          <span className="font-medium">{label}</span>
          {description ? (
            <span className="mt-1 block text-sm whitespace-pre-line text-muted-foreground">
              {description}
            </span>
          ) : null}
        </span>
      </span>
    </label>
  );
}
