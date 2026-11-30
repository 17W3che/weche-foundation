import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { db } from '@/db/client';
import { lookupInvitation } from '@/modules/invitations/invitations';
import { isReservedJoinSegment } from '@/modules/invitations/reserved';
import { ExpiredView } from '../_lib/ExpiredView';
import { InvitationView } from '../_lib/InvitationView';
import { startJoin } from '../actions';

export const metadata = {
  title: 'Join the Weche family | Weche Platform',
  // The link is a secret: keep it out of the Referer header of anything this page loads or links to, and out of search results.
  referrer: 'no-referrer',
  robots: { index: false, follow: false },
};

async function Body({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  // /join/account, /join/email and the other steps have routes of their own; they are never tokens.
  if (isReservedJoinSegment(token)) notFound();
  const found = await lookupInvitation(db, token);
  // Expired, used, revoked and unknown look exactly alike.
  if (found.state !== 'valid') return <ExpiredView />;
  return <InvitationView view={found.view} action={startJoin.bind(null, token)} />;
}

export default function InvitationPage({ params }: { params: Promise<{ token: string }> }) {
  return (
    <Suspense fallback={null}>
      <Body params={params} />
    </Suspense>
  );
}
