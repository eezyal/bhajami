import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { NextResponse } from 'next/server';
import { getApps } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { FieldValue, Timestamp, type Firestore } from 'firebase-admin/firestore';
import {
  applyCoordinatorSlotDecision,
  buildCenterDeepLinkUrl,
  clampMaxSlotsPerSinger,
  clampSessionMaxSlots,
  DEFAULT_MAX_SLOTS_PER_SINGER,
  DEFAULT_PREVENT_DUPLICATE_BHAJAN,
  DEFAULT_SESSION_MAX_SLOTS,
  deriveChoirDisplayLabel,
  formatDualPitchLabel,
  generateCenterId,
  generateInviteCode,
  generateSessionId,
  generateSetlistId,
  generateSlotId,
  isCenterCuratorRole,
  normalizeInviteCode,
  reorderFinalizedOrder,
  sanitizeSetlistItem,
  utcNowIso,
  validateSlotClaim,
  type CenterDoc,
  type CenterJoinMode,
  type CenterMemberDoc,
  type CenterMemberRole,
  type CenterNotificationDoc,
  type CenterNotificationKind,
  type CenterRegistrationRequestDoc,
  type CenterRequestedMix,
  type CenterSessionComment,
  type CenterSessionDoc,
  type CenterSessionShareAccess,
  type CenterSessionSlot,
  type CenterSessionStatus,
  type CenterSessionType,
  type CenterSlotCoordinationStatus,
  type CenterSlotMessage,
  type CenterSlotStatus,
  type CenterSlotThreadDoc,
  type CenterSpeedSlotKind,
  type CenterTeamInvitePublicView,
  type CenterTeamInviteStatus,
  type LyricCorrection,
  type SetlistItem,
  type SharedPlaylistDoc,
} from '@bhajami/shared';
import { getBhajanDetail, saveNewCorrection } from './catalog-store';
import type { CenterActor } from './center-auth';
import {
  adjustCenterMemberCountShard,
  deleteLiveSessionProjectionFromR2,
  fetchUserMembershipsByCollectionGroup,
  loadCentersDirectoryFromR2,
  publishCentersDirectoryToR2,
  publishLiveSessionProjectionToR2,
  readShardedCenterMemberCount,
} from './center-scale';
import {
  dispatchAdminCorrectionEmail,
  dispatchCenterRegistrationAdminEmail,
  dispatchCenterSlotCoordinationEmail,
} from './email';
import { getAdminFirestore, hasAdminFirestoreCredentials } from './firebase-admin';
import { hasCloudConfig } from './firestore-rest';
import { logEvent } from './logger';

interface CenterPrivateAuthDoc {
  inviteCodeHash: string;
  inviteCodeSalt: string;
  rotatedAt: string;
  rotatedByUid: string;
}

interface StoredTeamInviteDoc {
  id: string;
  centerId: string;
  centerName: string;
  invitedByUid: string;
  invitedByLabel: string;
  targetEmail: string | null;
  targetUid: string | null;
  codeHash: string;
  codeSalt: string;
  status: CenterTeamInviteStatus;
  createdAt: string;
  respondedAt?: string | null;
  respondedByUid?: string | null;
}

interface SessionShareLookupDoc {
  shareToken: string;
  centerId: string;
  sessionId: string;
  updatedAt: string;
}

interface LocalCenterStoreState {
  centers: Record<string, CenterDoc>;
  privateAuth: Record<string, CenterPrivateAuthDoc>;
  members: Record<string, Record<string, CenterMemberDoc>>;
  sessions: Record<string, Record<string, CenterSessionDoc>>;
  userCenters: Record<string, { homeCenterId: string | null; centerIds: string[] }>;
  registrationRequests: Record<string, CenterRegistrationRequestDoc>;
  teamInvites: Record<string, StoredTeamInviteDoc>;
  notifications: Record<string, CenterNotificationDoc>;
  slotThreads: Record<string, CenterSlotThreadDoc>;
  sessionComments: Record<string, CenterSessionComment[]>;
  sessionShares: Record<string, SessionShareLookupDoc>;
  sharedPlaylists: Record<string, SharedPlaylistDoc>;
}

export class CenterStoreError extends Error {
  readonly status: 400 | 403 | 404 | 409 | 500;
  readonly code: string;

