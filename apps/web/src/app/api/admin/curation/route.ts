import { NextRequest, NextResponse } from 'next/server';
import { normalizeCanonicalTempo } from '@bhajami/shared';
import { flushPendingCatalogIndexIfQuiet } from '@/lib/catalog-index-sync';
import { verifyAdminBearerToken } from '@/lib/firebase-admin';
import { hasCloudConfig } from '@/lib/firestore-rest';
import {
  executeCurationAction,
  listCurationView,
  safeLogCurationError,
  type CurationActionPayload,
  type CurationViewKind,
} from '@/lib/curation-store';
import { ADMIN_EMAIL } from '@/lib/email';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const VALID_VIEWS = new Set<CurationViewKind>([
  'missing_lyrics',
  'missing_tempo',
  'needs_verification',
  'ambiguous_long',
  'runs',
  'duplicate_log',
]);

export async function GET(request: NextRequest) {
  let idToken: string | null = null;
  if (hasCloudConfig()) {
    const auth = await verifyAdminBearerToken(request.headers.get('authorization'));
    if (!auth.ok) {
      return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
    }
    idToken = auth.token;
  }

  const { searchParams } = new URL(request.url);
  const rawView = (searchParams.get('view') || 'missing_lyrics') as CurationViewKind;
  if (!VALID_VIEWS.has(rawView)) {
    return NextResponse.json(
      {
        error: `Invalid view parameter "${rawView}". Expected one of missing_lyrics, missing_tempo, needs_verification, ambiguous_long, runs, duplicate_log.`,
      },
      { status: 400 },
    );
  }

  const cursor = searchParams.get('cursor');
  const searchQuery = searchParams.get('q');
  const limitParam = searchParams.get('limit');
  const limit = limitParam ? Number(limitParam) : 25;

  try {
    void flushPendingCatalogIndexIfQuiet({ idToken });
    const result = await listCurationView({
      view: rawView,
      cursor,
      limit: Number.isFinite(limit) ? limit : 25,
      searchQuery,
      idToken,
    });
    return NextResponse.json(result);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed loading curation queue.';
    safeLogCurationError(message, 'curation_get_failed');
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  let reviewerEmail = ADMIN_EMAIL;
  let idToken: string | null = null;
  if (hasCloudConfig()) {
    const auth = await verifyAdminBearerToken(request.headers.get('authorization'));
    if (!auth.ok) {
      return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
    }
    reviewerEmail = auth.user.email || ADMIN_EMAIL;
    idToken = auth.token;
  }

  try {
    const rawBody = (await request.json()) as Record<string, unknown> | null;
    const rawAction = typeof rawBody?.action === 'string' ? rawBody.action : '';
    if (!rawBody || !rawAction) {
      return NextResponse.json({ error: 'Missing curation action.' }, { status: 400 });
    }

    if (rawAction === 'flush_search_index') {
      const indexSync = await flushPendingCatalogIndexIfQuiet({
        idToken,
        forceFlush: true,
      });
      return NextResponse.json({ ok: true, action: 'flush_search_index', indexSync });
    }

    const body = rawBody as Partial<CurationActionPayload>;

    if (body.action === 'approve_merge') {
      if (!body.sourceBhajanId || !body.targetBhajanId || body.sourceBhajanId === body.targetBhajanId) {
        return NextResponse.json(
          { error: 'approve_merge requires distinct sourceBhajanId and targetBhajanId.' },
          { status: 400 },
        );
      }
      if (body.defaultRecordingId !== undefined && typeof body.defaultRecordingId !== 'string') {
        return NextResponse.json(
          { error: 'defaultRecordingId must be a string when provided.' },
          { status: 400 },
        );
      }
    } else if (body.action === 'keep_distinct') {
      if (!body.sourceBhajanId || !body.candidateBhajanId) {
        return NextResponse.json(
          { error: 'keep_distinct requires sourceBhajanId and candidateBhajanId.' },
          { status: 400 },
        );
      }
      if (body.note !== undefined) {
        if (typeof body.note !== 'string') {
          return NextResponse.json({ error: 'note must be a string when provided.' }, { status: 400 });
        }
        if (body.note.trim().length > 1000) {
          return NextResponse.json(
            { error: 'Difference explanation note must be at most 1000 characters.' },
            { status: 400 },
          );
        }
      }
    } else if (body.action === 'publish_curated') {
      if (!body.bhajanId) {
        return NextResponse.json({ error: 'publish_curated requires bhajanId.' }, { status: 400 });
      }
    } else if (body.action === 'exclude_non_bhajan') {
      if (!body.bhajanId || !body.reason?.trim()) {
        return NextResponse.json(
          { error: 'exclude_non_bhajan requires bhajanId and a non-empty reason.' },
          { status: 400 },
        );
      }
    } else if (body.action === 'set_tempo') {
      if (!body.bhajanId || !normalizeCanonicalTempo(body.tempo)) {
        return NextResponse.json(
          {
            error:
              'set_tempo requires bhajanId and a valid canonical speed (Slow, Medium Slow, Medium, Medium Fast, Fast, Very Fast).',
          },
          { status: 400 },
        );
      }
    } else if (
      body.action === 'default_unmarked_tempo_medium' ||
      body.action === 'rescan_missing_lyrics'
    ) {
      if (
        body.maxBatch !== undefined &&
        (typeof body.maxBatch !== 'number' || !Number.isFinite(body.maxBatch) || body.maxBatch < 1)
      ) {
        return NextResponse.json(
          { error: 'maxBatch must be a positive number when provided.' },
          { status: 400 },
        );
      }
    } else {
      return NextResponse.json(
        { error: 'Unsupported curation action.' },
        { status: 400 },
      );
    }

    const result = await executeCurationAction({
      ...(body as CurationActionPayload),
      reviewerEmail,
      idToken,
    });
    return NextResponse.json(result);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed executing curation action.';
    safeLogCurationError(message, 'curation_post_failed');
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
