import { NextResponse } from 'next/server';
import { hasCloudConfig } from '@/lib/firestore-rest';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Zero-I/O readiness/liveness probe for Cloud Run / Firebase App Hosting.
 * Must NEVER read Firestore, Cloud Storage, or the catalog index.
 */
export async function GET() {
  return NextResponse.json(
    {
      ok: true,
      cloudConfigured: hasCloudConfig(),
    },
    {
      status: 200,
      headers: {
        'Cache-Control': 'no-store',
      },
    },
  );
}