  constructor(status: 400 | 403 | 404 | 409 | 500, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export type CenterWithMembership = CenterDoc & {
  myMembership: CenterMemberDoc | null;
};

let localWriteQueue: Promise<unknown> = Promise.resolve();

function resolveDataDir(): string {
  if (process.env.BHAJAMI_DATA_DIR) {
    return path.resolve(process.env.BHAJAMI_DATA_DIR);
  }
  const repoRootWeb = path.resolve(process.cwd(), 'apps/web');
  return fs.existsSync(repoRootWeb)
    ? path.join(repoRootWeb, 'data')
    : path.resolve(process.cwd(), 'data');
}

function getLocalStorePath(): string {
  return path.join(resolveDataDir(), 'centers-store.json');
}

function createEmptyLocalState(): LocalCenterStoreState {
  return {
    centers: {},
    privateAuth: {},
    members: {},
    sessions: {},
    userCenters: {},
    registrationRequests: {},
    teamInvites: {},
    notifications: {},
    slotThreads: {},
    sessionComments: {},
    sessionShares: {},
    sharedPlaylists: {},
  };
}

function readLocalState(): LocalCenterStoreState {
  const filePath = getLocalStorePath();
  try {
    if (!fs.existsSync(filePath)) return createEmptyLocalState();
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf-8')) as Partial<LocalCenterStoreState>;
    return {
      centers: raw.centers ?? {},
      privateAuth: raw.privateAuth ?? {},
      members: raw.members ?? {},
      sessions: raw.sessions ?? {},
      userCenters: raw.userCenters ?? {},
      registrationRequests: raw.registrationRequests ?? {},
      teamInvites: raw.teamInvites ?? {},
      notifications: raw.notifications ?? {},
      slotThreads: raw.slotThreads ?? {},
      sessionComments: raw.sessionComments ?? {},
      sessionShares: raw.sessionShares ?? {},
      sharedPlaylists: raw.sharedPlaylists ?? {},
    };
  } catch {
    return createEmptyLocalState();
  }
}

function writeLocalState(state: LocalCenterStoreState): void {
  const filePath = getLocalStorePath();
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const tmp = `${filePath}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2), 'utf-8');
  fs.renameSync(tmp, filePath);
}

function runSerializedLocal<T>(fn: (state: LocalCenterStoreState) => T): Promise<T> {
  const next = localWriteQueue.then(() => {
    const state = readLocalState();
    const result = fn(state);
    writeLocalState(state);
    return result;
  });
  localWriteQueue = next.catch(() => undefined);
  return next;
}

function shouldUseFirestore(): Firestore | null {
  if (!hasCloudConfig() || !hasAdminFirestoreCredentials()) return null;
  return getAdminFirestore();
}

function hashInviteCode(code: string, salt?: string): { hash: string; salt: string } {
  const normalized = normalizeInviteCode(code);
  const resolvedSalt = salt || crypto.randomBytes(16).toString('hex');
  const hash = crypto
    .createHash('sha256')
    .update(`${resolvedSalt}:${normalized}`, 'utf-8')
    .digest('hex');
  return { hash, salt: resolvedSalt };
}

function verifyInviteCodeHash(rawCode: string, authDoc: CenterPrivateAuthDoc | null | undefined): boolean {
  if (!authDoc?.inviteCodeHash || !authDoc?.inviteCodeSalt) return false;
  const normalized = normalizeInviteCode(rawCode);
  if (!normalized) return false;
  const { hash } = hashInviteCode(normalized, authDoc.inviteCodeSalt);
  const a = Buffer.from(hash, 'hex');
  const b = Buffer.from(authDoc.inviteCodeHash, 'hex');
  if (a.length !== b.length || a.length === 0) return false;
  return crypto.timingSafeEqual(a, b);
}

function verifyTeamInviteCode(rawCode: string, invite: StoredTeamInviteDoc): boolean {
  if (!invite.codeHash || !invite.codeSalt) return false;
  const normalized = normalizeInviteCode(rawCode);
  if (!normalized) return false;
  const { hash } = hashInviteCode(normalized, invite.codeSalt);
  const a = Buffer.from(hash, 'hex');
  const b = Buffer.from(invite.codeHash, 'hex');
  if (a.length !== b.length || a.length === 0) return false;
  return crypto.timingSafeEqual(a, b);
}

function maskEmail(email: string | null | undefined): string | null {
  if (!email || !email.includes('@')) return null;
  const [local, domain] = email.split('@');
  if (!local || !domain) return null;
  const head = local.slice(0, 2);
  return `${head}***@${domain}`;
}

function toPublicTeamInviteView(invite: StoredTeamInviteDoc): CenterTeamInvitePublicView {
  return {
    id: invite.id,
    centerId: invite.centerId,
    centerName: invite.centerName,
    invitedByLabel: invite.invitedByLabel,
    targetEmailMasked: maskEmail(invite.targetEmail),
    status: invite.status,
    createdAt: invite.createdAt,
  };
}

function generateShareToken(): string {
  return crypto.randomBytes(12).toString('base64url');
}

function sanitizeCustomLyricsInput(raw: unknown): string[] | undefined {
  if (Array.isArray(raw)) {
    const lines = raw
      .filter((l): l is string => typeof l === 'string')
      .map((l) => l.replace(/\r/g, '').slice(0, 200))
      .slice(0, 120);
    return lines.some((l) => l.trim().length > 0) ? lines : undefined;
  }
  if (typeof raw === 'string') {
    const lines = raw
      .replace(/\r/g, '')
      .split('\n')
      .map((l) => l.slice(0, 200))
      .slice(0, 120);
    return lines.some((l) => l.trim().length > 0) ? lines : undefined;
  }
  return undefined;
}

function sanitizeOptionalUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (!/^https?:\/\/.+/i.test(trimmed)) {
    throw new CenterStoreError(400, 'invalid_url', 'URL must start with https:// or http://.');
  }
  return trimmed.slice(0, 500);
}

function isCoordinatorForCenter(center: CenterDoc, actor: CenterActor): boolean {
  return actor.isAdmin || center.coordinatorUids.includes(actor.uid);
}

function isCuratorForCenter(center: CenterDoc, actor: CenterActor): boolean {
  return isCenterCuratorRole(center, actor.uid, actor.isAdmin);
}

function makeCenterNotification(params: {
  recipientUid: string;
  kind: CenterNotificationKind;
  title: string;
  message: string;
  centerId?: string | null;
  centerName?: string | null;
  sessionId?: string | null;
  slotId?: string | null;
  nowIso?: string;
}): CenterNotificationDoc {
  const now = params.nowIso || utcNowIso();
  return {
    id: `notif_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`,
    recipientUid: params.recipientUid,
    centerId: params.centerId ?? null,
    centerName: params.centerName ?? null,
    sessionId: params.sessionId ?? null,
    slotId: params.slotId ?? null,
    kind: params.kind,
    title: params.title.slice(0, 140),
    message: params.message.slice(0, 600),
    readAt: null,
    createdAt: now,
  };
}

function updateLocalUserCenterCache(
  state: LocalCenterStoreState,
  uid: string,
  centerId: string,
  action: 'add' | 'remove',
): void {
  const current = state.userCenters[uid] ?? { homeCenterId: null, centerIds: [] };
  const set = new Set(current.centerIds);
  if (action === 'add') {
    set.add(centerId);
    const centerIds = Array.from(set).slice(0, 10);
    state.userCenters[uid] = {
      homeCenterId: current.homeCenterId || centerId,
      centerIds,
    };
  } else {
    set.delete(centerId);
    const centerIds = Array.from(set).slice(0, 10);
    state.userCenters[uid] = {
      homeCenterId: current.homeCenterId === centerId ? (centerIds[0] ?? null) : current.homeCenterId,
      centerIds,
    };
  }
}

async function syncFirestoreUserCenterCache(
  db: Firestore,
  uid: string,
  centerId: string,
  action: 'add' | 'remove',
): Promise<void> {
  try {
    const userRef = db.collection('users').doc(uid);
    const snap = await userRef.get();
    if (!snap.exists) {
      if (action === 'add') {
        await userRef.set(
          {
            uid,
            centerIds: [centerId],
            homeCenterId: centerId,
            updatedAt: utcNowIso(),
          },
          { merge: true },
        );
      }
      return;
    }
    const existing = snap.data() as { centerIds?: unknown; homeCenterId?: string | null };
    const currentIds = Array.isArray(existing.centerIds)
      ? existing.centerIds.filter((v): v is string => typeof v === 'string')
      : [];
    if (action === 'add') {
      const nextIds = Array.from(new Set([...currentIds, centerId])).slice(0, 10);
      await userRef.update({
        centerIds: nextIds,
        ...(existing.homeCenterId ? {} : { homeCenterId: centerId }),
        updatedAt: utcNowIso(),
      });
    } else {
      const nextIds = currentIds.filter((id) => id !== centerId);
      await userRef.update({
        centerIds: FieldValue.arrayRemove(centerId),
        ...(existing.homeCenterId === centerId ? { homeCenterId: nextIds[0] ?? null } : {}),
        updatedAt: utcNowIso(),
      });
    }
  } catch (err) {
    logEvent('warn', {
      route: 'center-store.syncUserCenterCache',
      errCode: 'user_cache_sync_failed',
      message: err instanceof Error ? err.message : 'Unable to sync user centerIds cache',
    });
  }
}

export async function listCentersForUser(
  actor: CenterActor,
): Promise<{ centers: CenterWithMembership[] }> {
  const db = shouldUseFirestore();
  if (!db) {
    return runSerializedLocal((state) => {
      const centers = Object.values(state.centers)
        .filter((c) => actor.isAdmin || c.isActive)
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((c) => ({
          ...c,
          myMembership: state.members[c.id]?.[actor.uid] ?? null,
        }));
      return { centers };
    });
  }

  let visibleCenters: CenterDoc[] = [];
  if (!actor.isAdmin) {
    const r2Directory = await loadCentersDirectoryFromR2();
    if (r2Directory) {
      visibleCenters = r2Directory.filter((c) => c.isActive);
    }
  }

  if (visibleCenters.length === 0) {
    const snap = await db.collection('centers').get();
    const rawCenters = snap.docs
      .map((d) => d.data() as CenterDoc)
      .filter((c) => actor.isAdmin || c.isActive);
    visibleCenters = (
      await Promise.all(
        rawCenters.map(async (c) => ({
          ...c,
          memberCount: await readShardedCenterMemberCount(db, c),
        })),
      )
    ).sort((a, b) => a.name.localeCompare(b.name));
    if (visibleCenters.length > 0 && !actor.isAdmin) {
      void publishCentersDirectoryToR2(db);
    }
  }

  if (visibleCenters.length === 0) return { centers: [] };

  // Collection-group query fetches ALL memberships (both `active` and `pending`, removing the 10-center cap)
  const membershipMap = await fetchUserMembershipsByCollectionGroup(db, actor.uid);
  if (membershipMap) {
    return {
      centers: visibleCenters.map((c) => ({
        ...c,
        myMembership: membershipMap.get(c.id) ?? null,
      })),
    };
  }

  // Fallback while collectionGroup(members) index is provisioning
  const memberRefs = visibleCenters.map((c) =>
    db.collection('centers').doc(c.id).collection('members').doc(actor.uid),
  );
  const memberSnaps = await db.getAll(...memberRefs);

  return {
    centers: visibleCenters.map((c, idx) => ({
      ...c,
      myMembership: memberSnaps[idx]?.exists
        ? (memberSnaps[idx].data() as CenterMemberDoc)
        : null,
    })),
  };
}

export async function createCenter(
  actor: CenterActor,
  input: {
    name?: string;
    city?: string;
    region?: string | null;
    country?: string | null;
    joinMode?: CenterJoinMode;
    creatorDisplayLabel?: string;
  },
): Promise<{ center: CenterDoc; myMembership: CenterMemberDoc; initialInviteCode: string }> {
  if (!actor.isAdmin) {
    throw new CenterStoreError(
      403,
      'admin_required',
      'Only a Studio Admin can register a new Sai Center.',
    );
  }

  const name = (input.name || '').trim();
  const city = (input.city || '').trim();
  if (name.length < 2 || name.length > 120) {
    throw new CenterStoreError(400, 'invalid_name', 'Center name must be between 2 and 120 characters.');
  }
  if (city.length < 2 || city.length > 80) {
    throw new CenterStoreError(400, 'invalid_city', 'City must be between 2 and 80 characters.');
  }

  const joinMode: CenterJoinMode =
    input.joinMode === 'coordinator_approval' ? 'coordinator_approval' : 'invite_code';
  const now = utcNowIso();
  const centerId = generateCenterId(name);
  const initialInviteCode = generateInviteCode(8);
  const { hash, salt } = hashInviteCode(initialInviteCode);

  const center: CenterDoc = {
    id: centerId,
    name,
    city,
    region: typeof input.region === 'string' && input.region.trim() ? input.region.trim().slice(0, 80) : null,
    country: typeof input.country === 'string' && input.country.trim() ? input.country.trim().slice(0, 80) : null,
    joinMode,
    isActive: true,
    coordinatorUids: [actor.uid],
    bhajanTeamUids: [],
    memberCount: 1,
    createdByUid: actor.uid,
    createdAt: now,
    updatedAt: now,
  };

  const membership: CenterMemberDoc = {
    uid: actor.uid,
    centerId,
    role: 'coordinator',
    status: 'active',
    displayLabel: deriveChoirDisplayLabel(input.creatorDisplayLabel, actor.name),
    isLeadSinger: true,
    emailOutreachOptIn: true,
    joinedAt: now,
    updatedAt: now,
  };

  const authDoc: CenterPrivateAuthDoc = {
    inviteCodeHash: hash,
    inviteCodeSalt: salt,
    rotatedAt: now,
    rotatedByUid: actor.uid,
  };

  const db = shouldUseFirestore();
  if (!db) {
    return runSerializedLocal((state) => {
      state.centers[centerId] = center;
      state.privateAuth[centerId] = authDoc;
      state.members[centerId] = { [actor.uid]: membership };
      state.sessions[centerId] = state.sessions[centerId] ?? {};
      updateLocalUserCenterCache(state, actor.uid, centerId, 'add');
      return { center, myMembership: membership, initialInviteCode };
    });
  }

  const batch = db.batch();
  const centerRef = db.collection('centers').doc(centerId);
  batch.set(centerRef, center);
  batch.set(centerRef.collection('private').doc('auth'), authDoc);
  batch.set(centerRef.collection('members').doc(actor.uid), membership);
  await batch.commit();
  await syncFirestoreUserCenterCache(db, actor.uid, centerId, 'add');
  void publishCentersDirectoryToR2(db);

  return { center, myMembership: membership, initialInviteCode };
}

export async function joinOrLeaveCenter(
  actor: CenterActor,
  centerId: string,
  input: {
    action?: 'join' | 'leave';
    inviteCode?: string;
    displayLabel?: string;
    preferredVoice?: 'gents' | 'ladies';
  },
): Promise<{ center: CenterDoc; membership: CenterMemberDoc }> {
  const action = input.action === 'leave' ? 'leave' : 'join';
  const now = utcNowIso();

  const applyLogic = (params: {
    center: CenterDoc | undefined;
    existingMember: CenterMemberDoc | undefined;
    authDoc: CenterPrivateAuthDoc | undefined;
  }): {
    center: CenterDoc;
    membership: CenterMemberDoc;
    userCacheOp?: 'add' | 'remove';
  } => {
    const { center, existingMember, authDoc } = params;
    if (!center) {
      throw new CenterStoreError(404, 'center_not_found', 'Sai Center not found.');
    }
    if (!center.isActive && action === 'join') {
      throw new CenterStoreError(400, 'center_inactive', 'This Sai Center is not accepting sign-ups.');
    }

    if (action === 'leave') {
      if (!existingMember || existingMember.status === 'removed') {
        throw new CenterStoreError(400, 'not_a_member', 'You are not currently a member of this Sai Center.');
      }
      const nextCoordinators = center.coordinatorUids.filter((u) => u !== actor.uid);
      const nextBhajanTeam = (center.bhajanTeamUids ?? []).filter((u) => u !== actor.uid);
      if (
        center.coordinatorUids.includes(actor.uid) &&
        nextCoordinators.length === 0 &&
        !actor.isAdmin
      ) {
        throw new CenterStoreError(
          409,
          'last_coordinator',
          'Assign another coordinator before leaving this Sai Center.',
        );
      }
      const wasActive = existingMember.status === 'active';
      const membership: CenterMemberDoc = {
        ...existingMember,
        role: 'member',
        status: 'removed',
        updatedAt: now,
      };
      const updatedCenter: CenterDoc = {
        ...center,
        coordinatorUids: nextCoordinators,
        bhajanTeamUids: nextBhajanTeam,
        memberCount: Math.max(0, center.memberCount - (wasActive ? 1 : 0)),
        updatedAt: now,
      };
      return { center: updatedCenter, membership, userCacheOp: 'remove' };
    }

    // Join flow
    const rawCode = (input.inviteCode || '').trim();
    const hasValidCode = rawCode.length > 0 && verifyInviteCodeHash(rawCode, authDoc);

    if (center.joinMode === 'invite_code' && existingMember?.status !== 'active' && !hasValidCode) {
      throw new CenterStoreError(
        403,
        'invalid_invite_code',
        'A valid Sai Center invite code is required to join.',
      );
    }

    const nextStatus =
      existingMember?.status === 'active' || hasValidCode || center.joinMode === 'invite_code'
        ? 'active'
        : 'pending';

    const wasActive = existingMember?.status === 'active';
    const nextRole: CenterMemberRole =
      existingMember?.role === 'coordinator' && center.coordinatorUids.includes(actor.uid)
        ? 'coordinator'
        : existingMember?.role === 'bhajan_team' &&
            (center.bhajanTeamUids ?? []).includes(actor.uid)
          ? 'bhajan_team'
          : 'member';

    const displayLabel = deriveChoirDisplayLabel(
      input.displayLabel || existingMember?.displayLabel || actor.name,
      actor.name,
    );

    const membership: CenterMemberDoc = {
      uid: actor.uid,
      centerId,
      role: nextRole,
      status: nextStatus,
      displayLabel,
      isLeadSinger: existingMember?.isLeadSinger ?? true,
      emailOutreachOptIn: existingMember?.emailOutreachOptIn ?? true,
      ...(input.preferredVoice
        ? { preferredVoice: input.preferredVoice }
        : existingMember?.preferredVoice
          ? { preferredVoice: existingMember.preferredVoice }
          : {}),
      joinedAt: existingMember?.joinedAt || now,
      updatedAt: now,
    };

    const updatedCenter: CenterDoc = {
      ...center,
      memberCount: center.memberCount + (!wasActive && nextStatus === 'active' ? 1 : 0),
      updatedAt: now,
    };

    return {
      center: updatedCenter,
      membership,
      userCacheOp: nextStatus === 'active' ? 'add' : undefined,
    };
  };

  const db = shouldUseFirestore();
  if (!db) {
    return runSerializedLocal((state) => {
      const res = applyLogic({
        center: state.centers[centerId],
        existingMember: state.members[centerId]?.[actor.uid],
        authDoc: state.privateAuth[centerId],
      });
      state.centers[centerId] = res.center;
      state.members[centerId] = state.members[centerId] ?? {};
      state.members[centerId][actor.uid] = res.membership;
      if (res.userCacheOp) {
        updateLocalUserCenterCache(state, actor.uid, centerId, res.userCacheOp);
      }
      return { center: res.center, membership: res.membership };
    });
  }

  const centerRef = db.collection('centers').doc(centerId);
  const memberRef = centerRef.collection('members').doc(actor.uid);
  const authRef = centerRef.collection('private').doc('auth');

  const result = await db.runTransaction(async (tx) => {
    const [centerSnap, memberSnap, authSnap] = await Promise.all([
      tx.get(centerRef),
      tx.get(memberRef),
      tx.get(authRef),
    ]);
    const prevCenter = centerSnap.exists ? (centerSnap.data() as CenterDoc) : undefined;
    const prevMember = memberSnap.exists ? (memberSnap.data() as CenterMemberDoc) : undefined;
    const res = applyLogic({
      center: prevCenter,
      existingMember: prevMember,
      authDoc: authSnap.exists ? (authSnap.data() as CenterPrivateAuthDoc) : undefined,
    });
    const memberDelta = prevCenter ? res.center.memberCount - prevCenter.memberCount : 0;
    const rolesChanged =
      !prevCenter ||
      JSON.stringify(prevCenter.coordinatorUids) !== JSON.stringify(res.center.coordinatorUids) ||
      JSON.stringify(prevCenter.bhajanTeamUids ?? []) !== JSON.stringify(res.center.bhajanTeamUids ?? []);
    // Avoid hotspotting the parent center doc on ordinary joins/leaves; route count deltas to shards/0..9
    if (rolesChanged) {
      tx.set(centerRef, {
        ...res.center,
        memberCount: prevCenter?.memberCount ?? res.center.memberCount,
      });
    }
    tx.set(memberRef, res.membership);
    return { ...res, memberDelta, rolesChanged };
  });

  if (result.memberDelta !== 0) {
    await adjustCenterMemberCountShard(db, centerId, result.memberDelta);
  }
  if (result.userCacheOp) {
    await syncFirestoreUserCenterCache(db, actor.uid, centerId, result.userCacheOp);
  }
  if (result.memberDelta !== 0 || result.rolesChanged) {
    void publishCentersDirectoryToR2(db);
  }
  return { center: result.center, membership: result.membership };
}

async function assertCenterReadAccess(
  actor: CenterActor,
  centerId: string,
): Promise<{ center: CenterDoc; isCoordinator: boolean; isCurator: boolean }> {
  const db = shouldUseFirestore();
  if (!db) {
    return runSerializedLocal((state) => {
      const center = state.centers[centerId];
      if (!center) throw new CenterStoreError(404, 'center_not_found', 'Sai Center not found.');
      const member = state.members[centerId]?.[actor.uid];
      const isCoord = isCoordinatorForCenter(center, actor);
      const isCurator = isCuratorForCenter(center, actor);
      if (!isCurator && member?.status !== 'active') {
        throw new CenterStoreError(
          403,
          'membership_required',
          'Active Sai Center membership is required.',
        );
      }
      return { center, isCoordinator: isCoord, isCurator };
    });
  }

  const centerRef = db.collection('centers').doc(centerId);
  const [centerSnap, memberSnap] = await Promise.all([
    centerRef.get(),
    centerRef.collection('members').doc(actor.uid).get(),
  ]);
  if (!centerSnap.exists) {
    throw new CenterStoreError(404, 'center_not_found', 'Sai Center not found.');
  }
  const center = centerSnap.data() as CenterDoc;
  const member = memberSnap.exists ? (memberSnap.data() as CenterMemberDoc) : null;
  const isCoord = isCoordinatorForCenter(center, actor);
  const isCurator = isCuratorForCenter(center, actor);
  if (!isCurator && member?.status !== 'active') {
    throw new CenterStoreError(
      403,
      'membership_required',
      'Active Sai Center membership is required.',
    );
  }
  return { center, isCoordinator: isCoord, isCurator };
}

export async function listCenterMembers(
  actor: CenterActor,
  centerId: string,
): Promise<{ center: CenterDoc; members: CenterMemberDoc[] }> {
  const { center, isCoordinator } = await assertCenterReadAccess(actor, centerId);
  const db = shouldUseFirestore();

  const roleWeight = (role: CenterMemberRole) =>
    role === 'coordinator' ? 0 : role === 'bhajan_team' ? 1 : 2;

  const filterAndSort = (allMembers: CenterMemberDoc[]) =>
    allMembers
      .filter((m) => {
        if (m.status === 'removed') return false;
        if (m.status === 'pending' && !isCoordinator) return false;
        return true;
      })
      .sort((a, b) => {
        const roleDiff = roleWeight(a.role) - roleWeight(b.role);
        if (roleDiff !== 0) return roleDiff;
        if (a.status !== b.status) return a.status === 'pending' ? -1 : 1;
        return a.displayLabel.localeCompare(b.displayLabel);
      });

  if (!db) {
    return runSerializedLocal((state) => ({
      center,
      members: filterAndSort(Object.values(state.members[centerId] ?? {})),
    }));
  }

  const snap = await db.collection('centers').doc(centerId).collection('members').get();
  return {
    center,
    members: filterAndSort(snap.docs.map((d) => d.data() as CenterMemberDoc)),
  };
}

export type MemberMutationPayload =
  | { action: 'approve'; targetUid: string }
  | { action: 'reject'; targetUid: string }
  | { action: 'remove'; targetUid: string }
  | { action: 'set_role'; targetUid: string; role: CenterMemberRole }
  | { action: 'remove_bhajan_team'; targetUid: string; note?: string }
  | {
      action: 'handover_coordinator';
      targetUid: string;
      stepDownRole?: 'bhajan_team' | 'member';
    }
  | { action: 'set_lead_singer'; targetUid: string; isLeadSinger: boolean }
  | { action: 'rotate_invite_code' };

export async function mutateCenterMembers(
  actor: CenterActor,
  centerId: string,
  input: MemberMutationPayload,
): Promise<{ center: CenterDoc; member?: CenterMemberDoc; inviteCode?: string }> {
  const now = utcNowIso();

  if (input.action === 'rotate_invite_code') {
    const newCode = generateInviteCode(8);
    const { hash, salt } = hashInviteCode(newCode);
    const nextAuth: CenterPrivateAuthDoc = {
      inviteCodeHash: hash,
      inviteCodeSalt: salt,
      rotatedAt: now,
      rotatedByUid: actor.uid,
    };

    const db = shouldUseFirestore();
    if (!db) {
      return runSerializedLocal((state) => {
        const center = state.centers[centerId];
        if (!center) throw new CenterStoreError(404, 'center_not_found', 'Sai Center not found.');
        if (!isCoordinatorForCenter(center, actor)) {
          throw new CenterStoreError(403, 'coordinator_required', 'Coordinator permission required.');
        }
        state.privateAuth[centerId] = nextAuth;
        state.centers[centerId] = { ...center, updatedAt: now };
        return { center: state.centers[centerId], inviteCode: newCode };
      });
    }

    const centerRef = db.collection('centers').doc(centerId);
    const updatedCenter = await db.runTransaction(async (tx) => {
      const centerSnap = await tx.get(centerRef);
      if (!centerSnap.exists) {
        throw new CenterStoreError(404, 'center_not_found', 'Sai Center not found.');
      }
      const center = centerSnap.data() as CenterDoc;
      if (!isCoordinatorForCenter(center, actor)) {
        throw new CenterStoreError(403, 'coordinator_required', 'Coordinator permission required.');
      }
      const nextCenter = { ...center, updatedAt: now };
      tx.set(centerRef, nextCenter);
      tx.set(centerRef.collection('private').doc('auth'), nextAuth);
      return nextCenter;
    });
    return { center: updatedCenter, inviteCode: newCode };
  }

  const targetUid = (input.targetUid || '').trim();
  if (!targetUid) {
    throw new CenterStoreError(400, 'invalid_target', 'Target member UID is required.');
  }

  const applyMemberMutation = (
    center: CenterDoc | undefined,
    member: CenterMemberDoc | undefined,
    actorMember?: CenterMemberDoc,
  ): {
    center: CenterDoc;
    member: CenterMemberDoc;
    extraMember?: CenterMemberDoc;
    notification?: CenterNotificationDoc;
    userCacheOp?: 'add' | 'remove';
  } => {
    if (!center) throw new CenterStoreError(404, 'center_not_found', 'Sai Center not found.');
    if (!isCoordinatorForCenter(center, actor)) {
      throw new CenterStoreError(403, 'coordinator_required', 'Coordinator permission required.');
    }
    if (!member) {
      throw new CenterStoreError(404, 'member_not_found', 'Member record not found.');
    }

    if (input.action === 'approve') {
      const wasActive = member.status === 'active';
      const updatedMember: CenterMemberDoc = {
        ...member,
        status: 'active',
        isLeadSinger: member.isLeadSinger ?? true,
        emailOutreachOptIn: member.emailOutreachOptIn ?? true,
        updatedAt: now,
      };
      const updatedCenter: CenterDoc = {
        ...center,
        memberCount: center.memberCount + (wasActive ? 0 : 1),
        updatedAt: now,
      };
      return { center: updatedCenter, member: updatedMember, userCacheOp: 'add' };
    }

    if (input.action === 'reject' || input.action === 'remove') {
      const wasActive = member.status === 'active';
      const wasTeam = member.role === 'bhajan_team' || (center.bhajanTeamUids ?? []).includes(targetUid);
      const nextCoordinators = center.coordinatorUids.filter((u) => u !== targetUid);
      const nextTeam = (center.bhajanTeamUids ?? []).filter((u) => u !== targetUid);
      if (
        center.coordinatorUids.includes(targetUid) &&
        nextCoordinators.length === 0 &&
        !actor.isAdmin
      ) {
        throw new CenterStoreError(
          409,
          'last_coordinator',
          'Cannot remove the last coordinator from this Sai Center.',
        );
      }
      const updatedMember: CenterMemberDoc = {
        ...member,
        role: 'member',
        status: 'removed',
        updatedAt: now,
      };
      const updatedCenter: CenterDoc = {
        ...center,
        coordinatorUids: nextCoordinators,
        bhajanTeamUids: nextTeam,
        memberCount: Math.max(0, center.memberCount - (wasActive ? 1 : 0)),
        updatedAt: now,
      };
      const notification =
        wasTeam && input.action === 'remove'
          ? makeCenterNotification({
              recipientUid: targetUid,
              kind: 'bhajan_team_removed',
              centerId: center.id,
              centerName: center.name,
              title: `Bhajan Team Admin update — ${center.name}`,
              message: `The Devotional Coordinator removed you from the Bhajan Team Admin roster for ${center.name}.`,
              nowIso: now,
            })
          : undefined;
      return { center: updatedCenter, member: updatedMember, notification, userCacheOp: 'remove' };
    }

    if (input.action === 'remove_bhajan_team') {
      const nextTeam = (center.bhajanTeamUids ?? []).filter((u) => u !== targetUid);
      const updatedMember: CenterMemberDoc = {
        ...member,
        role: member.role === 'coordinator' ? 'coordinator' : 'member',
        updatedAt: now,
      };
      const notification = makeCenterNotification({
        recipientUid: targetUid,
        kind: 'bhajan_team_removed',
        centerId: center.id,
        centerName: center.name,
        title: `Bhajan Team Admin role removed — ${center.name}`,
        message: input.note?.trim()
          ? `Your Bhajan Team Admin role for ${center.name} was removed by the Devotional Coordinator: "${input.note.trim().slice(0, 240)}". You remain an active center member.`
          : `Your Bhajan Team Admin role for ${center.name} was removed by the Devotional Coordinator. You remain an active center member.`,
        nowIso: now,
      });
      return {
        center: { ...center, bhajanTeamUids: nextTeam, updatedAt: now },
        member: updatedMember,
        notification,
      };
    }

    if (input.action === 'handover_coordinator') {
      if (member.status !== 'active') {
        throw new CenterStoreError(400, 'member_not_active', 'Target member must be active to receive Coordinator handover.');
      }
      if (targetUid === actor.uid) {
        throw new CenterStoreError(400, 'invalid_target', 'Select another active member for Coordinator handover.');
      }
      const nextCoordinators = Array.from(new Set([...center.coordinatorUids, targetUid]));
      let nextTeam = (center.bhajanTeamUids ?? []).filter((u) => u !== targetUid);
      let extraMember: CenterMemberDoc | undefined;
      const stepDownRole = input.stepDownRole === 'bhajan_team' || input.stepDownRole === 'member'
        ? input.stepDownRole
        : undefined;
      let finalCoordinators = nextCoordinators;
      if (stepDownRole && actorMember && center.coordinatorUids.includes(actor.uid)) {
        finalCoordinators = nextCoordinators.filter((u) => u !== actor.uid);
        if (stepDownRole === 'bhajan_team') {
          nextTeam = Array.from(new Set([...nextTeam, actor.uid]));
        } else {
          nextTeam = nextTeam.filter((u) => u !== actor.uid);
        }
        extraMember = {
          ...actorMember,
          role: stepDownRole,
          updatedAt: now,
        };
      }
      const updatedMember: CenterMemberDoc = {
        ...member,
        role: 'coordinator',
        updatedAt: now,
      };
      const notification = makeCenterNotification({
        recipientUid: targetUid,
        kind: 'coordinator_handover',
        centerId: center.id,
        centerName: center.name,
        title: `You are now Devotional Coordinator — ${center.name}`,
        message: `${deriveChoirDisplayLabel(actor.name)} handed over the Devotional Coordinator role for ${center.name} to you.`,
        nowIso: now,
      });
      return {
        center: {
          ...center,
          coordinatorUids: finalCoordinators,
          bhajanTeamUids: nextTeam,
          updatedAt: now,
        },
        member: updatedMember,
        extraMember,
        notification,
      };
    }

    if (input.action === 'set_role') {
      if (member.status !== 'active') {
        throw new CenterStoreError(400, 'member_not_active', 'Approve membership before changing role.');
      }
      const nextRole: CenterMemberRole =
        input.role === 'coordinator'
          ? 'coordinator'
          : input.role === 'bhajan_team'
            ? 'bhajan_team'
            : 'member';
      const prevRole = member.role;
      let nextCoordinators = [...center.coordinatorUids];
      let nextTeam = [...(center.bhajanTeamUids ?? [])];
      if (nextRole === 'coordinator') {
        if (!nextCoordinators.includes(targetUid)) nextCoordinators.push(targetUid);
        nextTeam = nextTeam.filter((u) => u !== targetUid);
      } else if (nextRole === 'bhajan_team') {
        nextCoordinators = nextCoordinators.filter((u) => u !== targetUid);
        if (nextCoordinators.length === 0 && !actor.isAdmin) {
          throw new CenterStoreError(
            409,
            'last_coordinator',
            'At least one coordinator must remain assigned to this Sai Center.',
          );
        }
        if (!nextTeam.includes(targetUid)) nextTeam.push(targetUid);
      } else {
        nextCoordinators = nextCoordinators.filter((u) => u !== targetUid);
        nextTeam = nextTeam.filter((u) => u !== targetUid);
        if (nextCoordinators.length === 0 && !actor.isAdmin) {
          throw new CenterStoreError(
            409,
            'last_coordinator',
            'At least one coordinator must remain assigned to this Sai Center.',
          );
        }
      }
      const notification =
        prevRole === 'bhajan_team' && nextRole === 'member'
          ? makeCenterNotification({
              recipientUid: targetUid,
              kind: 'bhajan_team_removed',
              centerId: center.id,
              centerName: center.name,
              title: `Bhajan Team Admin role removed — ${center.name}`,
              message: `Your Bhajan Team Admin role for ${center.name} was changed to Member by the Devotional Coordinator.`,
              nowIso: now,
            })
          : undefined;
      return {
        center: {
          ...center,
          coordinatorUids: nextCoordinators,
          bhajanTeamUids: nextTeam,
          updatedAt: now,
        },
        member: { ...member, role: nextRole, updatedAt: now },
        notification,
      };
    }

    // set_lead_singer
    return {
      center: { ...center, updatedAt: now },
      member: { ...member, isLeadSinger: input.isLeadSinger === true, updatedAt: now },
    };
  };

  const db = shouldUseFirestore();
  if (!db) {
    return runSerializedLocal((state) => {
      const res = applyMemberMutation(
        state.centers[centerId],
        state.members[centerId]?.[targetUid],
        state.members[centerId]?.[actor.uid],
      );
      state.centers[centerId] = res.center;
      state.members[centerId][targetUid] = res.member;
      if (res.extraMember) {
        state.members[centerId][res.extraMember.uid] = res.extraMember;
      }
      if (res.notification) {
        state.notifications[res.notification.id] = res.notification;
      }
      if (res.userCacheOp) {
        updateLocalUserCenterCache(state, targetUid, centerId, res.userCacheOp);
      }
      return { center: res.center, member: res.member };
    });
  }

  const centerRef = db.collection('centers').doc(centerId);
  const memberRef = centerRef.collection('members').doc(targetUid);
  const actorMemberRef = centerRef.collection('members').doc(actor.uid);
  const result = await db.runTransaction(async (tx) => {
    const [centerSnap, memberSnap, actorMemberSnap] = await Promise.all([
      tx.get(centerRef),
      tx.get(memberRef),
      targetUid === actor.uid ? Promise.resolve(null) : tx.get(actorMemberRef),
    ]);
    const prevCenter = centerSnap.exists ? (centerSnap.data() as CenterDoc) : undefined;
    const res = applyMemberMutation(
      prevCenter,
      memberSnap.exists ? (memberSnap.data() as CenterMemberDoc) : undefined,
      actorMemberSnap && actorMemberSnap.exists ? (actorMemberSnap.data() as CenterMemberDoc) : undefined,
    );
    const memberDelta = prevCenter ? res.center.memberCount - prevCenter.memberCount : 0;
    const rolesChanged =
      !prevCenter ||
      JSON.stringify(prevCenter.coordinatorUids) !== JSON.stringify(res.center.coordinatorUids) ||
      JSON.stringify(prevCenter.bhajanTeamUids ?? []) !== JSON.stringify(res.center.bhajanTeamUids ?? []);
    if (rolesChanged) {
      tx.set(centerRef, {
        ...res.center,
        memberCount: prevCenter?.memberCount ?? res.center.memberCount,
      });
    }
    tx.set(memberRef, res.member);
    if (res.extraMember) {
      tx.set(actorMemberRef, res.extraMember);
    }
    if (res.notification) {
      tx.set(db.collection('centerNotifications').doc(res.notification.id), res.notification);
    }
    return { ...res, memberDelta, rolesChanged };
  });

  if (result.memberDelta !== 0) {
    await adjustCenterMemberCountShard(db, centerId, result.memberDelta);
  }
  if (result.userCacheOp) {
    await syncFirestoreUserCenterCache(db, targetUid, centerId, result.userCacheOp);
  }
  if (result.memberDelta !== 0 || result.rolesChanged) {
    void publishCentersDirectoryToR2(db);
  }
  return { center: result.center, member: result.member };
}

export async function listCenterSessions(
  actor: CenterActor,
  centerId: string,
): Promise<{ center: CenterDoc; sessions: CenterSessionDoc[] }> {
  const { center, isCurator } = await assertCenterReadAccess(actor, centerId);
  const db = shouldUseFirestore();

  const sortAndFilter = (all: CenterSessionDoc[]) =>
    all
      .filter((s) => isCurator || s.status !== 'draft')
      .sort((a, b) => {
        const dateCmp = b.sessionDate.localeCompare(a.sessionDate);
        if (dateCmp !== 0) return dateCmp;
        return b.createdAt.localeCompare(a.createdAt);
      });

  if (!db) {
    return runSerializedLocal((state) => ({
      center,
      sessions: sortAndFilter(Object.values(state.sessions[centerId] ?? {})),
    }));
  }

  const snap = await db.collection('centers').doc(centerId).collection('sessions').get();
  return {
    center,
    sessions: sortAndFilter(snap.docs.map((d) => d.data() as CenterSessionDoc)),
  };
}

export async function getCenterSession(
  actor: CenterActor,
  centerId: string,
  sessionId: string,
): Promise<{ center: CenterDoc; session: CenterSessionDoc }> {
  const { center, isCurator } = await assertCenterReadAccess(actor, centerId);
  const db = shouldUseFirestore();

  if (!db) {
    return runSerializedLocal((state) => {
      const session = state.sessions[centerId]?.[sessionId];
      if (!session || (!isCurator && session.status === 'draft')) {
        throw new CenterStoreError(404, 'session_not_found', 'Bhajan session not found.');
      }
      return { center, session };
    });
  }

  const snap = await db
    .collection('centers')
    .doc(centerId)
    .collection('sessions')
    .doc(sessionId)
    .get();
  if (!snap.exists) {
    throw new CenterStoreError(404, 'session_not_found', 'Bhajan session not found.');
  }
  const session = snap.data() as CenterSessionDoc;
  if (!isCurator && session.status === 'draft') {
    throw new CenterStoreError(404, 'session_not_found', 'Bhajan session not found.');
  }
  return { center, session };
}

export async function createCenterSession(
  actor: CenterActor,
  centerId: string,
  input: {
    title?: string;
    sessionDate?: string;
    sessionType?: CenterSessionType;
    targetCount?: number;
    requestedMix?: CenterRequestedMix;
    occasion?: string | null;
    deityFocus?: string | null;
    guidelines?: string | null;
    shareAccess?: CenterSessionShareAccess;
    maxSlots?: number;
    maxSlotsPerSinger?: number;
    preventDuplicateBhajan?: boolean;
    publicGoogleFormUrl?: string | null;
    status?: CenterSessionStatus;
  },
): Promise<{ session: CenterSessionDoc }> {
  const { center, isCurator } = await assertCenterReadAccess(actor, centerId);
  if (!isCurator) {
    throw new CenterStoreError(
      403,
      'coordinator_required',
      'Only a Devotional Coordinator, Bhajan Team Admin, or Studio Admin can create sessions.',
    );
  }

  const title = (input.title || '').trim();
  const sessionDate = (input.sessionDate || utcNowIso().slice(0, 10)).trim();
  if (title.length < 2 || title.length > 140) {
    throw new CenterStoreError(400, 'invalid_title', 'Session title must be between 2 and 140 characters.');
  }

  const now = utcNowIso();
  const sessionId = generateSessionId(sessionDate, title);
  const status: CenterSessionStatus =
    input.status && ['draft', 'open', 'locked', 'in_progress', 'completed'].includes(input.status)
      ? input.status
      : 'open';
  const sessionType: CenterSessionType =
    input.sessionType === 'short_set' || input.sessionType === 'festival'
      ? input.sessionType
      : 'regular';
  const defaultTarget = sessionType === 'short_set' ? 5 : 10;
  const targetCount =
    typeof input.targetCount === 'number' && Number.isFinite(input.targetCount)
      ? Math.min(120, Math.max(1, Math.round(input.targetCount)))
      : defaultTarget;
  const shareAccess: CenterSessionShareAccess =
    input.shareAccess === 'view' || input.shareAccess === 'comment' ? input.shareAccess : 'off';
  const shareToken = shareAccess !== 'off' ? generateShareToken() : null;

  const session: CenterSessionDoc = {
    id: sessionId,
    centerId: center.id,
    title,
    sessionDate: sessionDate.slice(0, 32),
    status,
    sessionType,
    targetCount,
    requestedMix: input.requestedMix === 'any' ? 'any' : 'one_slow_one_fast',
    occasion: typeof input.occasion === 'string' && input.occasion.trim() ? input.occasion.trim().slice(0, 120) : null,
    deityFocus: typeof input.deityFocus === 'string' && input.deityFocus.trim() ? input.deityFocus.trim().slice(0, 80) : null,
    guidelines: typeof input.guidelines === 'string' && input.guidelines.trim() ? input.guidelines.trim().slice(0, 600) : null,
    liveSlotId: null,
    shareAccess,
    shareToken,
    maxSlots: clampSessionMaxSlots(input.maxSlots, DEFAULT_SESSION_MAX_SLOTS),
    maxSlotsPerSinger: clampMaxSlotsPerSinger(
      input.maxSlotsPerSinger,
      DEFAULT_MAX_SLOTS_PER_SINGER,
    ),
    preventDuplicateBhajan:
      typeof input.preventDuplicateBhajan === 'boolean'
        ? input.preventDuplicateBhajan
        : DEFAULT_PREVENT_DUPLICATE_BHAJAN,
    publicGoogleFormUrl: sanitizeOptionalUrl(input.publicGoogleFormUrl),
    slots: [],
    finalizedOrder: [],
    version: 1,
    createdByUid: actor.uid,
    createdAt: now,
    updatedAt: now,
  };

  const db = shouldUseFirestore();
  if (!db) {
    return runSerializedLocal((state) => {
      state.sessions[centerId] = state.sessions[centerId] ?? {};
      state.sessions[centerId][sessionId] = session;
      if (shareToken) {
        state.sessionShares[shareToken] = {
          shareToken,
          centerId: center.id,
          sessionId,
          updatedAt: now,
        };
      }
      return { session };
    });
  }

  const batch = db.batch();
  batch.set(
    db.collection('centers').doc(centerId).collection('sessions').doc(sessionId),
    session,
  );
  if (shareToken) {
    batch.set(db.collection('sessionShares').doc(shareToken), {
      shareToken,
      centerId: center.id,
      sessionId,
      updatedAt: now,
    } satisfies SessionShareLookupDoc);
  }
  await batch.commit();
  if (session.shareToken && session.status !== 'draft') {
    void publishLiveSessionProjectionToR2(center, session);
  }

  return { session };
}

export type PatchSessionPayload =
  | {
      action: 'decide_slot';
      slotId: string;
      nextStatus: CenterSlotStatus;
      autoDemoteCompeting?: boolean;
    }
  | {
      action: 'add_manual_slot';
      bhajanId: string | null;
      bhajanTitle: string;
      deity?: string;
      ragaName?: string;
      beat?: string;
      tempo?: string;
      speedSlotKind?: CenterSpeedSlotKind;
      singerUid?: string | null;
      singerLabel: string;
      voice: 'gents' | 'ladies';
      pitchRaw?: string;
      pitchUnsure?: boolean;
      hasThirdSpeed?: boolean;
      customLyrics?: string[] | string;
      customLyricsScript?: string;
      customLyricsNote?: string;
      notes?: string;
      slotStatus?: CenterSlotStatus;
    }
  | {
      action: 'edit_slot';
      slotId: string;
      bhajanId?: string | null;
      bhajanTitle?: string;
      deity?: string;
      ragaName?: string;
      beat?: string;
      tempo?: string;
      speedSlotKind?: CenterSpeedSlotKind;
      voice?: 'gents' | 'ladies';
      pitchRaw?: string | null;
      pitchUnsure?: boolean;
      hasThirdSpeed?: boolean;
      customLyrics?: string[] | string | null;
      customLyricsScript?: string;
      customLyricsNote?: string;
      notes?: string | null;
      coordinationStatus?: CenterSlotCoordinationStatus;
      proposedKeyByTeam?: string | null;
    }
  | {
      action: 'set_live_slot';
      liveSlotId: string | null;
      markInProgress?: boolean;
    }
  | {
      action: 'set_share_access';
      shareAccess: CenterSessionShareAccess;
      rotateToken?: boolean;
    }
  | {
      action?: 'update_settings';
      title?: string;
      sessionDate?: string;
      status?: CenterSessionStatus;
      sessionType?: CenterSessionType;
      targetCount?: number;
      requestedMix?: CenterRequestedMix;
      occasion?: string | null;
      deityFocus?: string | null;
      guidelines?: string | null;
      liveSlotId?: string | null;
      shareAccess?: CenterSessionShareAccess;
      preventDuplicateBhajan?: boolean;
      maxSlotsPerSinger?: number;
      maxSlots?: number;
      publicGoogleFormUrl?: string | null;
      finalizedOrder?: string[];
    };

export async function patchCenterSession(
  actor: CenterActor,
  centerId: string,
  sessionId: string,
  input: PatchSessionPayload,
): Promise<{ session: CenterSessionDoc }> {
  const now = utcNowIso();

  const applyPatch = (
    center: CenterDoc | undefined,
    session: CenterSessionDoc | undefined,
  ): { session: CenterSessionDoc; upsertShareToken?: string; deleteShareToken?: string } => {
    if (!center) throw new CenterStoreError(404, 'center_not_found', 'Sai Center not found.');
    if (!isCuratorForCenter(center, actor)) {
      throw new CenterStoreError(
        403,
        'coordinator_required',
        'Only a Devotional Coordinator, Bhajan Team Admin, or Studio Admin can update sessions or select leads.',
      );
    }
    if (!session) throw new CenterStoreError(404, 'session_not_found', 'Bhajan session not found.');

    if (input.action === 'decide_slot') {
      const res = applyCoordinatorSlotDecision({
        session,
        slotId: input.slotId,
        nextStatus: input.nextStatus,
        autoDemoteCompeting: input.autoDemoteCompeting,
        decidedByUid: actor.uid,
        nowIso: now,
      });
      if (!res.ok) {
        throw new CenterStoreError(404, 'slot_not_found', res.error);
      }
      const nextLive =
        res.session.liveSlotId &&
        res.session.slots.some(
          (s) => s.slotId === res.session.liveSlotId && s.slotStatus === 'selected',
        )
          ? res.session.liveSlotId
          : null;
      return { session: { ...res.session, liveSlotId: nextLive } };
    }

    if (input.action === 'add_manual_slot') {
      const cleanTitle = (input.bhajanTitle || '').trim();
      if (!cleanTitle) {
        throw new CenterStoreError(400, 'invalid_bhajan', 'Bhajan title is required.');
      }
      const nextStatus: CenterSlotStatus = input.slotStatus ?? 'selected';
      const customLines = sanitizeCustomLyricsInput(input.customLyrics);
      const normalizedPitch = input.pitchRaw?.trim()
        ? formatDualPitchLabel(input.pitchRaw.trim()) || input.pitchRaw.trim().slice(0, 60)
        : undefined;
      const newSlot: CenterSessionSlot = {
        slotId: generateSlotId(),
        bhajanId: input.bhajanId?.trim() || null,
        bhajanTitle: cleanTitle.slice(0, 150),
        ...(input.deity?.trim() ? { deity: input.deity.trim().slice(0, 80) } : {}),
        ...(input.ragaName?.trim() ? { ragaName: input.ragaName.trim().slice(0, 80) } : {}),
        ...(input.beat?.trim() ? { beat: input.beat.trim().slice(0, 60) } : {}),
        ...(input.tempo?.trim() ? { tempo: input.tempo.trim().slice(0, 60) } : {}),
        ...(input.speedSlotKind ? { speedSlotKind: input.speedSlotKind } : {}),
        singerUid: input.singerUid?.trim() || null,
        singerLabel: deriveChoirDisplayLabel(input.singerLabel, 'Guest Singer'),
        voice: input.voice === 'ladies' ? 'ladies' : 'gents',
        ...(normalizedPitch ? { pitchRaw: normalizedPitch } : {}),
        ...(input.pitchUnsure ? { pitchUnsure: true } : {}),
        ...(input.hasThirdSpeed ? { hasThirdSpeed: true } : {}),
        ...(customLines
          ? {
              customLyrics: customLines,
              customLyricsScript: input.customLyricsScript?.trim().slice(0, 40) || 'Session Lyrics',
              ...(input.customLyricsNote?.trim()
                ? { customLyricsNote: input.customLyricsNote.trim().slice(0, 200) }
                : {}),
            }
          : {}),
        coordinationStatus: normalizedPitch ? 'confirmed' : input.pitchUnsure ? 'needs_key' : 'needs_review',
        notes: input.notes?.trim().slice(0, 200) || undefined,
        slotStatus: nextStatus,
        source: 'coordinator_manual',
        claimedAt: now,
        decidedAt: now,
        decidedByUid: actor.uid,
      };
      const nextSlots = [...session.slots, newSlot];
      const nextOrder =
        nextStatus === 'selected'
          ? [...session.finalizedOrder, newSlot.slotId]
          : session.finalizedOrder;
      return {
        session: {
          ...session,
          slots: nextSlots,
          finalizedOrder: reorderFinalizedOrder({ slots: nextSlots, finalizedOrder: nextOrder }, nextOrder),
          version: (session.version || 1) + 1,
          updatedAt: now,
        },
      };
    }

    if (input.action === 'edit_slot') {
      const target = session.slots.find((s) => s.slotId === input.slotId);
      if (!target) {
        throw new CenterStoreError(404, 'slot_not_found', 'Slot not found in this session.');
      }
      const nextCustomLyrics =
        input.customLyrics === null
          ? undefined
          : input.customLyrics !== undefined
            ? sanitizeCustomLyricsInput(input.customLyrics)
            : target.customLyrics;
      const nextPitchRaw =
        input.pitchRaw === null
          ? undefined
          : typeof input.pitchRaw === 'string'
            ? input.pitchRaw.trim()
              ? formatDualPitchLabel(input.pitchRaw.trim()) || input.pitchRaw.trim().slice(0, 60)
              : undefined
            : target.pitchRaw;

      const nextSlots = session.slots.map((slot) => {
        if (slot.slotId !== input.slotId) return slot;
        return {
          ...slot,
          ...(input.bhajanId !== undefined
            ? { bhajanId: input.bhajanId?.trim() || null }
            : {}),
          ...(typeof input.bhajanTitle === 'string' && input.bhajanTitle.trim()
            ? { bhajanTitle: input.bhajanTitle.trim().slice(0, 150) }
            : {}),
          ...(input.deity !== undefined ? { deity: input.deity.trim().slice(0, 80) || undefined } : {}),
          ...(input.ragaName !== undefined ? { ragaName: input.ragaName.trim().slice(0, 80) || undefined } : {}),
          ...(input.beat !== undefined ? { beat: input.beat.trim().slice(0, 60) || undefined } : {}),
          ...(input.tempo !== undefined ? { tempo: input.tempo.trim().slice(0, 60) || undefined } : {}),
          ...(input.speedSlotKind !== undefined ? { speedSlotKind: input.speedSlotKind } : {}),
          ...(input.voice
            ? { voice: (input.voice === 'ladies' ? 'ladies' : 'gents') as 'gents' | 'ladies' }
            : {}),
          pitchRaw: nextPitchRaw,
          ...(input.pitchUnsure !== undefined ? { pitchUnsure: input.pitchUnsure } : {}),
          ...(input.hasThirdSpeed !== undefined ? { hasThirdSpeed: input.hasThirdSpeed } : {}),
          customLyrics: nextCustomLyrics,
          ...(input.customLyricsScript !== undefined
            ? { customLyricsScript: input.customLyricsScript.trim().slice(0, 40) || undefined }
            : {}),
          ...(input.customLyricsNote !== undefined
            ? { customLyricsNote: input.customLyricsNote.trim().slice(0, 200) || undefined }
            : {}),
          ...(input.notes !== undefined
            ? { notes: input.notes?.trim().slice(0, 200) || undefined }
            : {}),
          ...(input.coordinationStatus !== undefined
            ? { coordinationStatus: input.coordinationStatus }
            : {}),
          ...(input.proposedKeyByTeam !== undefined
            ? {
                proposedKeyByTeam: input.proposedKeyByTeam?.trim()
                  ? formatDualPitchLabel(input.proposedKeyByTeam.trim()) ||
                    input.proposedKeyByTeam.trim().slice(0, 60)
                  : null,
              }
            : {}),
          decidedAt: now,
          decidedByUid: actor.uid,
        };
      });
      return {
        session: {
          ...session,
          slots: nextSlots,
          version: (session.version || 1) + 1,
          updatedAt: now,
        },
      };
    }

    if (input.action === 'set_live_slot') {
      const nextLiveId =
        typeof input.liveSlotId === 'string' && input.liveSlotId.trim()
          ? input.liveSlotId.trim()
          : null;
      if (
        nextLiveId &&
        !session.slots.some((s) => s.slotId === nextLiveId && s.slotStatus === 'selected')
      ) {
        throw new CenterStoreError(400, 'invalid_live_slot', 'Live slot must be a selected bhajan in this session.');
      }
      return {
        session: {
          ...session,
          liveSlotId: nextLiveId,
          status: input.markInProgress ? 'in_progress' : session.status,
          version: (session.version || 1) + 1,
          updatedAt: now,
        },
      };
    }

    if (input.action === 'set_share_access') {
      const nextAccess: CenterSessionShareAccess =
        input.shareAccess === 'view' || input.shareAccess === 'comment' ? input.shareAccess : 'off';
      const oldToken = session.shareToken || undefined;
      let nextToken: string | null = session.shareToken ?? null;
      let upsertShareToken: string | undefined;
      let deleteShareToken: string | undefined;

      if (nextAccess === 'off') {
        nextToken = null;
        if (oldToken) deleteShareToken = oldToken;
      } else if (!nextToken || input.rotateToken) {
        if (oldToken) deleteShareToken = oldToken;
        nextToken = generateShareToken();
        upsertShareToken = nextToken;
      } else {
        upsertShareToken = nextToken;
      }

      return {
        session: {
          ...session,
          shareAccess: nextAccess,
          shareToken: nextToken,
          version: (session.version || 1) + 1,
          updatedAt: now,
        },
        upsertShareToken,
        deleteShareToken,
      };
    }

    const nextStatus =
      input.status && ['draft', 'open', 'locked', 'in_progress', 'completed'].includes(input.status)
        ? input.status
        : session.status;
    let nextLive =
      input.liveSlotId !== undefined
        ? input.liveSlotId
        : session.liveSlotId ?? null;
    if (nextStatus === 'in_progress' && !nextLive) {
      nextLive = reorderFinalizedOrder(session)[0] ?? null;
    }

    const nextShareAccess: CenterSessionShareAccess =
      input.shareAccess !== undefined ? input.shareAccess : session.shareAccess ?? 'off';
    let nextShareToken: string | null = session.shareToken ?? null;
    let upsertShareToken: string | undefined;
    let deleteShareToken: string | undefined;
    if (input.shareAccess !== undefined) {
      if (nextShareAccess === 'off') {
        if (nextShareToken) deleteShareToken = nextShareToken;
        nextShareToken = null;
      } else if (!nextShareToken) {
        nextShareToken = generateShareToken();
        upsertShareToken = nextShareToken;
      } else {
        upsertShareToken = nextShareToken;
      }
    }

    const updated: CenterSessionDoc = {
      ...session,
      ...(typeof input.title === 'string' && input.title.trim()
        ? { title: input.title.trim().slice(0, 140) }
        : {}),
      ...(typeof input.sessionDate === 'string' && input.sessionDate.trim()
        ? { sessionDate: input.sessionDate.trim().slice(0, 32) }
        : {}),
      status: nextStatus,
      liveSlotId: nextLive,
      shareAccess: nextShareAccess,
      shareToken: nextShareToken,
      ...(input.sessionType ? { sessionType: input.sessionType } : {}),
      ...(typeof input.targetCount === 'number' && Number.isFinite(input.targetCount)
        ? { targetCount: Math.min(120, Math.max(1, Math.round(input.targetCount))) }
        : {}),
      ...(input.requestedMix ? { requestedMix: input.requestedMix } : {}),
      ...(input.occasion !== undefined
        ? { occasion: input.occasion ? input.occasion.trim().slice(0, 120) : null }
        : {}),
      ...(input.deityFocus !== undefined
        ? { deityFocus: input.deityFocus ? input.deityFocus.trim().slice(0, 80) : null }
        : {}),
      ...(input.guidelines !== undefined
        ? { guidelines: input.guidelines ? input.guidelines.trim().slice(0, 600) : null }
        : {}),
      ...(typeof input.preventDuplicateBhajan === 'boolean'
        ? { preventDuplicateBhajan: input.preventDuplicateBhajan }
        : {}),
      ...(typeof input.maxSlotsPerSinger === 'number'
        ? {
            maxSlotsPerSinger: clampMaxSlotsPerSinger(
              input.maxSlotsPerSinger,
              session.maxSlotsPerSinger,
            ),
          }
        : {}),
      ...(typeof input.maxSlots === 'number'
        ? { maxSlots: clampSessionMaxSlots(input.maxSlots, session.maxSlots) }
        : {}),
      ...(input.publicGoogleFormUrl !== undefined
        ? { publicGoogleFormUrl: sanitizeOptionalUrl(input.publicGoogleFormUrl) }
        : {}),
      version: (session.version || 1) + 1,
      updatedAt: now,
    };

    if (Array.isArray(input.finalizedOrder)) {
      updated.finalizedOrder = reorderFinalizedOrder(updated, input.finalizedOrder);
    }
    return { session: updated, upsertShareToken, deleteShareToken };
  };

  const db = shouldUseFirestore();
  if (!db) {
    return runSerializedLocal((state) => {
      const res = applyPatch(
        state.centers[centerId],
        state.sessions[centerId]?.[sessionId],
      );
      state.sessions[centerId][sessionId] = res.session;
      if (res.deleteShareToken) delete state.sessionShares[res.deleteShareToken];
      if (res.upsertShareToken) {
        state.sessionShares[res.upsertShareToken] = {
          shareToken: res.upsertShareToken,
          centerId,
          sessionId,
          updatedAt: now,
        };
      }
      return { session: res.session };
    });
  }

  const centerRef = db.collection('centers').doc(centerId);
  const sessionRef = centerRef.collection('sessions').doc(sessionId);

  const txRes = await db.runTransaction(async (tx) => {
    const [centerSnap, sessionSnap] = await Promise.all([
      tx.get(centerRef),
      tx.get(sessionRef),
    ]);
    const center = centerSnap.exists ? (centerSnap.data() as CenterDoc) : undefined;
    const res = applyPatch(
      center,
      sessionSnap.exists ? (sessionSnap.data() as CenterSessionDoc) : undefined,
    );
    tx.set(sessionRef, res.session);
    if (res.deleteShareToken) {
      tx.delete(db.collection('sessionShares').doc(res.deleteShareToken));
    }
    if (res.upsertShareToken) {
      tx.set(db.collection('sessionShares').doc(res.upsertShareToken), {
        shareToken: res.upsertShareToken,
        centerId,
        sessionId,
        updatedAt: now,
      } satisfies SessionShareLookupDoc);
    }
    return { ...res, center };
  });

  if (txRes.deleteShareToken && txRes.deleteShareToken !== txRes.session.shareToken) {
    void deleteLiveSessionProjectionFromR2(txRes.deleteShareToken);
  }
  if (
    txRes.center &&
    txRes.session.shareToken &&
    txRes.session.shareAccess &&
    txRes.session.shareAccess !== 'off' &&
    txRes.session.status !== 'draft'
  ) {
    void publishLiveSessionProjectionToR2(txRes.center, txRes.session);
  } else if (txRes.session.shareToken) {
    void deleteLiveSessionProjectionFromR2(txRes.session.shareToken);
  }

  return { session: txRes.session };
}

export type SessionSignupPayload =
  | {
      action: 'claim';
      bhajanId: string | null;
      bhajanTitle: string;
      deity?: string;
      ragaName?: string;
      beat?: string;
      tempo?: string;
      speedSlotKind?: CenterSpeedSlotKind;
      voice?: 'gents' | 'ladies';
      pitchRaw?: string;
      pitchUnsure?: boolean;
      hasThirdSpeed?: boolean;
      customLyrics?: string[] | string;
      customLyricsScript?: string;
      customLyricsNote?: string;
      notes?: string;
    }
  | {
      action: 'update_slot';
      slotId: string;
      bhajanId?: string | null;
      bhajanTitle?: string;
      deity?: string;
      ragaName?: string;
      beat?: string;
      tempo?: string;
      speedSlotKind?: CenterSpeedSlotKind;
      voice?: 'gents' | 'ladies';
      pitchRaw?: string | null;
      pitchUnsure?: boolean;
      hasThirdSpeed?: boolean;
      customLyrics?: string[] | string | null;
      customLyricsScript?: string;
      customLyricsNote?: string;
      notes?: string | null;
    }
  | {
      action: 'accept_key';
      slotId: string;
    }
  | {
      action: 'withdraw';
      slotId: string;
    };

export async function mutateSessionSignup(
  actor: CenterActor,
  centerId: string,
  sessionId: string,
  input: SessionSignupPayload,
): Promise<{ session: CenterSessionDoc; slot?: CenterSessionSlot }> {
  const now = utcNowIso();

  const applySignup = (params: {
    center: CenterDoc | undefined;
    member: CenterMemberDoc | undefined;
    session: CenterSessionDoc | undefined;
  }): { session: CenterSessionDoc; slot?: CenterSessionSlot } => {
    const { center, member, session } = params;
    if (!center) throw new CenterStoreError(404, 'center_not_found', 'Sai Center not found.');
    const isCurator = isCuratorForCenter(center, actor);
    if (!isCurator && member?.status !== 'active') {
      throw new CenterStoreError(
        403,
        'membership_required',
        'Active Sai Center membership is required to sign up.',
      );
    }
    if (!session) throw new CenterStoreError(404, 'session_not_found', 'Bhajan session not found.');

    if (input.action === 'withdraw') {
      const target = session.slots.find((s) => s.slotId === input.slotId);
      if (!target) {
        throw new CenterStoreError(404, 'slot_not_found', 'Sign-up slot not found.');
      }
      if (target.singerUid !== actor.uid && !isCurator) {
        throw new CenterStoreError(403, 'not_slot_owner', 'You can only withdraw your own sign-up.');
      }
      if (session.status !== 'open' && !isCurator) {
        throw new CenterStoreError(
          400,
          'session_not_open',
          'Self-withdrawal is closed once a session is locked or completed.',
        );
      }
      const res = applyCoordinatorSlotDecision({
        session,
        slotId: input.slotId,
        nextStatus: 'withdrawn',
        autoDemoteCompeting: false,
        decidedByUid: actor.uid,
        nowIso: now,
      });
      if (!res.ok) throw new CenterStoreError(404, 'slot_not_found', res.error);
      const updatedSlot = res.session.slots.find((s) => s.slotId === input.slotId);
      return { session: res.session, slot: updatedSlot };
    }

    if (input.action === 'accept_key') {
      const target = session.slots.find((s) => s.slotId === input.slotId);
      if (!target) throw new CenterStoreError(404, 'slot_not_found', 'Sign-up slot not found.');
      if (target.singerUid !== actor.uid) {
        throw new CenterStoreError(403, 'not_slot_owner', 'Only the singer can accept the proposed key.');
      }
      if (!target.proposedKeyByTeam?.trim()) {
        throw new CenterStoreError(400, 'no_proposed_key', 'There is no proposed key to accept on this slot.');
      }
      const updatedSlot: CenterSessionSlot = {
        ...target,
        pitchRaw: target.proposedKeyByTeam.trim(),
        pitchUnsure: false,
        coordinationStatus: 'confirmed',
      };
      return {
        slot: updatedSlot,
        session: {
          ...session,
          slots: session.slots.map((s) => (s.slotId === target.slotId ? updatedSlot : s)),
          version: (session.version || 1) + 1,
          updatedAt: now,
        },
      };
    }

    if (input.action === 'update_slot') {
      const target = session.slots.find((s) => s.slotId === input.slotId);
      if (!target) throw new CenterStoreError(404, 'slot_not_found', 'Sign-up slot not found.');
      if (target.singerUid !== actor.uid) {
        throw new CenterStoreError(403, 'not_slot_owner', 'You can only edit your own sign-up.');
      }
      if (session.status !== 'open' && target.coordinationStatus !== 'change_requested') {
        throw new CenterStoreError(
          400,
          'session_not_open',
          'Edits are closed once the session is locked unless a change was requested.',
        );
      }
      const nextPitchRaw =
        input.pitchRaw === null
          ? undefined
          : typeof input.pitchRaw === 'string'
            ? input.pitchRaw.trim()
              ? formatDualPitchLabel(input.pitchRaw.trim()) || input.pitchRaw.trim().slice(0, 60)
              : undefined
            : target.pitchRaw;
      const nextCustomLyrics =
        input.customLyrics === null
          ? undefined
          : input.customLyrics !== undefined
            ? sanitizeCustomLyricsInput(input.customLyrics)
            : target.customLyrics;
      const updatedSlot: CenterSessionSlot = {
        ...target,
        ...(input.bhajanId !== undefined ? { bhajanId: input.bhajanId?.trim() || null } : {}),
        ...(typeof input.bhajanTitle === 'string' && input.bhajanTitle.trim()
          ? { bhajanTitle: input.bhajanTitle.trim().slice(0, 150) }
          : {}),
        ...(input.deity !== undefined ? { deity: input.deity.trim().slice(0, 80) || undefined } : {}),
        ...(input.ragaName !== undefined ? { ragaName: input.ragaName.trim().slice(0, 80) || undefined } : {}),
        ...(input.beat !== undefined ? { beat: input.beat.trim().slice(0, 60) || undefined } : {}),
        ...(input.tempo !== undefined ? { tempo: input.tempo.trim().slice(0, 60) || undefined } : {}),
        ...(input.speedSlotKind !== undefined ? { speedSlotKind: input.speedSlotKind } : {}),
        ...(input.voice ? { voice: input.voice === 'ladies' ? 'ladies' : 'gents' } : {}),
        pitchRaw: nextPitchRaw,
        ...(input.pitchUnsure !== undefined ? { pitchUnsure: input.pitchUnsure } : {}),
        ...(input.hasThirdSpeed !== undefined ? { hasThirdSpeed: input.hasThirdSpeed } : {}),
        customLyrics: nextCustomLyrics,
        ...(input.customLyricsScript !== undefined
          ? { customLyricsScript: input.customLyricsScript.trim().slice(0, 40) || undefined }
          : {}),
        ...(input.customLyricsNote !== undefined
          ? { customLyricsNote: input.customLyricsNote.trim().slice(0, 200) || undefined }
          : {}),
        ...(input.notes !== undefined ? { notes: input.notes?.trim().slice(0, 200) || undefined } : {}),
        coordinationStatus:
          target.coordinationStatus === 'change_requested'
            ? 'needs_review'
            : target.coordinationStatus,
      };
      return {
        slot: updatedSlot,
        session: {
          ...session,
          slots: session.slots.map((s) => (s.slotId === target.slotId ? updatedSlot : s)),
          version: (session.version || 1) + 1,
          updatedAt: now,
        },
      };
    }

    const bhajanId = typeof input.bhajanId === 'string' ? input.bhajanId.trim() || null : null;
    const bhajanTitle = (input.bhajanTitle || '').trim();
    if (!bhajanTitle) {
      throw new CenterStoreError(400, 'invalid_bhajan', 'Select a bhajan or enter a bhajan title to claim a slot.');
    }

    const validation = validateSlotClaim({
      session,
      singerUid: actor.uid,
      bhajanId,
      bhajanTitle,
    });
    if (!validation.ok) {
      throw new CenterStoreError(validation.status, validation.code, validation.error);
    }

    const customLines = sanitizeCustomLyricsInput(input.customLyrics);
    const normalizedPitch = input.pitchRaw?.trim()
      ? formatDualPitchLabel(input.pitchRaw.trim()) || input.pitchRaw.trim().slice(0, 60)
      : undefined;

    const slot: CenterSessionSlot = {
      slotId: generateSlotId(),
      bhajanId: bhajanId ? bhajanId.slice(0, 140) : null,
      bhajanTitle: bhajanTitle.slice(0, 150),
      ...(!bhajanId ? { rawBhajanTitle: bhajanTitle.slice(0, 150) } : {}),
      ...(input.deity?.trim() ? { deity: input.deity.trim().slice(0, 80) } : {}),
      ...(input.ragaName?.trim() ? { ragaName: input.ragaName.trim().slice(0, 80) } : {}),
      ...(input.beat?.trim() ? { beat: input.beat.trim().slice(0, 60) } : {}),
      ...(input.tempo?.trim() ? { tempo: input.tempo.trim().slice(0, 60) } : {}),
      ...(input.speedSlotKind ? { speedSlotKind: input.speedSlotKind } : {}),
      singerUid: actor.uid,
      singerLabel: member?.displayLabel || deriveChoirDisplayLabel(actor.name),
      voice: input.voice === 'ladies' ? 'ladies' : 'gents',
      ...(normalizedPitch ? { pitchRaw: normalizedPitch } : {}),
      ...(input.pitchUnsure ? { pitchUnsure: true } : {}),
      ...(input.hasThirdSpeed ? { hasThirdSpeed: true } : {}),
      ...(customLines
        ? {
            customLyrics: customLines,
            customLyricsScript: input.customLyricsScript?.trim().slice(0, 40) || 'Session Lyrics',
            ...(input.customLyricsNote?.trim()
              ? { customLyricsNote: input.customLyricsNote.trim().slice(0, 200) }
              : {}),
          }
        : {}),
      coordinationStatus: input.pitchUnsure ? 'needs_key' : 'needs_review',
      ...(input.notes?.trim() ? { notes: input.notes.trim().slice(0, 200) } : {}),
      slotStatus: 'proposed',
      source: 'in_app',
      claimedAt: now,
    };

    return {
      slot,
      session: {
        ...session,
        slots: [...session.slots, slot],
        version: (session.version || 1) + 1,
        updatedAt: now,
      },
    };
  };

  const db = shouldUseFirestore();
  if (!db) {
    return runSerializedLocal((state) => {
      const res = applySignup({
        center: state.centers[centerId],
        member: state.members[centerId]?.[actor.uid],
        session: state.sessions[centerId]?.[sessionId],
      });
      state.sessions[centerId][sessionId] = res.session;
      return res;
    });
  }

  const centerRef = db.collection('centers').doc(centerId);
  const memberRef = centerRef.collection('members').doc(actor.uid);
  const sessionRef = centerRef.collection('sessions').doc(sessionId);

  const txRes = await db.runTransaction(async (tx) => {
    const [centerSnap, memberSnap, sessionSnap] = await Promise.all([
      tx.get(centerRef),
      tx.get(memberRef),
      tx.get(sessionRef),
    ]);
    const center = centerSnap.exists ? (centerSnap.data() as CenterDoc) : undefined;
    const res = applySignup({
      center,
      member: memberSnap.exists ? (memberSnap.data() as CenterMemberDoc) : undefined,
      session: sessionSnap.exists ? (sessionSnap.data() as CenterSessionDoc) : undefined,
    });
    tx.set(sessionRef, res.session);
    return { ...res, center };
  });

  if (
    txRes.center &&
    txRes.session.shareToken &&
    txRes.session.shareAccess &&
    txRes.session.shareAccess !== 'off' &&
    txRes.session.status !== 'draft'
  ) {
    void publishLiveSessionProjectionToR2(txRes.center, txRes.session);
  }

  return { session: txRes.session, ...(txRes.slot ? { slot: txRes.slot } : {}) };
}

// ============================================================================
// Center Registration Requests (User -> Website Admin Offline Validation)
// ============================================================================

export async function submitCenterRegistrationRequest(
  actor: CenterActor,
  input: {
    requesterName?: string;
    centerName?: string;
    address?: string;
    city?: string;
    region?: string | null;
    country?: string | null;
    phoneNumber?: string;
    notes?: string | null;
    joinMode?: CenterJoinMode;
  },
): Promise<{ request: CenterRegistrationRequestDoc }> {
  const requesterName = (input.requesterName || actor.name || '').trim();
  const centerName = (input.centerName || '').trim();
  const address = (input.address || '').trim();
  const city = (input.city || '').trim();
  const phoneNumber = (input.phoneNumber || '').trim();

  if (requesterName.length < 2 || requesterName.length > 100) {
    throw new CenterStoreError(400, 'invalid_requester_name', 'Your full name (2–100 chars) is required.');
  }
  if (centerName.length < 2 || centerName.length > 120) {
    throw new CenterStoreError(400, 'invalid_center_name', 'Center name (2–120 chars) is required.');
  }
  if (address.length < 4 || address.length > 240) {
    throw new CenterStoreError(400, 'invalid_address', 'Center address is required for offline validation.');
  }
  if (city.length < 2 || city.length > 80) {
    throw new CenterStoreError(400, 'invalid_city', 'City is required.');
  }
  if (phoneNumber.replace(/[^0-9+]/g, '').length < 7 || phoneNumber.length > 40) {
    throw new CenterStoreError(400, 'invalid_phone', 'A valid phone number is required for offline verification.');
  }

  const now = utcNowIso();
  const reqDoc: CenterRegistrationRequestDoc = {
    id: `creq_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`,
    requesterUid: actor.uid,
    requesterName: requesterName.slice(0, 100),
    requesterEmail: actor.email || null,
    centerName: centerName.slice(0, 120),
    address: address.slice(0, 240),
    city: city.slice(0, 80),
    region: typeof input.region === 'string' && input.region.trim() ? input.region.trim().slice(0, 80) : null,
    country: typeof input.country === 'string' && input.country.trim() ? input.country.trim().slice(0, 80) : null,
    phoneNumber: phoneNumber.slice(0, 40),
    notes: typeof input.notes === 'string' && input.notes.trim() ? input.notes.trim().slice(0, 600) : null,
    joinMode: input.joinMode === 'coordinator_approval' ? 'coordinator_approval' : 'invite_code',
    status: 'pending',
    createdAt: now,
    updatedAt: now,
  };

  const db = shouldUseFirestore();
  if (!db) {
    await runSerializedLocal((state) => {
      state.registrationRequests[reqDoc.id] = reqDoc;
    });
  } else {
    await db.collection('centerRegistrationRequests').doc(reqDoc.id).set(reqDoc);
  }

  void dispatchCenterRegistrationAdminEmail(reqDoc).catch((err) => {
    logEvent('warn', {
      route: 'center-store.submitRegistrationRequest',
      errCode: 'admin_email_failed',
      message: err instanceof Error ? err.message : 'Unable to send center request admin email',
    });
  });

  return { request: reqDoc };
}

export async function listCenterRegistrationRequests(
  actor: CenterActor,
): Promise<{ requests: CenterRegistrationRequestDoc[] }> {
  const db = shouldUseFirestore();
  const sortDesc = (items: CenterRegistrationRequestDoc[]) =>
    [...items].sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  if (!db) {
    return runSerializedLocal((state) => {
      const all = Object.values(state.registrationRequests);
      return {
        requests: sortDesc(
          actor.isAdmin ? all : all.filter((r) => r.requesterUid === actor.uid),
        ),
      };
    });
  }

  const col = db.collection('centerRegistrationRequests');
  const snap = actor.isAdmin
    ? await col.get()
    : await col.where('requesterUid', '==', actor.uid).get();
  return {
    requests: sortDesc(snap.docs.map((d) => d.data() as CenterRegistrationRequestDoc)),
  };
}

export async function reviewCenterRegistrationRequest(
  actor: CenterActor,
  requestId: string,
  input: { action: 'approve' | 'reject'; reviewNote?: string },
): Promise<{
  request: CenterRegistrationRequestDoc;
  center?: CenterDoc;
  initialInviteCode?: string;
}> {
  if (!actor.isAdmin) {
    throw new CenterStoreError(
      403,
      'admin_required',
      'Only the Website Admin can approve or reject Sai Center registration requests.',
    );
  }
  const now = utcNowIso();
  const reviewNote =
    typeof input.reviewNote === 'string' && input.reviewNote.trim()
      ? input.reviewNote.trim().slice(0, 500)
      : null;

  const db = shouldUseFirestore();
  if (!db) {
    return runSerializedLocal((state) => {
      const existing = state.registrationRequests[requestId];
      if (!existing) {
        throw new CenterStoreError(404, 'request_not_found', 'Registration request not found.');
      }
      if (existing.status !== 'pending') {
        throw new CenterStoreError(409, 'already_reviewed', 'This registration request has already been reviewed.');
      }

      if (input.action === 'reject') {
        const rejected: CenterRegistrationRequestDoc = {
          ...existing,
          status: 'rejected',
          reviewedByUid: actor.uid,
          reviewNote,
          updatedAt: now,
        };
        state.registrationRequests[requestId] = rejected;
        const notif = makeCenterNotification({
          recipientUid: existing.requesterUid,
          kind: 'center_rejected',
          title: `Center request update — ${existing.centerName}`,
          message: reviewNote
            ? `Your registration request for ${existing.centerName} was not approved: "${reviewNote}".`
            : `Your registration request for ${existing.centerName} was not approved.`,
          nowIso: now,
        });
        state.notifications[notif.id] = notif;
        return { request: rejected };
      }

      const centerId = generateCenterId(existing.centerName);
      const initialInviteCode = generateInviteCode(8);
      const { hash, salt } = hashInviteCode(initialInviteCode);
      const center: CenterDoc = {
        id: centerId,
        name: existing.centerName,
        address: existing.address,
        city: existing.city,
        region: existing.region ?? null,
        country: existing.country ?? null,
        joinMode: existing.joinMode,
        isActive: true,
        coordinatorUids: [existing.requesterUid],
        bhajanTeamUids: [],
        memberCount: 1,
        createdByUid: existing.requesterUid,
        createdAt: now,
        updatedAt: now,
      };
      const membership: CenterMemberDoc = {
        uid: existing.requesterUid,
        centerId,
        role: 'coordinator',
        status: 'active',
        displayLabel: deriveChoirDisplayLabel(existing.requesterName, 'Coordinator'),
        isLeadSinger: true,
        emailOutreachOptIn: true,
        joinedAt: now,
        updatedAt: now,
      };
      const authDoc: CenterPrivateAuthDoc = {
        inviteCodeHash: hash,
        inviteCodeSalt: salt,
        rotatedAt: now,
        rotatedByUid: actor.uid,
      };
      const approved: CenterRegistrationRequestDoc = {
        ...existing,
        status: 'approved',
        reviewedByUid: actor.uid,
        reviewNote,
        createdCenterId: centerId,
        updatedAt: now,
      };
      state.centers[centerId] = center;
      state.privateAuth[centerId] = authDoc;
      state.members[centerId] = { [existing.requesterUid]: membership };
      state.sessions[centerId] = {};
      state.registrationRequests[requestId] = approved;
      updateLocalUserCenterCache(state, existing.requesterUid, centerId, 'add');

      const notif = makeCenterNotification({
        recipientUid: existing.requesterUid,
        kind: 'center_approved',
        centerId,
        centerName: center.name,
        title: `${center.name} approved!`,
        message: `You have been onboarded as Devotional Coordinator for ${center.name}. Open Centers to invite members or create your first bhajan session.`,
        nowIso: now,
      });
      state.notifications[notif.id] = notif;

      return { request: approved, center, initialInviteCode };
    });
  }

  const reqRef = db.collection('centerRegistrationRequests').doc(requestId);
  const res = await db.runTransaction(async (tx) => {
    const reqSnap = await tx.get(reqRef);
    if (!reqSnap.exists) {
      throw new CenterStoreError(404, 'request_not_found', 'Registration request not found.');
    }
    const existing = reqSnap.data() as CenterRegistrationRequestDoc;
    if (existing.status !== 'pending') {
      throw new CenterStoreError(409, 'already_reviewed', 'This registration request has already been reviewed.');
    }

    if (input.action === 'reject') {
      const rejected: CenterRegistrationRequestDoc = {
        ...existing,
        status: 'rejected',
        reviewedByUid: actor.uid,
        reviewNote,
        updatedAt: now,
      };
      const notif = makeCenterNotification({
        recipientUid: existing.requesterUid,
        kind: 'center_rejected',
        title: `Center request update — ${existing.centerName}`,
        message: reviewNote
          ? `Your registration request for ${existing.centerName} was not approved: "${reviewNote}".`
          : `Your registration request for ${existing.centerName} was not approved.`,
        nowIso: now,
      });
      tx.set(reqRef, rejected);
      tx.set(db.collection('centerNotifications').doc(notif.id), notif);
      return { request: rejected };
    }

    const centerId = generateCenterId(existing.centerName);
    const initialInviteCode = generateInviteCode(8);
    const { hash, salt } = hashInviteCode(initialInviteCode);
    const center: CenterDoc = {
      id: centerId,
      name: existing.centerName,
      address: existing.address,
      city: existing.city,
      region: existing.region ?? null,
      country: existing.country ?? null,
      joinMode: existing.joinMode,
      isActive: true,
      coordinatorUids: [existing.requesterUid],
      bhajanTeamUids: [],
      memberCount: 1,
      createdByUid: existing.requesterUid,
      createdAt: now,
      updatedAt: now,
    };
    const membership: CenterMemberDoc = {
      uid: existing.requesterUid,
      centerId,
      role: 'coordinator',
      status: 'active',
      displayLabel: deriveChoirDisplayLabel(existing.requesterName, 'Coordinator'),
      isLeadSinger: true,
      emailOutreachOptIn: true,
      joinedAt: now,
      updatedAt: now,
    };
    const authDoc: CenterPrivateAuthDoc = {
      inviteCodeHash: hash,
      inviteCodeSalt: salt,
      rotatedAt: now,
      rotatedByUid: actor.uid,
    };
    const approved: CenterRegistrationRequestDoc = {
      ...existing,
      status: 'approved',
      reviewedByUid: actor.uid,
      reviewNote,
      createdCenterId: centerId,
      updatedAt: now,
    };
    const notif = makeCenterNotification({
      recipientUid: existing.requesterUid,
      kind: 'center_approved',
      centerId,
      centerName: center.name,
      title: `${center.name} approved!`,
      message: `You have been onboarded as Devotional Coordinator for ${center.name}. Open Centers to invite members or create your first bhajan session.`,
      nowIso: now,
    });

    const centerRef = db.collection('centers').doc(centerId);
    tx.set(centerRef, center);
    tx.set(centerRef.collection('private').doc('auth'), authDoc);
    tx.set(centerRef.collection('members').doc(existing.requesterUid), membership);
    tx.set(reqRef, approved);
    tx.set(db.collection('centerNotifications').doc(notif.id), notif);

    return { request: approved, center, initialInviteCode };
  });

  if (res.center) {
    await syncFirestoreUserCenterCache(db, res.request.requesterUid, res.center.id, 'add');
    void publishCentersDirectoryToR2(db);
  }
  return res;
}

// ============================================================================
// Bhajan Team Admin Invites & Login Notifications Inbox
// ============================================================================

export async function createBhajanTeamInvite(
  actor: CenterActor,
  centerId: string,
  input: { targetEmail?: string; targetUid?: string },
): Promise<{
  invite: CenterTeamInvitePublicView;
  inviteCode: string;
  deepLinkPath: string;
}> {
  const { center, isCoordinator } = await assertCenterReadAccess(actor, centerId);
  if (!isCoordinator) {
    throw new CenterStoreError(
      403,
      'coordinator_required',
      'Only a Devotional Coordinator or Studio Admin can invite Bhajan Team Admins.',
    );
  }

  const targetEmail = input.targetEmail?.trim().toLowerCase() || null;
  const targetUid = input.targetUid?.trim() || null;
  if (!targetEmail && !targetUid) {
    throw new CenterStoreError(
      400,
      'invalid_invite_target',
      'Provide the member email address (or UID) to generate a Bhajan Team Admin invite.',
    );
  }
  if (targetEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(targetEmail)) {
    throw new CenterStoreError(400, 'invalid_email', 'Enter a valid email address.');
  }

  const now = utcNowIso();
  const inviteCode = generateInviteCode(8);
  const { hash, salt } = hashInviteCode(inviteCode);
  const invite: StoredTeamInviteDoc = {
    id: `tinv_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`,
    centerId: center.id,
    centerName: center.name,
    invitedByUid: actor.uid,
    invitedByLabel: deriveChoirDisplayLabel(actor.name, 'Coordinator'),
    targetEmail,
    targetUid,
    codeHash: hash,
    codeSalt: salt,
    status: 'pending',
    createdAt: now,
  };

  const db = shouldUseFirestore();
  if (!db) {
    await runSerializedLocal((state) => {
      state.teamInvites[invite.id] = invite;
    });
  } else {
    await db.collection('centerTeamInvites').doc(invite.id).set(invite);
  }

  return {
    invite: toPublicTeamInviteView(invite),
    inviteCode,
    deepLinkPath: buildCenterDeepLinkUrl('', { centerId: center.id, teamInviteCode: inviteCode }),
  };
}

export async function listCenterTeamInvites(
  actor: CenterActor,
  centerId: string,
): Promise<{ invites: CenterTeamInvitePublicView[] }> {
  const { isCoordinator } = await assertCenterReadAccess(actor, centerId);
  if (!isCoordinator) {
    throw new CenterStoreError(
      403,
      'coordinator_required',
      'Only a Devotional Coordinator or Studio Admin can view Bhajan Team Admin invites.',
    );
  }

  const db = shouldUseFirestore();
  const sortDesc = (items: StoredTeamInviteDoc[]) =>
    [...items]
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map(toPublicTeamInviteView);

  if (!db) {
    return runSerializedLocal((state) => ({
      invites: sortDesc(
        Object.values(state.teamInvites).filter((inv) => inv.centerId === centerId),
      ),
    }));
  }

  const snap = await db
    .collection('centerTeamInvites')
    .where('centerId', '==', centerId)
    .get();
  return {
    invites: sortDesc(snap.docs.map((d) => d.data() as StoredTeamInviteDoc)),
  };
}

export async function revokeCenterTeamInvite(
  actor: CenterActor,
  centerId: string,
  inviteId: string,
): Promise<{ invite: CenterTeamInvitePublicView }> {
  const { isCoordinator } = await assertCenterReadAccess(actor, centerId);
  if (!isCoordinator) {
    throw new CenterStoreError(
      403,
      'coordinator_required',
      'Only a Devotional Coordinator can revoke Bhajan Team Admin invites.',
    );
  }

  const now = utcNowIso();
  const db = shouldUseFirestore();
  if (!db) {
    return runSerializedLocal((state) => {
      const inv = state.teamInvites[inviteId];
      if (!inv || inv.centerId !== centerId) {
        throw new CenterStoreError(404, 'invite_not_found', 'Bhajan Team invite not found.');
      }
      const next: StoredTeamInviteDoc = { ...inv, status: 'revoked', respondedAt: now };
      state.teamInvites[inviteId] = next;
      return { invite: toPublicTeamInviteView(next) };
    });
  }

  const ref = db.collection('centerTeamInvites').doc(inviteId);
  const snap = await ref.get();
  if (!snap.exists || (snap.data() as StoredTeamInviteDoc).centerId !== centerId) {
    throw new CenterStoreError(404, 'invite_not_found', 'Bhajan Team invite not found.');
  }
  const next: StoredTeamInviteDoc = {
    ...(snap.data() as StoredTeamInviteDoc),
    status: 'revoked',
    respondedAt: now,
  };
  await ref.set(next);
  return { invite: toPublicTeamInviteView(next) };
}

export async function listMyCenterInbox(actor: CenterActor): Promise<{
  pendingTeamInvites: CenterTeamInvitePublicView[];
  notifications: CenterNotificationDoc[];
  myRegistrationRequests: CenterRegistrationRequestDoc[];
}> {
  const normalizedEmail = actor.email?.trim().toLowerCase() || null;
  const db = shouldUseFirestore();

  if (!db) {
    return runSerializedLocal((state) => {
      const pendingTeamInvites = Object.values(state.teamInvites)
        .filter((inv) => {
          if (inv.status !== 'pending') return false;
          if (inv.targetUid && inv.targetUid === actor.uid) return true;
          if (normalizedEmail && inv.targetEmail === normalizedEmail) return true;
          return false;
        })
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .map(toPublicTeamInviteView);

      const notifications = Object.values(state.notifications)
        .filter((n) => n.recipientUid === actor.uid && !n.readAt)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

      const myRegistrationRequests = Object.values(state.registrationRequests)
        .filter((r) => r.requesterUid === actor.uid)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

      return { pendingTeamInvites, notifications, myRegistrationRequests };
    });
  }

  const queries: Promise<FirebaseFirestore.QuerySnapshot>[] = [
    db.collection('centerTeamInvites').where('targetUid', '==', actor.uid).get(),
    db.collection('centerNotifications').where('recipientUid', '==', actor.uid).get(),
    db.collection('centerRegistrationRequests').where('requesterUid', '==', actor.uid).get(),
  ];
  if (normalizedEmail) {
    queries.push(
      db.collection('centerTeamInvites').where('targetEmail', '==', normalizedEmail).get(),
    );
  }
  const [byUidSnap, notifSnap, reqSnap, byEmailSnap] = await Promise.all(queries);

  const inviteMap = new Map<string, StoredTeamInviteDoc>();
  for (const d of byUidSnap.docs) {
    const inv = d.data() as StoredTeamInviteDoc;
    if (inv.status === 'pending') inviteMap.set(inv.id, inv);
  }
  if (byEmailSnap) {
    for (const d of byEmailSnap.docs) {
      const inv = d.data() as StoredTeamInviteDoc;
      if (inv.status === 'pending') inviteMap.set(inv.id, inv);
    }
  }

  const pendingTeamInvites = Array.from(inviteMap.values())
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map(toPublicTeamInviteView);

  const notifications = notifSnap.docs
    .map((d) => d.data() as CenterNotificationDoc)
    .filter((n) => !n.readAt)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  const myRegistrationRequests = reqSnap.docs
    .map((d) => d.data() as CenterRegistrationRequestDoc)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  return { pendingTeamInvites, notifications, myRegistrationRequests };
}

export async function respondToBhajanTeamInvite(
  actor: CenterActor,
  input: { inviteId?: string; inviteCode?: string; action: 'accept' | 'decline' },
): Promise<{
  invite: CenterTeamInvitePublicView;
  center?: CenterDoc;
  membership?: CenterMemberDoc;
}> {
  const now = utcNowIso();
  const normalizedEmail = actor.email?.trim().toLowerCase() || null;
  const rawCode = input.inviteCode?.trim() || '';
  const inviteId = input.inviteId?.trim() || '';
  if (!inviteId && !rawCode) {
    throw new CenterStoreError(400, 'invalid_invite', 'Provide an invite ID or Bhajan Team invite code.');
  }

  const matchesRecipient = (inv: StoredTeamInviteDoc, viaCode: boolean): boolean => {
    if (inv.targetUid && inv.targetUid !== actor.uid) {
      return false;
    }
    if (inv.targetEmail) {
      if (!normalizedEmail || inv.targetEmail !== normalizedEmail) return false;
      return true;
    }
    return viaCode || inv.targetUid === actor.uid;
  };

  const db = shouldUseFirestore();
  if (!db) {
    return runSerializedLocal((state) => {
      let matched: StoredTeamInviteDoc | undefined;
      let viaCode = false;
      if (inviteId) {
        matched = state.teamInvites[inviteId];
      } else if (rawCode) {
        viaCode = true;
        matched = Object.values(state.teamInvites).find(
          (inv) => inv.status === 'pending' && verifyTeamInviteCode(rawCode, inv),
        );
      }

      if (!matched || matched.status !== 'pending') {
        throw new CenterStoreError(404, 'invite_not_found', 'Pending Bhajan Team Admin invite not found.');
      }
      if (!matchesRecipient(matched, viaCode)) {
        throw new CenterStoreError(
          403,
          'invite_email_mismatch',
          'This Bhajan Team Admin invite is assigned to a different email account.',
        );
      }

      if (input.action === 'decline') {
        const declined: StoredTeamInviteDoc = {
          ...matched,
          status: 'declined',
          respondedAt: now,
          respondedByUid: actor.uid,
        };
        state.teamInvites[matched.id] = declined;
        return { invite: toPublicTeamInviteView(declined) };
      }

      const center = state.centers[matched.centerId];
      if (!center) throw new CenterStoreError(404, 'center_not_found', 'Sai Center not found.');
      const existingMember = state.members[center.id]?.[actor.uid];
      const wasActive = existingMember?.status === 'active';
      const nextRole: CenterMemberRole =
        existingMember?.role === 'coordinator' && center.coordinatorUids.includes(actor.uid)
          ? 'coordinator'
          : 'bhajan_team';
      const nextTeam =
        nextRole === 'bhajan_team'
          ? Array.from(new Set([...(center.bhajanTeamUids ?? []), actor.uid]))
          : (center.bhajanTeamUids ?? []);

      const membership: CenterMemberDoc = {
        uid: actor.uid,
        centerId: center.id,
        role: nextRole,
        status: 'active',
        displayLabel:
          existingMember?.displayLabel || deriveChoirDisplayLabel(actor.name),
        isLeadSinger: existingMember?.isLeadSinger ?? true,
        emailOutreachOptIn: existingMember?.emailOutreachOptIn ?? true,
        ...(existingMember?.preferredVoice
          ? { preferredVoice: existingMember.preferredVoice }
          : {}),
        joinedAt: existingMember?.joinedAt || now,
        updatedAt: now,
      };
      const updatedCenter: CenterDoc = {
        ...center,
        bhajanTeamUids: nextTeam,
        memberCount: center.memberCount + (wasActive ? 0 : 1),
        updatedAt: now,
      };
      const accepted: StoredTeamInviteDoc = {
        ...matched,
        status: 'accepted',
        respondedAt: now,
        respondedByUid: actor.uid,
      };
      state.centers[center.id] = updatedCenter;
      state.members[center.id] = state.members[center.id] ?? {};
      state.members[center.id][actor.uid] = membership;
      state.teamInvites[matched.id] = accepted;
      updateLocalUserCenterCache(state, actor.uid, center.id, 'add');

      return {
        invite: toPublicTeamInviteView(accepted),
        center: updatedCenter,
        membership,
      };
    });
  }

  let resolvedInviteId = inviteId;
  let viaCode = false;
  if (!resolvedInviteId && rawCode) {
    viaCode = true;
    const pendingSnap = await db
      .collection('centerTeamInvites')
      .where('status', '==', 'pending')
      .get();
    const hit = pendingSnap.docs
      .map((d) => d.data() as StoredTeamInviteDoc)
      .find((inv) => verifyTeamInviteCode(rawCode, inv));
    if (!hit) {
      throw new CenterStoreError(404, 'invite_not_found', 'Pending Bhajan Team Admin invite not found.');
    }
    resolvedInviteId = hit.id;
  }

  const inviteRef = db.collection('centerTeamInvites').doc(resolvedInviteId);
  const res = await db.runTransaction(async (tx) => {
    const invSnap = await tx.get(inviteRef);
    if (!invSnap.exists) {
      throw new CenterStoreError(404, 'invite_not_found', 'Bhajan Team Admin invite not found.');
    }
    const matched = invSnap.data() as StoredTeamInviteDoc;
    if (matched.status !== 'pending') {
      throw new CenterStoreError(409, 'invite_not_pending', 'This invite is no longer pending.');
    }
    if (!matchesRecipient(matched, viaCode)) {
      throw new CenterStoreError(
        403,
        'invite_email_mismatch',
        'This Bhajan Team Admin invite is assigned to a different email account.',
      );
    }

    if (input.action === 'decline') {
      const declined: StoredTeamInviteDoc = {
        ...matched,
        status: 'declined',
        respondedAt: now,
        respondedByUid: actor.uid,
      };
      tx.set(inviteRef, declined);
      return { invite: toPublicTeamInviteView(declined) };
    }

    const centerRef = db.collection('centers').doc(matched.centerId);
    const memberRef = centerRef.collection('members').doc(actor.uid);
    const [centerSnap, memberSnap] = await Promise.all([tx.get(centerRef), tx.get(memberRef)]);
    if (!centerSnap.exists) {
      throw new CenterStoreError(404, 'center_not_found', 'Sai Center not found.');
    }
    const center = centerSnap.data() as CenterDoc;
    const existingMember = memberSnap.exists ? (memberSnap.data() as CenterMemberDoc) : undefined;
    const wasActive = existingMember?.status === 'active';
    const nextRole: CenterMemberRole =
      existingMember?.role === 'coordinator' && center.coordinatorUids.includes(actor.uid)
        ? 'coordinator'
        : 'bhajan_team';
    const nextTeam =
      nextRole === 'bhajan_team'
        ? Array.from(new Set([...(center.bhajanTeamUids ?? []), actor.uid]))
        : (center.bhajanTeamUids ?? []);

    const membership: CenterMemberDoc = {
      uid: actor.uid,
      centerId: center.id,
      role: nextRole,
      status: 'active',
      displayLabel:
        existingMember?.displayLabel || deriveChoirDisplayLabel(actor.name),
      isLeadSinger: existingMember?.isLeadSinger ?? true,
      emailOutreachOptIn: existingMember?.emailOutreachOptIn ?? true,
      ...(existingMember?.preferredVoice
        ? { preferredVoice: existingMember.preferredVoice }
        : {}),
      joinedAt: existingMember?.joinedAt || now,
      updatedAt: now,
    };
    const updatedCenter: CenterDoc = {
      ...center,
      bhajanTeamUids: nextTeam,
      memberCount: center.memberCount + (wasActive ? 0 : 1),
      updatedAt: now,
    };
    const accepted: StoredTeamInviteDoc = {
      ...matched,
      status: 'accepted',
      respondedAt: now,
      respondedByUid: actor.uid,
    };
    const memberDelta = wasActive ? 0 : 1;
    tx.set(centerRef, {
      ...updatedCenter,
      memberCount: center.memberCount,
    });
    tx.set(memberRef, membership);
    tx.set(inviteRef, accepted);

    return {
      invite: toPublicTeamInviteView(accepted),
      center: updatedCenter,
      membership,
      memberDelta,
    };
  });

  if (res.center) {
    if (res.memberDelta) {
      await adjustCenterMemberCountShard(db, res.center.id, res.memberDelta);
    }
    await syncFirestoreUserCenterCache(db, actor.uid, res.center.id, 'add');
    void publishCentersDirectoryToR2(db);
  }
  return {
    invite: res.invite,
    ...(res.center ? { center: res.center } : {}),
    ...(res.membership ? { membership: res.membership } : {}),
  };
}

export async function dismissCenterNotification(
  actor: CenterActor,
  notificationId: string,
): Promise<{ ok: true }> {
  const now = utcNowIso();
  const db = shouldUseFirestore();
  if (!db) {
    return runSerializedLocal((state) => {
      const n = state.notifications[notificationId];
      if (!n || n.recipientUid !== actor.uid) {
        throw new CenterStoreError(404, 'notification_not_found', 'Notification not found.');
      }
      state.notifications[notificationId] = { ...n, readAt: now };
      return { ok: true };
    });
  }
  const ref = db.collection('centerNotifications').doc(notificationId);
  const snap = await ref.get();
  if (!snap.exists || (snap.data() as CenterNotificationDoc).recipientUid !== actor.uid) {
    throw new CenterStoreError(404, 'notification_not_found', 'Notification not found.');
  }
  await ref.update({ readAt: now });
  return { ok: true };
}

// ============================================================================
// Phase B: Private 1-on-1 Slot Coordination Threads & Case-by-Case Catalog Push
// ============================================================================

export async function getSlotThread(
  actor: CenterActor,
  centerId: string,
  sessionId: string,
  slotId: string,
): Promise<{ thread: CenterSlotThreadDoc }> {
  const { center, isCurator } = await assertCenterReadAccess(actor, centerId);
  const db = shouldUseFirestore();

  if (!db) {
    return runSerializedLocal((state) => {
      const session = state.sessions[centerId]?.[sessionId];
      if (!session) throw new CenterStoreError(404, 'session_not_found', 'Bhajan session not found.');
      const slot = session.slots.find((s) => s.slotId === slotId);
      if (!slot) throw new CenterStoreError(404, 'slot_not_found', 'Sign-up slot not found.');
      if (!isCurator && slot.singerUid !== actor.uid) {
        throw new CenterStoreError(
          403,
          'private_thread_forbidden',
          '1-on-1 slot notes are private to the singer and the Bhajan Team.',
        );
      }
      const key = `${centerId}__${sessionId}__${slotId}`;
      const existing = state.slotThreads[key] ?? {
        slotId,
        sessionId,
        centerId: center.id,
        singerUid: slot.singerUid,
        messages: [],
        updatedAt: session.updatedAt,
      };
      return { thread: existing };
    });
  }

  const sessSnap = await db
    .collection('centers')
    .doc(centerId)
    .collection('sessions')
    .doc(sessionId)
    .get();
  if (!sessSnap.exists) {
    throw new CenterStoreError(404, 'session_not_found', 'Bhajan session not found.');
  }
  const session = sessSnap.data() as CenterSessionDoc;
  const slot = session.slots.find((s) => s.slotId === slotId);
  if (!slot) {
    throw new CenterStoreError(404, 'slot_not_found', 'Sign-up slot not found.');
  }
  if (!isCurator && slot.singerUid !== actor.uid) {
    throw new CenterStoreError(
      403,
      'private_thread_forbidden',
      '1-on-1 slot notes are private to the singer and the Bhajan Team.',
    );
  }
  const threadSnap = await db
    .collection('centers')
    .doc(centerId)
    .collection('sessions')
    .doc(sessionId)
    .collection('slotThreads')
    .doc(slotId)
    .get();
  const thread: CenterSlotThreadDoc = threadSnap.exists
    ? (threadSnap.data() as CenterSlotThreadDoc)
    : {
        slotId,
        sessionId,
        centerId: center.id,
        singerUid: slot.singerUid,
        messages: [],
        updatedAt: session.updatedAt,
      };
  return { thread };
}

export async function postSlotMessage(
  actor: CenterActor,
  centerId: string,
  sessionId: string,
  slotId: string,
  input: {
    body?: string;
    suggestedPitchRaw?: string | null;
    suggestedBhajanTitle?: string | null;
    coordinationStatus?: CenterSlotCoordinationStatus;
    sendEmailPing?: boolean;
  },
): Promise<{ thread: CenterSlotThreadDoc; session: CenterSessionDoc; emailSent?: boolean }> {
  const body = (input.body || '').trim();
  if (body.length < 1 || body.length > 1000) {
    throw new CenterStoreError(400, 'invalid_message', 'Message must be between 1 and 1,000 characters.');
  }
  const now = utcNowIso();
  const suggestedPitchRaw = input.suggestedPitchRaw?.trim()
    ? formatDualPitchLabel(input.suggestedPitchRaw.trim()) || input.suggestedPitchRaw.trim().slice(0, 60)
    : null;
  const suggestedBhajanTitle = input.suggestedBhajanTitle?.trim()
    ? input.suggestedBhajanTitle.trim().slice(0, 150)
    : null;

  const applyPost = (params: {
    center: CenterDoc | undefined;
    session: CenterSessionDoc | undefined;
    member: CenterMemberDoc | undefined;
    thread: CenterSlotThreadDoc | undefined;
  }): {
    center: CenterDoc;
    session: CenterSessionDoc;
    thread: CenterSlotThreadDoc;
    slot: CenterSessionSlot;
    isCurator: boolean;
    notification?: CenterNotificationDoc;
  } => {
    const { center, session, member, thread } = params;
    if (!center) throw new CenterStoreError(404, 'center_not_found', 'Sai Center not found.');
    const isCurator = isCuratorForCenter(center, actor);
    if (!isCurator && member?.status !== 'active') {
      throw new CenterStoreError(403, 'membership_required', 'Active Sai Center membership is required.');
    }
    if (!session) throw new CenterStoreError(404, 'session_not_found', 'Bhajan session not found.');
    const slot = session.slots.find((s) => s.slotId === slotId);
    if (!slot) throw new CenterStoreError(404, 'slot_not_found', 'Sign-up slot not found.');
    if (!isCurator && slot.singerUid !== actor.uid) {
      throw new CenterStoreError(
        403,
        'private_thread_forbidden',
        '1-on-1 slot notes are private to the singer and the Bhajan Team.',
      );
    }

    const senderRole: 'singer' | 'team' =
      slot.singerUid === actor.uid && !isCurator ? 'singer' : isCurator ? 'team' : 'singer';
    const msg: CenterSlotMessage = {
      id: `msg_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
      senderUid: actor.uid,
      senderLabel: member?.displayLabel || deriveChoirDisplayLabel(actor.name),
      senderRole,
      body: body.slice(0, 1000),
      ...(suggestedPitchRaw ? { suggestedPitchRaw } : {}),
      ...(suggestedBhajanTitle ? { suggestedBhajanTitle } : {}),
      createdAt: now,
    };

    const nextMessages = [...(thread?.messages ?? []), msg].slice(-30);
    const nextThread: CenterSlotThreadDoc = {
      slotId,
      sessionId,
      centerId: center.id,
      singerUid: slot.singerUid,
      messages: nextMessages,
      updatedAt: now,
    };

    const nextCoordStatus: CenterSlotCoordinationStatus | undefined =
      isCurator && input.coordinationStatus
        ? input.coordinationStatus
        : isCurator && suggestedPitchRaw
          ? 'needs_key'
          : isCurator && suggestedBhajanTitle
            ? 'change_requested'
            : slot.coordinationStatus;

    const updatedSlot: CenterSessionSlot = {
      ...slot,
      ...(nextCoordStatus ? { coordinationStatus: nextCoordStatus } : {}),
      ...(isCurator && suggestedPitchRaw ? { proposedKeyByTeam: suggestedPitchRaw } : {}),
      threadCount: nextMessages.length,
      lastThreadAt: now,
      lastThreadByRole: senderRole,
    };

    const updatedSession: CenterSessionDoc = {
      ...session,
      slots: session.slots.map((s) => (s.slotId === slotId ? updatedSlot : s)),
      version: (session.version || 1) + 1,
      updatedAt: now,
    };

    const notification =
      senderRole === 'team' && slot.singerUid && slot.singerUid !== actor.uid
        ? makeCenterNotification({
            recipientUid: slot.singerUid,
            kind: 'slot_message',
            centerId: center.id,
            centerName: center.name,
            sessionId,
            slotId,
            title: `Note on "${slot.bhajanTitle}" (${center.name})`,
            message: suggestedPitchRaw
              ? `${msg.senderLabel} suggested key ${suggestedPitchRaw}: "${msg.body.slice(0, 160)}"`
              : `${msg.senderLabel}: "${msg.body.slice(0, 180)}"`,
            nowIso: now,
          })
        : undefined;

    return {
      center,
      session: updatedSession,
      thread: nextThread,
      slot: updatedSlot,
      isCurator,
      notification,
    };
  };

