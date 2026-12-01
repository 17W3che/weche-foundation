'use client';

import Link from 'next/link';
import { useEffect, useRef, useState, useTransition } from 'react';
import { LANGUAGES, REMINDERS, TEXT_COOKIE, TEXT_SIZES, type Language, type Reminder, type TextSize } from '@/modules/onboarding/preferenceOptions';
import type { Preferences } from '@/modules/onboarding/preferences';
import { Alert, Button } from '@/ui';

export type SaveState = { status: 'ok' } | { status: 'error'; message: string };

const SAMPLE_CLASS: Record<TextSize, string> = { standard: 'text-title', large: 'text-h3', extra_large: 'text-h2' };

function applyTextSize(size: string | null) {
  if (size) document.documentElement.setAttribute('data-text-size', size);
  else document.documentElement.removeAttribute('data-text-size');
}
function savedTextSize(): string | null {
  return new RegExp(`(?:^|; )${TEXT_COOKIE}=(standard|large|extra_large)`).exec(document.cookie)?.[1] ?? null;
}

/**
 * Onboarding step 5, "Make it comfortable". Choosing a text size changes the whole page at once (a live preview);
 * saving stores it and the cookie that applies it everywhere. Leaving without saving puts the saved size back.
 * Language stores the choice only (translations come later). Reminders go by email, the only channel.
 */
export function PreferencesForm({
  initial,
  maskedEmail,
  save,
  nextHref,
}: {
  initial: Preferences;
  maskedEmail: string;
  save: (input: { textSize: string; language: string; reminders: string[] }) => Promise<SaveState>;
  nextHref: string;
}) {
  const [textSize, setTextSize] = useState<TextSize>(initial.textSize);
  const [language, setLanguage] = useState<Language>(initial.language);
  const [reminders, setReminders] = useState<Reminder[]>(initial.reminders);
  const [saved, setSaved] = useState(initial.saved);
  const [justSaved, setJustSaved] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, startSaving] = useTransition();
  const statusRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    return () => applyTextSize(savedTextSize());
  }, []);

  function choose(size: TextSize) {
    setTextSize(size);
    applyTextSize(size);
    setJustSaved(false);
  }

  function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setProblem(null);
    startSaving(async () => {
      const result = await save({ textSize, language, reminders });
      if (result.status === 'ok') {
        setSaved(true);
        setJustSaved(true);
      } else {
        setProblem(result.message);
      }
      setTimeout(() => statusRef.current?.focus(), 0);
    });
  }

  const radioStyle = { width: '1.25rem', height: '1.25rem', accentColor: 'var(--color-action)' };
  const card = (on: boolean) => `flex min-h-11 cursor-pointer items-center gap-md rounded-md border px-md py-sm ${on ? 'border-brand-text bg-brand-subtle' : 'border-line bg-surface'}`;

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-lg">
      <div className="flex flex-col gap-xs">
        <h1 className="text-h1 text-primary">Make it comfortable</h1>
        <p className="text-body-l text-secondary">You can change these at any time in Settings.</p>
      </div>

      <div ref={statusRef} tabIndex={-1} className="flex flex-col gap-sm empty:hidden">
        {justSaved && <Alert tone="success" title="Preferences saved">Your text size, language and reminders are saved.</Alert>}
        {problem && <Alert tone="danger">{problem}</Alert>}
      </div>

      <fieldset className="flex flex-col gap-sm">
        <legend className="mb-xs text-label text-primary">Text size</legend>
        <div className="grid gap-sm sm:grid-cols-3">
          {TEXT_SIZES.map((s) => (
            <label key={s.value} className={card(textSize === s.value)}>
              <input type="radio" name="textSize" value={s.value} checked={textSize === s.value} onChange={() => choose(s.value)} className="shrink-0" style={radioStyle} />
              <span className="flex items-baseline gap-sm">
                <span aria-hidden="true" className={`font-display text-primary ${SAMPLE_CLASS[s.value]}`}>
                  Aa
                </span>
                <span className="text-label text-primary">{s.label}</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset className="flex flex-col gap-sm">
        <legend className="mb-xs text-label text-primary">Language</legend>
        <div className="grid gap-sm sm:grid-cols-2">
          {LANGUAGES.map((l) => (
            <label key={l.value} className={card(language === l.value)}>
              <input type="radio" name="language" value={l.value} checked={language === l.value} onChange={() => { setLanguage(l.value); setJustSaved(false); }} className="shrink-0" style={radioStyle} />
              <span className="text-label text-primary">{l.label}</span>
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset className="flex flex-col gap-sm">
        <legend className="mb-xs text-label text-primary">Send me reminders about</legend>
        <div className="grid gap-sm sm:grid-cols-2">
          {REMINDERS.map((r) => (
            <label key={r.value} className={card(reminders.includes(r.value))}>
              <input
                type="checkbox"
                name="reminders"
                value={r.value}
                checked={reminders.includes(r.value)}
                onChange={(e) => {
                  setReminders((prev) => (e.target.checked ? [...prev, r.value] : prev.filter((v) => v !== r.value)));
                  setJustSaved(false);
                }}
                className="shrink-0"
                style={radioStyle}
              />
              <span className="text-label text-primary">{r.label}</span>
            </label>
          ))}
        </div>
      </fieldset>

      <div className="flex flex-col gap-xs">
        <h2 className="text-label text-primary">How should we reach you?</h2>
        <p className="text-body-m text-secondary">By email to {maskedEmail}</p>
      </div>

      <div className="flex flex-wrap items-center justify-end gap-sm">
        {saved && (
          <Link href={nextHref} className="inline-flex min-h-11 items-center rounded-md border border-line-strong bg-surface px-lg py-sm text-label text-primary hover:bg-subtle">
            Continue
          </Link>
        )}
        <Button variant="primary" type="submit" loading={saving}>
          Save and continue
        </Button>
      </div>
    </form>
  );
}
