import { Card } from '@/ui';
import type { InvitationView as View } from '@/modules/invitations/invitations';
import { StartButton } from './StartButton';

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col gap-2xs border-t border-line pt-md">
      <dt className="text-body-s text-secondary">{label}</dt>
      <dd className="text-body-m text-primary">{value}</dd>
    </div>
  );
}

/** A valid invitation. `action` is the server action that starts joining (it sets the cookie and moves on). */
export function InvitationView({ view, action }: { view: View; action: () => void | Promise<void> }) {
  const spouse = view.kind === 'spouse' && view.joiningAs;
  const household = view.householdNumber ? ` · Household ${view.householdNumber}` : '';
  return (
    <Card>
      <form action={action} className="flex flex-col gap-lg">
        <h1 className="text-h2 text-primary">
          {view.inviterName} has invited you to join{spouse ? ' their family' : ''}
        </h1>
        <p className="text-body-l text-secondary">
          {spouse
            ? `As ${view.spouseOfFirstName ?? view.inviterName}’s spouse you join the ${view.familyLabel}. You will see your household, pay contributions and vote.`
            : 'Join the Weche family platform to see your household, pay contributions and take part in elections.'}
        </p>
        <dl className="flex flex-col gap-md">
          <Row label="Invited by" value={`${view.inviterName}${household}`} />
          {spouse ? <Row label="Joining as" value={view.joiningAs as string} /> : <Row label="Your family" value={`${view.familyLabel}${household}`} />}
          <Row label="Sent to" value={view.maskedEmail} />
          <Row label="Valid until" value={view.validUntil} />
        </dl>
        <StartButton />
        <p className="text-body-s text-secondary">Only people in the family tree can join. The committee confirms every new member before they can see anything.</p>
      </form>
    </Card>
  );
}
