import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { configureAxe } from 'vitest-axe';
import { HouseholdStep, type HouseholdActions } from '@/app/(join)/join/household/HouseholdStep';
import { PreferencesForm } from '@/app/(join)/join/preferences/PreferencesForm';
import type { DependantView } from '@/modules/onboarding/household';
import type { Preferences } from '@/modules/onboarding/preferences';

// jsdom has no canvas, so colour contrast is checked in the real-browser e2e run instead.
const axe = configureAxe({ rules: { 'color-contrast': { enabled: false } } });

const tiana: DependantView = { id: 'd1', firstName: 'Tiana', lastName: 'Wanjiru', relation: 'daughter', mode: 'manage', age: 9 };
const yearsAgo = (n: number) => `${new Date().getUTCFullYear() - n}-01-01`;

function actions(over: Partial<HouseholdActions> = {}): HouseholdActions {
  return {
    add: vi.fn(async () => ({ status: 'ok' as const, id: 'd2', dependants: [tiana, { ...tiana, id: 'd2', firstName: 'Baraka', relation: 'son' }] })),
    remove: vi.fn(async () => ({ dependants: [] })),
    finish: vi.fn(async () => {}),
    ...over,
  };
}

afterEach(() => {
  document.documentElement.removeAttribute('data-text-size');
  document.cookie = 'weche_text=; Max-Age=0; path=/';
});

describe('HouseholdStep', () => {
  it('shows the heading, the list with the age line, and passes axe', async () => {
    const { container } = render(<HouseholdStep initial={[tiana]} applicantLastName="Wanjiru" actions={actions()} />);
    expect(screen.getByRole('heading', { level: 1, name: 'Who do you look after?' })).toBeTruthy();
    expect(screen.getByText('Daughter · age 9 · you manage this account until they turn 18')).toBeTruthy();
    expect(screen.getByText(/When a child turns 18, you get a prompt/)).toBeTruthy();
    expect(await axe(container)).toHaveNoViolations();
  });

  it('opens the add form with the Figma wording and passes axe', async () => {
    const { container } = render(<HouseholdStep initial={[]} applicantLastName="Wanjiru" actions={actions()} />);
    await userEvent.click(screen.getByRole('button', { name: 'Add a child or dependant' }));
    expect(screen.getByText('You will manage their account until they turn 18.')).toBeTruthy();
    expect(screen.getByText('If you leave it empty we use Wanjiru.')).toBeTruthy();
    expect(screen.getByRole('radio', { name: /Keep them as a dependant I manage/ })).toBeTruthy();
    expect(screen.getByText('Needs proof of schooling for last expense cover.')).toBeTruthy();
    expect(await axe(container)).toHaveNoViolations();
  });

  it('offers the invitation only from age 13', async () => {
    render(<HouseholdStep initial={[]} applicantLastName="Wanjiru" actions={actions()} />);
    await userEvent.click(screen.getByRole('button', { name: 'Add a child or dependant' }));
    const dob = screen.getByLabelText('Date of birth');
    expect(screen.queryByLabelText(/Invite them to create their own account/)).toBeNull();
    await userEvent.type(dob, yearsAgo(10));
    expect(screen.queryByLabelText(/Invite them/)).toBeNull();
    await userEvent.clear(dob);
    await userEvent.type(dob, yearsAgo(14));
    expect(screen.getByLabelText(/Invite them to create their own account/)).toBeTruthy();
    expect(screen.getByText('They will get an invitation link.')).toBeTruthy();
  });

  it('adds a dependant, closes the form and moves focus to the new row heading', async () => {
    const a = actions();
    render(<HouseholdStep initial={[tiana]} applicantLastName="Wanjiru" actions={a} />);
    await userEvent.click(screen.getByRole('button', { name: 'Add a child or dependant' }));
    await userEvent.type(screen.getByLabelText('First name'), 'Baraka');
    await userEvent.type(screen.getByLabelText('Date of birth'), yearsAgo(6));
    await userEvent.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(document.activeElement?.textContent).toBe('Baraka Wanjiru'));
    expect(a.add).toHaveBeenCalledWith(expect.objectContaining({ firstName: 'Baraka', relation: 'daughter', mode: 'manage' }));
    expect(screen.queryByRole('form')).toBeNull();
  });

  it('shows a field error tied to its input and focuses it', async () => {
    const a = actions({ add: vi.fn(async () => ({ status: 'invalid' as const, fields: { firstName: 'Enter their first name' } })) });
    const { container } = render(<HouseholdStep initial={[]} applicantLastName="Wanjiru" actions={a} />);
    await userEvent.click(screen.getByRole('button', { name: 'Add a child or dependant' }));
    await userEvent.click(screen.getByRole('button', { name: 'Add' }));
    const input = await screen.findByLabelText('First name');
    await waitFor(() => expect(document.activeElement).toBe(input));
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(document.getElementById(input.getAttribute('aria-describedby') ?? '')?.textContent).toContain('Enter their first name');
    expect(await axe(container)).toHaveNoViolations();
  });

  it('removes a dependant and moves focus to the add button when none are left', async () => {
    const a = actions();
    render(<HouseholdStep initial={[tiana]} applicantLastName="Wanjiru" actions={a} />);
    await userEvent.click(screen.getByRole('button', { name: 'Remove Tiana Wanjiru' }));
    await waitFor(() => expect(document.activeElement?.textContent).toBe('Add a child or dependant'));
    expect(a.remove).toHaveBeenCalledWith('d1');
  });

  it('both Skip for now and Continue finish the step', async () => {
    const a = actions();
    render(<HouseholdStep initial={[]} applicantLastName="Wanjiru" actions={a} />);
    await userEvent.click(screen.getByRole('button', { name: 'Skip for now' }));
    await waitFor(() => expect(a.finish).toHaveBeenCalledWith(true));
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await waitFor(() => expect(a.finish).toHaveBeenCalledWith(false));
  });
});

