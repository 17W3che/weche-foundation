import type { ButtonHTMLAttributes } from 'react';

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant: 'primary' | 'secondary' | 'ghost' | 'danger';
  size?: 'm' | 's';
  loading?: boolean;
};

const variants: Record<ButtonProps['variant'], string> = {
  primary: 'bg-action text-on-brand hover:bg-action-hover border border-transparent',
  secondary: 'bg-surface text-primary border border-line-strong hover:bg-subtle',
  ghost: 'bg-transparent text-brand-text border border-transparent hover:bg-brand-subtle',
  danger: 'bg-danger text-on-brand hover:bg-danger-hover border border-transparent',
};

const sizes = {
  m: 'min-h-11 px-lg py-sm text-label',
  s: 'min-h-11 px-md py-xs text-caption',
};

export function Button({
  variant,
  size = 'm',
  loading = false,
  disabled,
  className = '',
  children,
  onClick,
  type = 'button',
  ...rest
}: ButtonProps) {
  return (
    <button
      {...rest}
      type={type}
      disabled={disabled}
      aria-busy={loading || undefined}
      onClick={(e) => {
        if (loading) {
          e.preventDefault();
          return;
        }
        onClick?.(e);
      }}
      className={`inline-flex items-center justify-center gap-sm rounded-md font-sans transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
        loading ? 'cursor-progress' : ''
      } ${variants[variant]} ${sizes[size]} ${className}`}
    >
      {loading && (
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          width="16"
          height="16"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.5"
          className="animate-spin"
        >
          <path d="M12 3a9 9 0 1 0 9 9" strokeLinecap="round" />
        </svg>
      )}
      {children}
    </button>
  );
}
