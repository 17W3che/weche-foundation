import Link from 'next/link';
import { db } from '@/db/client';
import { requireNewMember } from '@/modules/identity/viewer';
import { markWelcomeSeen } from '@/modules/onboarding/decisions';
import { OnboardingShell } from '../../_lib/OnboardingShell';

export const instant = false;
export const metadata = { title: 'Welcome to Weche | Weche Platform' };

/** The three suggested first steps (Figma "Onboarding 7 – Welcome"). No dates or amounts are invented here. */
const WELCOME_STEPS = [
  { title: 'Check your household', text: 'Make sure the people in your household are right, and add children you look after.' },
  { title: 'Renew your benevolent fund cover', text: 'Renewing takes about a minute. This arrives in a later update.' },
  { title: 'Join the family gathering', text: 'See the plan and pledge what you can. You can change it later.' },
] as const;

/**
 * Onboarding 7, shown once to a member approved moments ago ("/" and /join send them here; /home never does). Viewing
 * it marks it seen, so "/" and /join go Home from then on. The page itself stays open for 10 minutes, because one visit
 * can render it twice (see welcomeState). Each suggestion links to Home for now: those pages arrive in later sprints.
 */
export default async function WelcomePage() {
  const member = await requireNewMember();
  await markWelcomeSeen(db, member.accountId);
  return (
    <OnboardingShell step="confirmation" signOut>
      <div className="flex flex-col gap-xs">
        <h1 className="text-h1 text-primary">Welcome to Weche, {member.firstName}</h1>
        <p className="text-body-l text-secondary">Your place in the family tree is confirmed. Here is where most people start.</p>
      </div>
      <ul className="flex flex-col gap-md">
        {WELCOME_STEPS.map((step) => (
          <li key={step.title}>
            <Link
              href="/home"
              className="flex min-h-11 flex-col gap-xs rounded-lg border border-line bg-surface p-lg text-primary shadow-[var(--shadow-card)] hover:border-line-strong"
            >
              <span className="text-title text-brand-text underline">{step.title}</span>
              <span className="text-body-m text-secondary">{step.text}</span>
            </Link>
          </li>
        ))}
      </ul>
      <div>
        <Link href="/home" className="inline-flex min-h-11 items-center rounded-md bg-action px-lg py-sm text-label text-on-brand hover:bg-action-hover">
          Go to Home
        </Link>
      </div>
    </OnboardingShell>
  );
}
