import nodemailer from 'nodemailer';
import {
  UNIVERSAL_SAIRAM_EMAIL,
  computeLyricsDiff,
  type CenterRegistrationRequestDoc,
  type LyricCorrection,
  type OutboxEmailRecord,
  type SubmissionType,
} from '@bhajami/shared';
import type { AppFeedbackRecord } from './feedback-store';
import { getAdminFirestore } from './firebase-admin';
import { hasCloudConfig } from './firestore-rest';
import { logEvent } from './logger';

export const ADMIN_EMAIL = process.env.ADMIN_EMAIL || 'pschax@gmail.com';
export const PUBLIC_FROM_EMAIL =
  process.env.EMAIL_FROM_ADDRESS?.trim() || 'admin@bhajamisai.app';
export const PUBLIC_FROM_NAME =
  process.env.EMAIL_FROM_NAME?.trim() || 'bhaJamISai Moderation';
export const RESEND_DAILY_FREE_GUARD_CAP = 90; // Keeps safe headroom under Resend 100/day free cap

let localResendCounter: { utcDate: string; count: number } = { utcDate: '', count: 0 };

export function resetResendBudgetForTests(): void {
  localResendCounter = { utcDate: '', count: 0 };
}

export function getUtcDateKey(now = new Date()): string {
  return now.toISOString().slice(0, 10);
}

/**
 * In Cloud mode, per-submission admin alert emails are coalesced into the 30-min
 * `POST /api/cron/admin-digest` cron (<= 48 emails/day) unless `ADMIN_EMAIL_IMMEDIATE=1`.
 */
export function isAdminDigestModeEnabled(): boolean {
  if (!hasCloudConfig()) return false;
  return process.env.ADMIN_EMAIL_IMMEDIATE !== '1';
}

/**
 * Checks and reserves one unit of the daily Resend free-tier budget (`<= 90/day`).
 * Uses an atomic Firestore counter (`adminMeta/emailBudget`) when available, plus
 * an in-process guard so spikes can never exhaust Resend's 100/day free limit.
 */
export async function reserveResendDailySlot(
  now = new Date(),
  cap = RESEND_DAILY_FREE_GUARD_CAP,
): Promise<{ allowed: boolean; count: number }> {
  const today = getUtcDateKey(now);
  if (localResendCounter.utcDate !== today) {
    localResendCounter = { utcDate: today, count: 0 };
  }
  if (localResendCounter.count >= cap) {
    return { allowed: false, count: localResendCounter.count };
  }

  const db = getAdminFirestore();
  if (db) {
    try {
      const ref = db.collection('adminMeta').doc('emailBudget');
      const result = await db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        const data = (snap.data() as { utcDate?: string; resendCount?: number } | undefined) ?? {};
        const currentCount = data.utcDate === today ? Number(data.resendCount || 0) : 0;
        if (currentCount >= cap) {
          return { allowed: false, count: currentCount };
        }
        const nextCount = currentCount + 1;
        tx.set(
          ref,
          { utcDate: today, resendCount: nextCount, updatedAt: now.toISOString() },
          { merge: true },
        );
        return { allowed: true, count: nextCount };
      });
      localResendCounter = { utcDate: today, count: result.count };
      return result;
    } catch {
      // Fall back to in-process guard if Firestore transaction fails
    }
  }

  localResendCounter.count += 1;
  return { allowed: true, count: localResendCounter.count };
}

export function resolveOutboundFromHeader(overrideFrom?: string): string {
  const trimmed = overrideFrom?.trim();
  if (trimmed) return trimmed;
  return `"${PUBLIC_FROM_NAME}" <${PUBLIC_FROM_EMAIL}>`;
}

export const DEFAULT_APPROVAL_MESSAGE =
  'Sairam !! Thank you so much for your submission / suggestion — your change should be reflected shortly in the app and website.';
const APP_URL = process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000';

export function formatSubmissionTypeLabel(submissionType?: SubmissionType): string {
  switch (submissionType) {
    case 'alternate_lyrics':
      return 'Alternate Bhajan Lyrics';
    case 'new_bhajan':
      return 'New Bhajan Submission';
    case 'metadata_addition':
      return 'Metadata / Audio Addition';
    case 'lyric_correction':
    default:
      return 'Correction to Bhajan Lyrics';
  }
}

