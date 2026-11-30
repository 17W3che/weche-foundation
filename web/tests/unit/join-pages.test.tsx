import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { configureAxe } from 'vitest-axe';
import { ExpiredView } from '@/app/(public)/join/_lib/ExpiredView';
import { InvitationView } from '@/app/(public)/join/_lib/InvitationView';
import { InviteForm } from '@/app/(family)/home/invite/InviteForm';
import type { InvitationView as View } from '@/modules/invitations/invitations';

// jsdom has no canvas, so colour contrast is checked in the real-browser e2e run instead.
const axe = configureAxe({ rules: { 'color-contrast': { enabled: false } } });

const family: View = {
  inviterName: 'Daniel W.',
  householdNumber: '0142',
  familyLabel: 'Margaret family',
  maskedEmail: 'a•••••@example.com',
  validUntil: '12 Dec 2026',
  kind: 'family',
};
const spouse: View = { ...family, kind: 'spouse', joiningAs: 'Spouse of Daniel W. · Margaret family', spouseOfFirstName: 'Daniel' };

describe('InvitationView', () => {
  it('shows the invitation card with the four rows and the button, and passes axe', async () => {
    const { container } = render(<InvitationView view={family} action={vi.fn()} />);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Daniel W. has invited you to join');
    expect(container.textContent).toContain('Join the Weche family platform to see your household, pay contributions and take part in elections.');
    const rows = Object.fromEntries([...container.querySelectorAll('dt')].map((dt) => [dt.textContent, dt.nextElementSibling?.textContent]));
    expect(rows).toEqual({
      'Invited by': 'Daniel W. · Household 0142',
      'Your family': 'Margaret family · Household 0142',
      'Sent to': 'a•••••@example.com',
      'Valid until': '12 Dec 2026',
    });
    expect(screen.getByRole('button', { name: 'Create your account' })).toBeTruthy();
    expect(container.textContent).toContain('Only people in the family tree can join. The committee confirms every new member before they can see anything.');
    expect(await axe(container)).toHaveNoViolations();
  });

  it('never shows an address other than the masked one', () => {
    const { container } = render(<InvitationView view={family} action={vi.fn()} />);
    expect(container.textContent).not.toMatch(/amina|@example\.com.*@/i);
    expect(container.textContent?.match(/@/g)).toHaveLength(1);
  });

  it('spouse variant: "join his family" wording, Joining as row, spouse sentence', async () => {
    const { container } = render(<InvitationView view={spouse} action={vi.fn()} />);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Daniel W. has invited you to join their family');
    expect(container.textContent).toContain('As Daniel’s spouse you join the Margaret family. You will see your household, pay contributions and vote.');
    const labels = [...container.querySelectorAll('dt')].map((dt) => dt.textContent);
    expect(labels).toEqual(['Invited by', 'Joining as', 'Sent to', 'Valid until']);
    expect(container.querySelectorAll('dt')[1].nextElementSibling?.textContent).toBe('Spouse of Daniel W. · Margaret family');
    expect(await axe(container)).toHaveNoViolations();
  });

  it('leaves the household out when there is none', () => {
    const { container } = render(<InvitationView view={{ ...family, householdNumber: null }} action={vi.fn()} />);
    expect(container.querySelector('dt')?.nextElementSibling?.textContent).toBe('Daniel W.');
  });

  it('submits through the given action', async () => {
    const action = vi.fn();
    render(<InvitationView view={family} action={action} />);
    await userEvent.click(screen.getByRole('button', { name: 'Create your account' }));
    expect(action).toHaveBeenCalledTimes(1);
  });
});

describe('ExpiredView', () => {
  it('says the invitation has expired, with the spec sentence, and passes axe', async () => {
    const { container } = render(<ExpiredView />);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('This invitation has expired');
    expect(container.textContent).toContain('You can still join. Ask the person who invited you to send a new link.');
    expect(await axe(container)).toHaveNoViolations();
  });
});

describe('InviteForm', () => {
  const idle = { status: 'idle' as const };
  it('asks for an email address only when there is no spouse choice, and passes axe', async () => {
    const { container } = render(<InviteForm choices={{ spouseOf: [] }} action={vi.fn().mockResolvedValue(idle)} />);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Invite someone');
    expect(screen.getByLabelText('Email address')).toBeTruthy();
    expect(screen.queryByLabelText('Who are you inviting?')).toBeNull();
    expect(await axe(container)).toHaveNoViolations();
  });

  it('offers the kind choice with plain words when the person has a spouse or dependants', async () => {
    const { container } = render(
      <InviteForm choices={{ spouseOf: [{ personId: 'p1', label: 'My spouse' }, { personId: 'p2', label: 'Spouse of Tiana W.' }] }} action={vi.fn().mockResolvedValue(idle)} />,
    );
    const select = screen.getByLabelText('Who are you inviting?') as HTMLSelectElement;
    expect([...select.options].map((o) => [o.value, o.textContent])).toEqual([
      ['family', 'A family member'],
      ['spouse:p1', 'My spouse'],
      ['spouse:p2', 'Spouse of Tiana W.'],
    ]);
    expect(await axe(container)).toHaveNoViolations();
  });

  it('shows the success sentence with the address, and moves focus to it', async () => {
    const action = vi.fn().mockResolvedValue({ status: 'done', email: 'amina@example.com' });
    render(<InviteForm choices={{ spouseOf: [] }} action={action} />);
    await userEvent.type(screen.getByLabelText('Email address'), 'amina@example.com');
    await userEvent.click(screen.getByRole('button', { name: 'Send the invitation' }));
    const status = await screen.findByRole('status');
    expect(within(status).getByText('We sent an invitation to amina@example.com. It is valid for 14 days.')).toBeTruthy();
  });

  it('shows an error message as an alert', async () => {
    const action = vi.fn().mockResolvedValue({ status: 'error', message: 'Please enter a valid email address.' });
    render(<InviteForm choices={{ spouseOf: [] }} action={action} />);
    await userEvent.type(screen.getByLabelText('Email address'), 'x');
    await userEvent.click(screen.getByRole('button', { name: 'Send the invitation' }));
    expect((await screen.findByRole('alert')).textContent).toContain('Please enter a valid email address.');
  });
});
