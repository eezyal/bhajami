import { NextRequest, NextResponse } from 'next/server';
import {
  UNIVERSAL_SAIRAM_EMAIL,
  UNIVERSAL_SAIRAM_NAME,
  computeLyricsDiff,
  detectActualUnicodeScript,
  findResolvedLyricsSetForScript,
  mapScriptLabelToKind,
  type AudioSubmissionInfo,
  type LyricCorrection,
  type ProposedMetadataPatch,
  type SubmissionType,
} from '@bhajami/shared';
import {
  getBhajanDetail,
  listCorrectionsWithCloud,
  listOutboxEmails,
  listOutboxEmailsWithCloud,
  listRevisions,
  listRevisionsWithCloud,
  recordCorrectionOutboxEmail,
  saveNewCorrection,
} from '@/lib/catalog-store';
import { ADMIN_EMAIL, dispatchAdminCorrectionEmail, isAdminDigestModeEnabled } from '@/lib/email';
import {
  extractBearerToken,
  verifyFirebaseAppCheckToken,
  verifyUserBearerToken,
} from '@/lib/firebase-admin';
import {
  hasCloudConfig,
  sanitizeProposedMetadata,
} from '@/lib/firestore-rest';
import { logEvent } from '@/lib/logger';
import {
  anonCorrectionLimiter,
  extractClientIp,
  sanitizeAudioSubmission,
  uidCorrectionLimiter,
  verifyTurnstileToken,
} from '@/lib/request-security';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const VALID_SUBMISSION_TYPES = new Set<SubmissionType>([
  'lyric_correction',
  'alternate_lyrics',
  'new_bhajan',
  'metadata_addition',
]);

function slugifyTitle(title: string): string {
  const base = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return base || 'community-bhajan';
}

export async function GET(request: NextRequest) {
  const authHeader = request.headers.get('authorization');

  if (hasCloudConfig()) {
    const auth = await verifyUserBearerToken(authHeader);
    if (!auth.ok) {
      return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
    }

    if (auth.user.isAdmin) {
      const [corrections, outbox, revisions] = await Promise.all([
        listCorrectionsWithCloud(auth.token),
        listOutboxEmailsWithCloud(),
        listRevisionsWithCloud(),
      ]);
      return NextResponse.json({ corrections, outbox, revisions });
    }

    const corrections = await listCorrectionsWithCloud(auth.token, {
      submitterUid: auth.user.uid,
    });
    return NextResponse.json({ corrections, outbox: [], revisions: [] });
  }

  const idToken = extractBearerToken(authHeader);
  return NextResponse.json({
    corrections: await listCorrectionsWithCloud(idToken),
    outbox: listOutboxEmails(),
    revisions: listRevisions(),
  });
}

