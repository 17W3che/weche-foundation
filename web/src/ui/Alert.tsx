import type { ReactNode } from 'react';

export type Tone = 'success' | 'danger' | 'warning' | 'info';

const toneClasses: Record<Tone, string> = {
  success: 'bg-success-bg text-success-text border-success-text',
  danger: 'bg-danger-bg text-danger-text border-danger-text',
  warning: 'bg-warning-bg text-warning-text border-warning-text',
  info: 'bg-info-bg text-info-text border-info-text',
};

const iconPaths: Record<Tone, ReactNode> = {
  success: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="m8 12.5 3 3 5-6" strokeLinecap="round" strokeLinejoin="round" />
    </>
  ),
  danger: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v6M12 16.5v.5" strokeLinecap="round" />
    </>
  ),
  warning: (
    <>
      <path d="M12 4 2.5 20h19L12 4Z" strokeLinejoin="round" />
      <path d="M12 10v4M12 17v.5" strokeLinecap="round" />
    </>
  ),
  info: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v6M12 7.5v.5" strokeLinecap="round" />
    </>
  ),
};

export function ToneIcon({ tone, size = 20 }: { tone: Tone; size?: number }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      className="shrink-0"
    >
      {iconPaths[tone]}
    </svg>
  );
}

export { toneClasses };

export type AlertProps = { tone: Tone; title?: string; children: ReactNode };

export function Alert({ tone, title, children }: AlertProps) {
  return (
    <div
      role={tone === 'danger' ? 'alert' : 'status'}
      className={`flex items-start gap-md rounded-md border p-md ${toneClasses[tone]}`}
    >
      <ToneIcon tone={tone} />
      <div className="flex flex-col gap-2xs text-body-m">
        {title && <p className="text-title">{title}</p>}
        <div>{children}</div>
      </div>
    </div>
  );
}
