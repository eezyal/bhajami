import { NextRequest, NextResponse } from 'next/server';
import {
  isValidFeedbackStatus,
  updateAppFeedbackStatus,
} from '@/lib/feedback-store';
import { verifyAdminBearerToken } from '@/lib/firebase-admin';
import { hasCloudConfig } from '@/lib/firestore-rest';
import { logEvent } from '@/lib/logger';
import { readJsonBodyWithLimit } from '@/lib/request-security';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  let reviewer = 'Local Admin';
  if (hasCloudConfig()) {
    const auth = await verifyAdminBearerToken(request.headers.get('authorization'));
    if (!auth.ok) {
      return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
    }
    reviewer = auth.user.email || auth.user.name || auth.user.uid;
  }

  try {
    const { id } = await context.params;
    const parsed = await readJsonBodyWithLimit<{
      status?: unknown;
      adminNote?: unknown;
    }>(request, 8 * 1024);
    if (!parsed.ok) {
      return NextResponse.json({ error: parsed.error }, { status: parsed.status });
    }

    if (!isValidFeedbackStatus(parsed.data.status)) {
      return NextResponse.json(
        { error: 'Status must be one of: new, reviewed, resolved.' },
        { status: 400 },
      );
    }

    const adminNote =
      parsed.data.adminNote === undefined
        ? undefined
        : parsed.data.adminNote === null
          ? null
          : typeof parsed.data.adminNote === 'string'
            ? parsed.data.adminNote
            : undefined;

    const updated = await updateAppFeedbackStatus({
      id,
      status: parsed.data.status,
      adminNote,
      reviewedBy: reviewer,
    });

    if (!updated) {
      return NextResponse.json({ error: 'Feedback entry not found.' }, { status: 404 });
    }

    return NextResponse.json({ ok: true, feedback: updated });
  } catch (err) {
    logEvent('error', {
      route: '/api/feedback/[id] PATCH',
      errCode: 'feedback_update_failed',
      httpStatus: 500,
      message: err instanceof Error ? err.message : 'Unable to update feedback status',
    });
    return NextResponse.json(
      { error: 'Unable to update feedback entry.' },
      { status: 500 },
    );
  }
}
