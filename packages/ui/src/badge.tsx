import { cva, type VariantProps } from 'class-variance-authority';
import type { HTMLAttributes } from 'react';

import { cn } from './cn.js';

export const badgeVariants = cva(
  'inline-block rounded-full px-2 py-px text-xs font-semibold leading-5 whitespace-nowrap',
  {
    variants: {
      tone: {
        neutral: 'bg-neutral-bg text-neutral-ink',
        ok: 'bg-ok-bg text-ok-ink',
        warn: 'bg-warn-bg text-warn-ink',
        bad: 'bg-bad-bg text-bad-ink',
      },
    },
    defaultVariants: { tone: 'neutral' },
  },
);

export type BadgeProps = HTMLAttributes<HTMLSpanElement> & VariantProps<typeof badgeVariants>;

export function Badge({ className, tone, ...rest }: BadgeProps) {
  return <span className={cn(badgeVariants({ tone }), className)} {...rest} />;
}
