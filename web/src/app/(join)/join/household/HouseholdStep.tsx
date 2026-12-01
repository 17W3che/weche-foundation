'use client';

import { useEffect, useId, useRef, useState, useTransition } from 'react';
import type { DependantView } from '@/modules/onboarding/household';
import {
  ageOn,
  dependantLine,
  HOUSEHOLD_MESSAGES,
  MAX_DEPENDANTS,
  MIN_INVITE_AGE,
  todayOf,
  type DependantFields,
} from '@/modules/onboarding/householdRules';
import { Alert, Button, Card, Input } from '@/ui';

export type AddState = { status: 'ok'; id: string; dependants: DependantView[] } | { status: 'invalid'; fields: DependantFields } | { status: 'error'; message: string };
export type ListState = { dependants: DependantView[] };

export interface HouseholdActions {
  add: (input: { firstName: string; lastName: string; bornOn: string; relation: string; mode: string }) => Promise<AddState>;
  remove: (id: string) => Promise<ListState>;
  finish: (skipped: boolean) => Promise<void>;
}

/**
 * Onboarding step 4, "Who do you look after?". Adding and removing happen in place (the server returns the fresh
 * list). Focus moves to the new row's heading after an add, to the list heading after a remove, and to the first
 * problem after a failed add. "Skip for now" and "Continue" both go to step 5.
 */