describe('PreferencesForm', () => {
  const initial: Preferences = { textSize: 'standard', language: 'en', reminders: [], channel: 'email', saved: false };

  it('shows the Figma choices, the email line, and passes axe', async () => {
    const { container } = render(<PreferencesForm initial={initial} maskedEmail="a•••••@example.test" save={vi.fn()} nextHref="/join/review" />);
    expect(screen.getByRole('heading', { level: 1, name: 'Make it comfortable' })).toBeTruthy();
    for (const label of ['Standard', 'Large', 'Extra large', 'English', 'Kiswahili', 'Contributions', 'Events', 'Benevolent fund renewals', 'Elections']) {
      expect(screen.getByLabelText(new RegExp(label))).toBeTruthy();
    }
    expect(screen.getByText('By email to a•••••@example.test')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Continue' })).toBeNull();
    expect(await axe(container)).toHaveNoViolations();
  });

  it('previews the text size at once on the whole page', async () => {
    render(<PreferencesForm initial={initial} maskedEmail="a•••••@example.test" save={vi.fn()} nextHref="/join/review" />);
    await userEvent.click(screen.getByLabelText(/Extra large/));
    expect(document.documentElement.getAttribute('data-text-size')).toBe('extra_large');
  });

  it('saves the choices, shows "Preferences saved" and offers Continue', async () => {
    const save = vi.fn(async () => ({ status: 'ok' as const }));
    const { container } = render(<PreferencesForm initial={initial} maskedEmail="a•••••@example.test" save={save} nextHref="/join/review" />);
    await userEvent.click(screen.getByLabelText(/Large/));
    await userEvent.click(screen.getByLabelText('Kiswahili'));
    await userEvent.click(screen.getByLabelText('Events'));
    await userEvent.click(screen.getByRole('button', { name: 'Save and continue' }));
    expect(await screen.findByText('Preferences saved')).toBeTruthy();
    expect(save).toHaveBeenCalledWith({ textSize: 'large', language: 'sw', reminders: ['events'] });
    expect(screen.getByRole('link', { name: 'Continue' }).getAttribute('href')).toBe('/join/review');
    expect(await axe(container)).toHaveNoViolations();
  });

  it('shows a problem when saving fails', async () => {
    const save = vi.fn(async () => ({ status: 'error' as const, message: 'We could not save your choices. Please try again.' }));
    render(<PreferencesForm initial={initial} maskedEmail="a•••••@example.test" save={save} nextHref="/join/review" />);
    await userEvent.click(screen.getByRole('button', { name: 'Save and continue' }));
    expect(await screen.findByText('We could not save your choices. Please try again.')).toBeTruthy();
    expect(screen.queryByText('Preferences saved')).toBeNull();
  });
});
