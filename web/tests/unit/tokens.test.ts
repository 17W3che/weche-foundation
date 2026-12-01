import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { contrastRatio, readTokens } from '@/styles/contrast';

const portals = ['family', 'committee'] as const;

describe('contrastRatio', () => {
  it('returns 21 for white on black', () => {
    expect(contrastRatio('#FFFFFF', '#000000')).toBeCloseTo(21, 2);
  });
});

describe.each(portals)('%s portal tokens', (portal) => {
  const t = readTokens(portal);
  const ratio = (fg: string, bg: string) => contrastRatio(t[fg], t[bg]);

  it.each([
    ['text/primary', 'bg/canvas'],
    ['text/secondary', 'bg/surface'],
    ['text/tertiary', 'bg/surface'],
    ['text/on-brand', 'bg/brand'],
    ['text/sidebar', 'bg/sidebar'],
  ])('%s on %s is at least 4.5:1', (fg, bg) => {
    expect(ratio(fg, bg)).toBeGreaterThanOrEqual(4.5);
  });

  it.each([['border/input'], ['border/focus']])('%s on bg/surface is at least 3:1', (fg) => {
    expect(ratio(fg, 'bg/surface')).toBeGreaterThanOrEqual(3);
  });
});

describe('sidebar focus ring', () => {
  const sidebars = [readTokens('family')['bg/sidebar'], readTokens('committee')['bg/sidebar']];

  it.each(portals)('%s focus-sidebar is at least 3:1 on both sidebar backgrounds and its own active item', (portal) => {
    const t = readTokens(portal);
    expect(t['border/focus-sidebar']).toBeDefined();
    for (const bg of [...sidebars, t['bg/sidebar-active']]) {
      expect(contrastRatio(t['border/focus-sidebar'], bg)).toBeGreaterThanOrEqual(3);
    }
  });
});

describe('portal selectors', () => {
  const css = readFileSync(join(__dirname, '../../src/styles/tokens.css'), 'utf8');

  it('apply to any element carrying data-portal, not only :root', () => {
    expect(css).toMatch(/\n\[data-portal='family'\]\s*\{/);
    expect(css).toMatch(/\n\[data-portal='committee'\]\s*\{/);
    expect(css).not.toContain(':root[data-portal');
  });
});

describe('portal modes', () => {
  it('action/primary differs between portals', () => {
    expect(readTokens('family')['action/primary'].toUpperCase()).toBe('#1D4A35');
    expect(readTokens('committee')['action/primary'].toUpperCase()).toBe('#1E3A5F');
  });
});

describe('type scale', () => {
  const css = readFileSync(join(__dirname, '../../src/styles/tokens.css'), 'utf8');
  // Sizes are rem (so the text-size preference scales everything); 16px is 1rem.
  const sizes = Object.fromEntries(
    [...css.matchAll(/--text-([a-z0-9-]+):\s*([\d.]+)rem;/g)].map(([, n, v]) => [n, Number(v) * 16]),
  );

  it('defines every style from MASTER.md with a leading token', () => {
    expect(Object.keys(sizes).sort()).toEqual(
      ['body-l', 'body-m', 'body-s', 'caption', 'display', 'h1', 'h2', 'h3', 'label', 'numeric-m', 'numeric-xl', 'overline', 'title'],
    );
    for (const n of Object.keys(sizes)) expect(css).toContain(`--leading-${n}:`);
  });

  it('keeps every size at 13px or more, except Overline which MASTER.md sets at 12px', () => {
    for (const [n, v] of Object.entries(sizes)) {
      if (n !== 'overline') expect(v, n).toBeGreaterThanOrEqual(13);
    }
    expect(sizes.overline).toBe(12);
  });

  it('keeps Body/L, Body/M and Label at 15px or more', () => {
    for (const n of ['body-l', 'body-m', 'label']) expect(sizes[n], n).toBeGreaterThanOrEqual(15);
  });
});
