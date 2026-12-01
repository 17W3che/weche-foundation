import Link from 'next/link';
import type { ReactNode } from 'react';
import { LANGUAGES, REMINDERS, TEXT_SIZES } from '@/modules/onboarding/preferenceOptions';
import type { ReviewSummary as Summary } from '@/modules/onboarding/review';
import { Card } from '@/ui';

const linkClass = 'inline-flex min-h-11 items-center text-label text-brand-text underline';

function Row({ title, href, changeLabel, children }: { title: string; href: string; changeLabel: string; children: ReactNode }) {
  return (
    <li className="flex flex-col gap-xs border-b border-line py-md last:border-b-0 sm:flex-row sm:items-start sm:justify-between sm:gap-lg">
      <div className="flex flex-col gap-xs">
        <h2 className="text-label text-secondary">{title}</h2>
        <div className="flex flex-col gap-xs text-body-l text-primary">{children}</div>
      </div>
      <Link href={href} className={linkClass}>
        Change{' '}
        <span className="sr-only">{changeLabel}</span>
      </Link>
    </li>
  );
}

/** What will be sent, read back to the applicant: what they entered in the earlier steps, with a link back to each. */
export function ReviewSummary({ summary }: { summary: Summary }) {
  const { preferences } = summary;
  const textSize = TEXT_SIZES.find((s) => s.value === preferences.textSize)?.label ?? preferences.textSize;
  const language = LANGUAGES.find((l) => l.value === preferences.language)?.label ?? preferences.language;
  const reminders = REMINDERS.filter((r) => preferences.reminders.includes(r.value)).map((r) => r.label);
  return (
    <Card>
      <ul className="flex flex-col">
        <Row title="Your name" href="/join/family" changeLabel="your name">
          <span>{summary.fullName}</span>
        </Row>
        <Row title="Your family" href="/join/family" changeLabel="your family">
          <span>{summary.familyLabel ?? 'Not chosen yet'}</span>
        </Row>
        <Row title="Who you are" href="/join/family" changeLabel="who you are">
          {summary.who.kind === 'person' && (
            <>
              <span>{summary.who.displayName}</span>
              <span className="text-body-m text-secondary">{summary.who.relationText}</span>
            </>
          )}
          {summary.who.kind === 'spouse' && <span>{summary.who.text}</span>}
          {summary.who.kind === 'add' && <span>The committee will add you after checking with your family</span>}
        </Row>
        <Row title="Your household" href="/join/household" changeLabel="your household">
          {summary.dependants.length === 0 ? (
            <span>No children or dependants added</span>
          ) : (
            <>
              <span>
                {summary.dependants.length} {summary.dependants.length === 1 ? 'person' : 'people'} you look after
              </span>
              <span className="text-body-m text-secondary">{summary.dependants.join(', ')}</span>
            </>
          )}
        </Row>
        <Row title="Preferences" href="/join/preferences" changeLabel="your preferences">
          <span>Text size: {textSize}</span>
          <span>Language: {language}</span>
          <span>Reminders by email: {reminders.length === 0 ? 'None' : reminders.join(', ')}</span>
          {!preferences.saved && <span className="text-body-m text-secondary">You have not chosen yet, so we use these.</span>}
        </Row>
      </ul>
    </Card>
  );
}
