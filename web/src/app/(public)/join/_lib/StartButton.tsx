'use client';

import { useFormStatus } from 'react-dom';
import { Button } from '@/ui';

export function StartButton() {
  const { pending } = useFormStatus();
  return (
    <Button variant="primary" type="submit" loading={pending}>
      Create your account
    </Button>
  );
}