  const db = shouldUseFirestore();
  let result: ReturnType<typeof applyPost>;

  if (!db) {
    result = await runSerializedLocal((state) => {
      const key = `${centerId}__${sessionId}__${slotId}`;
      const res = applyPost({
        center: state.centers[centerId],
        session: state.sessions[centerId]?.[sessionId],
        member: state.members[centerId]?.[actor.uid],
        thread: state.slotThreads[key],
      });
      state.sessions[centerId][sessionId] = res.session;
      state.slotThreads[key] = res.thread;
      if (res.notification) {
        state.notifications[res.notification.id] = res.notification;
      }
      return res;
    });
  } else {
    const centerRef = db.collection('centers').doc(centerId);
    const memberRef = centerRef.collection('members').doc(actor.uid);
    const sessionRef = centerRef.collection('sessions').doc(sessionId);
    const threadRef = sessionRef.collection('slotThreads').doc(slotId);

    result = await db.runTransaction(async (tx) => {
      const [centerSnap, memberSnap, sessionSnap, threadSnap] = await Promise.all([
        tx.get(centerRef),
        tx.get(memberRef),
        tx.get(sessionRef),
        tx.get(threadRef),
      ]);
      const res = applyPost({
        center: centerSnap.exists ? (centerSnap.data() as CenterDoc) : undefined,
        member: memberSnap.exists ? (memberSnap.data() as CenterMemberDoc) : undefined,
        session: sessionSnap.exists ? (sessionSnap.data() as CenterSessionDoc) : undefined,
        thread: threadSnap.exists ? (threadSnap.data() as CenterSlotThreadDoc) : undefined,
      });
      tx.set(sessionRef, res.session);
      tx.set(threadRef, res.thread);
      if (res.notification) {
        tx.set(db.collection('centerNotifications').doc(res.notification.id), res.notification);
      }
      return res;
    });
  }

