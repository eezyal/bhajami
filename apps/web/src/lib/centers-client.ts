'use client';

import type {
  CenterDoc,
  CenterJoinMode,
  CenterMemberDoc,
  CenterMemberRole,
  CenterNotificationDoc,
  CenterRegistrationRequestDoc,
  CenterRequestedMix,
  CenterSessionComment,
  CenterSessionDoc,
  CenterSessionShareAccess,
  CenterSessionSlot,
  CenterSessionStatus,
  CenterSessionType,
  CenterSlotCoordinationStatus,
  CenterSlotStatus,
  CenterSlotThreadDoc,
  CenterSpeedSlotKind,
  CenterTeamInvitePublicView,
  LyricCorrection,
  SetlistItem,
  SharedPlaylistDoc,
} from '@bhajami/shared';
import { getE2eLocalAuthHeaders } from './e2e-local-auth';
import { getCurrentFirebaseIdToken } from './firebase-client';

export interface CenterSummary extends CenterDoc {
  myMembership: CenterMemberDoc | null;
}

export interface SharedSessionViewPayload {
  center: Pick<CenterDoc, 'id' | 'name' | 'city' | 'region'>;
  session: CenterSessionDoc;
  shareAccess: CenterSessionShareAccess;
  comments: CenterSessionComment[];
  canEdit: boolean;
  canComment: boolean;
}

