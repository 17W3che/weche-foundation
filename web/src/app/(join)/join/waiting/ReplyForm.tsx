'use client';

import { useId, useRef, useState, useTransition } from 'react';
import { Button } from '@/ui';

export const REPLY_MAX = 2000;
/** `undefined` after a successful reply: the server action redirects. Only a problem comes back. */
export type ReplyState = { status: 'error'; message: string } | undefined;

/** The reply box under the committee's question. */
export function ReplyForm({ reply }: { reply: (body: string) => Promise<ReplyState> }) {
  const id = useId();
  const [body, setBody] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [sending, startSending] = useTransition();
  const fieldRef = useRef<HTMLTextAreaElement>(null);

  function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending) return;
    if (body.trim().length === 0) {
      setProblem('Write your reply before you send it');
      fieldRef.current?.focus();
      return;
    }
    setProblem(null);
    startSending(async () => {
      const result = await reply(body);
      if (result?.status === 'error') {
        setProblem(result.message);
        fieldRef.current?.focus();
      }
    });
  }

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-md">
      <div className="flex flex-col gap-xs">
        <label htmlFor={id} className="text-label text-primary">
          Your reply
        </label>
        <textarea
          ref={fieldRef}
          id={id}
          name="body"
          value={body}
          onChange={(e) => setBody(e.target.value)}
          maxLength={REPLY_MAX}
          rows={5}
          aria-invalid={problem ? true : undefined}
          aria-describedby={`${id}-count${problem ? ` ${id}-error` : ''}`}
          className={`min-h-11 rounded-md border bg-surface px-md py-sm text-body-m text-primary ${problem ? 'border-danger' : 'border-line-input'}`}
        />
        <p id={`${id}-count`} className="text-body-s text-secondary">
          {body.length} of {REPLY_MAX} characters
        </p>
        {problem && (
          <p id={`${id}-error`} role="alert" className="text-body-s text-danger-text">
            {problem}
          </p>
        )}
      </div>
      <div className="flex justify-end">
        <Button variant="primary" type="submit" loading={sending}>
          Send reply
        </Button>
      </div>
    </form>
  );
}
