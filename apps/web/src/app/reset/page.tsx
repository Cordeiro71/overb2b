import { Suspense } from 'react';
import { ResetClient } from './reset-client';

export const metadata = { title: 'Nova senha · OverB2B', referrer: 'no-referrer' as const };
export default function ResetPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-canvas" />}>
      <ResetClient />
    </Suspense>
  );
}
