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
import {
  computeMobileLivePollDelayMs,
  fetchMobileLiveSessionPoll as fetchMobileLiveSessionPollCore,
  type MobileLiveSessionPollResult,
} from './live-session-poll';
import { getMobileFirebaseIdToken } from './mobile-firebase';
import { buildMobileWriteSecurityHeaders } from './mobile-integrity';

export { computeMobileLivePollDelayMs, type MobileLiveSessionPollResult };

export interface MobileCenterSummary extends CenterDoc {
  myMembership: CenterMemberDoc | null;
}

export interface MobileSharedSessionView {
  center: Pick<CenterDoc, 'id' | 'name' | 'city' | 'region'>;
  session: CenterSessionDoc;
  shareAccess: CenterSessionShareAccess;
  comments: CenterSessionComment[];
  canEdit: boolean;
  canComment: boolean;
}

async function mobileCenterFetch<T>(
  apiBaseUrl: string,
  path: string,
  options: { method?: 'GET' | 'POST' | 'PATCH' | 'DELETE'; body?: unknown } = {},
): Promise<T> {
  const method = options.method ?? 'GET';
  const base = apiBaseUrl.replace(/\/+$/, '');
  const headers: Record<string, string> =
    method === 'GET' ? {} : await buildMobileWriteSecurityHeaders('centers');
  if (method === 'GET') {
    const token = await getMobileFirebaseIdToken();
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
  }
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  const res = await fetch(`${base}${path}`, {
    method,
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

export function submitMobileCenterRegistrationRequest(
  apiBaseUrl: string,
  input: {
    requesterName: string;
    centerName: string;
    address: string;
    city: string;
    region?: string;
    country?: string;
    phoneNumber: string;
    notes?: string;
    joinMode?: CenterJoinMode;
  },
): Promise<{ request: CenterRegistrationRequestDoc }> {
  return mobileCenterFetch(apiBaseUrl, '/api/centers/requests', {
    method: 'POST',
    body: input,
  });
}

export function fetchMobileCenterInbox(apiBaseUrl: string): Promise<{
  pendingTeamInvites: CenterTeamInvitePublicView[];
  notifications: CenterNotificationDoc[];
  myRegistrationRequests: CenterRegistrationRequestDoc[];
}> {
  return mobileCenterFetch(apiBaseUrl, '/api/centers/inbox');
}

export function dismissMobileCenterNotification(
  apiBaseUrl: string,
  notificationId: string,
): Promise<{ ok: true }> {
  return mobileCenterFetch(apiBaseUrl, '/api/centers/inbox', {
    method: 'POST',
    body: { action: 'dismiss', notificationId },
  });
}

export function respondToMobileTeamInvite(
  apiBaseUrl: string,
  input: { inviteId?: string; inviteCode?: string; action: 'accept' | 'decline' },
): Promise<{
  invite: CenterTeamInvitePublicView;
  center?: CenterDoc;
  membership?: CenterMemberDoc;
}> {
  return mobileCenterFetch(apiBaseUrl, '/api/centers/invites/respond', {
    method: 'POST',
    body: input,
  });
}

export function fetchMobileCenterTeamInvites(
  apiBaseUrl: string,
  centerId: string,
): Promise<{ invites: CenterTeamInvitePublicView[] }> {
  return mobileCenterFetch(
    apiBaseUrl,
    `/api/centers/${encodeURIComponent(centerId)}/team-invites`,
  );
}

export function createMobileCenterTeamInvite(
  apiBaseUrl: string,
  centerId: string,
  input: { targetEmail?: string; targetUid?: string },
): Promise<{
  invite: CenterTeamInvitePublicView;
  inviteCode: string;
  deepLinkPath: string;
}> {
  return mobileCenterFetch(
    apiBaseUrl,
    `/api/centers/${encodeURIComponent(centerId)}/team-invites`,
    { method: 'POST', body: input },
  );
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
    | { action: 'remove_bhajan_team'; targetUid: string; note?: string }
    | {
        action: 'handover_coordinator';
        targetUid: string;
        stepDownRole?: 'bhajan_team' | 'member';
      }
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
    sessionType?: CenterSessionType;
    targetCount?: number;
    requestedMix?: CenterRequestedMix;
    occasion?: string | null;
    deityFocus?: string | null;
    guidelines?: string | null;
    shareAccess?: CenterSessionShareAccess;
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
        notes?: string;
        slotStatus?: CenterSlotStatus;
      }
    | {
        action: 'edit_slot';
        slotId: string;
        bhajanId?: string | null;
        bhajanTitle?: string;
        voice?: 'gents' | 'ladies';
        pitchRaw?: string | null;
        pitchUnsure?: boolean;
        hasThirdSpeed?: boolean;
        customLyrics?: string[] | string | null;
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
    | { action: 'accept_key'; slotId: string }
    | { action: 'withdraw'; slotId: string },
): Promise<{ session: CenterSessionDoc; slot?: CenterSessionSlot }> {
  return mobileCenterFetch(
    apiBaseUrl,
    `/api/centers/${encodeURIComponent(centerId)}/sessions/${encodeURIComponent(sessionId)}/signup`,
    { method: 'POST', body: input },
  );
}

export function fetchMobileSlotThread(
  apiBaseUrl: string,
  centerId: string,
  sessionId: string,
  slotId: string,
): Promise<{ thread: CenterSlotThreadDoc }> {
  return mobileCenterFetch(
    apiBaseUrl,
    `/api/centers/${encodeURIComponent(centerId)}/sessions/${encodeURIComponent(sessionId)}/slots/${encodeURIComponent(slotId)}/thread`,
  );
}

export function postMobileSlotMessage(
  apiBaseUrl: string,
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
  return mobileCenterFetch(
    apiBaseUrl,
    `/api/centers/${encodeURIComponent(centerId)}/sessions/${encodeURIComponent(sessionId)}/slots/${encodeURIComponent(slotId)}/thread`,
    { method: 'POST', body: input },
  );
}

export function submitMobileSlotToCatalog(
  apiBaseUrl: string,
  centerId: string,
  sessionId: string,
  slotId: string,
): Promise<{ correction: LyricCorrection; session: CenterSessionDoc }> {
  return mobileCenterFetch(
    apiBaseUrl,
    `/api/centers/${encodeURIComponent(centerId)}/sessions/${encodeURIComponent(sessionId)}/slots/${encodeURIComponent(slotId)}/submit-to-catalog`,
    { method: 'POST' },
  );
}

export function fetchMobileSharedSession(
  apiBaseUrl: string,
  shareToken: string,
): Promise<MobileSharedSessionView> {
  return mobileCenterFetch(
    apiBaseUrl,
    `/api/centers/shared/${encodeURIComponent(shareToken)}`,
  );
}

export function fetchMobileSharedPlaylist(
  apiBaseUrl: string,
  shareId: string,
): Promise<{ playlist: SharedPlaylistDoc }> {
  return mobileCenterFetch(
    apiBaseUrl,
    `/api/share/playlists/${encodeURIComponent(shareId)}`,
  );
}

export function postMobileSharedSessionComment(
  apiBaseUrl: string,
  shareToken: string,
  body: string,
): Promise<{ comment: CenterSessionComment }> {
  return mobileCenterFetch(
    apiBaseUrl,
    `/api/centers/shared/${encodeURIComponent(shareToken)}`,
    { method: 'POST', body: { body } },
  );
}

export function createMobileSharedPlaylist(
  apiBaseUrl: string,
  input: { title: string; items: SetlistItem[] },
): Promise<{ playlist: SharedPlaylistDoc }> {
  return mobileCenterFetch(apiBaseUrl, '/api/share/playlists', {
    method: 'POST',
    body: input,
  });
}

export function fetchMobileLiveSessionPoll(
  apiBaseUrl: string,
  params: {
    centerId?: string;
    sessionId?: string;
    shareToken?: string | null;
    etag?: string | null;
    cdnBaseUrl?: string | null;
    fetchImpl?: typeof fetch;
  },
): Promise<MobileLiveSessionPollResult> {
  return fetchMobileLiveSessionPollCore(apiBaseUrl, {
    ...params,
    fetchPrivateFallback: (cId, sId) => fetchMobileCenterSessionDetail(apiBaseUrl, cId, sId),
  });
}