  let emailSent = false;
  if (input.sendEmailPing && result.isCurator && result.slot.singerUid && db) {
    try {
      const defaultApp = getApps().find((a) => a.name === '[DEFAULT]');
      if (defaultApp) {
        const userRec = await getAuth(defaultApp).getUser(result.slot.singerUid);
        if (userRec.email) {
          const baseUrl = process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000';
          await dispatchCenterSlotCoordinationEmail({
            recipientEmail: userRec.email,
            singerLabel: result.slot.singerLabel,
            centerName: result.center.name,
            sessionTitle: result.session.title,
            bhajanTitle: result.slot.bhajanTitle,
            teamSenderLabel: deriveChoirDisplayLabel(actor.name, 'Bhajan Team'),
            messageBody: body,
            suggestedPitchRaw,
            replyToEmail: actor.email,
            sessionUrl: buildCenterDeepLinkUrl(baseUrl, {
              centerId: result.center.id,
              sessionId: result.session.id,
            }),
          });
          emailSent = true;
        }
      }
    } catch (err) {
      logEvent('warn', {
        route: 'center-store.postSlotMessage',
        errCode: 'slot_email_ping_failed',
        message: err instanceof Error ? err.message : 'Unable to send slot coordination email ping',
      });
    }
  }

  return { thread: result.thread, session: result.session, emailSent };
}

