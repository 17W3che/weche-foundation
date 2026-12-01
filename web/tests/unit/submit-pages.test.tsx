import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { configureAxe } from 'vitest-axe';
import { ReviewSummary } from '@/app/(join)/join/review/ReviewSummary';
import { SendToCommittee } from '@/app/(join)/join/review/SendToCommittee';
import { Conversation } from '@/app/(join)/join/waiting/Conversation';
import { ReplyForm } from '@/app/(join)/join/waiting/ReplyForm';
import { Timeline } from '@/app/(join)/join/waiting/Timeline';
import type { ReviewSummary as Summary } from '@/modules/onboarding/review';
import { formatDay } from '@/modules/onboarding/waiting';

// jsdom has no canvas, so colour contrast is checked in the real-browser e2e run instead.
const axe = configureAxe({ rules: { 'color-contrast': { enabled: false } } });

const summary: Summary = {
  fullName: 'Amina Wanjiru',
  familyLabel: 'David family',
  who: { kind: 'person', displayName: 'Amina W.', relationText: 'Child of Daniel D.' },
  dependants: ['Tiana Wanjiru', 'Baraka Otieno'],
  preferences: { textSize: 'large', language: 'sw', reminders: ['events', 'contributions'], channel: 'email', saved: true },
};

describe('ReviewSummary', () => {
  it('reads back every step with a link to change it, and passes axe', async () => {
    const { container } = render(<ReviewSummary summary={summary} />);
    expect(screen.getByText('Amina Wanjiru')).toBeTruthy();
    expect(screen.getByText('David family')).toBeTruthy();
    expect(screen.getByText('Child of Daniel D.')).toBeTruthy();
    expect(screen.getByText('2 people you look after')).toBeTruthy();
    expect(screen.getByText('Tiana Wanjiru, Baraka Otieno')).toBeTruthy();
    expect(screen.getByText('Text size: Large')).toBeTruthy();
    expect(screen.getByText('Language: Kiswahili')).toBeTruthy();
    expect(screen.getByText('Reminders by email: Contributions, Events')).toBeTruthy();
    const href = (name: string) => screen.getByRole('link', { name }).getAttribute('href');
    expect(href('Change your name')).toBe('/join/family');
    expect(href('Change your family')).toBe('/join/family');
    expect(href('Change who you are')).toBe('/join/family');
    expect(href('Change your household')).toBe('/join/household');
    expect(href('Change your preferences')).toBe('/join/preferences');
    expect(await axe(container)).toHaveNoViolations();
  });

  it('says what happens for an "add me" request and a spouse invitation', () => {
    const { rerender } = render(<ReviewSummary summary={{ ...summary, who: { kind: 'add' }, dependants: [] }} />);
    expect(screen.getByText('The committee will add you after checking with your family')).toBeTruthy();
    expect(screen.getByText('No children or dependants added')).toBeTruthy();
    rerender(<ReviewSummary summary={{ ...summary, who: { kind: 'spouse', text: 'Spouse of Daniel D.' } }} />);
    expect(screen.getByText('Spouse of Daniel D.')).toBeTruthy();
  });

  it('shows the defaults plainly when preferences were not saved', () => {
    render(<ReviewSummary summary={{ ...summary, preferences: { textSize: 'standard', language: 'en', reminders: [], channel: 'email', saved: false } }} />);
    expect(screen.getByText('Reminders by email: None')).toBeTruthy();
    expect(screen.getByText('You have not chosen yet, so we use these.')).toBeTruthy();
  });
});

describe('SendToCommittee', () => {
  it('sends once, even when clicked twice quickly', async () => {
    let finish: () => void = () => {};
    const send = vi.fn(() => new Promise<undefined>((resolve) => (finish = () => resolve(undefined))));
    render(<SendToCommittee send={send} />);
    const button = screen.getByRole('button', { name: 'Send to the committee' });
    await userEvent.dblClick(button);
    expect(send).toHaveBeenCalledTimes(1);
    finish();
  });

  it('shows a failure and lets the person try again', async () => {
    const send = vi.fn(async () => ({ status: 'error' as const, message: 'We could not send your request. Please try again in a few minutes.' }));
    render(<SendToCommittee send={send} />);
    await userEvent.click(screen.getByRole('button', { name: 'Send to the committee' }));
    expect(await screen.findByText('We could not send your request. Please try again in a few minutes.')).toBeTruthy();
    await waitFor(() => expect((screen.getByRole('button', { name: 'Send to the committee' }) as HTMLButtonElement).disabled).toBe(false));
  });
});

describe('waiting page parts', () => {
  it('Timeline has the three Figma lines', async () => {
    const { container } = render(<Timeline sentOn="28 Nov 2026" />);
    expect(screen.getByText('Request sent 28 Nov 2026')).toBeTruthy();
    expect(screen.getByText('Two committee members must agree. Usually within 2 days.')).toBeTruthy();
    expect(screen.getByText('You will get a welcome message')).toBeTruthy();
    expect(await axe(container)).toHaveNoViolations();
  });

  it('Conversation lists messages in the order given as plain text', async () => {
    const at = new Date('2026-11-28T10:00:00Z');
    const { container } = render(
      <Conversation
        messages={[
          { id: '1', kind: 'question', body: 'Which household? <b>bold</b>', createdAt: at },
          { id: '2', kind: 'reply', body: 'The Nairobi one.', createdAt: at },
        ]}
      />,
    );
    const items = screen.getAllByRole('listitem');
    expect(items[0].textContent).toContain('The committee');
    expect(items[0].textContent).toContain('Which household? <b>bold</b>');
    expect(container.querySelector('b')).toBeNull();
    expect(items[1].textContent).toContain('You');
    expect(await axe(container)).toHaveNoViolations();
  });

  it('formatDay writes 28 Nov 2026', () => {
    expect(formatDay(new Date('2026-11-28T23:30:00Z'))).toBe('28 Nov 2026');
  });
});

describe('ReplyForm', () => {
  it('has a labelled box with a counter, and passes axe', async () => {
    const { container } = render(<ReplyForm reply={vi.fn()} />);
    expect(screen.getByLabelText('Your reply')).toBeTruthy();
    await userEvent.type(screen.getByLabelText('Your reply'), 'Hello');
    expect(screen.getByText('5 of 2000 characters')).toBeTruthy();
    expect(await axe(container)).toHaveNoViolations();
  });

  it('refuses an empty reply without calling the server and puts focus on the box', async () => {
    const reply = vi.fn();
    render(<ReplyForm reply={reply} />);
    await userEvent.click(screen.getByRole('button', { name: 'Send reply' }));
    expect(reply).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toBe('Write your reply before you send it');
    expect(document.activeElement).toBe(screen.getByLabelText('Your reply'));
  });

  it('sends the text and shows a server problem', async () => {
    const reply = vi.fn(async () => ({ status: 'error' as const, message: 'We could not send your reply. Please try again in a few minutes.' }));
    render(<ReplyForm reply={reply} />);
    await userEvent.type(screen.getByLabelText('Your reply'), 'The Nairobi one.');
    await userEvent.click(screen.getByRole('button', { name: 'Send reply' }));
    expect(reply).toHaveBeenCalledWith('The Nairobi one.');
    expect(await screen.findByText('We could not send your reply. Please try again in a few minutes.')).toBeTruthy();
  });
});
