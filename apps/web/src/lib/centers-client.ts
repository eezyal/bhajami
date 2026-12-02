'use client';

import type {
  CenterDoc,
  CenterJoinMode,
  CenterMemberDoc,
  CenterMemberRole,
  CenterSessionDoc,
  CenterSessionSlot,
  CenterSessionStatus,
  CenterSlotStatus,
} from '@bhajami/shared';
import { getCurrentFirebaseIdToken } from './firebase-client';

export interface CenterSummary extends CenterDoc {
  myMembership: CenterMemberDoc | null;
}

async function centerApiFetch<T>(
  path: string,
  options: {
    method?: 'GET' | 'POST' | 'PATCH';
    body?: unknown;
    cloudMode?: boolean;
  } = {},
): Promise<T> {
  const token = await getCurrentFirebaseIdToken();
  const headers: Record<string, string> = {};
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  const res = await fetch(path, {
    method: options.method ?? 'GET',
    headers,
    cache: 'no-store',
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  });

  const payload = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) {
    throw new Error(payload.error || `Request failed (${res.status})`);
  }
  return payload as T;
}

export async function fetchCentersList(): Promise<{ centers: CenterSummary[] }> {
  return centerApiFetch('/api/centers');
}

export async function createCenterApi(input: {
  name: string;
  city: string;
  region?: string;
  country?: string;
  joinMode: CenterJoinMode;
  creatorDisplayLabel?: string;
}): Promise<{ center: CenterDoc; myMembership: CenterMemberDoc; initialInviteCode: string }> {
  return centerApiFetch('/api/centers', { method: 'POST', body: input });
}

export async function joinOrLeaveCenterApi(
  centerId: string,
  input: {
    action: 'join' | 'leave';
    inviteCode?: string;
    displayLabel?: string;
    preferredVoice?: 'gents' | 'ladies';
  },
): Promise<{ center: CenterDoc; membership: CenterMemberDoc }> {
  return centerApiFetch(`/api/centers/${encodeURIComponent(centerId)}/join`, {
    method: 'POST',
    body: input,
  });
}

export async function fetchCenterMembersApi(
  centerId: string,
): Promise<{ center: CenterDoc; members: CenterMemberDoc[] }> {
  return centerApiFetch(`/api/centers/${encodeURIComponent(centerId)}/members`);
}

export async function mutateCenterMemberApi(
  centerId: string,
  input:
    | { action: 'approve'; targetUid: string }
    | { action: 'reject'; targetUid: string }
    | { action: 'remove'; targetUid: string }
    | { action: 'set_role'; targetUid: string; role: CenterMemberRole }
    | { action: 'set_lead_singer'; targetUid: string; isLeadSinger: boolean }
    | { action: 'rotate_invite_code' },
): Promise<{ center: CenterDoc; member?: CenterMemberDoc; inviteCode?: string }> {
  return centerApiFetch(`/api/centers/${encodeURIComponent(centerId)}/members`, {
    method: 'POST',
    body: input,
  });
}

export async function fetchCenterSessionsApi(
  centerId: string,
): Promise<{ center: CenterDoc; sessions: CenterSessionDoc[] }> {
  return centerApiFetch(`/api/centers/${encodeURIComponent(centerId)}/sessions`);
}

export async function createCenterSessionApi(
  centerId: string,
  input: {
    title: string;
    sessionDate: string;
    maxSlots?: number;
    maxSlotsPerSinger?: number;
    preventDuplicateBhajan?: boolean;
    publicGoogleFormUrl?: string | null;
    status?: CenterSessionStatus;
  },
): Promise<{ session: CenterSessionDoc }> {
  return centerApiFetch(`/api/centers/${encodeURIComponent(centerId)}/sessions`, {
    method: 'POST',
    body: input,
  });
}

export async function fetchCenterSessionDetailApi(
  centerId: string,
  sessionId: string,
): Promise<{ center: CenterDoc; session: CenterSessionDoc }> {
  return centerApiFetch(
    `/api/centers/${encodeURIComponent(centerId)}/sessions/${encodeURIComponent(sessionId)}`,
  );
}

export async function patchCenterSessionApi(
  centerId: string,
  sessionId: string,
  input:
    | {
        action: 'decide_slot';
        slotId: string;
        nextStatus: CenterSlotStatus;
        autoDemoteCompeting?: boolean;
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
      },
): Promise<{ session: CenterSessionDoc }> {
  return centerApiFetch(
    `/api/centers/${encodeURIComponent(centerId)}/sessions/${encodeURIComponent(sessionId)}`,
    { method: 'PATCH', body: input },
  );
}

export async function signupCenterSessionApi(
  centerId: string,
  sessionId: string,
  input:
    | {
        action: 'claim';
        bhajanId: string;
        bhajanTitle: string;
        deity?: string;
        voice: 'gents' | 'ladies';
        pitchRaw?: string;
        notes?: string;
      }
    | { action: 'withdraw'; slotId: string },
): Promise<{ session: CenterSessionDoc; slot?: CenterSessionSlot }> {
  return centerApiFetch(
    `/api/centers/${encodeURIComponent(centerId)}/sessions/${encodeURIComponent(sessionId)}/signup`,
    { method: 'POST', body: input },
  );
}
