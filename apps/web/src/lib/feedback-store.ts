import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  sanitizeDailyActivityLogPayload,
  type DailyActivityLog,
} from '@bhajami/shared';
import { getAdminFirestore } from './firebase-admin';
import { hasCloudConfig } from './firestore-rest';
import { logEvent } from './logger';

export type FeedbackCategory = 'bug' | 'crash' | 'lyrics_audio' | 'suggestion' | 'general';
export type FeedbackStatus = 'new' | 'reviewed' | 'resolved';

const VALID_CATEGORIES = new Set<FeedbackCategory>([
  'bug',
  'crash',
  'lyrics_audio',
  'suggestion',
  'general',
]);

export interface AppFeedbackRecord {
  id: string;
  category: FeedbackCategory;
  message: string;
  platform: 'web_desktop' | 'web_mobile' | 'ios' | 'android' | 'unknown';
  appVersion?: string | null;
  viewport?: string | null;
  theme?: string | null;
  route?: string | null;
  activityLog?: DailyActivityLog | null;
  status: FeedbackStatus;
  createdAt: string;
  adminNote?: string | null;
  reviewedAt?: string | null;
  reviewedBy?: string | null;
}

function resolveFeedbackStorePath(): string {
  const override = process.env.BHAJAMI_DATA_DIR?.trim();
  const baseDir = override
    ? path.resolve(override)
    : fs.existsSync(path.resolve(process.cwd(), 'apps/web'))
      ? path.resolve(process.cwd(), 'apps/web/data')
      : path.resolve(process.cwd(), 'data');
  fs.mkdirSync(baseDir, { recursive: true });
  return path.join(baseDir, 'app-feedback.json');
}

function sanitizeOptionalField(val: unknown, maxLen: number): string | null {
  if (typeof val !== 'string') return null;
  const clean = val.replace(/[\r\n\t]+/g, ' ').trim();
  return clean ? clean.slice(0, maxLen) : null;
}

function sanitizeRoutePath(val: unknown): string | null {
  const clean = sanitizeOptionalField(val, 120);
  if (!clean) return null;
  const qIdx = clean.indexOf('?');
  return (qIdx >= 0 ? clean.slice(0, qIdx) : clean) || '/';
}

