import type { MessageView } from '@/modules/onboarding/submit';
import { formatDay } from '@/modules/onboarding/waiting';

/** The committee's questions and the applicant's replies, oldest first. Plain text (React escapes it). */
export function Conversation({ messages }: { messages: readonly MessageView[] }) {
  if (messages.length === 0) return null;
  return (
    <section aria-labelledby="messages-heading" className="flex flex-col gap-md">
      <h2 id="messages-heading" className="text-h3 text-primary">
        Messages
      </h2>
      <ol className="flex flex-col gap-sm">
        {messages.map((m) => (
          <li key={m.id} className={`flex flex-col gap-xs rounded-md border p-md ${m.kind === 'question' ? 'border-line-strong bg-subtle' : 'border-line bg-surface'}`}>
            <p className="text-label text-secondary">
              {m.kind === 'question' ? 'The committee' : 'You'} · {formatDay(m.createdAt)}
            </p>
            <p className="whitespace-pre-wrap break-words text-body-m text-primary">{m.body}</p>
          </li>
        ))}
      </ol>
    </section>
  );
}
