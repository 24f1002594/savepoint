import * as React from 'react';
import { cn } from '@/lib/utils';

export function Card({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        'bg-surface border border-border rounded-card shadow-sm',
        className
      )}
      {...props}
    />
  );
}

export function Badge({
  className,
  tone = 'neutral',
  ...props
}: React.HTMLAttributes<HTMLSpanElement> & {
  tone?: 'neutral' | 'accent' | 'saved' | 'offline' | 'attention' | 'error';
}) {
  const tones = {
    neutral: 'bg-surface-2 text-text-2 border-border',
    accent: 'bg-accent-soft text-accent border-transparent',
    saved: 'bg-state-saved-bg text-state-saved-fg border-transparent',
    offline: 'bg-state-offline-bg text-state-offline-fg border-transparent',
    attention: 'bg-state-attention-bg text-state-attention-fg border-transparent',
    error: 'bg-state-error-bg text-state-error-fg border-transparent',
  };

  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-pill border px-2.5 py-0.5 text-[12px] leading-4 font-medium',
        tones[tone],
        className
      )}
      {...props}
    />
  );
}
