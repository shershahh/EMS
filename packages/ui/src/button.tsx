import { cva, type VariantProps } from 'class-variance-authority';
import type { ButtonHTMLAttributes } from 'react';

import { cn } from './cn.js';

/**
 * `default` adds no utilities on purpose: it keeps the console's global button style, so existing screens look the
 * same. The other variants are opt-in.
 */
export const buttonVariants = cva('', {
  variants: {
    variant: {
      default: '',
      secondary: 'bg-surface-2 text-ink border-line hover:bg-neutral-bg',
      danger: 'bg-bad-ink text-surface border-bad-ink hover:opacity-90',
      ghost: 'bg-transparent text-primary border-transparent hover:bg-neutral-bg',
    },
    size: {
      md: '',
      sm: 'px-2 py-0.5 text-xs',
    },
  },
  defaultVariants: { variant: 'default', size: 'md' },
});

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> &
  VariantProps<typeof buttonVariants>;

export function Button({ className, variant, size, type = 'button', ...rest }: ButtonProps) {
  return (
    <button type={type} className={cn(buttonVariants({ variant, size }), className)} {...rest} />
  );
}
