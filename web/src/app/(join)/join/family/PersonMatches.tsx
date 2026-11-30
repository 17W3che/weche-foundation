'use client';

import type { PersonMatch } from '@/modules/people/search';

/**
 * The "find yourself" list: one radio per person, showing only a short name, the relation text and the household
 * number (that is all the server ever returns).
 */
export function PersonMatches({
  familyLabel,
  matches,
  selectedId,
  onSelect,
}: {
  familyLabel: string;
  matches: readonly PersonMatch[];
  selectedId: string | null;
  onSelect: (personId: string) => void;
}) {
  return (
    <div role="radiogroup" aria-label={`People in ${familyLabel}`} className="flex flex-col gap-sm">
      {matches.map((m) => (
        <label
          key={m.personId}
          className={`flex min-h-11 cursor-pointer items-start gap-md rounded-md border px-md py-sm ${
            selectedId === m.personId ? 'border-brand-text bg-brand-subtle' : 'border-line bg-surface'
          }`}
        >
          <input
            type="radio"
            name="person"
            value={m.personId}
            checked={selectedId === m.personId}
            onChange={() => onSelect(m.personId)}
            className="mt-xs shrink-0"
            style={{ width: '1.25rem', height: '1.25rem', accentColor: 'var(--color-action)' }}
          />
          <span className="flex flex-col">
            <span className="text-label text-primary">{m.displayName}</span>
            <span className="text-body-s text-secondary">
              {m.relationText}
              {m.householdNumber ? ` · Household ${m.householdNumber}` : ''}
            </span>
          </span>
        </label>
      ))}
    </div>
  );
}
