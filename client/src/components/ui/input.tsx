import * as React from 'react';
import { cn } from '@/lib/utils';

export const Input = React.forwardRef<
  HTMLInputElement,
  React.InputHTMLAttributes<HTMLInputElement>
>(({ className, ...props }, ref) => (
  <input
    ref={ref}
    className={cn(
      'flex h-9 sm:h-10 w-full rounded-control border border-border bg-surface px-3 py-1.5 sm:py-2 text-[14px] sm:text-[15px] text-text placeholder:text-text-3 transition-colors duration-150 hover:border-border-strong focus:border-accent disabled:cursor-not-allowed disabled:opacity-50',
      className
    )}
    {...props}
  />
));
Input.displayName = 'Input';

export const Textarea = React.forwardRef<
  HTMLTextAreaElement,
  React.TextareaHTMLAttributes<HTMLTextAreaElement>
>(({ className, ...props }, ref) => (
  <textarea
    ref={ref}
    className={cn(
      'flex min-h-[96px] sm:min-h-[120px] w-full rounded-control border border-border bg-surface px-3 sm:px-3.5 py-2.5 sm:py-3 text-[14px] sm:text-[15px] leading-5 sm:leading-6 text-text placeholder:text-text-3 transition-colors duration-150 hover:border-border-strong focus:border-accent disabled:cursor-not-allowed disabled:opacity-50 resize-y',
      className
    )}
    {...props}
  />
));
Textarea.displayName = 'Textarea';

export function RadioCard({
  checked,
  label,
  shortcutKey,
  onSelect,
  disabled,
}: {
  checked: boolean;
  label: string;
  shortcutKey?: string;
  onSelect: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={checked}
      disabled={disabled}
      onClick={onSelect}
      className={cn(
        'w-full min-h-[46px] sm:min-h-[56px] flex items-center justify-between gap-3 sm:gap-4 px-3 sm:px-4 py-2.5 sm:py-3.5 rounded-card border text-left transition-colors duration-150 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed',
        checked
          ? 'border-accent bg-accent-soft text-text'
          : 'border-border bg-surface text-text hover:border-border-strong hover:bg-surface-2'
      )}
    >
      <span className="flex items-center gap-3 sm:gap-3.5">
        <span
          className={cn(
            'h-4 w-4 sm:h-5 sm:w-5 shrink-0 rounded-full border flex items-center justify-center',
            checked ? 'border-accent bg-accent' : 'border-border-strong bg-surface'
          )}
          aria-hidden="true"
        >
          {checked && <span className="h-1.5 w-1.5 sm:h-2 sm:w-2 rounded-full bg-white" />}
        </span>
        <span className="text-[14px] sm:text-[15px] leading-[20px] sm:leading-[22px] font-medium">{label}</span>
      </span>
      {shortcutKey && (
        <kbd
          className={cn(
            'hidden sm:inline-flex h-6 min-w-6 items-center justify-center rounded border px-1.5 font-mono text-[12px]',
            checked
              ? 'border-accent/40 bg-surface text-accent'
              : 'border-border bg-surface-2 text-text-3'
          )}
        >
          {shortcutKey}
        </kbd>
      )}
    </button>
  );
}
