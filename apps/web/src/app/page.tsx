import type { Metadata } from 'next';
import { hasCloudConfig } from '@/lib/firestore-rest';
import { JamStudioClient } from '@/components/JamStudioClient';

export const metadata: Metadata = {
  alternates: {
    canonical: '/',
  },
};

/**
 * Phase 2/3 Static / ISR App Shell (~10 KB HTML, 0 SSR catalog JSON bloat).
 * Cached at Firebase App Hosting Cloud CDN for 5 minutes (fast UI deploy propagation)
 * while 100k concurrent visitors boot from edge cache and hydrate catalog metadata
 * & shards client-side from IndexedDB -> R2 CDN / `/api/catalog-meta`.
 */
export const revalidate = 300;

export default function HomePage() {
  const envSeed = Number(process.env.BHAJAMI_E2E_SHUFFLE_SEED);
  const initialShuffleSeed = Number.isInteger(envSeed) && envSeed > 1 ? envSeed : undefined;

  return (
    <JamStudioClient
      initialIndex={null}
      initialBhajan={null}
      initialPendingCount={0}
      cloudMode={hasCloudConfig()}
      initialShuffleSeed={initialShuffleSeed}
    />
  );
}
