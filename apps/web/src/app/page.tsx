import { createRandomShuffleSeed } from '@bhajami/shared';
import { getBhajanDetail, getCatalogIndex } from '@/lib/catalog-store';
import { hasCloudConfig } from '@/lib/firestore-rest';
import { JamStudioClient } from '@/components/JamStudioClient';

export const dynamic = 'force-dynamic';

export default async function HomePage() {
  const index = await getCatalogIndex();
  const initialBhajan = index.entries[0] ? await getBhajanDetail(index.entries[0].id) : null;
  const envSeed = Number(process.env.BHAJAMI_E2E_SHUFFLE_SEED);
  const initialShuffleSeed =
    Number.isInteger(envSeed) && envSeed > 1 ? envSeed : createRandomShuffleSeed();

  return (
    <JamStudioClient
      initialIndex={{
        generatedAt: index.generatedAt,
        version: index.version,
        stats: index.stats,
        entries: index.entries,
      }}
      initialBhajan={initialBhajan}
      initialPendingCount={index.pendingCount}
      cloudMode={hasCloudConfig()}
      initialShuffleSeed={initialShuffleSeed}
    />
  );
}
