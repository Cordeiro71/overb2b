'use client';

import { useEffect } from 'react';
import { usePathname } from 'next/navigation';
import { isOverAssistExcludedPath, mountOverAssist } from '@/lib/overassist';

export function OverAssistLoader({ origin }: { origin: string }) {
  const pathname = usePathname();

  useEffect(() => {
    if (isOverAssistExcludedPath(pathname || '')) return;
    try {
      mountOverAssist({ enabled: true, origin, app: 'overb2b' });
    } catch {
      // Fail-closed: invalid origin never breaks the host app
    }
  }, [origin, pathname]);

  return null;
}
