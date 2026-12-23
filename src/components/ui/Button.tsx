import type { ButtonHTMLAttributes } from 'react';

export type ButtonVariant = 'primary' | 'secondary' | 'outline' | 'ghost' | 'destructive';
export type ButtonSize = 'sm' | 'md' | 'icon';

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
}

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary:
    'bg-primary text-primary-foreground hover:opacity-92 active:opacity-85 active:scale-[0.98] border border-transparent',
  secondary:
    'bg-secondary text-secondary-foreground hover:bg-muted active:bg-muted/90 active:scale-[0.98] border border-border',
  outline:
    'bg-transparent text-foreground hover:bg-muted active:bg-muted active:scale-[0.98] border border-border',
  ghost:
    'bg-transparent text-foreground hover:bg-muted active:bg-muted active:scale-[0.98] border border-transparent',
  destructive:
    'bg-destructive text-destructive-foreground hover:opacity-92 active:opacity-85 active:scale-[0.98] border border-transparent',
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  sm: 'h-9 px-3 text-xs gap-1.5 rounded-lg',
  md: 'h-11 sm:h-10 px-4 text-sm gap-2 rounded-xl',
  icon: 'h-11 w-11 sm:h-10 sm:w-10 p-0 rounded-xl',
};

export function Button({
  variant = 'primary',
  size = 'md',
  className = '',
  type = 'button',
  ...props
}: ButtonProps) {
  return (
    <button
      type={type}
      className={`inline-flex max-w-full items-center justify-center font-medium whitespace-nowrap shrink-0 transition-[background-color,opacity,transform] duration-150 disabled:opacity-45 disabled:pointer-events-none cursor-pointer ${VARIANT_CLASSES[variant]} ${SIZE_CLASSES[size]} ${className}`}
      {...props}
    />
  );
}
