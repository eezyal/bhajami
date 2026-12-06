import { hasCloudConfig } from '@/lib/firestore-rest';
import { JamStudioClient } from '@/components/JamStudioClient';

/**
 * Phase 2 Static / ISR App Shell (~10 KB HTML, 0 SSR catalog JSON bloat).
 * Cached at Firebase App Hosting Cloud CDN for 1 hour so 100k concurrent visitors
 * boot straight from edge cache while catalog metadata & shards hydrate client-side
 * from IndexedDB -> `/api/catalog-meta` -> immutable `/api/bhajans?v={N}`.
 */
export const revalidate = 3600;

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
