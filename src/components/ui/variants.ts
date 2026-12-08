import { cva } from 'class-variance-authority';

export const buttonVariants = cva(
  'inline-flex shrink-0 cursor-pointer select-none items-center justify-center gap-1.5 whitespace-nowrap rounded-ui font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0',
  {
    variants: {
      variant: {
        primary: 'bg-accent text-accent-ink shadow-sm hover:brightness-110 active:brightness-95',
        secondary: 'border border-line-strong bg-surface text-ink shadow-sm hover:bg-surface-2 active:bg-surface-3',
        ghost: 'bg-surface-2 text-ink-2 hover:bg-surface-3 hover:text-ink active:brightness-95 aria-pressed:bg-accent-soft aria-pressed:text-accent',
        danger: 'border border-bad/40 bg-surface text-bad shadow-sm hover:bg-bad hover:text-white',
        link: 'h-auto p-0 text-accent underline-offset-4 hover:underline',
      },
      size: {
        sm: 'h-7 px-2.5 text-xs',
        md: 'h-9 px-3.5 text-sm',
        icon: 'size-9',
        'icon-sm': 'size-7',
      },
    },
    compoundVariants: [{ variant: 'link', className: 'h-auto px-0' }],
    defaultVariants: { variant: 'secondary', size: 'md' },
  },
);
