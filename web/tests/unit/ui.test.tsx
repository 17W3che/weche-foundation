import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { configureAxe } from 'vitest-axe';

// jsdom has no canvas, so colour contrast cannot be computed here; token contrast is covered by tokens.test.ts.
const axe = configureAxe({ rules: { 'color-contrast': { enabled: false } } });
import { Alert, Badge, Button, Card, Input, Modal } from '@/ui';

describe('Button', () => {
  it('loading sets aria-busy and ignores clicks', async () => {
    const onClick = vi.fn();
    render(<Button variant="primary" loading onClick={onClick}>Save</Button>);
    const btn = screen.getByRole('button', { name: /save/i });
    expect(btn.getAttribute('aria-busy')).toBe('true');
    await userEvent.click(btn);
    expect(onClick).not.toHaveBeenCalled();
  });

  it('calls onClick when idle', async () => {
    const onClick = vi.fn();
    render(<Button variant="secondary" onClick={onClick}>Go</Button>);
    await userEvent.click(screen.getByRole('button', { name: 'Go' }));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('disabled is not focusable', async () => {
    render(<Button variant="primary" disabled>Save</Button>);
    await userEvent.tab();
    expect(document.activeElement).toBe(document.body);
  });
});

describe('Button sizes', () => {
  it('both sizes carry the 44px minimum', () => {
    render(
      <>
        <Button variant="primary">M</Button>
        <Button variant="primary" size="s">S</Button>
      </>,
    );
    expect(screen.getByRole('button', { name: 'M' }).className).toContain('min-h-11');
    expect(screen.getByRole('button', { name: 'S' }).className).toContain('min-h-11');
  });
});

describe('Input', () => {
  it('requires a label at the type level', () => {
    // @ts-expect-error label is required
    const el = <Input name="x" />;
    expect(el).toBeTruthy();
  });

  it('renders a visible label linked to the input', () => {
    render(<Input label="Email address" />);
    expect(screen.getByLabelText('Email address')).toBeTruthy();
  });

  it('exposes error and hint via aria-describedby and aria-invalid', () => {
    render(<Input label="Email" hint="We never share it" error="Enter a valid email" />);
    const input = screen.getByLabelText('Email');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    const ids = (input.getAttribute('aria-describedby') ?? '').split(' ');
    const text = ids.map((id) => document.getElementById(id)?.textContent);
    expect(text).toContain('Enter a valid email');
    expect(text).toContain('We never share it');
  });

  it('is not invalid without an error', () => {
    render(<Input label="Email" />);
    expect(screen.getByLabelText('Email').getAttribute('aria-invalid')).toBeNull();
  });
});

describe('Alert', () => {
  it('danger uses role=alert', () => {
    render(<Alert tone="danger">Something went wrong</Alert>);
    expect(screen.getByRole('alert').textContent).toContain('Something went wrong');
  });
  it.each(['success', 'warning', 'info'] as const)('%s uses role=status', (tone) => {
    render(<Alert tone={tone} title="Heads up">Details</Alert>);
    expect(screen.getByRole('status')).toBeTruthy();
  });
  it('has an icon alongside the text', () => {
    render(<Alert tone="info">Hello</Alert>);
    expect(screen.getByRole('status').querySelector('svg[aria-hidden="true"]')).toBeTruthy();
  });
});

function ModalHarness({ onClose }: { onClose?: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button onClick={() => setOpen(true)}>Open it</button>
      <Modal
        open={open}
        title="Confirm"
        onClose={() => {
          onClose?.();
          setOpen(false);
        }}
      >
        <button>First</button>
        <button>Last</button>
      </Modal>
    </>
  );
}

describe('Modal', () => {
  it('renders nothing when closed and is aria-modal when open', async () => {
    render(<ModalHarness />);
    expect(screen.queryByRole('dialog')).toBeNull();
    await userEvent.click(screen.getByText('Open it'));
    const dialog = screen.getByRole('dialog', { name: 'Confirm' });
    expect(dialog.getAttribute('aria-modal')).toBe('true');
  });

  it('moves focus in and Tab cycles inside', async () => {
    render(<ModalHarness />);
    await userEvent.click(screen.getByText('Open it'));
    const dialog = screen.getByRole('dialog');
    expect(dialog.contains(document.activeElement)).toBe(true);
    for (let i = 0; i < 6; i++) {
      await userEvent.tab();
      expect(dialog.contains(document.activeElement)).toBe(true);
    }
    for (let i = 0; i < 6; i++) {
      await userEvent.tab({ shift: true });
      expect(dialog.contains(document.activeElement)).toBe(true);
    }
  });

  it('Escape calls onClose and focus returns to the trigger', async () => {
    const onClose = vi.fn();
    render(<ModalHarness onClose={onClose} />);
    const trigger = screen.getByText('Open it');
    await userEvent.click(trigger);
    await userEvent.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });
});

describe('Modal robustness', () => {
  it('Escape closes when focus is on document.body', async () => {
    const onClose = vi.fn();
    render(<Modal open title="T" onClose={onClose}><button>A</button></Modal>);
    (document.activeElement as HTMLElement).blur();
    expect(document.activeElement).toBe(document.body);
    await userEvent.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('focus moved outside is pulled back in', () => {
    render(
      <>
        <button>Outside</button>
        <Modal open title="T" onClose={() => {}}><button>A</button></Modal>
      </>,
    );
    screen.getByText('Outside').focus();
    expect(screen.getByRole('dialog').contains(document.activeElement)).toBe(true);
  });

  it('wraps both ways', async () => {
    render(<Modal open title="T" onClose={() => {}}><button>First</button><button>Last</button></Modal>);
    expect(document.activeElement).toBe(screen.getByText('First'));
    await userEvent.tab({ shift: true });
    expect(document.activeElement).toBe(screen.getByText('Last'));
    await userEvent.tab();
    expect(document.activeElement).toBe(screen.getByText('First'));
  });

  it('an autoFocus child does not break restoration to the trigger', async () => {
    function H() {
      const [o, setO] = useState(false);
      return (
        <>
          <button onClick={() => setO(true)}>Open it</button>
          <Modal open={o} title="T" onClose={() => setO(false)}>
            <input aria-label="Name" autoFocus />
          </Modal>
        </>
      );
    }
    render(<H />);
    const trigger = screen.getByText('Open it');
    await userEvent.click(trigger);
    expect(document.activeElement).toBe(screen.getByLabelText('Name'));
    await userEvent.keyboard('{Escape}');
    expect(document.activeElement).toBe(trigger);
  });
});

describe('accessibility (axe)', () => {
  it('every component has no violations', async () => {
    const { container } = render(
      <main>
        <Button variant="primary">Primary</Button>
        <Button variant="secondary" size="s">Secondary</Button>
        <Button variant="ghost">Ghost</Button>
        <Button variant="danger" loading>Delete</Button>
        <Button variant="primary" disabled>Disabled</Button>
        <Input label="Email" hint="Hint" error="Bad email" type="email" />
        <Alert tone="danger" title="Error">Failed</Alert>
        <Alert tone="success">Saved</Alert>
        <Alert tone="warning">Careful</Alert>
        <Alert tone="info">FYI</Alert>
        <Badge tone="success">Active</Badge>
        <Badge tone="danger">Overdue</Badge>
        <Card>Card body</Card>
      </main>,
    );
    expect(await axe(container)).toHaveNoViolations();
  });

  it('open Modal has no violations', async () => {
    render(
      <Modal open title="Confirm" onClose={() => {}}>
        <p>Are you sure?</p>
        <Button variant="primary">Yes</Button>
      </Modal>,
    );
    expect(await axe(screen.getByRole('dialog'))).toHaveNoViolations();
  });
});
