'use client';

import { useEffect, useId, useRef, useState, useTransition } from 'react';
import type { NameResult } from '@/modules/onboarding/family';
import type { PersonMatch } from '@/modules/people/search';
import { Alert, Button, Card, Input } from '@/ui';
import { FamilyPicker, type FamilyChoice } from './FamilyPicker';
import { PersonMatches } from './PersonMatches';
import { YourName } from './YourName';

export type ChooseState = { status: 'ok' } | { status: 'error'; message: string };
export type SearchState = { status: 'ok'; matches: PersonMatch[] } | { status: 'limited'; message: string } | { status: 'error'; message: string };
/** A successful claim or request redirects to the next step, so only the problems come back. */
export type ClaimState = { status: 'taken' | 'error'; message: string };
export type AskState = { status: 'error'; message: string };

export interface FamilyActions {
  chooseFamily: (familyId: string) => Promise<ChooseState>;
  search: (query: string) => Promise<SearchState>;
  claim: (personId: string) => Promise<ClaimState>;
  askCommittee: (note: string) => Promise<AskState>;
  changeName: (firstName: string, lastName: string) => Promise<NameResult>;
}

const DEBOUNCE_MS = 300;
const NOTE_MAX = 500;

/**
 * Onboarding step 3: choose your family, then find yourself in it. Progressive: the people list appears only once a
 * family is chosen. Searching waits 300 ms after the last key; what comes back is all the server allows (short name,
 * relation text, household number). Claiming and "ask the committee to add you" move on to step 4 on the server.
 */
