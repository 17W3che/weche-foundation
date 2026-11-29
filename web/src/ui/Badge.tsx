import type { ReactNode } from 'react';
import { ToneIcon, toneClasses } from './Alert';
import type { Tone } from './Alert';

export type BadgeProps = { tone: Tone; children: ReactNode };

export function Badge({ tone, children }: BadgeProps) {
  return (
    <span
      className={`inline-flex items-center gap-xs rounded-full border px-sm py-2xs text-caption ${toneClasses[tone]}`}
    >
      <ToneIcon tone={tone} size={14} />
      {children}
    </span>
  );
}
