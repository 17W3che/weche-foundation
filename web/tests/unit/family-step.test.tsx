import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { configureAxe } from 'vitest-axe';
import { FamilyPicker } from '@/app/(join)/join/family/FamilyPicker';
import { FamilyStep, type FamilyActions } from '@/app/(join)/join/family/FamilyStep';
import { PersonMatches } from '@/app/(join)/join/family/PersonMatches';
import { SpouseFamily } from '@/app/(join)/join/family/SpouseFamily';
import { YourName } from '@/app/(join)/join/family/YourName';

// jsdom has no canvas, so colour contrast is checked in the real-browser e2e run instead.
const axe = configureAxe({ rules: { 'color-contrast': { enabled: false } } });

const NAMES = ['William', 'David', 'Mary', 'Salome', 'Tabitha', 'Elizabeth', 'Margaret', 'Martin', 'Ruth', 'George', 'Stephen', 'Sarah', 'Beth', 'Henry', 'Peter'];
const FAMILIES = NAMES.map((name) => ({ id: `id-${name.toLowerCase()}`, label: `${name} family` }));

describe('FamilyPicker', () => {
  function setup(value: string | null = null) {
    const onChange = vi.fn();
    const view = render(<FamilyPicker families={FAMILIES} value={value} onChange={onChange} />);
    return { onChange, ...view, box: screen.getByRole('combobox', { name: 'Your family' }) };
  }

  it('starts closed, with a prompt, as a real combobox', () => {
    const { box } = setup();
    expect(box.textContent).toContain('Choose your family');
    expect(box.getAttribute('aria-expanded')).toBe('false');
    expect(box.getAttribute('aria-haspopup')).toBe('listbox');
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('opens on click with the 15 families in order and the hint from the design', async () => {
    const { box } = setup();
    await userEvent.click(box);
    expect(box.getAttribute('aria-expanded')).toBe('true');
    const list = screen.getByRole('listbox', { name: 'Your family' });
    expect(box.getAttribute('aria-controls')).toBe(list.id);
    const options = within(list).getAllByRole('option');
    expect(options.map((o) => o.textContent)).toEqual(NAMES.map((n) => `${n} family`));
    expect(screen.getByText('15 families · use arrow keys, then Enter')).toBeTruthy();
  });

  it('moves with the arrow keys, Home and End, and picks with Enter', async () => {
    const { box, onChange } = setup();
    box.focus();
    await userEvent.keyboard('{ArrowDown}');
    expect(box.getAttribute('aria-expanded')).toBe('true');
    const active = () => document.getElementById(box.getAttribute('aria-activedescendant') ?? '')?.textContent;
    expect(active()).toBe('William family');
    await userEvent.keyboard('{ArrowDown}{ArrowDown}');
    expect(active()).toBe('Mary family');
    await userEvent.keyboard('{ArrowUp}');
    expect(active()).toBe('David family');
    await userEvent.keyboard('{End}');
    expect(active()).toBe('Peter family');
    await userEvent.keyboard('{ArrowDown}');
    expect(active()).toBe('Peter family'); // stops at the end
    await userEvent.keyboard('{Home}');
    expect(active()).toBe('William family');
    await userEvent.keyboard('{ArrowDown}{Enter}');
    expect(onChange).toHaveBeenCalledExactlyOnceWith('id-david');
    expect(box.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('starts from the chosen family and marks it selected', async () => {
    const { box } = setup('id-margaret');
    expect(box.textContent).toContain('Margaret family');
    await userEvent.click(box);
    const margaret = screen.getByRole('option', { name: 'Margaret family' });
    expect(margaret.getAttribute('aria-selected')).toBe('true');
    expect(screen.getAllByRole('option').filter((o) => o.getAttribute('aria-selected') === 'true')).toHaveLength(1);
    expect(document.getElementById(box.getAttribute('aria-activedescendant') ?? '')).toBe(margaret);
  });

  it('Escape closes without choosing, Tab closes and leaves', async () => {
    const { box, onChange } = setup();
    box.focus();
    await userEvent.keyboard('{ArrowDown}{ArrowDown}{Escape}');
    expect(box.getAttribute('aria-expanded')).toBe('false');
    expect(onChange).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(box);
    await userEvent.keyboard('{ArrowDown}{Tab}');
    expect(box.getAttribute('aria-expanded')).toBe('false');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('jumps to a family by typing its first letters', async () => {
    const { box, onChange } = setup();
    box.focus();
    await userEvent.keyboard('marg');
    expect(document.getElementById(box.getAttribute('aria-activedescendant') ?? '')?.textContent).toBe('Margaret family');
    await userEvent.keyboard('{Enter}');
    expect(onChange).toHaveBeenLastCalledWith('id-margaret');
  });

  it('typing the same letter again moves to the next family starting with it, and wraps', async () => {
    const second = setup();
    second.box.focus();
    await userEvent.keyboard('s');
    const name = () => document.getElementById(second.box.getAttribute('aria-activedescendant') ?? '')?.textContent;
    expect(name()).toBe('Salome family');
    await userEvent.keyboard('s');
    expect(name()).toBe('Stephen family');
    await userEvent.keyboard('s');
    expect(name()).toBe('Sarah family');
    await userEvent.keyboard('s');
    expect(name()).toBe('Salome family');
  });

  it('chooses by clicking an option', async () => {
    const { box, onChange } = setup();
    await userEvent.click(box);
    await userEvent.click(screen.getByRole('option', { name: 'Ruth family' }));
    expect(onChange).toHaveBeenCalledExactlyOnceWith('id-ruth');
    expect(box.getAttribute('aria-expanded')).toBe('false');
  });

  it('can be disabled while a choice is saved', () => {
    render(<FamilyPicker families={FAMILIES} value={null} onChange={vi.fn()} disabled />);
    expect((screen.getByRole('combobox') as HTMLButtonElement).disabled).toBe(true);
  });

  it('passes axe closed and open', async () => {
    const { container, box } = setup('id-david');
    expect(await axe(container)).toHaveNoViolations();
    await userEvent.click(box);
    expect(await axe(container)).toHaveNoViolations();
  });
});

describe('PersonMatches', () => {
  const matches = [
    { personId: 'p1', displayName: 'Amina W.', relationText: 'Child of Samuel W. (late) and Grace W.', householdNumber: '0210' },
    { personId: 'p2', displayName: 'Amina W.', relationText: 'Child of Peter W. and Jane W.', householdNumber: '0344' },
    { personId: 'p3', displayName: 'Amina O.', relationText: 'Family member', householdNumber: null },
  ];

  it('lists a radio per person with name, relation and household number only', async () => {
    const onSelect = vi.fn();
    const { container } = render(<PersonMatches familyLabel="Margaret family" matches={matches} selectedId={null} onSelect={onSelect} />);
    const group = screen.getByRole('radiogroup', { name: 'People in Margaret family' });
    const radios = within(group).getAllByRole('radio');
    expect(radios).toHaveLength(3);
    expect(screen.getByRole('radio', { name: /Amina W\..*Child of Samuel W\. \(late\) and Grace W\..*Household 0210/ })).toBeTruthy();
    expect(screen.getByRole('radio', { name: /Amina O\..*Family member/ })).toBeTruthy();
    expect(screen.queryByText(/Household null/)).toBeNull();
    await userEvent.click(radios[1]);
    expect(onSelect).toHaveBeenCalledWith('p2');
    expect(await axe(container)).toHaveNoViolations();
  });

  it('marks the selected person', () => {
    render(<PersonMatches familyLabel="Margaret family" matches={matches} selectedId="p3" onSelect={vi.fn()} />);
    expect((screen.getByRole('radio', { name: /Amina O\./ }) as HTMLInputElement).checked).toBe(true);
  });
});

describe('YourName', () => {
  it('shows the name, lets it be changed, and shows the saved name', async () => {
    const save = vi.fn(async (first: string, last: string) => ({ status: 'ok' as const, firstName: first, lastName: last }));
    const { container } = render(<YourName firstName="Amina" lastName="Wanjiru" save={save} />);
    expect(screen.getByText('Amina Wanjiru')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Change your name' }));
    const first = screen.getByLabelText('First name');
    const last = screen.getByLabelText('Last name');
    expect((first as HTMLInputElement).value).toBe('Amina');
    expect((first as HTMLInputElement).maxLength).toBe(60);
    expect(await axe(container)).toHaveNoViolations();
    await userEvent.clear(first);
    await userEvent.type(first, 'Amina Grace');
    await userEvent.clear(last);
    await userEvent.type(last, 'Wanjiru-Dexample');
    await userEvent.click(screen.getByRole('button', { name: 'Save name' }));
    expect(save).toHaveBeenCalledWith('Amina Grace', 'Wanjiru-Dexample');
    expect(await screen.findByText('Amina Grace Wanjiru-Dexample')).toBeTruthy();
    expect(screen.queryByLabelText('First name')).toBeNull();
  });

  it('shows the field errors and keeps the form open', async () => {
    const save = vi.fn(async () => ({ status: 'invalid' as const, fields: { firstName: 'Enter your first name as in the family records' } }));
    render(<YourName firstName="Amina" lastName="Wanjiru" save={save} />);
    await userEvent.click(screen.getByRole('button', { name: 'Change your name' }));
    await userEvent.clear(screen.getByLabelText('First name'));
    await userEvent.click(screen.getByRole('button', { name: 'Save name' }));
    expect(await screen.findByText('Enter your first name as in the family records')).toBeTruthy();
    expect(screen.getByLabelText('First name').getAttribute('aria-invalid')).toBe('true');
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByText('Amina Wanjiru')).toBeTruthy();
  });
});

describe('SpouseFamily', () => {
  it('shows the marriage screen from the design with neutral wording', async () => {
    const { container } = render(<SpouseFamily familyLabel="David family" spouseName="Daniel D." confirm={vi.fn()} />);
    expect(screen.getByRole('heading', { level: 1, name: 'You are joining David family' })).toBeTruthy();
    expect(screen.getByText('Because you are married to Daniel D., you join their family. There is nothing to choose.')).toBeTruthy();
    const terms = Array.from(container.querySelectorAll('dt')).map((d) => d.textContent);
    expect(terms).toEqual(['Spouse', 'Confirmed by']);
    expect(container.querySelector('dd')?.textContent).toBe('Daniel D.');
    expect(screen.getByText('The committee')).toBeTruthy();
    expect(screen.queryByText('Married')).toBeNull();
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(screen.getByRole('button', { name: 'Continue' })).toBeTruthy();
    expect(await axe(container)).toHaveNoViolations();
  });

  it('shows the married date only when there is one', () => {
    render(<SpouseFamily familyLabel="David family" spouseName="Daniel D." marriedOn="12 Jun 2004" confirm={vi.fn()} />);
    expect(screen.getByText('Married')).toBeTruthy();
    expect(screen.getByText('12 Jun 2004')).toBeTruthy();
  });
});

describe('FamilyStep', () => {
  const people = [
    { personId: 'p1', displayName: 'Tobias D.', relationText: 'Child of Daniel D. and Esther D.', householdNumber: '0100' },
    { personId: 'p2', displayName: 'Naomi D.', relationText: 'Child of Daniel D. and Esther D.', householdNumber: '0100' },
  ];
  function actions(over: Partial<FamilyActions> = {}): FamilyActions {
    return {
      chooseFamily: vi.fn(async () => ({ status: 'ok' as const })),
      search: vi.fn(async () => ({ status: 'ok' as const, matches: people })),
      claim: vi.fn(async () => ({ status: 'error' as const, message: 'x' })),
      askCommittee: vi.fn(async () => ({ status: 'error' as const, message: 'x' })),
      changeName: vi.fn(async (first: string, last: string) => ({ status: 'ok' as const, firstName: first, lastName: last })),
      ...over,
    };
  }
  const render3 = (a: FamilyActions, initialFamilyId: string | null = null) =>
    render(<FamilyStep families={FAMILIES} initialFamilyId={initialFamilyId} firstName="Amina" lastName="Wanjiru" actions={a} />);

  it('with nothing chosen shows the heading, the name and only the family picker', () => {
    const a = actions();
    render3(a);
    expect(screen.getByRole('heading', { level: 1, name: 'Choose your family, then find yourself' })).toBeTruthy();
    expect(screen.getByText('The foundation has 15 families, one for each child of the grandparents. Choose yours from the list, then find yourself in it.')).toBeTruthy();
    expect(screen.getByText('Amina Wanjiru')).toBeTruthy();
    expect(screen.queryByText(/Find yourself in/)).toBeNull();
    expect(screen.queryByRole('radio')).toBeNull();
    expect(a.search).not.toHaveBeenCalled();
  });

  it('choosing a family by keyboard saves it and shows the people of that family', async () => {
    const a = actions();
    render3(a);
    screen.getByRole('combobox', { name: 'Your family' }).focus();
    await userEvent.keyboard('{ArrowDown}{ArrowDown}{Enter}');
    expect(a.chooseFamily).toHaveBeenCalledExactlyOnceWith('id-david');
    expect(await screen.findByRole('heading', { level: 2, name: 'Find yourself in David family' })).toBeTruthy();
    await screen.findByRole('radio', { name: /Tobias D\./ });
    expect(a.search).toHaveBeenCalledWith('');
    expect(screen.getByText('Only people in David family are shown. Dates of birth, phone numbers and addresses are never shown here.')).toBeTruthy();
    expect(screen.getByText('Not in the list?')).toBeTruthy();
    expect(screen.getByText('The committee can add you after checking with your family. This can take a few days.')).toBeTruthy();
  });

  it('keeps the old family and says so when the choice cannot be saved', async () => {
    const a = actions({ chooseFamily: vi.fn(async () => ({ status: 'error' as const, message: 'Something went wrong. Please try again.' })) });
    render3(a, 'id-ruth');
    await userEvent.click(screen.getByRole('combobox'));
    await userEvent.click(screen.getByRole('option', { name: 'Peter family' }));
    expect(await screen.findByText('Something went wrong. Please try again.')).toBeTruthy();
    expect(screen.getByRole('combobox').textContent).toContain('Ruth family');
    expect(screen.getByRole('heading', { level: 2, name: 'Find yourself in Ruth family' })).toBeTruthy();
  });

  it('starts with the saved family and searches after a 300 ms pause in typing', async () => {
    const a = actions();
    render3(a, 'id-david');
    await screen.findByRole('radio', { name: /Naomi D\./ });
    expect(a.search).toHaveBeenCalledTimes(1);
    await userEvent.type(screen.getByRole('searchbox', { name: 'Search by name' }), 'nao');
    expect(a.search).toHaveBeenCalledTimes(1); // still waiting for the pause
    await waitFor(() => expect(a.search).toHaveBeenCalledTimes(2), { timeout: 2000 });
    expect(a.search).toHaveBeenLastCalledWith('nao');
  });

  it('shows a calm message and no people when the search is limited', async () => {
    const a = actions({ search: vi.fn(async () => ({ status: 'limited' as const, message: 'Please wait a moment before searching again' })) });
    render3(a, 'id-david');
    expect(await screen.findByText('Please wait a moment before searching again')).toBeTruthy();
    expect(screen.queryByRole('radio')).toBeNull();
  });

  it('says so when nobody matches, and points to the committee', async () => {
    const a = actions({ search: vi.fn(async () => ({ status: 'ok' as const, matches: [] })) });
    render3(a, 'id-david');
    expect(await screen.findByText('No one found. Check the spelling, or ask the committee to add you below.')).toBeTruthy();
  });

  it('Continue stays off until someone is chosen, then claims that person', async () => {
    const a = actions();
    render3(a, 'id-david');
    const next = screen.getByRole('button', { name: 'Continue' }) as HTMLButtonElement;
    expect(next.disabled).toBe(true);
    await userEvent.click(await screen.findByRole('radio', { name: /Naomi D\./ }));
    expect(next.disabled).toBe(false);
    await userEvent.click(next);
    expect(a.claim).toHaveBeenCalledExactlyOnceWith('p2');
  });

  it('tells the person calmly when someone else already has this person, without saying who', async () => {
    const a = actions({ claim: vi.fn(async () => ({ status: 'taken' as const, message: 'Someone else is already confirming this person. Choose again, or ask the committee for help.' })) });
    render3(a, 'id-david');
    await userEvent.click(await screen.findByRole('radio', { name: /Tobias D\./ }));
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
    const message = await screen.findByText('Someone else is already confirming this person. Choose again, or ask the committee for help.');
    expect(message).toBeTruthy();
    await waitFor(() => expect(document.activeElement?.contains(message)).toBe(true)); // focus moves to the message
    expect((screen.getByRole('button', { name: 'Continue' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('"Ask the committee to add you" sends the optional note', async () => {
    const a = actions();
    render3(a, 'id-david');
    await screen.findByRole('radio', { name: /Tobias D\./ });
    await userEvent.type(screen.getByLabelText(/Anything the committee should know/), 'My mother is Esther.');
    await userEvent.click(screen.getByRole('button', { name: 'Ask the committee to add you' }));
    expect(a.askCommittee).toHaveBeenCalledExactlyOnceWith('My mother is Esther.');
    expect(screen.getByText('Use this if you are not in the list. They will check with your family.')).toBeTruthy();
  });

  it('shows the message when the note is refused', async () => {
    const a = actions({ askCommittee: vi.fn(async () => ({ status: 'error' as const, message: 'Use 500 characters or fewer' })) });
    render3(a, 'id-david');
    await userEvent.click(await screen.findByRole('button', { name: 'Ask the committee to add you' }));
    expect(await screen.findByText('Use 500 characters or fewer')).toBeTruthy();
  });

  it('passes axe with the picker open and with results shown', async () => {
    const a = actions();
    const { container } = render3(a, 'id-david');
    await screen.findByRole('radio', { name: /Tobias D\./ });
    expect(await axe(container)).toHaveNoViolations();
    await userEvent.click(screen.getByRole('combobox'));
    expect(await axe(container)).toHaveNoViolations();
  });
});
