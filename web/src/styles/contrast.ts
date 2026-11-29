import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export type Portal = 'family' | 'committee';

function channel(value: number): number {
  const s = value / 255;
  return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

function luminance(hex: string): number {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) throw new Error(`Not a 6-digit hex colour: ${hex}`);
  const n = parseInt(m[1], 16);
  return 0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255);
}

/** WCAG 2.x contrast ratio between two hex colours. */
export function contrastRatio(fg: string, bg: string): number {
  const [a, b] = [luminance(fg), luminance(bg)];
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

const GROUPS = ['bg', 'text', 'border', 'action', 'status', 'chart'];

/**
 * Parses tokens.css for one portal and returns role names mapped to values,
 * e.g. `--color-bg-canvas` becomes `bg/canvas`, `--color-text-on-brand` becomes `text/on-brand`.
 */
export function readTokens(portal: Portal): Record<string, string> {
  const css = readFileSync(join(__dirname, 'tokens.css'), 'utf8');
  const block = new RegExp(`:root\\[data-portal='${portal}'\\]\\s*\\{([^}]*)\\}`).exec(css);
  if (!block) throw new Error(`No token block for portal ${portal}`);
  const tokens: Record<string, string> = {};
  for (const [, name, value] of block[1].matchAll(/--color-([a-z0-9-]+)\s*:\s*([^;]+);/g)) {
    const group = GROUPS.find((g) => name.startsWith(`${g}-`));
    tokens[group ? `${group}/${name.slice(group.length + 1)}` : name] = value.trim();
  }
  return tokens;
}