export async function submitSlotLyricsToCatalog(
  actor: CenterActor,
  centerId: string,
  sessionId: string,
  slotId: string,
  idToken?: string | null,
): Promise<{ correction: LyricCorrection; session: CenterSessionDoc }> {
  const { center, isCurator } = await assertCenterReadAccess(actor, centerId);
  if (!isCurator) {
    throw new CenterStoreError(
      403,
      'coordinator_required',
      'Only a Devotional Coordinator or Bhajan Team Admin can submit session lyrics to the bhaJamISai catalog.',
    );
  }

  const { session } = await getCenterSession(actor, centerId, sessionId);
  const slot = session.slots.find((s) => s.slotId === slotId);
  if (!slot) throw new CenterStoreError(404, 'slot_not_found', 'Sign-up slot not found.');
  if (slot.submittedToCatalogCorrectionId) {
    throw new CenterStoreError(
      409,
      'already_submitted_to_catalog',
      'This slot’s lyrics have already been submitted to the bhaJamISai catalog moderation queue.',
    );
  }
  const proposedLines = slot.customLyrics ?? [];
  if (!proposedLines.some((l) => l.trim().length > 0)) {
    throw new CenterStoreError(
      400,
      'no_custom_lyrics',
      'Add custom or unlisted lyrics on this slot before submitting to the bhaJamISai catalog.',
    );
  }

  let originalLyrics: string[] = [];
  if (slot.bhajanId) {
    const existingDetail = await getBhajanDetail(slot.bhajanId).catch(() => null);
    if (existingDetail?.lyricsSets?.[0]?.lines) {
      originalLyrics = existingDetail.lyricsSets[0].lines;
    }
  }

  const now = utcNowIso();
  const submissionType = slot.bhajanId ? 'alternate_lyrics' : 'new_bhajan';
  const correctionId = `corr_ctr_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
  const correction: LyricCorrection = {
    id: correctionId,
    bhajanId: slot.bhajanId || `new-${slot.bhajanTitle.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 50)}`,
    bhajanTitle: slot.bhajanTitle,
    submissionType,
    script: slot.customLyricsScript || 'Roman',
    originalLyrics,
    proposedLyrics: proposedLines,
    proposedMetadata: {
      ...(slot.deity ? { deity: slot.deity } : {}),
      ...(slot.ragaName ? { ragaName: slot.ragaName } : {}),
      ...(slot.beat ? { beat: slot.beat } : {}),
      ...(slot.tempo ? { tempo: slot.tempo } : {}),
      ...(slot.hasThirdSpeed ? { notes: 'Includes 3rd speed ending from Sai Center session.' } : {}),
    },
    reasonOrSource: `Submitted from ${center.name} (${session.title})${slot.customLyricsNote ? ` — ${slot.customLyricsNote}` : ''}`,
    submitterName: deriveChoirDisplayLabel(actor.name, 'Center Coordinator'),
    submitterEmail: actor.email || 'center-coordinator@bhajami.local',
    submitterUid: actor.uid,
    status: 'pending',
    createdAt: now,
  };

  const outboxEmail = await dispatchAdminCorrectionEmail(correction);
  await saveNewCorrection(correction, outboxEmail, idToken);

  const db = shouldUseFirestore();
  let updatedSession: CenterSessionDoc;
  if (!db) {
    updatedSession = await runSerializedLocal((state) => {
      const cur = state.sessions[centerId][sessionId];
      const next: CenterSessionDoc = {
        ...cur,
        slots: cur.slots.map((s) =>
          s.slotId === slotId ? { ...s, submittedToCatalogCorrectionId: correctionId } : s,
        ),
        version: (cur.version || 1) + 1,
        updatedAt: now,
      };
      state.sessions[centerId][sessionId] = next;
      return next;
    });
  } else {
    const sessionRef = db.collection('centers').doc(centerId).collection('sessions').doc(sessionId);
    updatedSession = await db.runTransaction(async (tx) => {
      const snap = await tx.get(sessionRef);
      const cur = snap.data() as CenterSessionDoc;
      const next: CenterSessionDoc = {
        ...cur,
        slots: cur.slots.map((s) =>
          s.slotId === slotId ? { ...s, submittedToCatalogCorrectionId: correctionId } : s,
        ),
        version: (cur.version || 1) + 1,
        updatedAt: now,
      };
      tx.set(sessionRef, next);
      return next;
    });
    if (
      updatedSession.shareToken &&
      updatedSession.shareAccess &&
      updatedSession.shareAccess !== 'off' &&
      updatedSession.status !== 'draft'
    ) {
      void publishLiveSessionProjectionToR2(center, updatedSession);
    }
  }

  return { correction, session: updatedSession };
}

// ============================================================================
// Shareable Center Sessions (View / Comment / Auto-Edit for Same-Center Team)
// ============================================================================

export async function getSharedCenterSession(
  shareToken: string,
  optionalActor: CenterActor | null,
): Promise<{
  center: Pick<CenterDoc, 'id' | 'name' | 'city' | 'region'>;
  session: CenterSessionDoc;
  shareAccess: CenterSessionShareAccess;
  comments: CenterSessionComment[];
  canEdit: boolean;
  canComment: boolean;
}> {
  const cleanToken = shareToken.trim();
  if (!cleanToken) {
    throw new CenterStoreError(400, 'invalid_share_token', 'Share token is required.');
  }

  const db = shouldUseFirestore();
  if (!db) {
    return runSerializedLocal((state) => {
      const lookup = state.sessionShares[cleanToken];
      const session = lookup
        ? state.sessions[lookup.centerId]?.[lookup.sessionId]
        : Object.values(state.sessions)
            .flatMap((m) => Object.values(m))
            .find((s) => s.shareToken === cleanToken);
      if (!session || !session.shareAccess || session.shareAccess === 'off') {
        throw new CenterStoreError(404, 'share_not_found', 'Shared bhajan session link is disabled or expired.');
      }
      const center = state.centers[session.centerId];
      if (!center) throw new CenterStoreError(404, 'center_not_found', 'Sai Center not found.');
      const canEdit = Boolean(optionalActor && isCuratorForCenter(center, optionalActor));
      const comments = state.sessionComments[`${center.id}__${session.id}`] ?? [];
      return {
        center: { id: center.id, name: center.name, city: center.city, region: center.region ?? null },
        session,
        shareAccess: session.shareAccess,
        comments,
        canEdit,
        canComment: Boolean(optionalActor) && (session.shareAccess === 'comment' || canEdit),
      };
    });
  }

  const lookupSnap = await db.collection('sessionShares').doc(cleanToken).get();
  if (!lookupSnap.exists) {
    throw new CenterStoreError(404, 'share_not_found', 'Shared bhajan session link is disabled or expired.');
  }
  const lookup = lookupSnap.data() as SessionShareLookupDoc;
  const centerRef = db.collection('centers').doc(lookup.centerId);
  const sessionRef = centerRef.collection('sessions').doc(lookup.sessionId);
  const [centerSnap, sessionSnap, commentsSnap] = await Promise.all([
    centerRef.get(),
    sessionRef.get(),
    sessionRef.collection('comments').orderBy('createdAt', 'asc').get(),
  ]);
  if (!centerSnap.exists || !sessionSnap.exists) {
    throw new CenterStoreError(404, 'share_not_found', 'Shared bhajan session not found.');
  }
  const center = centerSnap.data() as CenterDoc;
  const session = sessionSnap.data() as CenterSessionDoc;
  if (session.shareToken !== cleanToken || !session.shareAccess || session.shareAccess === 'off') {
    throw new CenterStoreError(404, 'share_not_found', 'Shared bhajan session link is disabled or expired.');
  }
  const canEdit = Boolean(optionalActor && isCuratorForCenter(center, optionalActor));
  const comments = commentsSnap.docs.map((d) => d.data() as CenterSessionComment);
  return {
    center: { id: center.id, name: center.name, city: center.city, region: center.region ?? null },
    session,
    shareAccess: session.shareAccess,
    comments,
    canEdit,
    canComment: Boolean(optionalActor) && (session.shareAccess === 'comment' || canEdit),
  };
}

export async function postSharedSessionComment(
  actor: CenterActor,
  shareToken: string,
  bodyRaw: string,
): Promise<{ comment: CenterSessionComment }> {
  const cleanToken = shareToken.trim();
  const body = (bodyRaw || '').trim();
  if (!cleanToken) throw new CenterStoreError(400, 'invalid_share_token', 'Share token is required.');
  if (body.length < 1 || body.length > 600) {
    throw new CenterStoreError(400, 'invalid_comment', 'Comment must be between 1 and 600 characters.');
  }
  const now = utcNowIso();
  const comment: CenterSessionComment = {
    id: `cmt_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
    authorUid: actor.uid,
    authorLabel: deriveChoirDisplayLabel(actor.name),
    body: body.slice(0, 600),
    createdAt: now,
  };

  const db = shouldUseFirestore();
  if (!db) {
    return runSerializedLocal((state) => {
      const lookup = state.sessionShares[cleanToken];
      if (!lookup) throw new CenterStoreError(404, 'share_not_found', 'Shared bhajan session not found.');
      const center = state.centers[lookup.centerId];
      const session = state.sessions[lookup.centerId]?.[lookup.sessionId];
      if (!center || !session || session.shareAccess === 'off') {
        throw new CenterStoreError(404, 'share_not_found', 'Shared bhajan session not found.');
      }
      const canEdit = isCuratorForCenter(center, actor);
      if (session.shareAccess !== 'comment' && !canEdit) {
        throw new CenterStoreError(403, 'comments_disabled', 'This shared session is view-only.');
      }
      const key = `${center.id}__${session.id}`;
      state.sessionComments[key] = [...(state.sessionComments[key] ?? []), comment].slice(-100);
      return { comment };
    });
  }

  const lookupSnap = await db.collection('sessionShares').doc(cleanToken).get();
  if (!lookupSnap.exists) {
    throw new CenterStoreError(404, 'share_not_found', 'Shared bhajan session not found.');
  }
  const lookup = lookupSnap.data() as SessionShareLookupDoc;
  const centerRef = db.collection('centers').doc(lookup.centerId);
  const sessionRef = centerRef.collection('sessions').doc(lookup.sessionId);
  const [centerSnap, sessionSnap] = await Promise.all([centerRef.get(), sessionRef.get()]);
  if (!centerSnap.exists || !sessionSnap.exists) {
    throw new CenterStoreError(404, 'share_not_found', 'Shared bhajan session not found.');
  }
  const center = centerSnap.data() as CenterDoc;
  const session = sessionSnap.data() as CenterSessionDoc;
  if (session.shareToken !== cleanToken || !session.shareAccess || session.shareAccess === 'off') {
    throw new CenterStoreError(404, 'share_not_found', 'Shared bhajan session not found.');
  }
  const canEdit = isCuratorForCenter(center, actor);
  if (session.shareAccess !== 'comment' && !canEdit) {
    throw new CenterStoreError(403, 'comments_disabled', 'This shared session is view-only.');
  }
  await sessionRef.collection('comments').doc(comment.id).set(comment);
  return { comment };
}

