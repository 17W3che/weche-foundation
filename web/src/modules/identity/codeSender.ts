/**
 * Delivers a second-step code to a person. No SMS or email provider is chosen
 * yet; this is the seam where one plugs in.
 */
export interface CodeSender {
  send(to: string, code: string): Promise<void>;
}

/** Test double: remembers the last code sent to each recipient. */
export function createMemoryCodeSender(): CodeSender & {
  lastCodeFor(to: string): string | undefined;
  clear(): void;
} {
  const last = new Map<string, string>();
  return {
    async send(to: string, code: string) {
      last.set(to, code);
    },
    lastCodeFor(to: string): string | undefined {
      return last.get(to);
    },
    clear() {
      last.clear();
    },
  };
}

/** Hides most of an address for local logs: `me***@example.test`. */
function mask(to: string): string {
  const at = to.indexOf('@');
  if (at < 0) return '***';
  return `${to.slice(0, Math.min(2, at))}***${to.slice(at)}`;
}

/**
 * Development only: prints the code to the server console so a developer can
 * sign in locally. Refuses (throws) outside NODE_ENV=development, so a code is
 * never written to production logs.
 */
export const consoleCodeSender: CodeSender = {
  async send(to, code) {
    if (process.env.NODE_ENV !== 'development') {
      throw new Error('The console code sender only works in development; configure a real code sender.');
    }
    console.info(`[dev only] Second-step code for ${mask(to)}: ${code}`);
  },
};
