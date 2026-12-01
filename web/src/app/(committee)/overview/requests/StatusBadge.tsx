import type { RequestStatus } from '@/modules/onboarding/committeeViews';
import { Badge, type Tone } from '@/ui';

const LOOK: Record<RequestStatus, { tone: Tone; label: string }> = {
  submitted: { tone: 'info', label: 'Needs a decision' },
  question: { tone: 'warning', label: 'Waiting for the applicant' },
  approved: { tone: 'success', label: 'Approved' },
  rejected: { tone: 'danger', label: 'Rejected' },
};

export function StatusBadge({ status }: { status: RequestStatus }) {
  const look = LOOK[status];
  return <Badge tone={look.tone}>{look.label}</Badge>;
}
