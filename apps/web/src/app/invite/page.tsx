import { Suspense } from 'react';
import { InviteClient } from './invite-client';

export const metadata = { title: 'Convite · OverB2B', referrer: 'no-referrer' as const };
export default function InvitePage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-canvas" />}>
      <InviteClient />
    </Suspense>
  );
}