export async function POST(request: NextRequest) {
  try {
    const authHeader = request.headers.get('authorization');
    let idToken: string | null = extractBearerToken(authHeader);
    let verifiedUid: string | null = null;
    let verifiedEmail: string | null = null;
    let verifiedName: string | null = null;

    let body: {
      bhajanId?: string;
      bhajanTitle?: string;
      submissionType?: SubmissionType;
      script?: string;
      alternateScriptKind?: string;
      proposedLyrics?: string[] | string;
      proposedMetadata?: ProposedMetadataPatch;
      audioSubmission?: AudioSubmissionInfo | null;
      reasonOrSource?: string;
      submitterName?: string;
      submitterEmail?: string;
      submitterUid?: string | null;
      universalSairam?: boolean;
      turnstileToken?: string | null;
    };
    try {
      body = (await request.json()) as typeof body;
    } catch {
      return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 });
    }

    const isAnonymousUniversal = !idToken && body.universalSairam === true;
    const clientIp = extractClientIp(request);

    if (hasCloudConfig() && !isAnonymousUniversal) {
      const auth = await verifyUserBearerToken(authHeader);
      if (!auth.ok) {
        return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
      }
      verifiedUid = auth.user.uid;
      verifiedEmail = auth.user.email ? auth.user.email.trim().toLowerCase() : null;
      verifiedName = auth.user.name ? auth.user.name.trim() : null;
      idToken = auth.token;
    } else if (idToken) {
      const auth = await verifyUserBearerToken(authHeader);
      if (!auth.ok) {
        return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
      }
      verifiedUid = auth.user.uid;
      verifiedEmail = auth.user.email ? auth.user.email.trim().toLowerCase() : null;
      verifiedName = auth.user.name ? auth.user.name.trim() : null;
      idToken = auth.token;
    }

    const submissionType: SubmissionType =
      body.submissionType && VALID_SUBMISSION_TYPES.has(body.submissionType)
        ? body.submissionType
        : 'lyric_correction';

    const audioSubmission = sanitizeAudioSubmission(body.audioSubmission);
    if (typeof body.audioSubmission?.url === 'string' && body.audioSubmission.url.trim() && !audioSubmission) {
      return NextResponse.json(
        { error: 'Please enter a valid http(s):// audio or YouTube URL (e.g., https://youtu.be/...).' },
        { status: 400 },
      );
    }
    const sanitizedMetadata = sanitizeProposedMetadata(body.proposedMetadata) ?? undefined;
    if (isAnonymousUniversal) {
      const rate = anonCorrectionLimiter.checkAndRecord(`ip:${clientIp}`);
      if (!rate.allowed) {
        return NextResponse.json(
          { error: 'Too many anonymous change suggestions from this device. Please try again later or sign in.' },
          { status: 429, headers: { 'Retry-After': String(rate.retryAfterSec) } },
        );
      }
      const appCheckHeader = request.headers.get('x-firebase-appcheck');
      let mobileAttested = false;
      if (appCheckHeader && appCheckHeader.trim()) {
        const appCheck = await verifyFirebaseAppCheckToken(appCheckHeader);
        if (!appCheck.ok) {
          return NextResponse.json(
            { error: appCheck.error, code: appCheck.code },
            { status: 403 },
          );
        }
        mobileAttested = !appCheck.skipped;
      }
      if (!mobileAttested) {
        const turnstile = await verifyTurnstileToken({
          token: body.turnstileToken,
          remoteIp: clientIp,
        });
        if (!turnstile.ok) {
          return NextResponse.json(
            { error: turnstile.error || 'Human verification required.', code: 'turnstile_failed' },
            { status: 403 },
          );
        }
      }
    } else if (verifiedUid) {
      const rate = uidCorrectionLimiter.checkAndRecord(`uid:${verifiedUid}`);
      if (!rate.allowed) {
        return NextResponse.json(
          { error: 'Too many submissions sent recently. Please wait a few minutes.' },
          { status: 429, headers: { 'Retry-After': String(rate.retryAfterSec) } },
        );
      }
    }

    const submitterName = (
      isAnonymousUniversal
        ? UNIVERSAL_SAIRAM_NAME
        : (body.submitterName || verifiedName || '').trim()
    ).slice(0, 120);
    // When authenticated via Firebase ID token, bind submitterEmail strictly to verified auth email
    const submitterEmail = (
      isAnonymousUniversal
        ? UNIVERSAL_SAIRAM_EMAIL
        : verifiedEmail
          ? verifiedEmail
          : (body.submitterEmail || '').trim()
    ).slice(0, 254);
    const reasonOrSource = (
      isAnonymousUniversal
        ? (body.reasonOrSource || '').trim() || 'Suggested via Universal Sairam community lyrics'
        : (body.reasonOrSource || '').trim()
    ).slice(0, 1000);
    const alternateScriptKind =
      (body.alternateScriptKind || '').trim().slice(0, 40) || undefined;

    if (!submitterName || !submitterEmail || !reasonOrSource) {
      return NextResponse.json(
        { error: 'Please provide your name, email, and reason/source.' },
        { status: 400 },
      );
    }

    const lines = (
      Array.isArray(body.proposedLyrics)
        ? body.proposedLyrics.map((l) => l.trim()).filter(Boolean)
        : String(body.proposedLyrics || '')
            .split(/\r?\n/)
            .map((l) => l.trim())
            .filter(Boolean)
    ).slice(0, 200);

    const hasMetaChanges = Boolean(sanitizedMetadata && Object.keys(sanitizedMetadata).length > 0);

    let resolvedBhajanId = (body.bhajanId || '').trim().slice(0, 120);
    let resolvedTitle = (body.bhajanTitle || body.proposedMetadata?.title || '').trim().slice(0, 200);
    let scriptLabel = (body.script || '').trim();
    let originalLines: string[] = [];

    if (submissionType === 'new_bhajan') {
      if (!resolvedTitle) {
        return NextResponse.json(
          { error: 'Please enter a title for the new bhajan submission.' },
          { status: 400 },
        );
      }
      if (lines.length === 0) {
        return NextResponse.json(
          { error: 'New bhajan submissions must include at least one line of lyrics.' },
          { status: 400 },
        );
      }
      const baseSlug = resolvedBhajanId
        ? slugifyTitle(resolvedBhajanId)
        : slugifyTitle(resolvedTitle);
      const collision = await getBhajanDetail(baseSlug);
      resolvedBhajanId = collision ? `${baseSlug}-${Date.now().toString(36)}` : baseSlug;
      scriptLabel = scriptLabel || body.proposedMetadata?.language?.trim() || 'Sanskrit / Hindi';
      originalLines = [];
    } else {
      if (!resolvedBhajanId) {
        return NextResponse.json({ error: 'Please provide bhajanId.' }, { status: 400 });
      }
      const bhajan = await getBhajanDetail(resolvedBhajanId);
      if (!bhajan) {
        return NextResponse.json({ error: 'Bhajan not found.' }, { status: 404 });
      }
      resolvedBhajanId = bhajan.id;
      resolvedTitle = bhajan.title;
      scriptLabel = scriptLabel || bhajan.lyricsSets[0]?.language || 'Roman';
      // Always inspect actual Unicode characters in proposed lines BEFORE falling back to label strings
      // so a Roman `lyric_correction` labeled "Sanskrit / Hindi" never diffs against Devanagari.
      const detectedFromLines = lines.length > 0 ? detectActualUnicodeScript(lines) : null;
      const targetKind =
        submissionType === 'lyric_correction' && (!detectedFromLines || detectedFromLines === 'roman')
          ? 'roman'
          : detectedFromLines ?? mapScriptLabelToKind(scriptLabel);
      const matchingSet = findResolvedLyricsSetForScript(bhajan, targetKind ?? scriptLabel);
      if (submissionType === 'alternate_lyrics' || (targetKind && targetKind !== 'roman')) {
        originalLines = matchingSet?.lines ?? [];
      } else {
        originalLines =
          matchingSet?.lines ??
          bhajan.lyricsSets[0]?.lines ??
          (bhajan.lyricsMissing ? [] : [bhajan.title]);
      }

      const diff = computeLyricsDiff(originalLines, lines);
      if (submissionType === 'lyric_correction') {
        if (lines.length === 0 && !hasMetaChanges && !audioSubmission) {
          return NextResponse.json(
            { error: 'Please suggest at least one lyrics edit, metadata change, or audio recording.' },
            { status: 400 },
          );
        }
        if (!diff.hasChanges && !hasMetaChanges && !audioSubmission) {
          return NextResponse.json(
            { error: 'No lyrics, metadata, or audio changes detected compared to the current version.' },
            { status: 400 },
          );
        }
      } else if (submissionType === 'alternate_lyrics') {
        if (lines.length === 0) {
          return NextResponse.json(
            { error: 'Alternate lyrics submission must include at least one non-empty line.' },
            { status: 400 },
          );
        }
      } else if (submissionType === 'metadata_addition') {
        if (!hasMetaChanges && !audioSubmission && !diff.hasChanges) {
          return NextResponse.json(
            {
              error:
                'Please add at least one metadata update (pitch, raga, beat, tempo, deity, meaning) or upload/link an audio recording.',
            },
            { status: 400 },
          );
        }
      }
    }

    const safeScriptLabel = (scriptLabel || 'Roman').slice(0, 40);

    const correction: LyricCorrection = {
      id: `corr_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      bhajanId: resolvedBhajanId,
      bhajanTitle: resolvedTitle,
      submissionType,
      script: safeScriptLabel,
      alternateScriptKind,
      originalLyrics: originalLines.slice(0, 200),
      proposedLyrics: lines,
      proposedMetadata: sanitizedMetadata,
      audioSubmission,
      reasonOrSource,
      submitterName,
      submitterEmail,
      submitterUid: isAnonymousUniversal
        ? null
        : hasCloudConfig()
          ? verifiedUid
          : body.submitterUid ?? null,
      status: 'pending',
      createdAt: new Date().toISOString(),
      reviewedAt: null,
      reviewedBy: null,
      reviewNote: null,
      infoRequestedAt: null,
      infoRequestNote: null,
      contributorReply: null,
      contributorRepliedAt: null,
    };

    // Persist correction FIRST before best-effort email dispatch so email failures never lose submissions.
    // In Cloud mode (digest enabled), admin alerts coalesce into the 30-min /api/cron/admin-digest email
    // to stay strictly within Resend's 100/day free cap during 100k spikes.
    const { firestoreSynced } = await saveNewCorrection(correction, null, idToken);
    if (isAdminDigestModeEnabled()) {
      correction.emailNotification = {
        to: ADMIN_EMAIL,
        subject: `[bhaJamISai Digest] Queued: ${correction.bhajanTitle}`,
        transport: 'queued_for_admin_digest',
        sentAt: new Date().toISOString(),
      };
    } else {
      try {
        const outboxEmail = await dispatchAdminCorrectionEmail(correction);
        recordCorrectionOutboxEmail(correction, outboxEmail, firestoreSynced);
      } catch (emailErr) {
        logEvent('warn', {
          route: '/api/corrections POST',
          errCode: 'correction_email_failed',
          docPath: `lyricCorrections/${correction.id}`,
          message: emailErr instanceof Error ? emailErr.message : 'Admin email notification failed',
        });
      }
    }

    return NextResponse.json(
      {
        correction,
        emailNotification: correction.emailNotification,
      },
      { status: 201 },
    );
  } catch (err) {
    logEvent('error', {
      route: '/api/corrections POST',
      errCode: 'correction_submit_failed',
      httpStatus: 500,
      message: err instanceof Error ? err.message : 'Unable to submit correction',
    });
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Unable to submit correction' },
      { status: 500 },
    );
  }
}