function escapeHtml(str: string): string {
  return str
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function buildCorrectionAdminEmail(correction: LyricCorrection): {
  subject: string;
  textBody: string;
  htmlBody: string;
} {
  const typeLabel = formatSubmissionTypeLabel(correction.submissionType);
  const diff = computeLyricsDiff(correction.originalLyrics, correction.proposedLyrics);
  const subject = `[bhaJamISai Moderation] ${typeLabel}: ${correction.bhajanTitle}`;
  const reviewUrl = `${APP_URL}/admin/corrections?selected=${encodeURIComponent(correction.id)}`;

  const textDiffLines =
    correction.submissionType === 'metadata_addition' && correction.proposedLyrics.length === 0
      ? '(Metadata / Audio update only — existing lyrics unchanged)'
      : diff.lines
          .map((d) => {
            if (d.type === 'removed') return `- ${d.line}`;
            if (d.type === 'added') return `+ ${d.line}`;
            return `  ${d.line}`;
          })
          .join('\n');

  const meta = correction.proposedMetadata;
  const metaLines: string[] = [];
  if (meta?.title) metaLines.push(`Title: ${meta.title}`);
  if (meta?.deity) metaLines.push(`Deity: ${meta.deity}`);
  if (meta?.language) metaLines.push(`Language: ${meta.language}`);
  if (meta?.ragaName || meta?.raga) metaLines.push(`Raga: ${meta.ragaName || meta.raga}`);
  if (meta?.arohanam) metaLines.push(`Arohanam: ${meta.arohanam}`);
  if (meta?.avarohanam) metaLines.push(`Avarohanam: ${meta.avarohanam}`);
  if (meta?.gentsPitchRaw) metaLines.push(`Gents Pitch: ${meta.gentsPitchRaw}`);
  if (meta?.ladiesPitchRaw) metaLines.push(`Ladies Pitch: ${meta.ladiesPitchRaw}`);
  if (meta?.beat || meta?.tala) metaLines.push(`Beat / Tala: ${meta.beat || meta.tala}`);
  if (meta?.tempo !== undefined && String(meta.tempo).trim() !== '') {
    metaLines.push(`Tempo: ${String(meta.tempo).trim()}`);
  }
  if (meta?.firstLineSargam) metaLines.push(`First Line Sargam: ${meta.firstLineSargam}`);
  if (meta?.firstLineWestern) metaLines.push(`First Line Western (C): ${meta.firstLineWestern}`);
  if (meta?.notesRange) metaLines.push(`Notes Range: ${meta.notesRange}`);
  if (meta?.sheetMusicUrl) metaLines.push(`Sheet Music URL: ${meta.sheetMusicUrl}`);
  if (meta?.meaning) metaLines.push(`Meaning: ${meta.meaning}`);
  if (meta?.notes) metaLines.push(`Notes: ${meta.notes}`);

  const audioSummary = correction.audioSubmission
    ? `${correction.audioSubmission.label} (${correction.audioSubmission.sourceKind || 'audio'}): ${correction.audioSubmission.url}`
    : '';

  const textBody = [
    `Om Sai Ram,`,
    ``,
    `A community submission (${typeLabel}) is waiting for your review in bhaJamISai.`,
    ``,
    `Type: ${typeLabel}`,
    `Bhajan: ${correction.bhajanTitle} (${correction.bhajanId})`,
    `Script / Variant: ${correction.script}${correction.alternateScriptKind ? ` (${correction.alternateScriptKind})` : ''}`,
    `Submitted by: ${correction.submitterName} <${correction.submitterEmail}>`,
    `Submitted at: ${correction.createdAt}`,
    `Source / Reason: ${correction.reasonOrSource}`,
    audioSummary ? `Audio Submission: ${audioSummary}` : '',
    correction.contributorReply ? `Contributor Clarification Reply:\n${correction.contributorReply}` : '',
    metaLines.length ? `Metadata Suggestions:\n${metaLines.map((m) => `  * ${m}`).join('\n')}` : '',
    ``,
    `Diff / Lyrics Preview (+${diff.addedCount} added / -${diff.removedCount} removed)`,
    `------------------------------------------------------------`,
    textDiffLines,
    `------------------------------------------------------------`,
    ``,
    `Review & Decide in Admin Queue: ${reviewUrl}`,
  ]
    .filter(Boolean)
    .join('\n');

  const htmlDiffRows =
    correction.submissionType === 'metadata_addition' && correction.proposedLyrics.length === 0
      ? `<div style="padding:8px 10px;color:#6E5340;font-style:italic;">Metadata / Audio update only — existing lyrics unchanged.</div>`
      : diff.lines
          .map((d) => {
            const bg =
              d.type === 'removed' ? '#FDE8E8' : d.type === 'added' ? '#E6F4EA' : 'transparent';
            const fg =
              d.type === 'removed' ? '#9B1C1C' : d.type === 'added' ? '#137333' : '#241710';
            const prefix = d.type === 'removed' ? '−' : d.type === 'added' ? '+' : '·';
            return `<div style="padding:4px 10px;background:${bg};color:${fg};font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:13px;border-radius:4px;margin:2px 0;"><strong>${prefix}</strong> ${escapeHtml(d.line)}</div>`;
          })
          .join('');

  const htmlMeta = metaLines.length
    ? `<div style="margin:12px 0;padding:10px 12px;background:#FFF7E8;border-left:3px solid #C84B0F;border-radius:6px;">
         <strong style="color:#8C2F05;">Suggested Metadata Updates:</strong>
         <ul style="margin:6px 0 0 18px;padding:0;">${metaLines.map((m) => `<li>${escapeHtml(m)}</li>`).join('')}</ul>
       </div>`
    : '';

  const htmlAudio = correction.audioSubmission
    ? `<div style="margin:12px 0;padding:10px 12px;background:#EEF6FF;border-left:3px solid #1D4ED8;border-radius:6px;">
         <strong style="color:#1E40AF;">Attached Audio Recording:</strong>
         <div style="margin-top:4px;font-size:13px;">${escapeHtml(correction.audioSubmission.label)} — <code>${escapeHtml(correction.audioSubmission.url)}</code></div>
       </div>`
    : '';

  const htmlReply = correction.contributorReply
    ? `<div style="margin:12px 0;padding:10px 12px;background:#E6F4EA;border-left:3px solid #137333;border-radius:6px;">
         <strong style="color:#137333;">Contributor Follow-up Reply:</strong>
         <div style="margin-top:4px;white-space:pre-wrap;">${escapeHtml(correction.contributorReply)}</div>
       </div>`
    : '';

  const htmlBody = `
  <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;max-width:680px;margin:0 auto;background:#FDF8F0;color:#241710;border:1px solid #E6D5BD;border-radius:12px;overflow:hidden;">
    <div style="background:linear-gradient(135deg,#C84B0F,#8C2F05);color:#FFFDF9;padding:18px 22px;">
      <div style="font-size:12px;letter-spacing:0.08em;text-transform:uppercase;opacity:0.9;">bhaJamISai Admin Moderation Queue</div>
      <h2 style="margin:4px 0 0 0;font-size:20px;">${escapeHtml(typeLabel)} Waiting for Review</h2>
    </div>
    <div style="padding:20px 22px;">
      <p style="margin:0 0 12px 0;">Om Sai Ram,</p>
      <table style="width:100%;border-collapse:collapse;font-size:14px;margin-bottom:14px;">
        <tr><td style="padding:4px 0;color:#6E5340;width:130px;"><strong>Type:</strong></td><td>${escapeHtml(typeLabel)}</td></tr>
        <tr><td style="padding:4px 0;color:#6E5340;"><strong>Bhajan:</strong></td><td>${escapeHtml(correction.bhajanTitle)} (<code>${escapeHtml(correction.bhajanId)}</code>)</td></tr>
        <tr><td style="padding:4px 0;color:#6E5340;"><strong>Script:</strong></td><td>${escapeHtml(correction.script)}${correction.alternateScriptKind ? ` (${escapeHtml(correction.alternateScriptKind)})` : ''}</td></tr>
        <tr><td style="padding:4px 0;color:#6E5340;"><strong>Contributor:</strong></td><td>${escapeHtml(correction.submitterName)} &lt;${escapeHtml(correction.submitterEmail)}&gt;</td></tr>
        <tr><td style="padding:4px 0;color:#6E5340;"><strong>Reason / Source:</strong></td><td>${escapeHtml(correction.reasonOrSource)}</td></tr>
      </table>
      ${htmlReply}
      ${htmlAudio}
      ${htmlMeta}
      <div style="margin:14px 0 8px 0;font-weight:600;">Proposed Lyrics / Diff (+${diff.addedCount} / −${diff.removedCount}):</div>
      <div style="background:#FFFDF9;border:1px solid #E6D5BD;border-radius:8px;padding:10px;">
        ${htmlDiffRows}
      </div>
      <div style="margin-top:20px;">
        <a href="${escapeHtml(reviewUrl)}" style="display:inline-block;background:#C84B0F;color:#FFFFFF;text-decoration:none;font-weight:600;padding:11px 18px;border-radius:8px;">Open Waiting for Approval Queue</a>
      </div>
    </div>
  </div>`;

  return { subject, textBody, htmlBody };
}

async function deliverEmail(options: {
  to: string;
  subject: string;
  textBody: string;
  htmlBody: string;
  correctionId: string;
  replyTo?: string;
}): Promise<OutboxEmailRecord> {
  if (options.to.trim().toLowerCase() === UNIVERSAL_SAIRAM_EMAIL) {
    return {
      id: `mail_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      correctionId: options.correctionId,
      to: options.to,
      subject: options.subject,
      textBody: options.textBody,
      htmlBody: options.htmlBody,
      transport: 'anonymous_no_email',
      createdAt: new Date().toISOString(),
    };
  }

  const transportsUsed: string[] = [];

  // 1. Optional direct Resend email delivery if API key is configured (strict 90/day free-tier guard)
  const resendKey = process.env.RESEND_API_KEY?.trim();
  if (resendKey) {
    const budget = await reserveResendDailySlot();
    if (!budget.allowed) {
      logEvent('warn', {
        route: 'email.deliverEmail',
        errCode: 'resend_daily_cap_reached',
        docPath: `lyricCorrections/${options.correctionId}`,
        message: `Resend daily free-tier guard (${RESEND_DAILY_FREE_GUARD_CAP}/day) reached; falling back.`,
      });
    } else {
      try {
        const res = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${resendKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            from: resolveOutboundFromHeader(process.env.RESEND_FROM || process.env.EMAIL_FROM),
            to: [options.to],
            ...(options.replyTo ? { reply_to: options.replyTo } : {}),
            subject: options.subject,
            text: options.textBody,
            html: options.htmlBody,
          }),
          signal: AbortSignal.timeout(10_000),
        });
        if (res.ok) {
          transportsUsed.push('resend');
        } else {
          logEvent('warn', {
            route: 'email.deliverEmail',
            errCode: 'resend_http_error',
            httpStatus: res.status,
            docPath: `lyricCorrections/${options.correctionId}`,
            message: `Resend email API responded with HTTP ${res.status}`,
          });
        }
      } catch (err) {
        logEvent('warn', {
          route: 'email.deliverEmail',
          errCode: 'resend_fetch_failed',
          docPath: `lyricCorrections/${options.correctionId}`,
          message: err instanceof Error ? err.message : 'Resend delivery failed',
        });
      }
    }
  }

  // 2. Fallback: Optional direct Gmail SMTP delivery using a 16-character Google App Password
  const gmailPass = process.env.GMAIL_APP_PASSWORD?.replace(/\s+/g, '');
  const gmailUser = process.env.GMAIL_USER || ADMIN_EMAIL;
  if (transportsUsed.length === 0 && gmailPass && gmailUser) {
    try {
      const transporter = nodemailer.createTransport({
        host: 'smtp.gmail.com',
        port: 465,
        secure: true,
        auth: {
          user: gmailUser,
          pass: gmailPass,
        },
      });
      await transporter.sendMail({
        from: resolveOutboundFromHeader(process.env.EMAIL_FROM),
        to: options.to,
        replyTo: options.replyTo || PUBLIC_FROM_EMAIL,
        subject: options.subject,
        text: options.textBody,
        html: options.htmlBody,
      });
      transportsUsed.push('gmail_smtp');
    } catch (err) {
      logEvent('warn', {
        route: 'email.deliverEmail',
        errCode: 'gmail_smtp_failed',
        docPath: `lyricCorrections/${options.correctionId}`,
        message: err instanceof Error ? err.message : 'Gmail SMTP delivery failed',
      });
    }
  }

  // 3. Always persist an audit record in Firestore `mail` when Admin Firestore is active
  const db = getAdminFirestore();
  if (db) {
    try {
      const deliveryTransport =
        transportsUsed.length > 0 ? transportsUsed.join(' + ') : 'firestore_mail_queue';
      await db.collection('mail').add({
        to: [options.to],
        message: {
          subject: options.subject,
          text: options.textBody,
          html: options.htmlBody,
        },
        correctionId: options.correctionId,
        transport: deliveryTransport,
        createdAt: new Date().toISOString(),
      });
      if (transportsUsed.length === 0) {
        transportsUsed.push('firestore_mail_queue');
      }
    } catch (err) {
      logEvent('warn', {
        route: 'email.deliverEmail',
        errCode: 'firestore_mail_audit_failed',
        docPath: `lyricCorrections/${options.correctionId}`,
        message: err instanceof Error ? err.message : 'Failed writing Firestore mail audit document',
      });
    }
  }

  if (transportsUsed.length === 0) {
    transportsUsed.push('local_dev_outbox');
  }

  return {
    id: `mail_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    correctionId: options.correctionId,
    to: options.to,
    subject: options.subject,
    textBody: options.textBody,
    htmlBody: options.htmlBody,
    transport: transportsUsed.join(' + '),
    createdAt: new Date().toISOString(),
  };
}

export async function dispatchAdminCorrectionEmail(
  correction: LyricCorrection,
): Promise<OutboxEmailRecord> {
  const { subject, textBody, htmlBody } = buildCorrectionAdminEmail(correction);
  return deliverEmail({
    to: ADMIN_EMAIL,
    subject,
    textBody,
    htmlBody,
    correctionId: correction.id,
    replyTo:
      correction.submitterEmail.trim().toLowerCase() === UNIVERSAL_SAIRAM_EMAIL
        ? undefined
        : correction.submitterEmail,
  });
}

export async function dispatchContributorFollowupEmail(params: {
  correction: LyricCorrection;
  questionNote: string;
  reviewerEmail?: string;
}): Promise<OutboxEmailRecord> {
  const { correction, questionNote } = params;
  const respondUrl = `${APP_URL}/?respondTo=${encodeURIComponent(correction.id)}`;
  const typeLabel = formatSubmissionTypeLabel(correction.submissionType);
  const subject = `[bhaJamISai] Clarification requested for "${correction.bhajanTitle}"`;

  const textBody = [
    `Om Sai Ram ${correction.submitterName},`,
    ``,
    `The bhaJamISai moderation team reviewed your ${typeLabel} for "${correction.bhajanTitle}" and requested a little more information before publishing:`,
    ``,
    `Moderator Question:`,
    questionNote,
    ``,
    `Reply directly in bhaJamISai Jam Studio:`,
    respondUrl,
  ].join('\n');

  const htmlBody = `
  <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;max-width:640px;margin:0 auto;background:#FDF8F0;color:#241710;border:1px solid #E6D5BD;border-radius:12px;overflow:hidden;">
    <div style="background:linear-gradient(135deg,#9A5B13,#7C2D12);color:#FFFDF9;padding:18px 22px;">
      <div style="font-size:12px;letter-spacing:0.08em;text-transform:uppercase;opacity:0.9;">bhaJamISai Contributor Follow-Up</div>
      <h2 style="margin:4px 0 0 0;font-size:20px;">More Information Requested</h2>
    </div>
    <div style="padding:20px 22px;">
      <p style="margin:0 0 12px 0;">Om Sai Ram ${escapeHtml(correction.submitterName)},</p>
      <p style="margin:0 0 12px 0;">The <strong>bhaJamISai moderation team</strong> reviewed your <strong>${escapeHtml(typeLabel)}</strong> for <strong>${escapeHtml(correction.bhajanTitle)}</strong> and asked:</p>
      <div style="margin:12px 0;padding:12px 14px;background:#FFF7E8;border-left:4px solid #C84B0F;border-radius:6px;white-space:pre-wrap;">${escapeHtml(questionNote)}</div>
      <div style="margin-top:18px;">
        <a href="${escapeHtml(respondUrl)}" style="display:inline-block;background:#C84B0F;color:#FFFFFF;text-decoration:none;font-weight:600;padding:11px 18px;border-radius:8px;">Provide Follow-Up Details in bhaJamISai</a>
      </div>
    </div>
  </div>`;

  return deliverEmail({
    to: correction.submitterEmail,
    subject,
    textBody,
    htmlBody,
    correctionId: correction.id,
    replyTo: PUBLIC_FROM_EMAIL,
  });
}

export async function dispatchContributorResponseEmail(params: {
  correction: LyricCorrection;
  responseNote: string;
  reviewerEmail?: string;
}): Promise<OutboxEmailRecord> {
  const { correction, responseNote } = params;
  const canReplyInApp =
    correction.status === 'info_requested' || correction.status === 'rejected';
  const actionUrl = canReplyInApp
    ? `${APP_URL}/?respondTo=${encodeURIComponent(correction.id)}`
    : APP_URL;
  const actionLabel = canReplyInApp ? 'Reply in bhaJamISai Studio' : 'Open bhaJamISai Studio';
  const typeLabel = formatSubmissionTypeLabel(correction.submissionType);
  const subject = `[bhaJamISai] Note on your submission for "${correction.bhajanTitle}"`;

  const textBody = [
    `Om Sai Ram ${correction.submitterName},`,
    ``,
    `The bhaJamISai moderation team shared a note regarding your ${typeLabel} for "${correction.bhajanTitle}":`,
    ``,
    responseNote,
    ``,
    `${actionLabel}: ${actionUrl}`,
  ].join('\n');

  const htmlBody = `
  <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;max-width:640px;margin:0 auto;background:#FDF8F0;color:#241710;border:1px solid #E6D5BD;border-radius:12px;overflow:hidden;">
    <div style="background:linear-gradient(135deg,#7C4A1D,#5C3310);color:#FFFDF9;padding:18px 22px;">
      <div style="font-size:12px;letter-spacing:0.08em;text-transform:uppercase;opacity:0.9;">bhaJamISai Moderation Update</div>
      <h2 style="margin:4px 0 0 0;font-size:20px;">Note from the bhaJamISai Team</h2>
    </div>
    <div style="padding:20px 22px;">
      <p style="margin:0 0 12px 0;">Om Sai Ram ${escapeHtml(correction.submitterName)},</p>
      <p style="margin:0 0 12px 0;">The <strong>bhaJamISai moderation team</strong> shared a note regarding your <strong>${escapeHtml(typeLabel)}</strong> for <strong>${escapeHtml(correction.bhajanTitle)}</strong>:</p>
      <div style="margin:12px 0;padding:12px 14px;background:#FFF7E8;border-left:4px solid #C84B0F;border-radius:6px;white-space:pre-wrap;">${escapeHtml(responseNote)}</div>
      <div style="margin-top:18px;">
        <a href="${escapeHtml(actionUrl)}" style="display:inline-block;background:#C84B0F;color:#FFFFFF;text-decoration:none;font-weight:600;padding:11px 18px;border-radius:8px;">${escapeHtml(actionLabel)}</a>
      </div>
    </div>
  </div>`;

  return deliverEmail({
    to: correction.submitterEmail,
    subject,
    textBody,
    htmlBody,
    correctionId: correction.id,
    replyTo: PUBLIC_FROM_EMAIL,
  });
}

export async function dispatchContributorRejectionEmail(params: {
  correction: LyricCorrection;
  rejectionReason: string;
  reviewerEmail?: string;
}): Promise<OutboxEmailRecord> {
  const { correction, rejectionReason } = params;
  const respondUrl = `${APP_URL}/?respondTo=${encodeURIComponent(correction.id)}`;
  const typeLabel = formatSubmissionTypeLabel(correction.submissionType);
  const subject = `[bhaJamISai] Update on your submission for "${correction.bhajanTitle}"`;

  const textBody = [
    `Om Sai Ram ${correction.submitterName},`,
    ``,
    `Thank you for contributing to bhaJamISai. The bhaJamISai moderation team could not approve your ${typeLabel} for "${correction.bhajanTitle}" for the following reason:`,
    ``,
    `Reason:`,
    rejectionReason,
    ``,
    `If you have additional sources, clarification, or revised details, you can reply directly to continue the conversation:`,
    respondUrl,
  ].join('\n');

  const htmlBody = `
  <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;max-width:640px;margin:0 auto;background:#FDF8F0;color:#241710;border:1px solid #E6D5BD;border-radius:12px;overflow:hidden;">
    <div style="background:linear-gradient(135deg,#991B1B,#7F1D1D);color:#FFFDF9;padding:18px 22px;">
      <div style="font-size:12px;letter-spacing:0.08em;text-transform:uppercase;opacity:0.9;">bhaJamISai Moderation Update</div>
      <h2 style="margin:4px 0 0 0;font-size:20px;">Submission Not Published (Feedback Included)</h2>
    </div>
    <div style="padding:20px 22px;">
      <p style="margin:0 0 12px 0;">Om Sai Ram ${escapeHtml(correction.submitterName)},</p>
      <p style="margin:0 0 12px 0;">Thank you for contributing to bhaJamISai. The <strong>bhaJamISai moderation team</strong> declined to publish your <strong>${escapeHtml(typeLabel)}</strong> for <strong>${escapeHtml(correction.bhajanTitle)}</strong> with this reason:</p>
      <div style="margin:12px 0;padding:12px 14px;background:#FEF2F2;border-left:4px solid #DC2626;border-radius:6px;white-space:pre-wrap;">${escapeHtml(rejectionReason)}</div>
      <p style="margin:12px 0 0 0;font-size:14px;color:#574030;">Have a clarified source, recording link, or follow-up comment? Reply directly below to reopen the discussion with the moderation team.</p>
      <div style="margin-top:18px;">
        <a href="${escapeHtml(respondUrl)}" style="display:inline-block;background:#C84B0F;color:#FFFFFF;text-decoration:none;font-weight:600;padding:11px 18px;border-radius:8px;">Reply or Share Follow-Up Details</a>
      </div>
    </div>
  </div>`;

  return deliverEmail({
    to: correction.submitterEmail,
    subject,
    textBody,
    htmlBody,
    correctionId: correction.id,
    replyTo: PUBLIC_FROM_EMAIL,
  });
}

export async function dispatchContributorApprovalEmail(params: {
  correction: LyricCorrection;
  reviewerEmail?: string;
}): Promise<OutboxEmailRecord> {
  const { correction } = params;
  const typeLabel = formatSubmissionTypeLabel(correction.submissionType);
  const customNote =
    correction.reviewNote && correction.reviewNote.trim() !== DEFAULT_APPROVAL_MESSAGE
      ? correction.reviewNote.trim()
      : '';
  const subject = `[bhaJamISai] Approved: "${correction.bhajanTitle}"`;
  const textBody = [
    `Om Sai Ram ${correction.submitterName},`,
    ``,
    DEFAULT_APPROVAL_MESSAGE,
    ``,
    `Approved Submission: ${typeLabel} for "${correction.bhajanTitle}"`,
    customNote ? `Moderator Note: ${customNote}` : '',
    ``,
    `Open bhaJamISai: ${APP_URL}`,
  ]
    .filter(Boolean)
    .join('\n');

  const htmlBody = `
  <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;max-width:640px;margin:0 auto;background:#FDF8F0;color:#241710;border:1px solid #E6D5BD;border-radius:12px;overflow:hidden;">
    <div style="background:linear-gradient(135deg,#15803D,#166534);color:#FFFDF9;padding:18px 22px;">
      <div style="font-size:12px;letter-spacing:0.08em;text-transform:uppercase;opacity:0.9;">bhaJamISai Contribution Published</div>
      <h2 style="margin:4px 0 0 0;font-size:20px;">Approved &amp; Published</h2>
    </div>
    <div style="padding:20px 22px;">
      <p style="margin:0 0 12px 0;">Om Sai Ram ${escapeHtml(correction.submitterName)},</p>
      <div style="margin:12px 0;padding:12px 14px;background:#ECFDF5;border-left:4px solid #16A34A;border-radius:6px;white-space:pre-wrap;">${escapeHtml(DEFAULT_APPROVAL_MESSAGE)}</div>
      <p style="margin:0 0 12px 0;"><strong>Submission:</strong> ${escapeHtml(typeLabel)} for <strong>${escapeHtml(correction.bhajanTitle)}</strong></p>
      ${
        customNote
          ? `<div style="margin:12px 0;padding:12px 14px;background:#FFF7E8;border-left:4px solid #C84B0F;border-radius:6px;white-space:pre-wrap;">${escapeHtml(customNote)}</div>`
          : ''
      }
      <div style="margin-top:18px;">
        <a href="${escapeHtml(APP_URL)}" style="display:inline-block;background:#C84B0F;color:#FFFFFF;text-decoration:none;font-weight:600;padding:11px 18px;border-radius:8px;">Open bhaJamISai Studio</a>
      </div>
    </div>
  </div>`;

  return deliverEmail({
    to: correction.submitterEmail,
    subject,
    textBody,
    htmlBody,
    correctionId: correction.id,
    replyTo: PUBLIC_FROM_EMAIL,
  });
}

export async function dispatchCenterRegistrationAdminEmail(
  req: CenterRegistrationRequestDoc,
): Promise<OutboxEmailRecord> {
  const adminUrl = `${APP_URL}/admin/corrections`;
  const subject = `[bhaJamISai Sai Centers] Registration Request: ${req.centerName} (${req.city})`;
  const textBody = [
    `Om Sai Ram,`,
    ``,
    `A devotee has requested to register a Sai Center and be onboarded as its Devotional Coordinator:`,
    ``,
    `Center Name: ${req.centerName}`,
    `Address: ${req.address}`,
    `City / Region: ${req.city}${req.region ? `, ${req.region}` : ''}${req.country ? ` (${req.country})` : ''}`,
    `Requester: ${req.requesterName}${req.requesterEmail ? ` <${req.requesterEmail}>` : ''}`,
    `Phone Number (offline verification): ${req.phoneNumber}`,
    `Preferred Join Mode: ${req.joinMode}`,
    req.notes ? `Notes: ${req.notes}` : '',
    ``,
    `Review & approve in Studio Admin: ${adminUrl}`,
  ]
    .filter(Boolean)
    .join('\n');

  const htmlBody = `
  <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;max-width:640px;margin:0 auto;background:#FDF8F0;color:#241710;border:1px solid #E6D5BD;border-radius:12px;overflow:hidden;">
    <div style="background:linear-gradient(135deg,#C84B0F,#8C2F05);color:#FFFDF9;padding:18px 22px;">
      <div style="font-size:12px;letter-spacing:0.08em;text-transform:uppercase;opacity:0.9;">bhaJamISai Sai Center Onboarding</div>
      <h2 style="margin:4px 0 0 0;font-size:20px;">New Center Registration Request</h2>
    </div>
    <div style="padding:20px 22px;">
      <p style="margin:0 0 12px 0;">Om Sai Ram,</p>
      <table style="width:100%;border-collapse:collapse;font-size:14px;margin-bottom:14px;">
        <tr><td style="padding:4px 0;color:#6E5340;width:140px;"><strong>Center:</strong></td><td>${escapeHtml(req.centerName)}</td></tr>
        <tr><td style="padding:4px 0;color:#6E5340;"><strong>Address:</strong></td><td>${escapeHtml(req.address)}</td></tr>
        <tr><td style="padding:4px 0;color:#6E5340;"><strong>Location:</strong></td><td>${escapeHtml(req.city)}${req.region ? `, ${escapeHtml(req.region)}` : ''}</td></tr>
        <tr><td style="padding:4px 0;color:#6E5340;"><strong>Coordinator:</strong></td><td>${escapeHtml(req.requesterName)}${req.requesterEmail ? ` &lt;${escapeHtml(req.requesterEmail)}&gt;` : ''}</td></tr>
        <tr><td style="padding:4px 0;color:#6E5340;"><strong>Phone:</strong></td><td>${escapeHtml(req.phoneNumber)}</td></tr>
      </table>
      ${req.notes ? `<div style="margin:12px 0;padding:10px 12px;background:#FFF7E8;border-left:3px solid #C84B0F;border-radius:6px;">${escapeHtml(req.notes)}</div>` : ''}
      <div style="margin-top:18px;">
        <a href="${escapeHtml(adminUrl)}" style="display:inline-block;background:#C84B0F;color:#FFFFFF;text-decoration:none;font-weight:600;padding:11px 18px;border-radius:8px;">Review in Admin Workbench</a>
      </div>
    </div>
  </div>`;

  return deliverEmail({
    to: ADMIN_EMAIL,
    subject,
    textBody,
    htmlBody,
    correctionId: `center_req_${req.id}`,
    replyTo: req.requesterEmail || undefined,
  });
}

export async function dispatchCenterSlotCoordinationEmail(params: {
  recipientEmail: string;
  singerLabel: string;
  centerName: string;
  sessionTitle: string;
  bhajanTitle: string;
  teamSenderLabel: string;
  messageBody: string;
  suggestedPitchRaw?: string | null;
  replyToEmail?: string | null;
  sessionUrl: string;
}): Promise<OutboxEmailRecord> {
  const subject = `[${params.centerName}] Bhajan coordination note: "${params.bhajanTitle}"`;
  const textBody = [
    `Om Sai Ram ${params.singerLabel},`,
    ``,
    `${params.teamSenderLabel} from the ${params.centerName} Bhajan Team sent a note about your sign-up for "${params.bhajanTitle}" (${params.sessionTitle}):`,
    ``,
    params.messageBody,
    params.suggestedPitchRaw ? `\nSuggested Key / Shruti: ${params.suggestedPitchRaw}` : '',
    ``,
    `Open session in bhaJamISai to reply or confirm your key:`,
    params.sessionUrl,
  ]
    .filter(Boolean)
    .join('\n');

  const htmlBody = `
  <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;max-width:640px;margin:0 auto;background:#FDF8F0;color:#241710;border:1px solid #E6D5BD;border-radius:12px;overflow:hidden;">
    <div style="background:linear-gradient(135deg,#C84B0F,#8C2F05);color:#FFFDF9;padding:18px 22px;">
      <div style="font-size:12px;letter-spacing:0.08em;text-transform:uppercase;opacity:0.9;">${escapeHtml(params.centerName)} · Bhajan Session</div>
      <h2 style="margin:4px 0 0 0;font-size:20px;">${escapeHtml(params.bhajanTitle)}</h2>
    </div>
    <div style="padding:20px 22px;">
      <p style="margin:0 0 12px 0;">Om Sai Ram ${escapeHtml(params.singerLabel)},</p>
      <p style="margin:0 0 12px 0;"><strong>${escapeHtml(params.teamSenderLabel)}</strong> sent a note for <strong>${escapeHtml(params.sessionTitle)}</strong>:</p>
      <div style="margin:12px 0;padding:12px 14px;background:#FFF7E8;border-left:4px solid #C84B0F;border-radius:6px;white-space:pre-wrap;">${escapeHtml(params.messageBody)}</div>
      ${params.suggestedPitchRaw ? `<p style="margin:8px 0;"><strong>Suggested Key:</strong> ${escapeHtml(params.suggestedPitchRaw)}</p>` : ''}
      <div style="margin-top:18px;">
        <a href="${escapeHtml(params.sessionUrl)}" style="display:inline-block;background:#C84B0F;color:#FFFFFF;text-decoration:none;font-weight:600;padding:11px 18px;border-radius:8px;">Open Session in bhaJamISai</a>
      </div>
    </div>
  </div>`;

  return deliverEmail({
    to: params.recipientEmail,
    subject,
    textBody,
    htmlBody,
    correctionId: `slot_msg_${Date.now()}`,
    replyTo: params.replyToEmail || PUBLIC_FROM_EMAIL,
  });
}

/**
 * Builds a single coalesced Admin Digest email covering all new pending lyric corrections
 * and new App Feedback reports since the last 30-min cron run (`<= 48` emails/day max).
 */
export function buildAdminDigestEmail(params: {
  corrections: readonly LyricCorrection[];
  feedback: readonly AppFeedbackRecord[];
  sinceIso?: string | null;
}): { subject: string; textBody: string; htmlBody: string } {
  const corrCount = params.corrections.length;
  const fbCount = params.feedback.length;
  const crashCount = params.feedback.filter((f) => f.category === 'crash' || f.category === 'bug').length;
  const parts: string[] = [];
  if (corrCount > 0) parts.push(`${corrCount} pending ${corrCount === 1 ? 'suggestion' : 'suggestions'}`);
  if (fbCount > 0) {
    parts.push(
      `${fbCount} feedback ${fbCount === 1 ? 'report' : 'reports'}${crashCount > 0 ? ` (${crashCount} bug/crash)` : ''}`,
    );
  }
  const subject = `[bhaJamISai Digest] ${parts.join(' · ') || 'Queue Update'}`;
  const adminUrl = `${APP_URL}/admin/corrections`;

  const textLines: string[] = [
    'Om Sai Ram,',
    '',
    `Here is your bhaJamISai moderation & feedback digest${params.sinceIso ? ` (new since ${params.sinceIso})` : ''}:`,
    '',
  ];

  if (corrCount > 0) {
    textLines.push(`Pending Bhajan Suggestions (${corrCount}):`);
    for (const c of params.corrections.slice(0, 30)) {
      const label = formatSubmissionTypeLabel(c.submissionType);
      textLines.push(
        `  - [${label}] ${c.bhajanTitle} (${c.script}) by ${c.submitterName} — ${APP_URL}/admin/corrections?selected=${encodeURIComponent(c.id)}`,
      );
    }
    if (corrCount > 30) {
      textLines.push(`  ... and ${corrCount - 30} more in the Admin Queue.`);
    }
    textLines.push('');
  }

  if (fbCount > 0) {
    textLines.push(`New App Feedback (${fbCount}):`);
    for (const fb of params.feedback.slice(0, 20)) {
      const snippet = fb.message.replace(/\s+/g, ' ').slice(0, 140);
      textLines.push(`  - [${fb.category.toUpperCase()} · ${fb.platform}] ${snippet}`);
    }
    if (fbCount > 20) {
      textLines.push(`  ... and ${fbCount - 20} more feedback entries.`);
    }
    textLines.push('');
  }

  textLines.push(`Open Admin Workbench: ${adminUrl}`);

  const corrHtml = corrCount
    ? `<h3 style="margin:14px 0 8px;color:#8C2F05;">Pending Bhajan Suggestions (${corrCount})</h3>
       <ul style="margin:0;padding-left:18px;font-size:14px;">
         ${params.corrections
           .slice(0, 30)
           .map((c) => {
             const url = `${APP_URL}/admin/corrections?selected=${encodeURIComponent(c.id)}`;
             return `<li style="margin:4px 0;"><a href="${escapeHtml(url)}" style="color:#C84B0F;font-weight:600;">${escapeHtml(c.bhajanTitle)}</a> (${escapeHtml(formatSubmissionTypeLabel(c.submissionType))} · ${escapeHtml(c.script)}) — ${escapeHtml(c.submitterName)}</li>`;
           })
           .join('')}
       </ul>`
    : '';

  const fbHtml = fbCount
    ? `<h3 style="margin:16px 0 8px;color:#8C2F05;">New App Feedback (${fbCount})</h3>
       <ul style="margin:0;padding-left:18px;font-size:14px;">
         ${params.feedback
           .slice(0, 20)
           .map((fb) => {
             const badgeColor = fb.category === 'crash' ? '#9B1C1C' : '#1E40AF';
             const snippet = fb.message.replace(/\s+/g, ' ').slice(0, 180);
             return `<li style="margin:5px 0;"><strong style="color:${badgeColor};">[${escapeHtml(fb.category.toUpperCase())}]</strong> (${escapeHtml(fb.platform)}${fb.route ? ` · ${escapeHtml(fb.route)}` : ''}): ${escapeHtml(snippet)}</li>`;
           })
           .join('')}
       </ul>`
    : '';

  const htmlBody = `
  <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;max-width:680px;margin:0 auto;background:#FDF8F0;color:#241710;border:1px solid #E6D5BD;border-radius:12px;overflow:hidden;">
    <div style="background:linear-gradient(135deg,#C84B0F,#8C2F05);color:#FFFDF9;padding:18px 22px;">
      <div style="font-size:12px;letter-spacing:0.08em;text-transform:uppercase;opacity:0.9;">bhaJamISai 30-Min Admin Digest</div>
      <h2 style="margin:4px 0 0 0;font-size:20px;">${escapeHtml(parts.join(' · ') || 'Queue Update')}</h2>
    </div>
    <div style="padding:20px 22px;">
      <p style="margin:0 0 12px 0;">Om Sai Ram,</p>
      ${corrHtml}
      ${fbHtml}
      <div style="margin-top:20px;">
        <a href="${escapeHtml(adminUrl)}" style="display:inline-block;background:#C84B0F;color:#FFFFFF;text-decoration:none;font-weight:600;padding:11px 18px;border-radius:8px;">Open Admin Workbench</a>
      </div>
    </div>
  </div>`;

  return { subject, textBody: textLines.join('\n'), htmlBody };
}

export async function dispatchAdminDigestEmail(params: {
  corrections: readonly LyricCorrection[];
  feedback: readonly AppFeedbackRecord[];
  sinceIso?: string | null;
}): Promise<OutboxEmailRecord> {
  const { subject, textBody, htmlBody } = buildAdminDigestEmail(params);
  return deliverEmail({
    to: ADMIN_EMAIL,
    subject,
    textBody,
    htmlBody,
    correctionId: `digest_${Date.now()}`,
  });
}
