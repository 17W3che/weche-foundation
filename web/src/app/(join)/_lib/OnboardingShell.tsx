import type { ReactNode } from 'react';
import { SignOutButton } from '@/ui/SignOutButton';
import { SaveForLater } from './SaveForLater';

export type OnboardingStep = 'account' | 'family' | 'household' | 'preferences' | 'confirmation';

/** The five steps of the Figma "Progress" header. Creating the account and checking the email are both "Your account". */
const STEPS: ReadonlyArray<{ key: OnboardingStep; label: string }> = [
  { key: 'account', label: 'Your account' },
  { key: 'family', label: 'Your family' },
  { key: 'household', label: 'Household' },
  { key: 'preferences', label: 'Preferences' },
  { key: 'confirmation', label: 'Confirmation' },
];

/**
 * Page frame for the join steps: the Weche mark, the progress steps (the current one has aria-current="step") and,
 * once there is something saved to come back to, "Save and finish later". Presentational: it reads no data.
 */
export function OnboardingShell({
  step,
  saveFor,
  signOut = false,
  children,
}: {
  step: OnboardingStep;
  saveFor?: { email: string; action: () => Promise<void> };
  /** Pages after the request is sent have nothing to save: they offer Sign out in the header instead. */
  signOut?: boolean;
  children: ReactNode;
}) {
  const current = STEPS.findIndex((s) => s.key === step);
  return (
    <div className="flex min-h-screen flex-col">
      <header className="border-b border-line bg-surface">
        <div className="mx-auto flex max-w-[80rem] flex-wrap items-center justify-between gap-md px-lg py-md">
          <p className="flex items-center gap-sm">
            <span aria-hidden="true" className="inline-flex size-9 items-center justify-center rounded-md bg-brand font-display text-h3 text-on-brand">
              W
            </span>
            <span className="font-display text-h2 text-primary">Weche</span>
          </p>
          <nav aria-label="Progress" className="order-last w-full md:order-none md:w-auto">
            <p className="text-body-s text-secondary md:hidden">
              Step {current + 1} of {STEPS.length}: {STEPS[current].label}
            </p>
            <ol className="hidden items-center gap-sm md:flex">
              {STEPS.map((s, i) => {
                const state = i < current ? 'done' : i === current ? 'current' : 'next';
                return (
                  <li key={s.key} aria-current={state === 'current' ? 'step' : undefined} className="flex items-center gap-sm">
                    {i > 0 && <span aria-hidden="true" className="h-px w-lg bg-line-strong" />}
                    <span
                      aria-hidden="true"
                      className={`inline-flex size-7 items-center justify-center rounded-full border text-caption ${
                        state === 'current' ? 'border-brand-text bg-brand-subtle text-brand-text' : 'border-line-strong text-secondary'
                      }`}
                    >
                      {state === 'done' ? '✓' : i + 1}
                    </span>
                    <span className={`text-label ${state === 'current' ? 'text-primary' : 'text-secondary'}`}>
                      {state === 'done' && <span className="sr-only">Done: </span>}
                      {s.label}
                    </span>
                  </li>
                );
              })}
            </ol>
          </nav>
          {saveFor ? <SaveForLater email={saveFor.email} action={saveFor.action} /> : signOut ? <SignOutButton /> : <span className="hidden md:block" />}
        </div>
      </header>
      <main id="main-content" className="mx-auto flex w-full max-w-[42rem] flex-col gap-lg px-lg py-2xl">
        {children}
      </main>
    </div>
  );
}
