import { NextRequest, NextResponse } from 'next/server';
import { getAdminMetricsDashboard } from '@/lib/admin-metrics';
import { verifyAdminBearerToken } from '@/lib/firebase-admin';
import { hasCloudConfig } from '@/lib/firestore-rest';
import { logEvent } from '@/lib/logger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  if (hasCloudConfig()) {
    const auth = await verifyAdminBearerToken(request.headers.get('authorization'));
    if (!auth.ok) {
      return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
    }
  }

  try {
    const forceRefresh = request.nextUrl.searchParams.get('refresh') === '1';
    const metrics = await getAdminMetricsDashboard({ forceRefresh });
    return NextResponse.json(metrics, {
      headers: {
        'Cache-Control': 'private, no-store',
      },
    });
  } catch (err) {
    logEvent('error', {
      route: '/api/admin/metrics GET',
      errCode: 'admin_metrics_failed',
      httpStatus: 500,
      message: err instanceof Error ? err.message : 'Unable to compute admin metrics',
    });
    return NextResponse.json(
      { error: 'Unable to load admin metrics right now.' },
      { status: 500 },
    );
  }
}
