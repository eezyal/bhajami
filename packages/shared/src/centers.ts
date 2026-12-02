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
export type CenterMemberRole = 'member' | 'coordinator';
export type CenterMemberStatus = 'active' | 'pending' | 'removed';
export type CenterSlotStatus = 'proposed' | 'selected' | 'alternate' | 'withdrawn';
export type CenterSlotSource = 'in_app' | 'google_form' | 'coordinator_manual';
export type CenterSessionStatus = 'draft' | 'open' | 'locked' | 'completed';

export interface CenterDoc {
  id: string;
  name: string;
  city: string;
  region?: string | null;
  country?: string | null;
  joinMode: CenterJoinMode;
  isActive: boolean;
  coordinatorUids: string[];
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
  joinedAt: string;
  updatedAt: string;
}

export interface CenterSessionSlot {
  slotId: string;
  bhajanId: string | null;
  bhajanTitle: string;
  rawBhajanTitle?: string;
  deity?: string;
  singerUid: string | null;
  singerLabel: string;
  voice: 'gents' | 'ladies';
  pitchRaw?: string;
  notes?: string;
  slotStatus: CenterSlotStatus;
  source: CenterSlotSource;
  externalSubmissionKey?: string;
  claimedAt: string;
  decidedAt?: string;
  decidedByUid?: string;
}

export interface CenterSessionDoc {
  id: string;
  centerId: string;
  title: string;
  sessionDate: string;
  status: CenterSessionStatus;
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

/** Validates whether a member can propose/claim a bhajan slot inside a session transaction. */
export function validateSlotClaim(params: {
  session: CenterSessionDoc;
  singerUid: string;
  bhajanId: string;
}): { ok: true } | { ok: false; status: 400 | 409; code: string; error: string } {
  const { session, singerUid, bhajanId } = params;
  const cleanSinger = singerUid.trim();
  const cleanBhajan = bhajanId.trim();

  if (!cleanSinger || !cleanBhajan) {
    return {
      ok: false,
      status: 400,
      code: 'invalid_claim_input',
      error: 'Singer identity and bhajan selection are required.',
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

  if (activeSlots.some((s) => s.singerUid === cleanSinger && s.bhajanId === cleanBhajan)) {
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
    const alreadyClaimed = activeSlots.some((s) => s.bhajanId === cleanBhajan);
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
      target.bhajanId &&
      slot.bhajanId === target.bhajanId &&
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

/**
 * Projects strictly `selected` slots ordered by `finalizedOrder` into `SetlistItem[]`
 * ready for `SlideshowOverlay` / `SlideshowModal`, carrying each lead singer's label and pitch.
 */
export function projectSelectedSessionSlotsToSlideshowItems(
  session: Pick<CenterSessionDoc, 'slots' | 'finalizedOrder'>,
): SetlistItem[] {
  const selectedById = new Map<string, CenterSessionSlot>();
  for (const slot of session.slots) {
    if (slot.slotStatus === 'selected' && slot.bhajanId) {
      selectedById.set(slot.slotId, slot);
    }
  }

  const orderedIds = reorderFinalizedOrder(session);
  const items: SetlistItem[] = [];

  for (const slotId of orderedIds) {
    const slot = selectedById.get(slotId);
    if (!slot || !slot.bhajanId) continue;
    items.push({
      bhajanId: slot.bhajanId,
      titleFallback: slot.bhajanTitle,
      voice: slot.voice,
      customPitch: slot.pitchRaw,
      singerLabel: slot.singerLabel,
      notes: slot.notes,
    });
  }

  return items;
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
