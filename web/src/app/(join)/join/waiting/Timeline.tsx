/** The three lines under the waiting and question screens (Figma). */
export function Timeline({ sentOn }: { sentOn: string | null }) {
  const steps = [sentOn ? `Request sent ${sentOn}` : 'Request sent', 'Two committee members must agree. Usually within 2 days.', 'You will get a welcome message'];
  return (
    <ol aria-label="What happens next" className="flex flex-col gap-md">
      {steps.map((text, i) => (
        <li key={text} className="flex items-center gap-md">
          <span
            aria-hidden="true"
            className={`inline-flex size-7 shrink-0 items-center justify-center rounded-full border text-caption ${i === 0 ? 'border-brand-text bg-brand-subtle text-brand-text' : 'border-line-strong text-secondary'}`}
          >
            {i === 0 ? '✓' : i + 1}
          </span>
          <span className="text-body-m text-primary">{text}</span>
        </li>
      ))}
    </ol>
  );
}
