import { useId, type HTMLAttributes, type ReactNode } from 'react';

import { cn } from './cn.js';

/** A titled region (`role=region` named by its heading). The `panel` class carries the console's panel styling. */
export function Panel({
  title,
  children,
  className,
  ...rest
}: { title: string; children: ReactNode } & Omit<HTMLAttributes<HTMLElement>, 'title'>) {
  const id = useId();
  return (
    <section className={cn('panel', className)} aria-labelledby={id} {...rest}>
      <h2 id={id}>{title}</h2>
      {children}
    </section>
  );
}