// ============================================================================
// Universal Shareable Playlists (General Setlists / Temporary Playlists)
// ============================================================================

export async function createSharedPlaylist(
  optionalActor: CenterActor | null,
  input: { title?: string; items?: unknown[] },
): Promise<{ playlist: SharedPlaylistDoc }> {
  const title = (input.title || 'Shared Bhajan Playlist').trim().slice(0, 150) || 'Shared Bhajan Playlist';
  const rawItems = Array.isArray(input.items) ? input.items : [];
  const items: SetlistItem[] = [];
  for (const raw of rawItems) {
    const clean = sanitizeSetlistItem(raw);
    if (!clean) continue;
    items.push(clean);
    if (items.length >= 200) break;
  }
  if (items.length === 0) {
    throw new CenterStoreError(400, 'empty_playlist', 'At least one bhajan is required to create a share link.');
  }

  const now = utcNowIso();
  const expiresMs = Date.now() + 90 * 24 * 60 * 60 * 1000;
  const expiresAtIso = new Date(expiresMs).toISOString().replace(/\.\d{3}Z$/, 'Z');
  const id = `sh_${generateSetlistId(title)}`.slice(0, 80);
  const playlist: SharedPlaylistDoc = {
    id,
    title,
    items,
    createdByLabel: optionalActor ? deriveChoirDisplayLabel(optionalActor.name) : null,
    createdAt: now,
    updatedAt: now,
  };

  const db = shouldUseFirestore();
  if (!db) {
    await runSerializedLocal((state) => {
      state.sharedPlaylists[id] = {
        ...playlist,
        expiresAt: expiresAtIso,
      } as SharedPlaylistDoc;
    });
  } else {
    await db.collection('sharedPlaylists').doc(id).set({
      ...playlist,
      createdByUid: optionalActor?.uid ?? null,
      expiresAt: Timestamp.fromMillis(expiresMs),
    });
  }
  return { playlist };
}

