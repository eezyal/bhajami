import { formatDualPitchLabel } from './pitch';
import { normalizeCanonicalTempo } from './search';
import type { SetlistItem } from './setlists';

export const DEFAULT_PREVENT_DUPLICATE_BHAJAN = false;
export const DEFAULT_MAX_SLOTS_PER_SINGER = 2;
export const MIN_MAX_SLOTS_PER_SINGER = 1;
export const MAX_MAX_SLOTS_PER_SINGER = 10;
export const DEFAULT_SESSION_MAX_SLOTS = 24;
export const MAX_SESSION_SLOTS = 120;
export const MAX_CENTER_DISPLAY_LABEL_LEN = 40;
export const INVITE_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export type CenterJoinMode = 'invite_code' | 'coordinator_approval';
export type CenterMemberRole = 'member' | 'bhajan_team' | 'coordinator';
export type CenterMemberStatus = 'active' | 'pending' | 'removed';
export type CenterSlotStatus = 'proposed' | 'selected' | 'alternate' | 'withdrawn';
export type CenterSlotSource = 'in_app' | 'google_form' | 'coordinator_manual';
export type CenterSessionStatus = 'draft' | 'open' | 'locked' | 'in_progress' | 'completed';
export type CenterSessionType = 'regular' | 'short_set' | 'festival';
export type CenterRequestedMix = 'one_slow_one_fast' | 'any';
export type CenterSessionShareAccess = 'off' | 'view' | 'comment';
export type CenterSlotCoordinationStatus =
  | 'needs_review'
  | 'needs_key'
  | 'change_requested'
  | 'confirmed';
export type CenterSpeedSlotKind = 'slow_medium' | 'fast' | 'any';
export type CenterRegistrationStatus = 'pending' | 'approved' | 'rejected';
export type CenterTeamInviteStatus = 'pending' | 'accepted' | 'declined' | 'revoked';
export type CenterNotificationKind =
  | 'bhajan_team_removed'
  | 'bhajan_team_invited'
  | 'coordinator_handover'
  | 'center_approved'
  | 'center_rejected'
  | 'slot_message';

export interface CenterDoc {
  id: string;
  name: string;
  address?: string | null;
  city: string;
  region?: string | null;
  country?: string | null;
  joinMode: CenterJoinMode;
  isActive: boolean;
  coordinatorUids: string[];
  bhajanTeamUids?: string[];
  memberCount: number;
  createdByUid: string;
  createdAt: string;
  updatedAt: string;
}

export interface CenterMemberDoc {
  uid: string;
  centerId: string;
  role: CenterMemberRole;
  status: CenterMemberStatus;
  displayLabel: string;
  isLeadSinger: boolean;
  emailOutreachOptIn: boolean;
  preferredVoice?: 'gents' | 'ladies';
  defaultPitchRaw?: string | null;
  joinedAt: string;
  updatedAt: string;
}

