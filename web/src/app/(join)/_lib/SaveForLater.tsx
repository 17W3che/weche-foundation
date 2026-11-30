'use client';

import { useState, useTransition } from 'react';
import { Button, Modal } from '@/ui';

/** "Save and finish later" (Figma "Join · save and finish later"): asks first, then emails the link and signs out. */
export function SaveForLater({ email, action }: { email: string; action: () => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  return (
    <>
      <Button variant="ghost" onClick={() => setOpen(true)}>
        Save and finish later
      </Button>
      <Modal open={open} title="Save and finish later?" onClose={() => setOpen(false)}>
        <p className="text-body-m text-secondary">
          We saved what you have entered. We will email a link to {email} so you can carry on. The link works for 14 days.
        </p>
        <div className="flex flex-wrap justify-end gap-sm">
          <Button variant="ghost" onClick={() => setOpen(false)}>
            Keep going
          </Button>
          <Button variant="primary" loading={pending} onClick={() => start(() => action())}>
            Save and sign out
          </Button>
        </div>
      </Modal>
    </>
  );
}