export function FamilyStep({
  families,
  initialFamilyId,
  firstName,
  lastName,
  actions,
  initialProblem = null,
}: {
  families: readonly FamilyChoice[];
  initialFamilyId: string | null;
  firstName: string;
  lastName: string;
  actions: FamilyActions;
  /** A notice to show on arrival (the request could not be sent because the person was taken meanwhile). */
  initialProblem?: { tone: 'danger' | 'warning'; text: string } | null;
}) {
  const noteId = useId();
  const alertRef = useRef<HTMLDivElement>(null);
  const [familyId, setFamilyId] = useState(initialFamilyId);
  const [query, setQuery] = useState('');
  const [matches, setMatches] = useState<PersonMatch[] | null>(null);
  const [searchNote, setSearchNote] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);
  const [problem, setProblem] = useState<{ tone: 'danger' | 'warning'; text: string } | null>(initialProblem);
  const [note, setNote] = useState('');
  const [noteProblem, setNoteProblem] = useState<string | null>(null);
  const [choosing, startChoosing] = useTransition();
  const [claiming, startClaiming] = useTransition();
  const [asking, startAsking] = useTransition();
  const familyLabel = families.find((f) => f.id === familyId)?.label ?? null;

  // After a refused claim the focus goes to the message, not to the page body (the clicked button is disabled now).
  useEffect(() => {
    if (problem) alertRef.current?.focus();
  }, [problem]);

  useEffect(() => {
    if (!familyId) return;
    let current = true;
    const timer = setTimeout(
      async () => {
        const result = await actions.search(query);
        if (!current) return;
        if (result.status === 'ok') {
          setMatches(result.matches);
          setSearchNote(null);
          setSelected((s) => (result.matches.some((m) => m.personId === s) ? s : null));
        } else {
          setMatches([]);
          setSearchNote(result.message);
          setSelected(null);
        }
      },
      query === '' ? 0 : DEBOUNCE_MS,
    );
    return () => {
      current = false;
      clearTimeout(timer);
    };
    // `actions` are stable server actions; the search reruns for a new family, text or refresh.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [familyId, query, reload]);

  function onChoose(id: string) {
    if (id === familyId) return;
    const before = familyId;
    setFamilyId(id);
    setQuery('');
    setMatches(null);
    setSelected(null);
    setProblem(null);
    startChoosing(async () => {
      const result = await actions.chooseFamily(id);
      if (result.status === 'error') {
        setFamilyId(before);
        setMatches(null);
        setProblem({ tone: 'danger', text: result.message });
      }
    });
  }

  function onClaim() {
    if (!selected) return;
    setProblem(null);
    startClaiming(async () => {
      const result = await actions.claim(selected);
      setProblem({ tone: result.status === 'taken' ? 'warning' : 'danger', text: result.message });
      setSelected(null);
      if (result.status === 'taken') setReload((n) => n + 1);
    });
  }

  function onAsk() {
    setNoteProblem(null);
    setProblem(null);
    startAsking(async () => {
      const result = await actions.askCommittee(note);
      setNoteProblem(result.message);
    });
  }

  return (
    <div className="flex flex-col gap-lg">
      <div className="flex flex-col gap-xs">
        <h1 className="text-h1 text-primary">Choose your family, then find yourself</h1>
        <p className="text-body-l text-secondary">
          The foundation has {families.length} families, one for each child of the grandparents. Choose yours from the list, then find yourself in it.
        </p>
      </div>
      <YourName firstName={firstName} lastName={lastName} save={actions.changeName} />
      <Card>
        <FamilyPicker families={families} value={familyId} onChange={onChoose} disabled={choosing && !familyId} />
      </Card>
      {problem && familyId === null && (
        <div ref={alertRef} tabIndex={-1} className="rounded-md outline-offset-2">
          <Alert tone={problem.tone}>{problem.text}</Alert>
        </div>
      )}

      {familyId && familyLabel && (
        <section aria-labelledby="find-yourself" className="flex flex-col gap-lg">
          <h2 id="find-yourself" className="text-h2 text-primary">
            Find yourself in {familyLabel}
          </h2>
          {problem && (
            <div ref={alertRef} tabIndex={-1} className="rounded-md outline-offset-2">
              <Alert tone={problem.tone}>{problem.text}</Alert>
            </div>
          )}
          <Card>
            <div className="flex flex-col gap-md">
              <Input label="Search by name" type="search" value={query} onChange={(e) => setQuery(e.target.value)} maxLength={60} autoComplete="off" />
              <p role="status" className="text-body-s text-secondary">
                {searchNote ??
                  (matches === null
                    ? ''
                    : matches.length === 0
                      ? 'No one found. Check the spelling, or ask the committee to add you below.'
                      : `${matches.length} ${matches.length === 1 ? 'person' : 'people'} found`)}
              </p>
              {matches !== null && matches.length > 0 && <PersonMatches familyLabel={familyLabel} matches={matches} selectedId={selected} onSelect={setSelected} />}
              <p className="text-body-s text-secondary">Only people in {familyLabel} are shown. Dates of birth, phone numbers and addresses are never shown here.</p>
              <div className="flex justify-end">
                <Button variant="primary" disabled={!selected} loading={claiming} onClick={onClaim}>
                  Continue
                </Button>
              </div>
            </div>
          </Card>
          <Card>
            <div className="flex flex-col gap-md">
              <div className="flex flex-col gap-xs">
                <h3 className="text-h3 text-primary">Not in the list?</h3>
                <p className="text-body-m text-secondary">The committee can add you after checking with your family. This can take a few days.</p>
              </div>
              <div className="flex flex-col gap-xs">
                <label htmlFor={noteId} className="text-label text-primary">
                  Anything the committee should know (optional)
                </label>
                <textarea
                  id={noteId}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  maxLength={NOTE_MAX}
                  rows={3}
                  aria-invalid={noteProblem ? true : undefined}
                  aria-describedby={noteProblem ? `${noteId}-error` : undefined}
                  className={`min-h-11 rounded-md border bg-surface px-md py-sm text-body-m text-primary ${noteProblem ? 'border-danger' : 'border-line-input'}`}
                />
                {noteProblem && (
                  <p id={`${noteId}-error`} className="text-body-s text-danger-text">
                    {noteProblem}
                  </p>
                )}
              </div>
              <div className="flex flex-col items-start gap-xs">
                <Button variant="secondary" loading={asking} onClick={onAsk}>
                  Ask the committee to add you
                </Button>
                <p className="text-body-s text-secondary">Use this if you are not in the list. They will check with your family.</p>
              </div>
            </div>
          </Card>
        </section>
      )}
    </div>
  );
}
