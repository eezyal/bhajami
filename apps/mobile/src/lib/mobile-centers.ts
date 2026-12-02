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
import { getMobileFirebaseIdToken } from './mobile-firebase';

export interface MobileCenterSummary extends CenterDoc {
  myMembership: CenterMemberDoc | null;
}

async function mobileCenterFetch<T>(
  apiBaseUrl: string,
  path: string,
  options: { method?: 'GET' | 'POST' | 'PATCH'; body?: unknown } = {},
): Promise<T> {
  const token = await getMobileFirebaseIdToken();
  const base = apiBaseUrl.replace(/\/+$/, '');
  const headers: Record<string, string> = {};
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  const res = await fetch(`${base}${path}`, {
    method: options.method ?? 'GET',
    headers,
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  });

  const payload = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) {
    throw new Error(payload.error || `Request failed (${res.status})`);
  }
  return payload as T;
}

export function fetchMobileCenters(
  apiBaseUrl: string,
): Promise<{ centers: MobileCenterSummary[] }> {
  return mobileCenterFetch(apiBaseUrl, '/api/centers');
}

export function createMobileCenter(
  apiBaseUrl: string,
  input: {
    name: string;
    city: string;
    region?: string;
    joinMode: CenterJoinMode;
    creatorDisplayLabel?: string;
  },
): Promise<{ center: CenterDoc; myMembership: CenterMemberDoc; initialInviteCode: string }> {
  return mobileCenterFetch(apiBaseUrl, '/api/centers', { method: 'POST', body: input });
}

export function joinOrLeaveMobileCenter(
  apiBaseUrl: string,
  centerId: string,
  input: {
    action: 'join' | 'leave';
    inviteCode?: string;
    preferredVoice?: 'gents' | 'ladies';
  },
): Promise<{ center: CenterDoc; membership: CenterMemberDoc }> {
  return mobileCenterFetch(apiBaseUrl, `/api/centers/${encodeURIComponent(centerId)}/join`, {
    method: 'POST',
    body: input,
  });
}

export function fetchMobileCenterMembers(
  apiBaseUrl: string,
  centerId: string,
): Promise<{ center: CenterDoc; members: CenterMemberDoc[] }> {
  return mobileCenterFetch(apiBaseUrl, `/api/centers/${encodeURIComponent(centerId)}/members`);
}

export function mutateMobileCenterMember(
  apiBaseUrl: string,
  centerId: string,
  input:
    | { action: 'approve'; targetUid: string }
    | { action: 'reject'; targetUid: string }
    | { action: 'remove'; targetUid: string }
    | { action: 'set_role'; targetUid: string; role: CenterMemberRole }
    | { action: 'set_lead_singer'; targetUid: string; isLeadSinger: boolean }
    | { action: 'rotate_invite_code' },
): Promise<{ center: CenterDoc; member?: CenterMemberDoc; inviteCode?: string }> {
  return mobileCenterFetch(apiBaseUrl, `/api/centers/${encodeURIComponent(centerId)}/members`, {
    method: 'POST',
    body: input,
  });
}

export function fetchMobileCenterSessions(
  apiBaseUrl: string,
  centerId: string,
): Promise<{ center: CenterDoc; sessions: CenterSessionDoc[] }> {
  return mobileCenterFetch(apiBaseUrl, `/api/centers/${encodeURIComponent(centerId)}/sessions`);
}

export function createMobileCenterSession(
  apiBaseUrl: string,
  centerId: string,
  input: {
    title: string;
    sessionDate: string;
    maxSlotsPerSinger?: number;
    preventDuplicateBhajan?: boolean;
    publicGoogleFormUrl?: string | null;
  },
): Promise<{ session: CenterSessionDoc }> {
  return mobileCenterFetch(apiBaseUrl, `/api/centers/${encodeURIComponent(centerId)}/sessions`, {
    method: 'POST',
    body: input,
  });
}

export function fetchMobileCenterSessionDetail(
  apiBaseUrl: string,
  centerId: string,
  sessionId: string,
): Promise<{ center: CenterDoc; session: CenterSessionDoc }> {
  return mobileCenterFetch(
    apiBaseUrl,
    `/api/centers/${encodeURIComponent(centerId)}/sessions/${encodeURIComponent(sessionId)}`,
  );
}

export function patchMobileCenterSession(
  apiBaseUrl: string,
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
        status?: CenterSessionStatus;
        preventDuplicateBhajan?: boolean;
        maxSlotsPerSinger?: number;
        finalizedOrder?: string[];
      },
): Promise<{ session: CenterSessionDoc }> {
  return mobileCenterFetch(
    apiBaseUrl,
    `/api/centers/${encodeURIComponent(centerId)}/sessions/${encodeURIComponent(sessionId)}`,
    { method: 'PATCH', body: input },
  );
}

export function signupMobileCenterSession(
  apiBaseUrl: string,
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
  return mobileCenterFetch(
    apiBaseUrl,
    `/api/centers/${encodeURIComponent(centerId)}/sessions/${encodeURIComponent(sessionId)}/signup`,
    { method: 'POST', body: input },
  );
}
