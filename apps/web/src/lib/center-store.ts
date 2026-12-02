import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { NextResponse } from 'next/server';
import { FieldValue, type Firestore } from 'firebase-admin/firestore';
import {
  applyCoordinatorSlotDecision,
  clampMaxSlotsPerSinger,
  clampSessionMaxSlots,
  DEFAULT_MAX_SLOTS_PER_SINGER,
  DEFAULT_PREVENT_DUPLICATE_BHAJAN,
  DEFAULT_SESSION_MAX_SLOTS,
  deriveChoirDisplayLabel,
  generateCenterId,
  generateInviteCode,
  generateSessionId,
  generateSlotId,
  normalizeInviteCode,
  reorderFinalizedOrder,
  utcNowIso,
  validateSlotClaim,
  type CenterDoc,
  type CenterJoinMode,
  type CenterMemberDoc,
  type CenterMemberRole,
  type CenterSessionDoc,
  type CenterSessionSlot,
  type CenterSessionStatus,
  type CenterSlotStatus,
} from '@bhajami/shared';
import type { CenterActor } from './center-auth';
import { getAdminFirestore, hasAdminFirestoreCredentials } from './firebase-admin';
import { hasCloudConfig } from './firestore-rest';
import { logEvent } from './logger';

interface CenterPrivateAuthDoc {
  inviteCodeHash: string;
  inviteCodeSalt: string;
  rotatedAt: string;
  rotatedByUid: string;
}

interface LocalCenterStoreState {
  centers: Record<string, CenterDoc>;
  privateAuth: Record<string, CenterPrivateAuthDoc>;
  members: Record<string, Record<string, CenterMemberDoc>>;
  sessions: Record<string, Record<string, CenterSessionDoc>>;
  userCenters: Record<string, { homeCenterId: string | null; centerIds: string[] }>;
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

  const snap = await db.collection('centers').get();
  const visibleCenters = snap.docs
    .map((d) => d.data() as CenterDoc)
    .filter((c) => actor.isAdmin || c.isActive)
    .sort((a, b) => a.name.localeCompare(b.name));

  if (visibleCenters.length === 0) return { centers: [] };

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
    const res = applyLogic({
      center: centerSnap.exists ? (centerSnap.data() as CenterDoc) : undefined,
      existingMember: memberSnap.exists ? (memberSnap.data() as CenterMemberDoc) : undefined,
      authDoc: authSnap.exists ? (authSnap.data() as CenterPrivateAuthDoc) : undefined,
    });
    tx.set(centerRef, res.center);
    tx.set(memberRef, res.membership);
    return res;
  });

  if (result.userCacheOp) {
    await syncFirestoreUserCenterCache(db, actor.uid, centerId, result.userCacheOp);
  }
  return { center: result.center, membership: result.membership };
}

