import { useId } from 'react';
import type { InputHTMLAttributes } from 'react';

export type InputProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'aria-invalid'> & {
  label: string;
  hint?: string;
  error?: string;
};

export function Input({ label, hint, error, type = 'text', id, className = '', 'aria-describedby': extraDescribedBy, ...rest }: InputProps) {
  const autoId = useId();
  const inputId = id ?? autoId;
  const hintId = `${inputId}-hint`;
  const errorId = `${inputId}-error`;
  const describedBy = [hint ? hintId : null, error ? errorId : null, extraDescribedBy ?? null].filter(Boolean).join(' ');

  return (
    <div className="flex flex-col gap-xs">
      <label htmlFor={inputId} className="text-label text-primary">
        {label}
      </label>
      {hint && (
        <p id={hintId} className="text-body-s text-secondary">
          {hint}
        </p>
      )}
      <input
        {...rest}
        id={inputId}
        type={type}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy || undefined}
        className={`min-h-11 rounded-md border bg-surface px-md py-sm text-body-m text-primary disabled:cursor-not-allowed disabled:opacity-50 ${
          error ? 'border-danger' : 'border-line-input'
        } ${className}`}
      />
      {error && (
        <p id={errorId} className="flex items-start gap-xs text-body-s text-danger-text">
          <svg aria-hidden="true" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.75" className="mt-0.5 shrink-0">
            <circle cx="12" cy="12" r="9" />
            <path d="M12 7v6M12 16.5v.5" strokeLinecap="round" />
          </svg>
          {error}
        </p>
      )}
    </div>
  );
}