async function centerApiFetch<T>(
  path: string,
  options: {
    method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
    body?: unknown;
    cloudMode?: boolean;
  } = {},
): Promise<T> {
  const token = await getCurrentFirebaseIdToken();
  const headers: Record<string, string> = {};
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  } else {
    const e2eHeaders = getE2eLocalAuthHeaders(Boolean(options.cloudMode));
    if (e2eHeaders) {
      Object.assign(headers, e2eHeaders);
    }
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

export async function submitCenterRegistrationRequestApi(input: {
  requesterName: string;
  centerName: string;
  address: string;
  city: string;
  region?: string;
  country?: string;
  phoneNumber: string;
  notes?: string;
  joinMode?: CenterJoinMode;
}): Promise<{ request: CenterRegistrationRequestDoc }> {
  return centerApiFetch('/api/centers/requests', { method: 'POST', body: input });
}

export async function fetchCenterRegistrationRequestsApi(): Promise<{
  requests: CenterRegistrationRequestDoc[];
}> {
  return centerApiFetch('/api/centers/requests');
}

export async function reviewCenterRegistrationRequestApi(
  requestId: string,
  input: { action: 'approve' | 'reject'; reviewNote?: string },
): Promise<{
  request: CenterRegistrationRequestDoc;
  center?: CenterDoc;
  initialInviteCode?: string;
}> {
  return centerApiFetch(`/api/centers/requests/${encodeURIComponent(requestId)}`, {
    method: 'PATCH',
    body: input,
  });
}

export async function fetchCenterInboxApi(): Promise<{
  pendingTeamInvites: CenterTeamInvitePublicView[];
  notifications: CenterNotificationDoc[];
  myRegistrationRequests: CenterRegistrationRequestDoc[];
}> {
  return centerApiFetch('/api/centers/inbox');
}

export async function dismissCenterNotificationApi(
  notificationId: string,
): Promise<{ ok: true }> {
  return centerApiFetch('/api/centers/inbox', {
    method: 'POST',
    body: { action: 'dismiss', notificationId },
  });
}

export async function respondToTeamInviteApi(input: {
  inviteId?: string;
  inviteCode?: string;
  action: 'accept' | 'decline';
}): Promise<{
  invite: CenterTeamInvitePublicView;
  center?: CenterDoc;
  membership?: CenterMemberDoc;
}> {
  return centerApiFetch('/api/centers/invites/respond', { method: 'POST', body: input });
}

export async function fetchCenterTeamInvitesApi(
  centerId: string,
): Promise<{ invites: CenterTeamInvitePublicView[] }> {
  return centerApiFetch(`/api/centers/${encodeURIComponent(centerId)}/team-invites`);
}

export async function createCenterTeamInviteApi(
  centerId: string,
  input: { targetEmail?: string; targetUid?: string },
): Promise<{
  invite: CenterTeamInvitePublicView;
  inviteCode: string;
  deepLinkPath: string;
}> {
  return centerApiFetch(`/api/centers/${encodeURIComponent(centerId)}/team-invites`, {
    method: 'POST',
    body: input,
  });
}

export async function revokeCenterTeamInviteApi(
  centerId: string,
  inviteId: string,
): Promise<{ invite: CenterTeamInvitePublicView }> {
  return centerApiFetch(
    `/api/centers/${encodeURIComponent(centerId)}/team-invites?inviteId=${encodeURIComponent(inviteId)}`,
    { method: 'DELETE' },
  );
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
    | { action: 'remove_bhajan_team'; targetUid: string; note?: string }
    | {
        action: 'handover_coordinator';
        targetUid: string;
        stepDownRole?: 'bhajan_team' | 'member';
      }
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
        bhajanId: string | null;
        bhajanTitle: string;
        deity?: string;
        ragaName?: string;
        beat?: string;
        tempo?: string;
        speedSlotKind?: CenterSpeedSlotKind;
        voice: 'gents' | 'ladies';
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
    | { action: 'accept_key'; slotId: string }
    | { action: 'withdraw'; slotId: string },
): Promise<{ session: CenterSessionDoc; slot?: CenterSessionSlot }> {
  return centerApiFetch(
    `/api/centers/${encodeURIComponent(centerId)}/sessions/${encodeURIComponent(sessionId)}/signup`,
    { method: 'POST', body: input },
  );
}

export async function fetchSlotThreadApi(
  centerId: string,
  sessionId: string,
  slotId: string,
): Promise<{ thread: CenterSlotThreadDoc }> {
  return centerApiFetch(
    `/api/centers/${encodeURIComponent(centerId)}/sessions/${encodeURIComponent(sessionId)}/slots/${encodeURIComponent(slotId)}/thread`,
  );
}

export async function postSlotMessageApi(
  centerId: string,
  sessionId: string,
  slotId: string,
  input: {
    body: string;
    suggestedPitchRaw?: string | null;
    suggestedBhajanTitle?: string | null;
    coordinationStatus?: CenterSlotCoordinationStatus;
    sendEmailPing?: boolean;
  },
): Promise<{ thread: CenterSlotThreadDoc; session: CenterSessionDoc; emailSent?: boolean }> {
  return centerApiFetch(
    `/api/centers/${encodeURIComponent(centerId)}/sessions/${encodeURIComponent(sessionId)}/slots/${encodeURIComponent(slotId)}/thread`,
    { method: 'POST', body: input },
  );
}

export async function submitSlotToCatalogApi(
  centerId: string,
  sessionId: string,
  slotId: string,
): Promise<{ correction: LyricCorrection; session: CenterSessionDoc }> {
  return centerApiFetch(
    `/api/centers/${encodeURIComponent(centerId)}/sessions/${encodeURIComponent(sessionId)}/slots/${encodeURIComponent(slotId)}/submit-to-catalog`,
    { method: 'POST' },
  );
}

export async function fetchSharedSessionApi(
  shareToken: string,
): Promise<SharedSessionViewPayload> {
  return centerApiFetch(`/api/centers/shared/${encodeURIComponent(shareToken)}`);
}

export async function postSharedSessionCommentApi(
  shareToken: string,
  body: string,
): Promise<{ comment: CenterSessionComment }> {
  return centerApiFetch(`/api/centers/shared/${encodeURIComponent(shareToken)}`, {
    method: 'POST',
    body: { body },
  });
}

export async function createSharedPlaylistApi(input: {
  title: string;
  items: SetlistItem[];
}): Promise<{ playlist: SharedPlaylistDoc }> {
  return centerApiFetch('/api/share/playlists', { method: 'POST', body: input });
}

export async function fetchSharedPlaylistApi(
  shareId: string,
): Promise<{ playlist: SharedPlaylistDoc }> {
  return centerApiFetch(`/api/share/playlists/${encodeURIComponent(shareId)}`);
}