export interface CenterRegistrationRequestDoc {
  id: string;
  requesterUid: string;
  requesterName: string;
  requesterEmail?: string | null;
  centerName: string;
  address: string;
  city: string;
  region?: string | null;
  country?: string | null;
  phoneNumber: string;
  notes?: string | null;
  joinMode: CenterJoinMode;
  status: CenterRegistrationStatus;
  reviewedByUid?: string | null;
  reviewNote?: string | null;
  createdCenterId?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CenterTeamInvitePublicView {
  id: string;
  centerId: string;
  centerName: string;
  invitedByLabel: string;
  targetEmailMasked?: string | null;
  status: CenterTeamInviteStatus;
  createdAt: string;
  expiresAt?: string | null;
}

export interface CenterNotificationDoc {
  id: string;
  recipientUid: string;
  centerId?: string | null;
  centerName?: string | null;
  sessionId?: string | null;
  slotId?: string | null;
  kind: CenterNotificationKind;
  title: string;
  message: string;
  readAt: string | null;
  createdAt: string;
}

export interface CenterSessionSlot {
  slotId: string;
  bhajanId: string | null;
  bhajanTitle: string;
  rawBhajanTitle?: string;
  deity?: string;
  ragaName?: string;
  beat?: string;
  tempo?: string;
  speedSlotKind?: CenterSpeedSlotKind;
  singerUid: string | null;
  singerLabel: string;
  voice: 'gents' | 'ladies';
  pitchRaw?: string;
  pitchUnsure?: boolean;
  hasThirdSpeed?: boolean;
  customLyrics?: string[];
  customLyricsScript?: string;
  customLyricsNote?: string;
  submittedToCatalogCorrectionId?: string | null;
  coordinationStatus?: CenterSlotCoordinationStatus;
  proposedKeyByTeam?: string | null;
  threadCount?: number;
  lastThreadAt?: string | null;
  lastThreadByRole?: 'singer' | 'team' | null;
  notes?: string;
  slotStatus: CenterSlotStatus;
  source: CenterSlotSource;
  externalSubmissionKey?: string;
  claimedAt: string;
  decidedAt?: string;
  decidedByUid?: string;
}

export interface CenterSlotMessage {
  id: string;
  senderUid: string;
  senderLabel: string;
  senderRole: 'singer' | 'team';
  body: string;
  suggestedPitchRaw?: string | null;
  suggestedBhajanTitle?: string | null;
  createdAt: string;
}

export interface CenterSlotThreadDoc {
  slotId: string;
  sessionId: string;
  centerId: string;
  singerUid: string | null;
  messages: CenterSlotMessage[];
  updatedAt: string;
}

export interface CenterSessionComment {
  id: string;
  authorUid: string;
  authorLabel: string;
  body: string;
  createdAt: string;
}

export interface CenterSessionDoc {
  id: string;
  centerId: string;
  title: string;
  sessionDate: string;
  status: CenterSessionStatus;
  sessionType?: CenterSessionType;
  targetCount?: number;
  requestedMix?: CenterRequestedMix;
  occasion?: string | null;
  deityFocus?: string | null;
  guidelines?: string | null;
  liveSlotId?: string | null;
  shareAccess?: CenterSessionShareAccess;
  shareToken?: string | null;
  maxSlots: number;
  maxSlotsPerSinger: number;
  preventDuplicateBhajan: boolean;
  allowUnmatchedSubmissions?: boolean;
  publicGoogleFormUrl?: string | null;
  slots: CenterSessionSlot[];
  finalizedOrder: string[];
  version: number;
  createdByUid: string;
  createdAt: string;
  updatedAt: string;
}

export interface SessionFlowAnalysis {
  startsWithGanesh: boolean;
  tempoArcOk: boolean;
  missingKeyCount: number;
  unconfirmedCount: number;
  voiceStreakWarnings: string[];
  repeatSingerWarnings: string[];
  deityStreakWarnings: string[];
  warnings: string[];
  checks: string[];
}

export interface CandidatePoolGroup {
  key: string;
  bhajanId: string | null;
  bhajanTitle: string;
  deity?: string;
  candidates: CenterSessionSlot[];
  hasMultipleCandidates: boolean;
  selectedSlotId: string | null;
}

export interface SessionBalanceSummary {
  totalSlots: number;
  selectedCount: number;
  proposedCount: number;
  alternateCount: number;
  withdrawnCount: number;
  uniqueSelectedSingers: number;
  gentsSelected: number;
  ladiesSelected: number;
  deityCounts: Record<string, number>;
  multiCandidateBhajanCount: number;
}

export function utcNowIso(): string {
  return new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
}

function capitalizeWord(word: string): string {
  if (!word) return '';
  return word.charAt(0).toUpperCase() + word.slice(1);
}

/**
 * Formats a member's public choir label (`"Priya R."`, `"Srinivasa"`), stripping any
 * email domain if an email address is supplied so zero PII ever appears in rosters/sessions.
 */
export function deriveChoirDisplayLabel(
  displayName?: string | null,
  fallbackName?: string | null,
): string {
  const chooseRaw = (val?: string | null): string => {
    const trimmed = (val || '').trim();
    if (!trimmed) return '';
    if (trimmed.includes('@')) {
      const localPart = trimmed.split('@')[0] || '';
      return localPart.replace(/[._-]+/g, ' ').trim();
    }
    return trimmed;
  };

  const raw = chooseRaw(displayName) || chooseRaw(fallbackName);
  if (!raw) return 'Sai Devotee';

  const cleanedTokens = raw
    .replace(/@.*/g, '')
    .split(/\s+/)
    .map((part) => part.replace(/[^a-zA-Z0-9\p{L}'-]/gu, ''))
    .filter(Boolean);

  if (cleanedTokens.length === 0) return 'Sai Devotee';

  let label: string;
  if (cleanedTokens.length === 1) {
    label = capitalizeWord(cleanedTokens[0]);
  } else {
    const first = capitalizeWord(cleanedTokens[0]);
    const lastInitial = cleanedTokens[cleanedTokens.length - 1].charAt(0).toUpperCase();
    label = lastInitial ? `${first} ${lastInitial}.` : first;
  }

  return label.slice(0, MAX_CENTER_DISPLAY_LABEL_LEN).trim() || 'Sai Devotee';
}

function slugifyIdPart(input: string, maxLen = 40): string {
  return input
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, maxLen);
}

/** Generates a compact, URL- and Firestore-doc-ID-safe Center ID. */
export function generateCenterId(name: string): string {
  const slug = slugifyIdPart(name, 36) || 'sai-center';
  const suffix = Math.random().toString(36).slice(2, 7);
  return `${slug}-${suffix}`.slice(0, 80);
}

/** Generates a compact session ID incorporating date and title. */
export function generateSessionId(sessionDate: string, title: string): string {
  const datePart = slugifyIdPart(sessionDate, 12) || utcNowIso().slice(0, 10);
  const titlePart = slugifyIdPart(title, 28) || 'bhajan-session';
  const suffix = Math.random().toString(36).slice(2, 6);
  return `${datePart}-${titlePart}-${suffix}`.slice(0, 80);
}

/** Generates a unique slot ID within a session document. */
export function generateSlotId(): string {
  const ts = Date.now().toString(36).slice(-5);
  const rand = Math.random().toString(36).slice(2, 7);
  return `slot_${ts}${rand}`;
}

/** Normalizes an invite code (uppercase alphanumeric only, stripping spaces/hyphens). */
export function normalizeInviteCode(raw: string): string {
  return raw
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

/** Generates an unambiguous 8-char invite code (e.g., `K4W7M9P2`). */
export function generateInviteCode(length = 8): string {
  let out = '';
  for (let i = 0; i < length; i += 1) {
    const idx = Math.floor(Math.random() * INVITE_CODE_ALPHABET.length);
    out += INVITE_CODE_ALPHABET.charAt(idx);
  }
  return out;
}

export function clampMaxSlotsPerSinger(val: unknown, fallback = DEFAULT_MAX_SLOTS_PER_SINGER): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return fallback;
  return Math.min(MAX_MAX_SLOTS_PER_SINGER, Math.max(MIN_MAX_SLOTS_PER_SINGER, Math.round(val)));
}

export function clampSessionMaxSlots(val: unknown, fallback = DEFAULT_SESSION_MAX_SLOTS): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return fallback;
  return Math.min(MAX_SESSION_SLOTS, Math.max(1, Math.round(val)));
}

/** Counts active quota slots (`proposed` + `selected`) held by a singer. */
export function countSingerQuotaSlots(session: Pick<CenterSessionDoc, 'slots'>, singerUid: string): number {
  return session.slots.filter(
    (s) =>
      s.singerUid === singerUid &&
      (s.slotStatus === 'proposed' || s.slotStatus === 'selected'),
  ).length;
}

/** Returns true when `uid` is an active Devotional Coordinator (or Studio Admin). */
export function isCenterCoordinatorRole(
  center: Pick<CenterDoc, 'coordinatorUids'> | null | undefined,
  uid: string | null | undefined,
  isAdmin = false,
): boolean {
  if (isAdmin) return true;
  if (!center || !uid) return false;
  return center.coordinatorUids.includes(uid);
}

/** Returns true when `uid` holds the Bhajan Team Admin role for `center`. */
export function isCenterBhajanTeamRole(
  center: Pick<CenterDoc, 'bhajanTeamUids'> | null | undefined,
  uid: string | null | undefined,
): boolean {
  if (!center || !uid) return false;
  return Array.isArray(center.bhajanTeamUids) && center.bhajanTeamUids.includes(uid);
}

/** Returns true when `uid` can curate sessions, run live projection, or coordinate slots. */
export function isCenterCuratorRole(
  center: Pick<CenterDoc, 'coordinatorUids' | 'bhajanTeamUids'> | null | undefined,
  uid: string | null | undefined,
  isAdmin = false,
): boolean {
  return isCenterCoordinatorRole(center, uid, isAdmin) || isCenterBhajanTeamRole(center, uid);
}

/** Human-readable label for a center member role. */
export function formatCenterRoleLabel(role: CenterMemberRole): string {
  if (role === 'coordinator') return 'Devotional Coordinator';
  if (role === 'bhajan_team') return 'Bhajan Team Admin';
  return 'Member';
}

function getSlotBhajanIdentityKey(slot: Pick<CenterSessionSlot, 'bhajanId' | 'bhajanTitle' | 'rawBhajanTitle'>): string {
  if (slot.bhajanId && slot.bhajanId.trim()) {
    return `id:${slot.bhajanId.trim()}`;
  }
  return `raw:${(slot.rawBhajanTitle || slot.bhajanTitle).trim().toLowerCase()}`;
}

/** Validates whether a member can propose/claim a bhajan slot inside a session transaction. */
export function validateSlotClaim(params: {
  session: CenterSessionDoc;
  singerUid: string;
  bhajanId: string | null;
  bhajanTitle?: string;
}): { ok: true } | { ok: false; status: 400 | 409; code: string; error: string } {
  const { session, singerUid, bhajanId, bhajanTitle } = params;
  const cleanSinger = singerUid.trim();
  const cleanBhajanId = typeof bhajanId === 'string' ? bhajanId.trim() : '';
  const cleanTitle = typeof bhajanTitle === 'string' ? bhajanTitle.trim() : '';
  const targetKey = cleanBhajanId
    ? `id:${cleanBhajanId}`
    : cleanTitle
      ? `raw:${cleanTitle.toLowerCase()}`
      : '';

  if (!cleanSinger || !targetKey) {
    return {
      ok: false,
      status: 400,
      code: 'invalid_claim_input',
      error: 'Singer identity and bhajan selection or title are required.',
    };
  }

  if (session.status !== 'open') {
    return {
      ok: false,
      status: 400,
      code: 'session_not_open',
      error: `Sign-ups are closed because this session is currently "${session.status}".`,
    };
  }

  const activeSlots = session.slots.filter((s) => s.slotStatus !== 'withdrawn');

  if (
    activeSlots.some(
      (s) => s.singerUid === cleanSinger && getSlotBhajanIdentityKey(s) === targetKey,
    )
  ) {
    return {
      ok: false,
      status: 409,
      code: 'duplicate_singer_bhajan',
      error: 'You already have an active proposal or selection for this bhajan in this session.',
    };
  }

  const maxPerSinger = clampMaxSlotsPerSinger(session.maxSlotsPerSinger);
  const quotaCount = countSingerQuotaSlots(session, cleanSinger);
  if (quotaCount >= maxPerSinger) {
    return {
      ok: false,
      status: 409,
      code: 'singer_quota_exceeded',
      error: `You already have ${quotaCount} active proposals/selections (limit: ${maxPerSinger} per singer). Withdraw one or ask the coordinator to adjust the limit.`,
    };
  }

  const singerTotalActive = activeSlots.filter((s) => s.singerUid === cleanSinger).length;
  if (singerTotalActive >= maxPerSinger + 2) {
    return {
      ok: false,
      status: 409,
      code: 'singer_total_cap_exceeded',
      error: 'Maximum candidate entries reached for your account in this session.',
    };
  }

  const poolActiveCount = activeSlots.filter(
    (s) => s.slotStatus === 'proposed' || s.slotStatus === 'selected',
  ).length;
  const poolCap = Math.max(clampSessionMaxSlots(session.maxSlots) * 4, MAX_SESSION_SLOTS);
  if (poolActiveCount >= poolCap) {
    return {
      ok: false,
      status: 409,
      code: 'session_pool_full',
      error: 'This session candidate pool has reached capacity.',
    };
  }

  if (session.preventDuplicateBhajan === true) {
    const alreadyClaimed = activeSlots.some((s) => getSlotBhajanIdentityKey(s) === targetKey);
    if (alreadyClaimed) {
      return {
        ok: false,
        status: 409,
        code: 'duplicate_bhajan_blocked',
        error: 'Duplicate bhajan sign-ups are currently prevented for this session, and another singer has already claimed this bhajan.',
      };
    }
  }

  return { ok: true };
}

/**
 * Groups non-withdrawn candidate slots by bhajan (`bhajanId` or normalized title) so
 * Coordinators and singers can clearly inspect multi-singer candidate pools.
 */
export function groupCandidatePoolByBhajan(
  slots: readonly CenterSessionSlot[],
): CandidatePoolGroup[] {
  const groups = new Map<string, CandidatePoolGroup>();

  for (const slot of slots) {
    if (slot.slotStatus === 'withdrawn') continue;
    const key = slot.bhajanId
      ? `id:${slot.bhajanId}`
      : `raw:${(slot.rawBhajanTitle || slot.bhajanTitle).trim().toLowerCase()}`;
    let existing = groups.get(key);
    if (!existing) {
      existing = {
        key,
        bhajanId: slot.bhajanId,
        bhajanTitle: slot.bhajanTitle,
        deity: slot.deity,
        candidates: [],
        hasMultipleCandidates: false,
        selectedSlotId: null,
      };
      groups.set(key, existing);
    }
    existing.candidates.push(slot);
    if (slot.slotStatus === 'selected' && !existing.selectedSlotId) {
      existing.selectedSlotId = slot.slotId;
    }
  }

  const priorityRank: Record<CenterSlotStatus, number> = {
    selected: 0,
    proposed: 1,
    alternate: 2,
    withdrawn: 3,
  };

  return Array.from(groups.values()).map((group) => {
    const sorted = [...group.candidates].sort((a, b) => {
      const rankDiff = priorityRank[a.slotStatus] - priorityRank[b.slotStatus];
      if (rankDiff !== 0) return rankDiff;
      return a.claimedAt.localeCompare(b.claimedAt);
    });
    const selected = sorted.find((s) => s.slotStatus === 'selected') ?? null;
    return {
      ...group,
      candidates: sorted,
      hasMultipleCandidates: sorted.length >= 2,
      selectedSlotId: selected ? selected.slotId : null,
    };
  });
}

/** Reconciles `finalizedOrder` strictly to currently `selected` slot IDs while preserving existing order. */
export function reorderFinalizedOrder(
  session: Pick<CenterSessionDoc, 'slots' | 'finalizedOrder'>,
  nextOrder?: readonly string[] | null,
): string[] {
  const selectedIds = new Set(
    session.slots.filter((s) => s.slotStatus === 'selected').map((s) => s.slotId),
  );
  const seed = Array.isArray(nextOrder) ? nextOrder : session.finalizedOrder;
  const out: string[] = [];
  const seen = new Set<string>();

  for (const id of seed) {
    if (typeof id !== 'string') continue;
    if (selectedIds.has(id) && !seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  }

  for (const id of selectedIds) {
    if (!seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  }

  return out;
}

/**
 * Applies a Coordinator slot status decision (`selected` / `proposed` / `alternate` / `withdrawn`),
 * optionally auto-demoting competing candidates on the same bhajan to `'alternate'`.
 */
export function applyCoordinatorSlotDecision(params: {
  session: CenterSessionDoc;
  slotId: string;
  nextStatus: CenterSlotStatus;
  autoDemoteCompeting?: boolean;
  decidedByUid: string;
  nowIso?: string;
}): { ok: true; session: CenterSessionDoc } | { ok: false; error: string } {
  const { session, slotId, nextStatus, decidedByUid } = params;
  const now = params.nowIso || utcNowIso();
  const autoDemote = params.autoDemoteCompeting !== false;

  const target = session.slots.find((s) => s.slotId === slotId);
  if (!target) {
    return { ok: false, error: 'Slot not found in this session.' };
  }

  const targetIdentityKey = getSlotBhajanIdentityKey(target);

  const nextSlots = session.slots.map((slot) => {
    if (slot.slotId === slotId) {
      return {
        ...slot,
        slotStatus: nextStatus,
        decidedAt: now,
        decidedByUid,
      };
    }

    if (
      nextStatus === 'selected' &&
      autoDemote &&
      getSlotBhajanIdentityKey(slot) === targetIdentityKey &&
      (slot.slotStatus === 'proposed' || slot.slotStatus === 'selected')
    ) {
      return {
        ...slot,
        slotStatus: 'alternate' as CenterSlotStatus,
        decidedAt: now,
        decidedByUid,
      };
    }

    return slot;
  });

  const baseOrder = [...session.finalizedOrder];
  if (nextStatus === 'selected' && !baseOrder.includes(slotId)) {
    baseOrder.push(slotId);
  }
  const finalizedOrder = reorderFinalizedOrder(
    { slots: nextSlots, finalizedOrder: baseOrder },
    baseOrder,
  );

  return {
    ok: true,
    session: {
      ...session,
      slots: nextSlots,
      finalizedOrder,
      version: (session.version || 1) + 1,
      updatedAt: now,
    },
  };
}

function slotToSlideshowItem(slot: CenterSessionSlot): SetlistItem {
  const bhajanId = slot.bhajanId && slot.bhajanId.trim()
    ? slot.bhajanId.trim()
    : `custom:${slot.slotId}`;
  return {
    bhajanId,
    slotId: slot.slotId,
    titleFallback: slot.bhajanTitle,
    voice: slot.voice,
    customPitch: slot.pitchRaw ? formatDualPitchLabel(slot.pitchRaw) : undefined,
    singerLabel: slot.singerLabel,
    notes: slot.notes,
    deity: slot.deity,
    ragaName: slot.ragaName,
    beat: slot.beat,
    tempo: slot.tempo,
    hasThirdSpeed: slot.hasThirdSpeed,
    ...(Array.isArray(slot.customLyrics) && slot.customLyrics.length > 0
      ? {
          customLyrics: slot.customLyrics,
          customLyricsScript: slot.customLyricsScript || 'Session Lyrics',
        }
      : {}),
  };
}

/**
 * Projects strictly `selected` slots ordered by `finalizedOrder` into `SetlistItem[]`
 * ready for `SlideshowOverlay` / `SlideshowModal`, carrying each lead singer's label,
 * dual-formatted key, and optional custom lyrics (including unlisted bhajans).
 */
export function projectSelectedSessionSlotsToSlideshowItems(
  session: Pick<CenterSessionDoc, 'slots' | 'finalizedOrder'>,
): SetlistItem[] {
  const selectedById = new Map<string, CenterSessionSlot>();
  for (const slot of session.slots) {
    if (slot.slotStatus === 'selected' && (slot.bhajanId || slot.bhajanTitle.trim())) {
      selectedById.set(slot.slotId, slot);
    }
  }

  const orderedIds = reorderFinalizedOrder(session);
  const items: SetlistItem[] = [];

  for (const slotId of orderedIds) {
    const slot = selectedById.get(slotId);
    if (!slot) continue;
    items.push(slotToSlideshowItem(slot));
  }

  return items;
}

/** Projects `alternate` standby slots so Live Hall operators can swap them in mid-session. */
export function projectAlternateSessionSlotsToSlideshowItems(
  session: Pick<CenterSessionDoc, 'slots'>,
): SetlistItem[] {
  return session.slots
    .filter((s) => s.slotStatus === 'alternate' && (s.bhajanId || s.bhajanTitle.trim()))
    .map(slotToSlideshowItem);
}

/** Summarizes selected leads, voice balance, deity distribution, and multi-candidate groups. */
export function computeSessionBalanceSummary(
  session: Pick<CenterSessionDoc, 'slots'>,
): SessionBalanceSummary {
  const selectedSingers = new Set<string>();
  const deityCounts: Record<string, number> = {};
  let selectedCount = 0;
  let proposedCount = 0;
  let alternateCount = 0;
  let withdrawnCount = 0;
  let gentsSelected = 0;
  let ladiesSelected = 0;

  for (const slot of session.slots) {
    if (slot.slotStatus === 'selected') {
      selectedCount += 1;
      selectedSingers.add(slot.singerUid || slot.singerLabel);
      if (slot.voice === 'gents') gentsSelected += 1;
      else if (slot.voice === 'ladies') ladiesSelected += 1;
      const deityKey = (slot.deity || 'Devotional').trim() || 'Devotional';
      deityCounts[deityKey] = (deityCounts[deityKey] || 0) + 1;
    } else if (slot.slotStatus === 'proposed') {
      proposedCount += 1;
    } else if (slot.slotStatus === 'alternate') {
      alternateCount += 1;
    } else if (slot.slotStatus === 'withdrawn') {
      withdrawnCount += 1;
    }
  }

  const groups = groupCandidatePoolByBhajan(session.slots);
  const multiCandidateBhajanCount = groups.filter((g) => g.hasMultipleCandidates).length;

  return {
    totalSlots: session.slots.length,
    selectedCount,
    proposedCount,
    alternateCount,
    withdrawnCount,
    uniqueSelectedSingers: selectedSingers.size,
    gentsSelected,
    ladiesSelected,
    deityCounts,
    multiCandidateBhajanCount,
  };
}

function getSlotTempoRank(slot: Pick<CenterSessionSlot, 'tempo' | 'speedSlotKind' | 'hasThirdSpeed'>): number {
  const canonical = normalizeCanonicalTempo(slot.tempo);
  if (canonical === 'Slow') return 1;
  if (canonical === 'Medium Slow') return 2;
  if (canonical === 'Medium') return 3;
  if (canonical === 'Medium Fast') return 4;
  if (canonical === 'Fast') return slot.hasThirdSpeed ? 6 : 5;
  if (canonical === 'Very Fast') return 6;
  if (slot.hasThirdSpeed) return 6;
  if (slot.speedSlotKind === 'slow_medium') return 2;
  if (slot.speedSlotKind === 'fast') return 5;
  return 3;
}

function isGaneshBhajanSlot(slot: Pick<CenterSessionSlot, 'deity' | 'bhajanTitle'>): boolean {
  const deity = (slot.deity || '').trim().toLowerCase();
  const title = (slot.bhajanTitle || '').trim().toLowerCase();
  return (
    deity.includes('ganesh') ||
    deity.includes('ganapati') ||
    deity.includes('vinayak') ||
    /\b(ganesh|ganesha|ganapati|gananatha|vinayaka|vighneshwara|gajanana|lambodara)\b/.test(title)
  );
}

/**
 * Analyzes a finalized session lineup for devotional pacing, Ganesh opener,
 * voice/singer/deity streaks, and unconfirmed keys.
 */
export function analyzeSessionFlow(
  session: Pick<CenterSessionDoc, 'slots' | 'finalizedOrder'>,
): SessionFlowAnalysis {
  const slotMap = new Map(session.slots.map((s) => [s.slotId, s]));
  const ordered = reorderFinalizedOrder(session)
    .map((id) => slotMap.get(id))
    .filter((s): s is CenterSessionSlot => Boolean(s && s.slotStatus === 'selected'));

  if (ordered.length === 0) {
    return {
      startsWithGanesh: false,
      tempoArcOk: true,
      missingKeyCount: 0,
      unconfirmedCount: 0,
      voiceStreakWarnings: [],
      repeatSingerWarnings: [],
      deityStreakWarnings: [],
      warnings: [],
      checks: [],
    };
  }

  const startsWithGanesh = isGaneshBhajanSlot(ordered[0]);
  let missingKeyCount = 0;
  let unconfirmedCount = 0;
  const voiceStreakWarnings: string[] = [];
  const repeatSingerWarnings: string[] = [];
  const deityStreakWarnings: string[] = [];

  for (let i = 0; i < ordered.length; i += 1) {
    const slot = ordered[i];
    if (slot.pitchUnsure || !slot.pitchRaw?.trim()) {
      missingKeyCount += 1;
    }
    if (slot.coordinationStatus === 'change_requested' || slot.coordinationStatus === 'needs_key') {
      unconfirmedCount += 1;
    }
    if (i > 0) {
      const prev = ordered[i - 1];
      const curSinger = slot.singerUid || slot.singerLabel;
      const prevSinger = prev.singerUid || prev.singerLabel;
      if (curSinger && curSinger === prevSinger) {
        repeatSingerWarnings.push(`#${i} & #${i + 1} share singer ${slot.singerLabel}`);
      }
      if (
        slot.deity &&
        prev.deity &&
        slot.deity.trim().toLowerCase() === prev.deity.trim().toLowerCase()
      ) {
        deityStreakWarnings.push(`#${i} & #${i + 1} repeat deity ${slot.deity}`);
      }
    }
    if (i >= 2) {
      const a = ordered[i - 2];
      const b = ordered[i - 1];
      if (a.voice === b.voice && b.voice === slot.voice) {
        voiceStreakWarnings.push(`#${i - 1}–#${i + 1} are 3 consecutive ${slot.voice} leads`);
      }
    }
  }

  // Check devotional tempo arc: opener <= Medium, overall rise, finale >= Fast when >= 3 bhajans
  let tempoArcOk = true;
  if (ordered.length >= 3) {
    const openerRank = getSlotTempoRank(ordered[0]);
    const finaleRank = getSlotTempoRank(ordered[ordered.length - 1]);
    if (openerRank > 3 || finaleRank < 4) {
      tempoArcOk = false;
    }
    // Check if an obvious fast bhajan sits before a slow one (skipping index 0)
    for (let i = 2; i < ordered.length; i += 1) {
      const prevRank = getSlotTempoRank(ordered[i - 1]);
      const curRank = getSlotTempoRank(ordered[i]);
      if (prevRank - curRank >= 3) {
        tempoArcOk = false;
        break;
      }
    }
  }

  const warnings: string[] = [];
  const checks: string[] = [];
  if (startsWithGanesh) {
    checks.push('Starts with Ganesh bhajan');
  } else {
    warnings.push('Lineup does not start with a Ganesh bhajan');
  }
  if (tempoArcOk) {
    checks.push('Devotional tempo arc looks balanced');
  } else {
    warnings.push('Tempo arc dips or lacks a fast finale');
  }
  if (missingKeyCount > 0) {
    warnings.push(`${missingKeyCount} selected bhajan${missingKeyCount === 1 ? '' : 's'} missing confirmed key`);
  } else {
    checks.push('All selected bhajans have keys');
  }
  if (unconfirmedCount > 0) {
    warnings.push(`${unconfirmedCount} slot${unconfirmedCount === 1 ? '' : 's'} still awaiting 1-on-1 confirmation`);
  }
  warnings.push(...voiceStreakWarnings, ...repeatSingerWarnings, ...deityStreakWarnings);

  return {
    startsWithGanesh,
    tempoArcOk,
    missingKeyCount,
    unconfirmedCount,
    voiceStreakWarnings,
    repeatSingerWarnings,
    deityStreakWarnings,
    warnings,
    checks,
  };
}

/**
 * Arranges selected slots into a traditional devotional arc:
 * 1) Ganesh opener (preferring Medium or Slow),
 * 2) Gentle slow/medium melody buildup toward fast/very-fast finale,
 * 3) Soft tie-breaking to alternate Gents/Ladies and avoid back-to-back singers/deities.
 */
export function suggestDevotionalOrder(
  session: Pick<CenterSessionDoc, 'slots' | 'finalizedOrder'>,
): string[] {
  const selected = session.slots.filter((s) => s.slotStatus === 'selected');
  if (selected.length <= 1) {
    return selected.map((s) => s.slotId);
  }

  const pool = [...selected];
  // 1. Pick Ganesh opener (prefer Medium/Slow Ganesh)
  let openerIdx = -1;
  let bestOpenerScore = Infinity;
  pool.forEach((slot, idx) => {
    if (!isGaneshBhajanSlot(slot)) return;
    const rank = getSlotTempoRank(slot);
    // Ideal Ganesh opener is Medium (3) or Slow (1-2)
    const penalty = rank <= 3 ? Math.abs(rank - 3) : 10 + rank;
    if (penalty < bestOpenerScore) {
      bestOpenerScore = penalty;
      openerIdx = idx;
    }
  });

  const result: CenterSessionSlot[] = [];
  if (openerIdx >= 0) {
    result.push(pool.splice(openerIdx, 1)[0]);
  }

  // Sort remaining roughly by tempo rank so slow/melody precedes fast finale
  pool.sort((a, b) => {
    const rankDiff = getSlotTempoRank(a) - getSlotTempoRank(b);
    if (rankDiff !== 0) return rankDiff;
    return a.claimedAt.localeCompare(b.claimedAt);
  });

  // Greedy forward placement choosing from lowest tempo bucket while avoiding singer/voice/deity repeats
  while (pool.length > 0) {
    const minRank = getSlotTempoRank(pool[0]);
    const prev = result[result.length - 1];
    let bestIdx = 0;
    let bestPenalty = Infinity;

    for (let i = 0; i < pool.length; i += 1) {
      const cand = pool[i];
      const rankDelta = getSlotTempoRank(cand) - minRank;
      // Only look ahead within +1 tempo step unless all remaining are higher
      if (rankDelta > 1 && bestIdx === 0 && bestPenalty < 100) break;

      let penalty = rankDelta * 4;
      if (prev) {
        const curSinger = cand.singerUid || cand.singerLabel;
        const prevSinger = prev.singerUid || prev.singerLabel;
        if (curSinger && curSinger === prevSinger) penalty += 30;
        if (cand.voice === prev.voice) penalty += 10;
        if (
          cand.deity &&
          prev.deity &&
          cand.deity.trim().toLowerCase() === prev.deity.trim().toLowerCase()
        ) {
          penalty += 8;
        }
      }
      if (penalty < bestPenalty) {
        bestPenalty = penalty;
        bestIdx = i;
      }
    }

    result.push(pool.splice(bestIdx, 1)[0]);
  }

  return result.map((s) => s.slotId);
}

/** Formats a clean printable / WhatsApp-ready lineup summary with dual Pancham/Western keys. */
export function formatSessionLineupSummary(
  centerName: string,
  session: Pick<CenterSessionDoc, 'title' | 'sessionDate' | 'occasion' | 'slots' | 'finalizedOrder'>,
): string {
  const slotMap = new Map(session.slots.map((s) => [s.slotId, s]));
  const ordered = reorderFinalizedOrder(session)
    .map((id) => slotMap.get(id))
    .filter((s): s is CenterSessionSlot => Boolean(s && s.slotStatus === 'selected'));

  const header = [
    `Om Sai Ram — ${centerName}`,
    `${session.title} (${session.sessionDate})${session.occasion ? ` · ${session.occasion}` : ''}`,
    ``,
  ];

  if (ordered.length === 0) {
    return [...header, 'No bhajans selected yet.'].join('\n');
  }

  const lines = ordered.map((slot, idx) => {
    const keyLabel = slot.pitchRaw
      ? formatDualPitchLabel(slot.pitchRaw)
      : slot.pitchUnsure
        ? 'Key TBD'
        : slot.voice === 'gents'
          ? 'Gents'
          : 'Ladies';
    const meta = [
      slot.singerLabel,
      keyLabel,
      slot.tempo || undefined,
      slot.hasThirdSpeed ? '3rd Speed' : undefined,
    ]
      .filter(Boolean)
      .join(' · ');
    return `${idx + 1}. ${slot.bhajanTitle} — ${meta}`;
  });

  return [...header, ...lines].join('\n');
}
