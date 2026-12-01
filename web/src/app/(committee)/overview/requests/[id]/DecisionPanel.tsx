'use client';

import { useId, useRef, useState, useTransition } from 'react';
import { Alert, Button } from '@/ui';
import type { ActionState } from './actions';

/** A labelled text box with a character count and an error line, used for the reason and the question. */
function TextBox({
  label,
  hint,
  max,
  value,
  onChange,
  problem,
  fieldRef,
}: {
  label: string;
  hint: string;
  max: number;
  value: string;
  onChange: (v: string) => void;
  problem: string | null;
  fieldRef: React.RefObject<HTMLTextAreaElement | null>;
}) {
  const id = useId();
  return (
    <div className="flex flex-col gap-xs">
      <label htmlFor={id} className="text-label text-primary">
        {label}
      </label>
      <p id={`${id}-hint`} className="text-body-s text-secondary">
        {hint}
      </p>
      <textarea
        ref={fieldRef}
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        maxLength={max}
        rows={4}
        aria-invalid={problem ? true : undefined}
        aria-describedby={`${id}-hint ${id}-count${problem ? ` ${id}-error` : ''}`}
        className={`min-h-11 rounded-md border bg-surface px-md py-sm text-body-m text-primary ${problem ? 'border-danger' : 'border-line-input'}`}
      />
      <p id={`${id}-count`} className="text-body-s text-secondary">
        {value.length} of {max} characters
      </p>
      {problem && (
        <p id={`${id}-error`} role="alert" className="text-body-s text-danger-text">
          {problem}
        </p>
      )}
    </div>
  );
}

/** Sends one action; shows what came back. A successful action redirects, so only problems return. */
function useSend() {
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const send = (run: () => Promise<ActionState>, onProblem?: () => void) => {
    if (pending) return;
    setProblem(null);
    start(async () => {
      const result = await run();
      if (result?.status === 'error') {
        setProblem(result.message);
        onProblem?.();
      }
    });
  };
  return { problem, setProblem, pending, send };
}

export function ApproveForm({ name, approve }: { name: string; approve: () => Promise<ActionState> }) {
  const { problem, pending, send } = useSend();
  return (
    <div className="flex flex-col gap-md">
      <p className="text-body-m text-primary">Approve {name} if you are sure they are who they say they are. A second committee member must approve too.</p>
      {problem && <Alert tone="danger">{problem}</Alert>}
      <div>
        <Button variant="primary" loading={pending} onClick={() => send(approve)}>
          Approve
        </Button>
      </div>
    </div>
  );
}

export function RejectForm({ max, reject }: { max: number; reject: (reason: string) => Promise<ActionState> }) {
  const [reason, setReason] = useState('');
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  const { problem, setProblem, pending, send } = useSend();
  return (
    <form
      noValidate
      className="flex flex-col gap-md"
      onSubmit={(e) => {
        e.preventDefault();
        if (reason.trim().length === 0) {
          setProblem('Write the reason the applicant will read');
          fieldRef.current?.focus();
          return;
        }
        send(
          () => reject(reason),
          () => fieldRef.current?.focus(),
        );
      }}
    >
      <TextBox
        label="Reason for rejecting"
        hint="The applicant reads this in an email. One rejection ends the request."
        max={max}
        value={reason}
        onChange={setReason}
        problem={problem}
        fieldRef={fieldRef}
      />
      <div>
        <Button variant="danger" type="submit" loading={pending}>
          Reject request
        </Button>
      </div>
    </form>
  );
}

export function AskForm({ max, ask }: { max: number; ask: (body: string) => Promise<ActionState> }) {
  const [body, setBody] = useState('');
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  const { problem, setProblem, pending, send } = useSend();
  return (
    <form
      noValidate
      className="flex flex-col gap-md"
      onSubmit={(e) => {
        e.preventDefault();
        if (body.trim().length === 0) {
          setProblem('Write your question before you send it');
          fieldRef.current?.focus();
          return;
        }
        send(
          () => ask(body),
          () => fieldRef.current?.focus(),
        );
      }}
    >
      <TextBox
        label="Your question"
        hint="The applicant is emailed that there is a question and reads it after signing in."
        max={max}
        value={body}
        onChange={setBody}
        problem={problem}
        fieldRef={fieldRef}
      />
      <div>
        <Button variant="secondary" type="submit" loading={pending}>
          Send question
        </Button>
      </div>
    </form>
  );
}
