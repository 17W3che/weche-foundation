import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { configureAxe } from 'vitest-axe';
import { AppShell } from '@/ui/AppShell';

// The Sign out button uses the app router, which does not exist in a unit test.
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn(), refresh: vi.fn(), push: vi.fn() }) }));

// jsdom cannot compute colour contrast; the real-browser axe run in tests/e2e covers it.
const axe = configureAxe({ rules: { 'color-contrast': { enabled: false } } });

describe('AppShell', () => {
  it('family portal with canOpenOtherPortal shows the committee link and passes axe', async () => {
    const { container } = render(
      <AppShell portal="family" active="home" canOpenOtherPortal>
        <h1>Welcome</h1>
      </AppShell>,
    );
    const link = screen.getByRole('link', { name: 'Open committee portal' });
    expect(link.getAttribute('href')).toBe('/overview');
    expect(await axe(container)).toHaveNoViolations();
  });

  it('family portal without canOpenOtherPortal has no committee link', () => {
    render(
      <AppShell portal="family" active="home" canOpenOtherPortal={false}>
        <p>x</p>
      </AppShell>,
    );
    expect(screen.queryByRole('link', { name: /committee portal/i })).toBeNull();
  });

  it('committee portal offers the way back to the family portal and passes axe', async () => {
    const { container } = render(
      <AppShell portal="committee" active="overview" canOpenOtherPortal>
        <h1>Overview</h1>
      </AppShell>,
    );
    const link = screen.getByRole('link', { name: 'Back to family portal' });
    expect(link.getAttribute('href')).toBe('/home');
    expect(screen.queryByRole('link', { name: 'Open committee portal' })).toBeNull();
    expect(await axe(container)).toHaveNoViolations();
  });

  it('committee portal without canOpenOtherPortal has no back link', () => {
    render(
      <AppShell portal="committee" active="overview" canOpenOtherPortal={false}>
        <p>x</p>
      </AppShell>,
    );
    expect(screen.queryByRole('link', { name: 'Back to family portal' })).toBeNull();
  });

  it('marks the active item with aria-current="page" and no other', () => {
    render(
      <AppShell portal="family" active="home" canOpenOtherPortal>
        <p>x</p>
      </AppShell>,
    );
    const nav = screen.getByRole('navigation', { name: 'Family portal' });
    const home = within(nav).getByRole('link', { name: 'Home' });
    expect(home.getAttribute('aria-current')).toBe('page');
    expect(nav.querySelectorAll('[aria-current]')).toHaveLength(1);
  });

  it('does not mark an item current when active matches nothing', () => {
    render(
      <AppShell portal="family" active="elsewhere" canOpenOtherPortal>
        <p>x</p>
      </AppShell>,
    );
    expect(document.querySelector('[aria-current]')).toBeNull();
  });

  it('has a skip link to the main landmark, a main landmark and a Sign out button', () => {
    render(
      <AppShell portal="family" active="home" canOpenOtherPortal>
        <p>x</p>
      </AppShell>,
    );
    const skip = screen.getByRole('link', { name: 'Skip to main content' });
    const main = screen.getByRole('main');
    expect(skip.getAttribute('href')).toBe(`#${main.id}`);
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeTruthy();
  });

  it('puts the portal on the shell so the sidebar uses that portal colours', () => {
    const { container } = render(
      <AppShell portal="committee" active="overview" canOpenOtherPortal={false}>
        <p>x</p>
      </AppShell>,
    );
    expect(container.querySelector('[data-portal="committee"]')).not.toBeNull();
    expect(container.querySelector('[data-sidebar]')).not.toBeNull();
  });

  it('committee portal lists Overview and Membership requests, and marks the page being shown', () => {
    const { unmount } = render(
      <AppShell portal="committee" active="requests" canOpenOtherPortal={false}>
        <p>x</p>
      </AppShell>,
    );
    const nav = screen.getByRole('navigation', { name: 'Committee portal' });
    const requests = within(nav).getByRole('link', { name: 'Membership requests' });
    expect(requests.getAttribute('href')).toBe('/overview/requests');
    expect(requests.getAttribute('aria-current')).toBe('page');
    expect(within(nav).getByRole('link', { name: 'Overview' }).getAttribute('aria-current')).toBeNull();
    unmount();
    render(
      <AppShell portal="committee" active="overview" canOpenOtherPortal={false}>
        <p>x</p>
      </AppShell>,
    );
    const again = screen.getByRole('navigation', { name: 'Committee portal' });
    expect(within(again).getByRole('link', { name: 'Overview' }).getAttribute('aria-current')).toBe('page');
    expect(within(again).getByRole('link', { name: 'Membership requests' }).getAttribute('aria-current')).toBeNull();
  });
});
