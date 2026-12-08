import type { VariantProps } from 'class-variance-authority';
import { Loader2 } from 'lucide-react';
import { Slot } from 'radix-ui';
import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { cn } from '../../lib/cn';
import { Tooltip } from './tooltip';
import { buttonVariants } from './variants';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonVariants> {
  /** Icon before the label. */
  icon?: ReactNode;
  loading?: boolean;
  /** Render the child (e.g. an <a>) with button styles. */
  asChild?: boolean;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { className, variant, size, icon, loading, asChild, children, disabled, type = 'button', ...props },
  ref,
) {
  if (asChild) {
    return (
      <Slot.Root ref={ref} className={cn(buttonVariants({ variant, size }), className)} {...props}>
        {children}
      </Slot.Root>
    );
  }
  return (
    <button ref={ref} type={type} className={cn(buttonVariants({ variant, size }), className)} disabled={disabled || loading} {...props}>
      {loading ? <Loader2 className="animate-spin" /> : icon}
      {children}
    </button>
  );
});

/** Icon-only button: the label is the tooltip and the accessible name. */
export const IconButton = forwardRef<HTMLButtonElement, Omit<ButtonProps, 'icon' | 'children'> & { label: string; children: ReactNode; shortcut?: string }>(
  function IconButton({ label, shortcut, variant = 'ghost', size = 'icon', children, ...props }, ref) {
    return (
      <Tooltip label={shortcut ? `${label} (${shortcut})` : label}>
        <Button ref={ref} variant={variant} size={size} aria-label={label} {...props}>
          {children}
        </Button>
      </Tooltip>
    );
  },
);