export function HouseholdStep({ initial, applicantLastName, actions }: { initial: DependantView[]; applicantLastName: string; actions: HouseholdActions }) {
  const formId = useId();
  const [dependants, setDependants] = useState(initial);
  const [adding, setAdding] = useState(false);
  const [fields, setFields] = useState<DependantFields>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [bornOn, setBornOn] = useState('');
  const [mode, setMode] = useState('manage');
  const [busy, startBusy] = useTransition();
  const [leaving, startLeaving] = useTransition();
  const focusTarget = useRef<string | null>(null);
  const rowRefs = useRef(new Map<string, HTMLHeadingElement>());
  const listHeading = useRef<HTMLHeadingElement>(null);
  const addWrap = useRef<HTMLDivElement>(null);
  const focusAdd = () => addWrap.current?.querySelector('button')?.focus();
  const alertRef = useRef<HTMLDivElement>(null);
  const formRef = useRef<HTMLFormElement>(null);

  const age = /^\d{4}-\d{2}-\d{2}$/.test(bornOn) ? ageOn(bornOn, todayOf(new Date())) : null;
  const canInvite = age !== null && age >= MIN_INVITE_AGE;
  const effectiveMode = mode === 'invite' && !canInvite ? 'manage' : mode;
  const full = dependants.length >= MAX_DEPENDANTS;

  useEffect(() => {
    const target = focusTarget.current;
    if (!target) return;
    focusTarget.current = null;
    if (target === 'list') {
      if (listHeading.current) listHeading.current.focus();
      else focusAdd();
    } else rowRefs.current.get(target)?.focus();
  }, [dependants]);

  function onAdd(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const input = {
      firstName: String(data.get('firstName') ?? ''),
      lastName: String(data.get('lastName') ?? ''),
      bornOn: String(data.get('bornOn') ?? ''),
      relation: String(data.get('relation') ?? ''),
      mode: effectiveMode,
    };
    startBusy(async () => {
      const result = await actions.add(input);
      if (result.status === 'ok') {
        setDependants(result.dependants);
        setFields({});
        setProblem(null);
        setAdding(false);
        setBornOn('');
        setMode('manage');
        focusTarget.current = result.id;
        return;
      }
      if (result.status === 'invalid') {
        setFields(result.fields);
        setProblem(null);
        const first = (['firstName', 'lastName', 'bornOn', 'relation', 'mode'] as const).find((k) => result.fields[k]);
        setTimeout(() => (first ? formRef.current?.querySelector<HTMLElement>(`[name="${first}"]`)?.focus() : alertRef.current?.focus()), 0);
      } else {
        setProblem(result.message);
        setTimeout(() => alertRef.current?.focus(), 0);
      }
    });
  }

  function onRemove(id: string) {
    startBusy(async () => {
      const result = await actions.remove(id);
      setDependants(result.dependants);
      focusTarget.current = 'list';
    });
  }

  return (
    <div className="flex flex-col gap-lg">
      <div className="flex flex-col gap-xs">
        <h1 className="text-h1 text-primary">Who do you look after?</h1>
        <p className="text-body-l text-secondary">Add children or dependants so you can pay for them and manage their accounts. You can skip this and do it later.</p>
      </div>

      {dependants.length > 0 && (
        <section aria-labelledby={`${formId}-list`} className="flex flex-col gap-sm">
          <h2 id={`${formId}-list`} ref={listHeading} tabIndex={-1} className="text-title text-primary">
            Added so far
          </h2>
          <ul className="flex flex-col gap-sm">
            {dependants.map((d) => (
              <li key={d.id}>
                <Card>
                  <div className="flex flex-wrap items-center justify-between gap-md">
                    <div className="flex flex-col">
                      <h3
                        tabIndex={-1}
                        ref={(el) => {
                          if (el) rowRefs.current.set(d.id, el);
                          else rowRefs.current.delete(d.id);
                        }}
                        className="text-title text-primary"
                      >
                        {d.firstName} {d.lastName}
                      </h3>
                      <p className="text-body-s text-secondary">{dependantLine(d)}</p>
                    </div>
                    <Button variant="ghost" size="s" aria-label={`Remove ${d.firstName} ${d.lastName}`} disabled={busy} onClick={() => onRemove(d.id)}>
                      Remove
                    </Button>
                  </div>
                </Card>
              </li>
            ))}
          </ul>
        </section>
      )}

      {adding ? (
        <form ref={formRef} onSubmit={onAdd} noValidate aria-labelledby={`${formId}-title`} className="flex flex-col gap-md rounded-lg border border-line bg-surface p-lg">
          <div className="flex flex-col gap-2xs">
            <h2 id={`${formId}-title`} className="text-title text-primary">
              Add a child or dependant
            </h2>
            <p className="text-body-s text-secondary">You will manage their account until they turn 18.</p>
          </div>
          {problem && (
            <div ref={alertRef} tabIndex={-1}>
              <Alert tone="danger">{problem}</Alert>
            </div>
          )}
          <div className="grid gap-md sm:grid-cols-2">
            <Input label="First name" name="firstName" autoComplete="off" maxLength={60} error={fields.firstName} required />
            <Input label="Last name (optional)" name="lastName" autoComplete="off" maxLength={60} hint={`If you leave it empty we use ${applicantLastName}.`} error={fields.lastName} />
          </div>
          <div className="grid gap-md sm:grid-cols-2">
            <Input label="Date of birth" name="bornOn" type="date" value={bornOn} onChange={(e) => setBornOn(e.target.value)} error={fields.bornOn} required />
            <div className="flex flex-col gap-xs">
              <label htmlFor={`${formId}-relation`} className="text-label text-primary">
                Relation
              </label>
              <select
                id={`${formId}-relation`}
                name="relation"
                defaultValue="daughter"
                aria-invalid={fields.relation ? true : undefined}
                aria-describedby={fields.relation ? `${formId}-relation-error` : undefined}
                className="min-h-11 rounded-md border border-line-input bg-surface px-md py-sm text-body-m text-primary"
              >
                <option value="son">Son</option>
                <option value="daughter">Daughter</option>
                <option value="other">Other</option>
              </select>
              {fields.relation && (
                <p id={`${formId}-relation-error`} className="text-body-s text-danger-text">
                  {fields.relation}
                </p>
              )}
            </div>
          </div>
          <fieldset className="flex flex-col gap-sm" aria-describedby={fields.mode ? `${formId}-mode-error` : undefined}>
            <legend className="mb-xs text-label text-primary">How do you want to add them?</legend>
            {canInvite && (
              <label className={`flex min-h-11 cursor-pointer items-start gap-md rounded-md border px-md py-sm ${effectiveMode === 'invite' ? 'border-brand-text bg-brand-subtle' : 'border-line bg-surface'}`}>
                <input type="radio" name="mode" value="invite" checked={effectiveMode === 'invite'} onChange={() => setMode('invite')} className="mt-xs shrink-0" style={{ width: '1.25rem', height: '1.25rem', accentColor: 'var(--color-action)' }} />
                <span className="flex flex-col">
                  <span className="text-label text-primary">Invite them to create their own account</span>
                  <span className="text-body-s text-secondary">They will get an invitation link.</span>
                </span>
              </label>
            )}
            <label className={`flex min-h-11 cursor-pointer items-start gap-md rounded-md border px-md py-sm ${effectiveMode === 'manage' ? 'border-brand-text bg-brand-subtle' : 'border-line bg-surface'}`}>
              <input type="radio" name="mode" value="manage" checked={effectiveMode === 'manage'} onChange={() => setMode('manage')} className="mt-xs shrink-0" style={{ width: '1.25rem', height: '1.25rem', accentColor: 'var(--color-action)' }} />
              <span className="flex flex-col">
                <span className="text-label text-primary">Keep them as a dependant I manage</span>
                <span className="text-body-s text-secondary">Needs proof of schooling for last expense cover.</span>
              </span>
            </label>
            {fields.mode && (
              <p id={`${formId}-mode-error`} className="text-body-s text-danger-text">
                {fields.mode}
              </p>
            )}
          </fieldset>
          <div className="flex flex-wrap gap-sm">
            <Button variant="primary" type="submit" loading={busy}>
              Add
            </Button>
            <Button
              variant="ghost"
              onClick={() => {
                setAdding(false);
                setFields({});
                setProblem(null);
                setBornOn('');
                setMode('manage');
                setTimeout(focusAdd, 0);
              }}
            >
              Cancel
            </Button>
          </div>
        </form>
      ) : (
        <div ref={addWrap} className="flex flex-col items-start gap-xs">
          <Button variant="secondary" disabled={full} onClick={() => setAdding(true)}>
            Add a child or dependant
          </Button>
          {full && <p className="text-body-s text-secondary">{HOUSEHOLD_MESSAGES.tooMany}</p>}
        </div>
      )}

      <p className="text-body-s text-secondary">When a child turns 18, you get a prompt to hand the account over to them. The committee is told so records stay correct.</p>

      <div className="flex flex-wrap justify-end gap-sm">
        <Button variant="secondary" loading={leaving} onClick={() => startLeaving(() => actions.finish(true))}>
          Skip for now
        </Button>
        <Button variant="primary" loading={leaving} onClick={() => startLeaving(() => actions.finish(false))}>
          Continue
        </Button>
      </div>
    </div>
  );
}
