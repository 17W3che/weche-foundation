import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { configureAxe } from 'vitest-axe';
import { AddPersonForm } from '@/app/(committee)/overview/requests/[id]/AddPersonForm';
import { ApproveForm, AskForm, RejectForm } from '@/app/(committee)/overview/requests/[id]/DecisionPanel';
import { StatusBadge } from '@/app/(committee)/overview/requests/StatusBadge';

// jsdom has no canvas, so colour contrast is checked in the real-browser e2e run instead.
const axe = configureAxe({ rules: { 'color-contrast': { enabled: false } } });

describe('committee decision forms', () => {
  it('approve sends once and shows a problem that comes back', async () => {
    const approve = vi.fn(async () => ({ status: 'error' as const, message: 'You have already decided on this request.' }));
    const { container } = render(<ApproveForm name="Amina Wanjiru" approve={approve} />);
    await userEvent.click(screen.getByRole('button', { name: 'Approve' }));
    expect(approve).toHaveBeenCalledTimes(1);
    expect(await screen.findByText('You have already decided on this request.')).toBeTruthy();
    expect(await axe(container)).toHaveNoViolations();
  });

  it('reject needs a reason, counts characters and passes axe', async () => {
    const reject = vi.fn(async () => undefined);
    const { container } = render(<RejectForm max={500} reject={reject} />);
    await userEvent.click(screen.getByRole('button', { name: 'Reject request' }));
    expect(screen.getByText('Write the reason the applicant will read')).toBeTruthy();
    expect(reject).not.toHaveBeenCalled();
    const box = screen.getByLabelText('Reason for rejecting');
    expect(document.activeElement).toBe(box);
    expect(box.getAttribute('aria-invalid')).toBe('true');
    expect(await axe(container)).toHaveNoViolations();
    await userEvent.type(box, 'Not known');
    expect(screen.getByText('9 of 500 characters')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Reject request' }));
    await waitFor(() => expect(reject).toHaveBeenCalledWith('Not known'));
  });

  it('ask needs a question and passes axe', async () => {
    const ask = vi.fn(async () => undefined);
    const { container } = render(<AskForm max={2000} ask={ask} />);
    await userEvent.click(screen.getByRole('button', { name: 'Send question' }));
    expect(screen.getByText('Write your question before you send it')).toBeTruthy();
    await userEvent.type(screen.getByLabelText('Your question'), 'Which household?');
    await userEvent.click(screen.getByRole('button', { name: 'Send question' }));
    await waitFor(() => expect(ask).toHaveBeenCalledWith('Which household?'));
    expect(await axe(container)).toHaveNoViolations();
  });

  it('add the person: prefilled names, household choices, passes axe', async () => {
    const action = vi.fn(async () => undefined);
    const { container } = render(<AddPersonForm action={action} firstName="Amina" lastName="Wanjiru" households={[{ id: 'h1', number: '0100' }]} />);
    expect((screen.getByLabelText('First name') as HTMLInputElement).value).toBe('Amina');
    expect((screen.getByLabelText('Last name') as HTMLInputElement).value).toBe('Wanjiru');
    const select = screen.getByLabelText('Household');
    expect([...select.querySelectorAll('option')].map((o) => o.textContent)).toEqual(['No household yet', 'A new household', 'Household 0100']);
    expect(await axe(container)).toHaveNoViolations();
  });

  it('status badges say where each request stands', () => {
    render(
      <div>
        <StatusBadge status="submitted" />
        <StatusBadge status="question" />
        <StatusBadge status="approved" />
        <StatusBadge status="rejected" />
      </div>,
    );
    for (const text of ['Needs a decision', 'Waiting for the applicant', 'Approved', 'Rejected']) expect(screen.getByText(text)).toBeTruthy();
  });
});
