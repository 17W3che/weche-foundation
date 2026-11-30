import { db } from '@/db/client';
import { requireViewer } from '@/modules/identity/viewer';
import { inviteChoices } from '@/modules/invitations/invitations';
import { sendInvitation } from './actions';
import { InviteForm } from './InviteForm';

export const instant = false; // behind the layout's session check, see its comment
export const metadata = { title: 'Invite someone | Weche Platform' };

export default async function InvitePage() {
  const viewer = await requireViewer('family');
  const choices = viewer.personId ? await inviteChoices(db, viewer.personId) : { spouseOf: [] };
  return <InviteForm choices={choices} action={sendInvitation} />;
}