export async function getSharedPlaylist(
  shareId: string,
): Promise<{ playlist: SharedPlaylistDoc }> {
  const cleanId = shareId.trim();
  if (!cleanId) {
    throw new CenterStoreError(400, 'invalid_share_id', 'Shared playlist ID is required.');
  }

  const db = shouldUseFirestore();
  if (!db) {
    return runSerializedLocal((state) => {
      const playlist = state.sharedPlaylists[cleanId];
      if (!playlist) {
        throw new CenterStoreError(404, 'shared_playlist_not_found', 'Shared playlist not found.');
      }
      return { playlist };
    });
  }

  const snap = await db.collection('sharedPlaylists').doc(cleanId).get();
  if (!snap.exists) {
    throw new CenterStoreError(404, 'shared_playlist_not_found', 'Shared playlist not found.');
  }
  return { playlist: snap.data() as SharedPlaylistDoc };
}

/** Shared HTTP error mapper for `/api/centers/*` route handlers. */
export function handleCenterRouteError(err: unknown, routeName: string): NextResponse {
  if (err instanceof CenterStoreError) {
    return NextResponse.json({ error: err.message, code: err.code }, { status: err.status });
  }
  logEvent('error', {
    route: routeName,
    errCode: 'center_route_failed',
    message: err instanceof Error ? err.message : 'Unexpected server error',
  });
  return NextResponse.json(
    { error: err instanceof Error ? err.message : 'Unexpected Sai Center server error.' },
    { status: 500 },
  );
}
