import { Suspense } from 'react';
import { getOverRoiConfig, hasOverRoiServerCredentials } from '@overb2b/core';
import { InviteClient } from './invite-client';

export const metadata = { title: 'Convite · OverB2B', referrer: 'no-referrer' as const };
export const dynamic = 'force-dynamic';
export default function InvitePage() {
  const cfg = getOverRoiConfig();
  return (
    <Suspense fallback={<div className="min-h-screen bg-canvas" />}>
      <InviteClient allowId={cfg.oidcEnabled && hasOverRoiServerCredentials(cfg)} />
    </Suspense>
  );
}