export function buildAppFeedbackRecord(input: {
  category?: unknown;
  message?: unknown;
  platform?: unknown;
  appVersion?: unknown;
  viewport?: unknown;
  theme?: unknown;
  route?: unknown;
  activityLog?: unknown;
}): { ok: true; record: AppFeedbackRecord } | { ok: false; error: string } {
  const message = typeof input.message === 'string' ? input.message.trim() : '';
  if (message.length < 3) {
    return { ok: false, error: 'Please share a brief description of your feedback or issue.' };
  }
  if (message.length > 2000) {
    return { ok: false, error: 'Feedback message must be 2,000 characters or fewer.' };
  }

  const rawCat = typeof input.category === 'string' ? input.category.trim().toLowerCase() : 'general';
  const category: FeedbackCategory = VALID_CATEGORIES.has(rawCat as FeedbackCategory)
    ? (rawCat as FeedbackCategory)
    : 'general';

  const rawPlatform = typeof input.platform === 'string' ? input.platform.trim().toLowerCase() : 'unknown';
  const platform: AppFeedbackRecord['platform'] =
    rawPlatform === 'web_desktop' ||
    rawPlatform === 'web_mobile' ||
    rawPlatform === 'ios' ||
    rawPlatform === 'android'
      ? rawPlatform
      : 'unknown';

  const id = `fb_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
  const sanitizedLog = input.activityLog ? sanitizeDailyActivityLogPayload(input.activityLog) : null;

  const record: AppFeedbackRecord = {
    id,
    category,
    message,
    platform,
    appVersion: sanitizeOptionalField(input.appVersion, 40),
    viewport: sanitizeOptionalField(input.viewport, 32),
    theme: sanitizeOptionalField(input.theme, 40),
    route: sanitizeRoutePath(input.route),
    activityLog: sanitizedLog,
    status: 'new',
    createdAt: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
    adminNote: null,
    reviewedAt: null,
    reviewedBy: null,
  };

  return { ok: true, record };
}

export async function saveAppFeedback(record: AppFeedbackRecord): Promise<void> {
  const db = hasCloudConfig() ? getAdminFirestore() : null;
  if (db) {
    await db.collection('appFeedback').doc(record.id).set(record);
    return;
  }

  const filePath = resolveFeedbackStorePath();
  let items: AppFeedbackRecord[] = [];
  try {
    if (fs.existsSync(filePath)) {
      items = JSON.parse(fs.readFileSync(filePath, 'utf-8')) as AppFeedbackRecord[];
    }
  } catch (err) {
    logEvent('warn', {
      route: 'feedback-store.saveAppFeedback',
      errCode: 'local_feedback_read_failed',
      message: err instanceof Error ? err.message : 'Unable to read local feedback file',
    });
  }
  items.unshift(record);
  if (items.length > 500) items.length = 500;
  fs.writeFileSync(filePath, JSON.stringify(items, null, 2), 'utf-8');
}

export async function listAppFeedback(
  limit = 100,
  statusFilter?: FeedbackStatus | null,
): Promise<AppFeedbackRecord[]> {
  const safeLimit = Math.max(1, Math.min(200, limit));
  const db = hasCloudConfig() ? getAdminFirestore() : null;
  if (db) {
    const snap = await db
      .collection('appFeedback')
      .orderBy('createdAt', 'desc')
      .limit(safeLimit)
      .get();
    const docs = snap.docs.map((d) => d.data() as AppFeedbackRecord);
    return statusFilter ? docs.filter((item) => item.status === statusFilter) : docs;
  }
  const filePath = resolveFeedbackStorePath();
  if (!fs.existsSync(filePath)) return [];
  try {
    const items = JSON.parse(fs.readFileSync(filePath, 'utf-8')) as AppFeedbackRecord[];
    const filtered = statusFilter ? items.filter((item) => item.status === statusFilter) : items;
    return filtered.slice(0, safeLimit);
  } catch {
    return [];
  }
}

const VALID_STATUSES = new Set<FeedbackStatus>(['new', 'reviewed', 'resolved']);

export function isValidFeedbackStatus(value: unknown): value is FeedbackStatus {
  return typeof value === 'string' && VALID_STATUSES.has(value as FeedbackStatus);
}

/**
 * Updates an App Feedback submission's triage status (`new` | `reviewed` | `resolved`)
 * and optional `adminNote` in Firestore or the local dev/E2E JSON store.
 */
export async function updateAppFeedbackStatus(params: {
  id: string;
  status: FeedbackStatus;
  adminNote?: string | null;
  reviewedBy: string;
}): Promise<AppFeedbackRecord | null> {
  const cleanId = params.id.trim();
  if (!cleanId || !isValidFeedbackStatus(params.status)) return null;
  const nowIso = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
  const cleanNote =
    typeof params.adminNote === 'string'
      ? params.adminNote.trim().slice(0, 1000) || null
      : params.adminNote === null
        ? null
        : undefined;

  const db = hasCloudConfig() ? getAdminFirestore() : null;
  if (db) {
    const ref = db.collection('appFeedback').doc(cleanId);
    const snap = await ref.get();
    if (!snap.exists) return null;
    const existing = snap.data() as AppFeedbackRecord;
    const updated: AppFeedbackRecord = {
      ...existing,
      status: params.status,
      ...(cleanNote !== undefined ? { adminNote: cleanNote } : {}),
      reviewedAt: nowIso,
      reviewedBy: params.reviewedBy.slice(0, 120),
    };
    await ref.set(updated, { merge: true });
    return updated;
  }

  const filePath = resolveFeedbackStorePath();
  if (!fs.existsSync(filePath)) return null;
  try {
    const items = JSON.parse(fs.readFileSync(filePath, 'utf-8')) as AppFeedbackRecord[];
    const idx = items.findIndex((item) => item.id === cleanId);
    if (idx < 0) return null;
    const updated: AppFeedbackRecord = {
      ...items[idx],
      status: params.status,
      ...(cleanNote !== undefined ? { adminNote: cleanNote } : {}),
      reviewedAt: nowIso,
      reviewedBy: params.reviewedBy.slice(0, 120),
    };
    items[idx] = updated;
    fs.writeFileSync(filePath, JSON.stringify(items, null, 2), 'utf-8');
    return updated;
  } catch {
    return null;
  }
}
