import * as React from 'react';
import { Slot } from '@radix-ui/react-slot';
import { cn } from '@/lib/utils';

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'ghost' | 'destructive';
  size?: 'sm' | 'md' | 'lg';
  asChild?: boolean;
}

const variantStyles: Record<NonNullable<ButtonProps['variant']>, string> = {
  primary:
    'bg-accent text-white dark:text-[#0B0B0C] hover:bg-accent-hover shadow-sm border border-transparent',
  secondary:
    'bg-surface text-text border border-border hover:border-border-strong hover:bg-surface-2',
  ghost: 'bg-transparent text-text-2 hover:text-text hover:bg-surface-2 border border-transparent',
  destructive:
    'bg-state-error-fg text-white dark:text-[#0B0B0C] hover:opacity-90 border border-transparent',
};

const sizeStyles: Record<NonNullable<ButtonProps['size']>, string> = {
  sm: 'h-8 sm:h-9 px-2.5 sm:px-3 text-[13px] sm:text-[14px] leading-5 rounded-control gap-1.5',
  md: 'h-9 sm:h-10 px-3.5 sm:px-4 text-[13px] sm:text-[14px] leading-5 rounded-control gap-2',
  lg: 'h-10 sm:h-11 px-4 sm:px-5 text-[14px] sm:text-[15px] leading-5 rounded-control gap-2',
};

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  (
    {
      className,
      variant = 'primary',
      size = 'md',
      asChild = false,
      type = 'button',
      ...props
    },
    ref
  ) => {
    const Comp = asChild ? Slot : 'button';
    return (
      <Comp
        ref={ref}
        type={asChild ? undefined : type}
        className={cn(
          'inline-flex items-center justify-center font-medium transition-colors duration-150 ease-calm disabled:opacity-50 disabled:pointer-events-none select-none cursor-pointer',
          variantStyles[variant],
          sizeStyles[size],
          className
        )}
        {...props}
      />
    );
  }
);
Button.displayName = 'Button';