async function assertCenterReadAccess(
  actor: CenterActor,
  centerId: string,
): Promise<{ center: CenterDoc; isCoordinator: boolean }> {
  const db = shouldUseFirestore();
  if (!db) {
    return runSerializedLocal((state) => {
      const center = state.centers[centerId];
      if (!center) throw new CenterStoreError(404, 'center_not_found', 'Sai Center not found.');
      const member = state.members[centerId]?.[actor.uid];
      const isCoord = isCoordinatorForCenter(center, actor);
      if (!isCoord && member?.status !== 'active') {
        throw new CenterStoreError(
          403,
          'membership_required',
          'Active Sai Center membership is required.',
        );
      }
      return { center, isCoordinator: isCoord };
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
  if (!isCoord && member?.status !== 'active') {
    throw new CenterStoreError(
      403,
      'membership_required',
      'Active Sai Center membership is required.',
    );
  }
  return { center, isCoordinator: isCoord };
}

export async function listCenterMembers(
  actor: CenterActor,
  centerId: string,
): Promise<{ center: CenterDoc; members: CenterMemberDoc[] }> {
  const { center, isCoordinator } = await assertCenterReadAccess(actor, centerId);
  const db = shouldUseFirestore();

  const filterAndSort = (allMembers: CenterMemberDoc[]) =>
    allMembers
      .filter((m) => {
        if (m.status === 'removed') return false;
        if (m.status === 'pending' && !isCoordinator) return false;
        return true;
      })
      .sort((a, b) => {
        if (a.role !== b.role) return a.role === 'coordinator' ? -1 : 1;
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
  ): {
    center: CenterDoc;
    member: CenterMemberDoc;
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
      const nextCoordinators = center.coordinatorUids.filter((u) => u !== targetUid);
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
        memberCount: Math.max(0, center.memberCount - (wasActive ? 1 : 0)),
        updatedAt: now,
      };
      return { center: updatedCenter, member: updatedMember, userCacheOp: 'remove' };
    }

    if (input.action === 'set_role') {
      if (member.status !== 'active') {
        throw new CenterStoreError(400, 'member_not_active', 'Approve membership before changing role.');
      }
      const nextRole: CenterMemberRole = input.role === 'coordinator' ? 'coordinator' : 'member';
      let nextCoordinators = [...center.coordinatorUids];
      if (nextRole === 'coordinator') {
        if (!nextCoordinators.includes(targetUid)) nextCoordinators.push(targetUid);
      } else {
        nextCoordinators = nextCoordinators.filter((u) => u !== targetUid);
        if (nextCoordinators.length === 0 && !actor.isAdmin) {
          throw new CenterStoreError(
            409,
            'last_coordinator',
            'At least one coordinator must remain assigned to this Sai Center.',
          );
        }
      }
      return {
        center: { ...center, coordinatorUids: nextCoordinators, updatedAt: now },
        member: { ...member, role: nextRole, updatedAt: now },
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
      );
      state.centers[centerId] = res.center;
      state.members[centerId][targetUid] = res.member;
      if (res.userCacheOp) {
        updateLocalUserCenterCache(state, targetUid, centerId, res.userCacheOp);
      }
      return { center: res.center, member: res.member };
    });
  }

  const centerRef = db.collection('centers').doc(centerId);
  const memberRef = centerRef.collection('members').doc(targetUid);
  const result = await db.runTransaction(async (tx) => {
    const [centerSnap, memberSnap] = await Promise.all([tx.get(centerRef), tx.get(memberRef)]);
    const res = applyMemberMutation(
      centerSnap.exists ? (centerSnap.data() as CenterDoc) : undefined,
      memberSnap.exists ? (memberSnap.data() as CenterMemberDoc) : undefined,
    );
    tx.set(centerRef, res.center);
    tx.set(memberRef, res.member);
    return res;
  });

  if (result.userCacheOp) {
    await syncFirestoreUserCenterCache(db, targetUid, centerId, result.userCacheOp);
  }
  return { center: result.center, member: result.member };
}

export async function listCenterSessions(
  actor: CenterActor,
  centerId: string,
): Promise<{ center: CenterDoc; sessions: CenterSessionDoc[] }> {
  const { center, isCoordinator } = await assertCenterReadAccess(actor, centerId);
  const db = shouldUseFirestore();

  const sortAndFilter = (all: CenterSessionDoc[]) =>
    all
      .filter((s) => isCoordinator || s.status !== 'draft')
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
  const { center, isCoordinator } = await assertCenterReadAccess(actor, centerId);
  const db = shouldUseFirestore();

  if (!db) {
    return runSerializedLocal((state) => {
      const session = state.sessions[centerId]?.[sessionId];
      if (!session || (!isCoordinator && session.status === 'draft')) {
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
  if (!isCoordinator && session.status === 'draft') {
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
    maxSlots?: number;
    maxSlotsPerSinger?: number;
    preventDuplicateBhajan?: boolean;
    publicGoogleFormUrl?: string | null;
    status?: CenterSessionStatus;
  },
): Promise<{ session: CenterSessionDoc }> {
  const { center, isCoordinator } = await assertCenterReadAccess(actor, centerId);
  if (!isCoordinator) {
    throw new CenterStoreError(
      403,
      'coordinator_required',
      'Only a Center Coordinator or Studio Admin can create sessions.',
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
    input.status && ['draft', 'open', 'locked', 'completed'].includes(input.status)
      ? input.status
      : 'open';

  const session: CenterSessionDoc = {
    id: sessionId,
    centerId: center.id,
    title,
    sessionDate: sessionDate.slice(0, 32),
    status,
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
      return { session };
    });
  }

  await db
    .collection('centers')
    .doc(centerId)
    .collection('sessions')
    .doc(sessionId)
    .set(session);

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
      singerLabel: string;
      voice: 'gents' | 'ladies';
      pitchRaw?: string;
      notes?: string;
      slotStatus?: CenterSlotStatus;
    }
  | {
      action?: 'update_settings';
      title?: string;
      sessionDate?: string;
      status?: CenterSessionStatus;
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
  ): CenterSessionDoc => {
    if (!center) throw new CenterStoreError(404, 'center_not_found', 'Sai Center not found.');
    if (!isCoordinatorForCenter(center, actor)) {
      throw new CenterStoreError(
        403,
        'coordinator_required',
        'Only a Center Coordinator or Studio Admin can update session settings or select leads.',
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
      return res.session;
    }

    if (input.action === 'add_manual_slot') {
      const cleanTitle = (input.bhajanTitle || '').trim();
      if (!cleanTitle) {
        throw new CenterStoreError(400, 'invalid_bhajan', 'Bhajan title is required.');
      }
      const nextStatus: CenterSlotStatus = input.slotStatus ?? 'selected';
      const newSlot: CenterSessionSlot = {
        slotId: generateSlotId(),
        bhajanId: input.bhajanId?.trim() || null,
        bhajanTitle: cleanTitle.slice(0, 150),
        deity: input.deity?.trim().slice(0, 80),
        singerUid: null,
        singerLabel: deriveChoirDisplayLabel(input.singerLabel, 'Guest Singer'),
        voice: input.voice === 'ladies' ? 'ladies' : 'gents',
        pitchRaw: input.pitchRaw?.trim().slice(0, 40) || undefined,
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
        ...session,
        slots: nextSlots,
        finalizedOrder: reorderFinalizedOrder({ slots: nextSlots, finalizedOrder: nextOrder }, nextOrder),
        version: (session.version || 1) + 1,
        updatedAt: now,
      };
    }

    const updated: CenterSessionDoc = {
      ...session,
      ...(typeof input.title === 'string' && input.title.trim()
        ? { title: input.title.trim().slice(0, 140) }
        : {}),
      ...(typeof input.sessionDate === 'string' && input.sessionDate.trim()
        ? { sessionDate: input.sessionDate.trim().slice(0, 32) }
        : {}),
      ...(input.status && ['draft', 'open', 'locked', 'completed'].includes(input.status)
        ? { status: input.status }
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
    return updated;
  };

  const db = shouldUseFirestore();
  if (!db) {
    return runSerializedLocal((state) => {
      const updated = applyPatch(
        state.centers[centerId],
        state.sessions[centerId]?.[sessionId],
      );
      state.sessions[centerId][sessionId] = updated;
      return { session: updated };
    });
  }

  const centerRef = db.collection('centers').doc(centerId);
  const sessionRef = centerRef.collection('sessions').doc(sessionId);

  const session = await db.runTransaction(async (tx) => {
    const [centerSnap, sessionSnap] = await Promise.all([
      tx.get(centerRef),
      tx.get(sessionRef),
    ]);
    const updated = applyPatch(
      centerSnap.exists ? (centerSnap.data() as CenterDoc) : undefined,
      sessionSnap.exists ? (sessionSnap.data() as CenterSessionDoc) : undefined,
    );
    tx.set(sessionRef, updated);
    return updated;
  });

  return { session };
}

export type SessionSignupPayload =
  | {
      action: 'claim';
      bhajanId: string;
      bhajanTitle: string;
      deity?: string;
      voice?: 'gents' | 'ladies';
      pitchRaw?: string;
      notes?: string;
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
    const isCoord = isCoordinatorForCenter(center, actor);
    if (!isCoord && member?.status !== 'active') {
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
      if (target.singerUid !== actor.uid && !isCoord) {
        throw new CenterStoreError(403, 'not_slot_owner', 'You can only withdraw your own sign-up.');
      }
      if (session.status !== 'open' && !isCoord) {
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

    const bhajanId = (input.bhajanId || '').trim();
    const bhajanTitle = (input.bhajanTitle || '').trim();
    if (!bhajanId || !bhajanTitle) {
      throw new CenterStoreError(400, 'invalid_bhajan', 'Select a bhajan from the catalog to claim a slot.');
    }

    const validation = validateSlotClaim({
      session,
      singerUid: actor.uid,
      bhajanId,
    });
    if (!validation.ok) {
      throw new CenterStoreError(validation.status, validation.code, validation.error);
    }

    const slot: CenterSessionSlot = {
      slotId: generateSlotId(),
      bhajanId: bhajanId.slice(0, 140),
      bhajanTitle: bhajanTitle.slice(0, 150),
      ...(input.deity?.trim() ? { deity: input.deity.trim().slice(0, 80) } : {}),
      singerUid: actor.uid,
      singerLabel: member?.displayLabel || deriveChoirDisplayLabel(actor.name),
      voice: input.voice === 'ladies' ? 'ladies' : 'gents',
      ...(input.pitchRaw?.trim() ? { pitchRaw: input.pitchRaw.trim().slice(0, 40) } : {}),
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

  return db.runTransaction(async (tx) => {
    const [centerSnap, memberSnap, sessionSnap] = await Promise.all([
      tx.get(centerRef),
      tx.get(memberRef),
      tx.get(sessionRef),
    ]);
    const res = applySignup({
      center: centerSnap.exists ? (centerSnap.data() as CenterDoc) : undefined,
      member: memberSnap.exists ? (memberSnap.data() as CenterMemberDoc) : undefined,
      session: sessionSnap.exists ? (sessionSnap.data() as CenterSessionDoc) : undefined,
    });
    tx.set(sessionRef, res.session);
    return res;
  });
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
