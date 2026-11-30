'use client';

import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';

export interface FamilyChoice {
  id: string;
  label: string;
}

const TYPE_AHEAD_MS = 600;

/**
 * "Your family": a select-only combobox (the ARIA "select-only combobox" pattern) over a listbox, not a native
 * select, so the open state matches the Figma "dropdown open" screen. Focus stays on the combobox; the highlighted
 * option is announced through aria-activedescendant.
 *
 * Keys: Arrow Down / Up (or Alt+Down, Enter, Space) open it; Arrow Down / Up move; Home / End jump; typing the first
 * letters jumps to a family (the same letter again moves on to the next one); Enter or Space chooses; Escape or Tab
 * closes without choosing. Clicking an option chooses it.
 */
export function FamilyPicker({
  families,
  value,
  onChange,
  disabled = false,
}: {
  families: readonly FamilyChoice[];
  value: string | null;
  onChange: (familyId: string) => void;
  disabled?: boolean;
}) {
  const base = useId();
  const labelId = `${base}-label`;
  const listId = `${base}-list`;
  const hintId = `${base}-hint`;
  const optionId = (i: number) => `${base}-option-${i}`;

  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const typed = useRef({ text: '', at: 0 });
  const selectedIndex = families.findIndex((f) => f.id === value);
  const last = families.length - 1;

  useEffect(() => {
    if (open) document.getElementById(optionId(active))?.scrollIntoView?.({ block: 'nearest' });
    // optionId is derived from `base`, which never changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, active]);

  function openAt(index: number) {
    setActive(Math.min(Math.max(index, 0), last));
    setOpen(true);
  }

  function choose(index: number) {
    setOpen(false);
    const family = families[index];
    if (family) onChange(family.id);
  }

  /** The index of the next family whose name starts with the letters typed so far. */
  function typeAhead(key: string, from: number): number {
    const now = Date.now();
    const text = now - typed.current.at > TYPE_AHEAD_MS ? key : typed.current.text + key;
    typed.current = { text, at: now };
    const repeated = text.length > 1 && [...text].every((c) => c === text[0]);
    const needle = (repeated ? text[0] : text).toLowerCase();
    // One letter (or the same letter again) moves on from the current family; a longer word starts at it.
    const start = text.length === 1 || repeated ? from + 1 : from;
    for (let step = 0; step < families.length; step++) {
      const i = (start + step) % families.length;
      if (families[i].label.toLowerCase().startsWith(needle)) return i;
    }
    return from;
  }

  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (disabled || event.ctrlKey || event.metaKey) return;
    const { key } = event;
    if (!open) {
      if (key === 'ArrowDown' || key === 'ArrowUp' || key === 'Enter' || key === ' ') {
        event.preventDefault();
        openAt(key === 'ArrowUp' && selectedIndex < 0 ? last : Math.max(selectedIndex, 0));
      } else if (key === 'Home' || key === 'End') {
        event.preventDefault();
        openAt(key === 'Home' ? 0 : last);
      } else if (key.length === 1 && key !== ' ') {
        event.preventDefault();
        openAt(typeAhead(key, selectedIndex));
      }
      return;
    }
    switch (key) {
      case 'ArrowDown':
        event.preventDefault();
        setActive((a) => Math.min(a + 1, last));
        break;
      case 'ArrowUp':
        event.preventDefault();
        setActive((a) => Math.max(a - 1, 0));
        break;
      case 'Home':
        event.preventDefault();
        setActive(0);
        break;
      case 'End':
        event.preventDefault();
        setActive(last);
        break;
      case 'PageDown':
        event.preventDefault();
        setActive((a) => Math.min(a + 10, last));
        break;
      case 'PageUp':
        event.preventDefault();
        setActive((a) => Math.max(a - 10, 0));
        break;
      case 'Enter':
      case ' ':
        event.preventDefault();
        choose(active);
        break;
      case 'Escape':
        event.preventDefault();
        setOpen(false);
        break;
      case 'Tab':
        setOpen(false);
        break;
      default:
        if (key.length === 1) {
          event.preventDefault();
          setActive(typeAhead(key, active));
        }
    }
  }

  return (
    <div className="relative flex flex-col gap-xs">
      <span id={labelId} className="text-label text-primary">
        Your family
      </span>
      <button
        type="button"
        role="combobox"
        aria-labelledby={labelId}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-activedescendant={open ? optionId(active) : undefined}
        aria-describedby={open ? hintId : undefined}
        disabled={disabled}
        onKeyDown={onKeyDown}
        onClick={() => (open ? setOpen(false) : openAt(Math.max(selectedIndex, 0)))}
        onBlur={() => setOpen(false)}
        className="flex min-h-11 items-center justify-between gap-md rounded-md border border-line-input bg-surface px-md py-sm text-left text-body-m text-primary disabled:cursor-not-allowed disabled:opacity-50"
      >
        <span>{selectedIndex >= 0 ? families[selectedIndex].label : 'Choose your family'}</span>
        <svg aria-hidden="true" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" className="shrink-0 text-secondary">
          <path d={open ? 'm6 15 6-6 6 6' : 'm6 9 6 6 6-6'} strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      {open && (
        <div className="absolute top-full left-0 z-10 mt-xs w-full rounded-lg border border-line bg-surface py-xs shadow-[var(--shadow-overlay)]">
          <ul role="listbox" id={listId} aria-labelledby={labelId} className="flex flex-col">
            {families.map((family, i) => (
              <li
                key={family.id}
                id={optionId(i)}
                role="option"
                aria-selected={i === selectedIndex}
                // Keeps focus on the combobox, so the click is not lost to a blur.
                onMouseDown={(e) => e.preventDefault()}
                onMouseMove={() => setActive(i)}
                onClick={() => choose(i)}
                className={`flex min-h-11 cursor-pointer items-center justify-between gap-md px-md text-body-m text-primary ${
                  i === active ? 'bg-brand-subtle' : ''
                } ${i === selectedIndex ? 'font-medium' : ''}`}
              >
                {family.label}
                {i === selectedIndex && (
                  <svg aria-hidden="true" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" className="text-brand-text">
                    <path d="m5 12.5 4.5 4.5L19 7.5" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                )}
              </li>
            ))}
          </ul>
          <p id={hintId} className="border-t border-line px-md pt-sm pb-xs text-body-s text-secondary">
            {families.length} families · use arrow keys, then Enter
          </p>
        </div>
      )}
    </div>
  );
}
