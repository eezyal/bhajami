import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { NextRequest } from 'next/server';
import { projectSelectedSessionSlotsToSlideshowItems } from '@bhajami/shared';
import {
  buildLiveSessionProjection,
  CENTER_MEMBER_SHARD_COUNT,
  computeSharedSessionEtag,
  fetchUserMembershipsByCollectionGroup,
  LIVE_SESSION_CACHE_CONTROL,
  pickMemberCountShardId,
  publishLiveSessionProjectionToR2,
  readShardedCenterMemberCount,
} from '../src/lib/center-scale';
import {
  GET as getCentersRoute,
  POST as postCentersRoute,
} from '../src/app/api/centers/route';
import {
  GET as getCenterRequestsRoute,
  POST as postCenterRequestsRoute,
} from '../src/app/api/centers/requests/route';
import { PATCH as patchCenterRequestRoute } from '../src/app/api/centers/requests/[requestId]/route';
import {
  GET as getInboxRoute,
  POST as postInboxRoute,
} from '../src/app/api/centers/inbox/route';
import { POST as postInviteRespondRoute } from '../src/app/api/centers/invites/respond/route';
import {
  GET as getTeamInvitesRoute,
  POST as postTeamInvitesRoute,
} from '../src/app/api/centers/[centerId]/team-invites/route';
import { POST as postJoinRoute } from '../src/app/api/centers/[centerId]/join/route';
import {
  GET as getMembersRoute,
  POST as postMembersRoute,
} from '../src/app/api/centers/[centerId]/members/route';
import {
  GET as getSessionsRoute,
  POST as postSessionsRoute,
} from '../src/app/api/centers/[centerId]/sessions/route';
import {
  GET as getSessionByIdRoute,
  PATCH as patchSessionByIdRoute,
} from '../src/app/api/centers/[centerId]/sessions/[sessionId]/route';
import { POST as postSignupRoute } from '../src/app/api/centers/[centerId]/sessions/[sessionId]/signup/route';
import {
  GET as getSlotThreadRoute,
  POST as postSlotThreadRoute,
} from '../src/app/api/centers/[centerId]/sessions/[sessionId]/slots/[slotId]/thread/route';
import { POST as postSubmitSlotCatalogRoute } from '../src/app/api/centers/[centerId]/sessions/[sessionId]/slots/[slotId]/submit-to-catalog/route';
import {
  GET as getSharedSessionRoute,
  POST as postSharedSessionRoute,
} from '../src/app/api/centers/shared/[shareToken]/route';
import { POST as postSharedPlaylistRoute } from '../src/app/api/share/playlists/route';
import { GET as getSharedPlaylistRoute } from '../src/app/api/share/playlists/[shareId]/route';

const ENV_KEYS = [
  'FIREBASE_SERVICE_ACCOUNT_JSON',
  'GOOGLE_APPLICATION_CREDENTIALS',
  'NEXT_PUBLIC_FIREBASE_API_KEY',
  'DISABLE_CLOUD_FIRESTORE_SYNC',
  'BHAJAMI_DATA_DIR',
] as const;

const savedEnv: Partial<Record<(typeof ENV_KEYS)[number], string | undefined>> = {};
for (const key of ENV_KEYS) {
  savedEnv[key] = process.env[key];
}

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bhajami-centers-'));
  tempDirs.push(dir);
  return dir;
}

function setCloudAuthTestEnv(): void {
  delete process.env.DISABLE_CLOUD_FIRESTORE_SYNC;
  process.env.NEXT_PUBLIC_FIREBASE_API_KEY = 'test-public-api-key';
}

function setLocalStoreEnv(dir: string): void {
  process.env.DISABLE_CLOUD_FIRESTORE_SYNC = '1';
  process.env.BHAJAMI_DATA_DIR = dir;
}

function makeJsonReq(
  url: string,
  method: string,
  body?: unknown,
  actorHeaders: { uid?: string; name?: string; email?: string; isAdmin?: boolean } = {},
): NextRequest {
  const headers: Record<string, string> = {};
  if (body !== undefined) {
    headers['content-type'] = 'application/json';
  }
  if (actorHeaders.uid) headers['x-bhajami-local-uid'] = actorHeaders.uid;
  if (actorHeaders.name) headers['x-bhajami-local-name'] = actorHeaders.name;
  if (actorHeaders.email) headers['x-bhajami-local-email'] = actorHeaders.email;
  if (actorHeaders.isAdmin !== undefined) {
    headers['x-bhajami-local-admin'] = String(actorHeaders.isAdmin);
  }
  return new NextRequest(url, {
    method,
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

afterEach(() => {
  for (const key of ENV_KEYS) {
    const val = savedEnv[key];
    if (val === undefined) delete process.env[key];
    else process.env[key] = val;
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('Phase 3 Sai Centers & Candidate-Pool Sign-Ups API contracts', () => {
  it('enforces 401 Bearer auth in cloud mode across all /api/centers/* endpoints', async () => {
    setCloudAuthTestEnv();

    const r1 = await getCentersRoute(new NextRequest('http://localhost/api/centers'));
    assert.equal(r1.status, 401);

    const r2 = await postCentersRoute(
      new NextRequest('http://localhost/api/centers', {
        method: 'POST',
        body: JSON.stringify({ name: 'Test Center', city: 'Austin' }),
      }),
    );
    assert.equal(r2.status, 401);

    const r3 = await postJoinRoute(
      new NextRequest('http://localhost/api/centers/c1/join', {
        method: 'POST',
        body: JSON.stringify({ inviteCode: 'ABC12345' }),
      }),
      { params: Promise.resolve({ centerId: 'c1' }) },
    );
    assert.equal(r3.status, 401);

    const r4 = await getMembersRoute(new NextRequest('http://localhost/api/centers/c1/members'), {
      params: Promise.resolve({ centerId: 'c1' }),
    });
    assert.equal(r4.status, 401);

    const r5 = await getSessionsRoute(new NextRequest('http://localhost/api/centers/c1/sessions'), {
      params: Promise.resolve({ centerId: 'c1' }),
    });
    assert.equal(r5.status, 401);

    const r6 = await getSessionByIdRoute(
      new NextRequest('http://localhost/api/centers/c1/sessions/s1'),
      { params: Promise.resolve({ centerId: 'c1', sessionId: 's1' }) },
    );
    assert.equal(r6.status, 401);

    const r7 = await postSignupRoute(
      new NextRequest('http://localhost/api/centers/c1/sessions/s1/signup', {
        method: 'POST',
        body: JSON.stringify({ action: 'claim', bhajanId: 'b1', bhajanTitle: 'Sai Ram' }),
      }),
      { params: Promise.resolve({ centerId: 'c1', sessionId: 's1' }) },
    );
    assert.equal(r7.status, 401);
  });

  it('requires Studio Admin to create centers, hides invite hashes, and supports invite_code + approval join flows', async () => {
    const dir = makeTempDir();
    setLocalStoreEnv(dir);

    // Non-admin rejected from creating center
    const nonAdminRes = await postCentersRoute(
      makeJsonReq(
        'http://localhost/api/centers',
        'POST',
        { name: 'Austin Sai Center', city: 'Austin' },
        { uid: 'user-regular', name: 'Regular Devotee', isAdmin: false },
      ),
    );
    assert.equal(nonAdminRes.status, 403);

    // Admin creates invite_code center
    const createRes = await postCentersRoute(
      makeJsonReq(
        'http://localhost/api/centers',
        'POST',
        {
          name: 'Austin Sai Center',
          city: 'Austin',
          joinMode: 'invite_code',
          creatorDisplayLabel: 'Srinivasa Challa',
        },
        { uid: 'admin-1', name: 'srinivasa@example.com', isAdmin: true },
      ),
    );
    assert.equal(createRes.status, 201);
    const createdJson = (await createRes.json()) as {
      center: { id: string; coordinatorUids: string[] };
      initialInviteCode: string;
    };
    assert.ok(createdJson.initialInviteCode.length >= 6);
    const centerId = createdJson.center.id;

    // List centers never exposes inviteCodeHash/Salt or email PII
    const listRes = await getCentersRoute(
      makeJsonReq('http://localhost/api/centers', 'GET', undefined, {
        uid: 'singer-a',
        name: 'priya.rao@example.org',
        isAdmin: false,
      }),
    );
    assert.equal(listRes.status, 200);
    const listText = await listRes.text();
    assert.equal(listText.includes('inviteCodeHash'), false);
    assert.equal(listText.includes('inviteCodeSalt'), false);
    assert.equal(listText.includes('@'), false);

    // Wrong invite code rejected 403
    const badJoin = await postJoinRoute(
      makeJsonReq(
        `http://localhost/api/centers/${centerId}/join`,
        'POST',
        { action: 'join', inviteCode: 'WRONGCODE' },
        { uid: 'singer-a', name: 'priya.rao@example.org', isAdmin: false },
      ),
      { params: Promise.resolve({ centerId }) },
    );
    assert.equal(badJoin.status, 403);

    // Valid invite code grants immediate active membership with isLeadSinger=true
    const goodJoin = await postJoinRoute(
      makeJsonReq(
        `http://localhost/api/centers/${centerId}/join`,
        'POST',
        {
          action: 'join',
          inviteCode: createdJson.initialInviteCode.toLowerCase(),
          preferredVoice: 'ladies',
        },
        { uid: 'singer-a', name: 'priya.rao@example.org', isAdmin: false },
      ),
      { params: Promise.resolve({ centerId }) },
    );
    assert.equal(goodJoin.status, 200);
    const goodJoinJson = (await goodJoin.json()) as {
      membership: {
        status: string;
        role: string;
        isLeadSinger: boolean;
        emailOutreachOptIn: boolean;
        displayLabel: string;
      };
    };
    assert.equal(goodJoinJson.membership.status, 'active');
    assert.equal(goodJoinJson.membership.role, 'member');
    assert.equal(goodJoinJson.membership.isLeadSinger, true);
    assert.equal(goodJoinJson.membership.emailOutreachOptIn, true);
    assert.equal(goodJoinJson.membership.displayLabel, 'Priya R.');

    // Admin creates second center with coordinator_approval joinMode
    const approvalCenterRes = await postCentersRoute(
      makeJsonReq(
        'http://localhost/api/centers',
        'POST',
        {
          name: 'Dallas Sai Center',
          city: 'Dallas',
          joinMode: 'coordinator_approval',
        },
        { uid: 'admin-1', name: 'Admin', isAdmin: true },
      ),
    );
    assert.equal(approvalCenterRes.status, 201);
    const approvalCenterId = ((await approvalCenterRes.json()) as { center: { id: string } }).center.id;

    // Requesting to join creates pending status
    const pendingRes = await postJoinRoute(
      makeJsonReq(
        `http://localhost/api/centers/${approvalCenterId}/join`,
        'POST',
        { action: 'join', displayLabel: 'Arjun Kumar' },
        { uid: 'singer-b', name: 'arjun@example.org', isAdmin: false },
      ),
      { params: Promise.resolve({ centerId: approvalCenterId }) },
    );
    assert.equal(pendingRes.status, 200);
    const pendingJson = (await pendingRes.json()) as { membership: { status: string } };
    assert.equal(pendingJson.membership.status, 'pending');

    // Coordinator approves pending member and promotes to coordinator
    const approveRes = await postMembersRoute(
      makeJsonReq(
        `http://localhost/api/centers/${approvalCenterId}/members`,
        'POST',
        { action: 'approve', targetUid: 'singer-b' },
        { uid: 'admin-1', name: 'Admin', isAdmin: true },
      ),
      { params: Promise.resolve({ centerId: approvalCenterId }) },
    );
    assert.equal(approveRes.status, 200);

    const promoteRes = await postMembersRoute(
      makeJsonReq(
        `http://localhost/api/centers/${approvalCenterId}/members`,
        'POST',
        { action: 'set_role', targetUid: 'singer-b', role: 'coordinator' },
        { uid: 'admin-1', name: 'Admin', isAdmin: true },
      ),
      { params: Promise.resolve({ centerId: approvalCenterId }) },
    );
    assert.equal(promoteRes.status, 200);
    const promoteJson = (await promoteRes.json()) as {
      center: { coordinatorUids: string[] };
      member: { role: string };
    };
    assert.equal(promoteJson.member.role, 'coordinator');
    assert.equal(promoteJson.center.coordinatorUids.includes('singer-b'), true);

    // Zero PII check on roster response
    const membersRes = await getMembersRoute(
      makeJsonReq(`http://localhost/api/centers/${centerId}/members`, 'GET', undefined, {
        uid: 'singer-a',
        isAdmin: false,
      }),
      { params: Promise.resolve({ centerId }) },
    );
    assert.equal(membersRes.status, 200);
    assert.equal((await membersRes.text()).includes('@'), false);
  });

  it('supports candidate-pool duplicate proposals, mid-session toggle, maxSlotsPerSinger=2, and coordinator selection -> slideshow', async () => {
    const dir = makeTempDir();
    setLocalStoreEnv(dir);

    const createRes = await postCentersRoute(
      makeJsonReq(
        'http://localhost/api/centers',
        'POST',
        { name: 'Bay Area Sai Center', city: 'San Jose', joinMode: 'invite_code' },
        { uid: 'coord-1', name: 'Meera Iyer', isAdmin: true },
      ),
    );
    const { center, initialInviteCode } = (await createRes.json()) as {
      center: { id: string };
      initialInviteCode: string;
    };

    // Three singers join via invite code
    for (const [uid, name] of [
      ['singer-a', 'Priya Rao'],
      ['singer-b', 'Ravi Menon'],
      ['singer-c', 'Kavya Nair'],
    ] as const) {
      const joinRes = await postJoinRoute(
        makeJsonReq(
          `http://localhost/api/centers/${center.id}/join`,
          'POST',
          { action: 'join', inviteCode: initialInviteCode },
          { uid, name, isAdmin: false },
        ),
        { params: Promise.resolve({ centerId: center.id }) },
      );
      assert.equal(joinRes.status, 200);
    }

    // Coordinator creates session (defaults: preventDuplicateBhajan=false, maxSlotsPerSinger=2)
    const sessRes = await postSessionsRoute(
      makeJsonReq(
        `http://localhost/api/centers/${center.id}/sessions`,
        'POST',
        {
          title: 'Thursday Bhajans',
          sessionDate: '2026-12-10',
          publicGoogleFormUrl: 'https://forms.gle/example123',
        },
        { uid: 'coord-1', name: 'Meera Iyer', isAdmin: true },
      ),
      { params: Promise.resolve({ centerId: center.id }) },
    );
    assert.equal(sessRes.status, 201);
    const { session } = (await sessRes.json()) as {
      session: {
        id: string;
        preventDuplicateBhajan: boolean;
        maxSlotsPerSinger: number;
      };
    };
    assert.equal(session.preventDuplicateBhajan, false);
    assert.equal(session.maxSlotsPerSinger, 2);

    // Singer A & Singer B BOTH claim Govinda Bolo (candidate pool allowed by default!)
    const claimARes = await postSignupRoute(
      makeJsonReq(
        `http://localhost/api/centers/${center.id}/sessions/${session.id}/signup`,
        'POST',
        {
          action: 'claim',
          bhajanId: 'govinda-bolo',
          bhajanTitle: 'Govinda Bolo Gopala Bolo',
          deity: 'Krishna',
          voice: 'ladies',
          pitchRaw: '5.5',
        },
        { uid: 'singer-a', name: 'Priya Rao', isAdmin: false },
      ),
      { params: Promise.resolve({ centerId: center.id, sessionId: session.id }) },
    );
    assert.equal(claimARes.status, 200);
    const claimAJson = (await claimARes.json()) as { slot: { slotId: string; singerLabel: string } };

    const claimBRes = await postSignupRoute(
      makeJsonReq(
        `http://localhost/api/centers/${center.id}/sessions/${session.id}/signup`,
        'POST',
        {
          action: 'claim',
          bhajanId: 'govinda-bolo',
          bhajanTitle: 'Govinda Bolo Gopala Bolo',
          deity: 'Krishna',
          voice: 'gents',
          pitchRaw: '2',
        },
        { uid: 'singer-b', name: 'Ravi Menon', isAdmin: false },
      ),
      { params: Promise.resolve({ centerId: center.id, sessionId: session.id }) },
    );
    assert.equal(claimBRes.status, 200);
    const claimBJson = (await claimBRes.json()) as { slot: { slotId: string } };

    // Coordinator toggles preventDuplicateBhajan=true MID-WINDOW
    const toggleRes = await patchSessionByIdRoute(
      makeJsonReq(
        `http://localhost/api/centers/${center.id}/sessions/${session.id}`,
        'PATCH',
        { preventDuplicateBhajan: true },
        { uid: 'coord-1', name: 'Meera Iyer', isAdmin: true },
      ),
      { params: Promise.resolve({ centerId: center.id, sessionId: session.id }) },
    );
    assert.equal(toggleRes.status, 200);
    const toggledSession = ((await toggleRes.json()) as {
      session: { preventDuplicateBhajan: boolean; slots: unknown[] };
    }).session;
    assert.equal(toggledSession.preventDuplicateBhajan, true);
    assert.equal(toggledSession.slots.length, 2);

    // Singer C is NOW blocked from proposing Govinda Bolo (409)
    const claimCBlocked = await postSignupRoute(
      makeJsonReq(
        `http://localhost/api/centers/${center.id}/sessions/${session.id}/signup`,
        'POST',
        {
          action: 'claim',
          bhajanId: 'govinda-bolo',
          bhajanTitle: 'Govinda Bolo Gopala Bolo',
          voice: 'ladies',
        },
        { uid: 'singer-c', name: 'Kavya Nair', isAdmin: false },
      ),
      { params: Promise.resolve({ centerId: center.id, sessionId: session.id }) },
    );
    assert.equal(claimCBlocked.status, 409);

    // Singer A claims 2nd slot (maxSlotsPerSinger = 2) -> succeeds, 3rd -> 409
    const claimA2 = await postSignupRoute(
      makeJsonReq(
        `http://localhost/api/centers/${center.id}/sessions/${session.id}/signup`,
        'POST',
        {
          action: 'claim',
          bhajanId: 'ganesha-sharanam',
          bhajanTitle: 'Ganesha Sharanam',
          deity: 'Ganesha',
          voice: 'ladies',
          pitchRaw: '6',
        },
        { uid: 'singer-a', name: 'Priya Rao', isAdmin: false },
      ),
      { params: Promise.resolve({ centerId: center.id, sessionId: session.id }) },
    );
    assert.equal(claimA2.status, 200);

    const claimA3 = await postSignupRoute(
      makeJsonReq(
        `http://localhost/api/centers/${center.id}/sessions/${session.id}/signup`,
        'POST',
        {
          action: 'claim',
          bhajanId: 'sai-bhajana-bina',
          bhajanTitle: 'Sai Bhajana Bina',
          voice: 'ladies',
        },
        { uid: 'singer-a', name: 'Priya Rao', isAdmin: false },
      ),
      { params: Promise.resolve({ centerId: center.id, sessionId: session.id }) },
    );
    assert.equal(claimA3.status, 409);

    // Coordinator raises maxSlotsPerSinger=3 -> Singer A's 3rd claim now succeeds
    await patchSessionByIdRoute(
      makeJsonReq(
        `http://localhost/api/centers/${center.id}/sessions/${session.id}`,
        'PATCH',
        { maxSlotsPerSinger: 3 },
        { uid: 'coord-1', name: 'Meera Iyer', isAdmin: true },
      ),
      { params: Promise.resolve({ centerId: center.id, sessionId: session.id }) },
    );
    const claimA3Retry = await postSignupRoute(
      makeJsonReq(
        `http://localhost/api/centers/${center.id}/sessions/${session.id}/signup`,
        'POST',
        {
          action: 'claim',
          bhajanId: 'sai-bhajana-bina',
          bhajanTitle: 'Sai Bhajana Bina',
          deity: 'Sai',
          voice: 'ladies',
        },
        { uid: 'singer-a', name: 'Priya Rao', isAdmin: false },
      ),
      { params: Promise.resolve({ centerId: center.id, sessionId: session.id }) },
    );
    assert.equal(claimA3Retry.status, 200);

    // Coordinator selects Singer B on Govinda Bolo (autoDemoteCompeting=true -> Singer A's slot-a -> alternate)
    const selectB = await patchSessionByIdRoute(
      makeJsonReq(
        `http://localhost/api/centers/${center.id}/sessions/${session.id}`,
        'PATCH',
        {
          action: 'decide_slot',
          slotId: claimBJson.slot.slotId,
          nextStatus: 'selected',
          autoDemoteCompeting: true,
        },
        { uid: 'coord-1', name: 'Meera Iyer', isAdmin: true },
      ),
      { params: Promise.resolve({ centerId: center.id, sessionId: session.id }) },
    );
    assert.equal(selectB.status, 200);
    const afterSelectB = (await selectB.json()) as {
      session: Parameters<typeof projectSelectedSessionSlotsToSlideshowItems>[0] & {
        slots: Array<{ slotId: string; slotStatus: string }>;
      };
    };

    assert.equal(
      afterSelectB.session.slots.find((s) => s.slotId === claimAJson.slot.slotId)?.slotStatus,
      'alternate',
    );

    const slideshowItems = projectSelectedSessionSlotsToSlideshowItems(afterSelectB.session);
    assert.equal(slideshowItems.length, 1);
    assert.equal(slideshowItems[0].bhajanId, 'govinda-bolo');
    assert.equal(slideshowItems[0].singerLabel, 'Ravi M.');
    assert.equal(slideshowItems[0].customPitch, '2 Pancham / D');
  });

  it('supports center registration requests -> Admin approval, coordinator self-handover, Bhajan Team invites & removal notifications, 1-on-1 private threads, shared sessions (view/comment/auto-edit), catalog promotion, and shared playlists', async () => {
    setLocalStoreEnv(makeTempDir());

    const reqActor = {
      uid: 'coord-new',
      name: 'Suresh Nair',
      email: 'suresh@example.com',
      isAdmin: false,
    };
    const adminActor = {
      uid: 'web-admin',
      name: 'Website Admin',
      email: 'pschax@gmail.com',
      isAdmin: true,
    };
    const teamActor = {
      uid: 'team-1',
      name: 'Anita Rao',
      email: 'anita@example.com',
      isAdmin: false,
    };
    const singerActor = {
      uid: 'singer-x',
      name: 'Deepak Verma',
      email: 'deepak@example.com',
      isAdmin: false,
    };
    const otherMemberActor = {
      uid: 'singer-y',
      name: 'Lakshmi Menon',
      email: 'lakshmi@example.com',
      isAdmin: false,
    };

    // 1. Center registration request -> non-admin cannot review -> Website Admin approves
    const submitReq = await postCenterRequestsRoute(
      makeJsonReq(
        'http://localhost/api/centers/requests',
        'POST',
        {
          requesterName: 'Suresh Nair',
          centerName: 'Bethesda Sai Center',
          address: '100 Main St',
          city: 'Bethesda',
          region: 'MD',
          phoneNumber: '301-555-0199',
        },
        reqActor,
      ),
    );
    assert.equal(submitReq.status, 201);
    const submitJson = (await submitReq.json()) as { request: { id: string } };

    // Another non-admin user cannot see reqActor's PII registration request, nor can non-admin approve
    const otherList = await getCenterRequestsRoute(
      makeJsonReq('http://localhost/api/centers/requests', 'GET', undefined, otherMemberActor),
    );
    assert.equal(otherList.status, 200);
    const otherListJson = (await otherList.json()) as { requests: unknown[] };
    assert.equal(otherListJson.requests.length, 0);

    const forbiddenApprove = await patchCenterRequestRoute(
      makeJsonReq(
        `http://localhost/api/centers/requests/${submitJson.request.id}`,
        'PATCH',
        { action: 'approve' },
        reqActor,
      ),
      { params: Promise.resolve({ requestId: submitJson.request.id }) },
    );
    assert.equal(forbiddenApprove.status, 403);

    const approveReq = await patchCenterRequestRoute(
      makeJsonReq(
        `http://localhost/api/centers/requests/${submitJson.request.id}`,
        'PATCH',
        { action: 'approve', reviewNote: 'Verified offline' },
        adminActor,
      ),
      { params: Promise.resolve({ requestId: submitJson.request.id }) },
    );
    assert.equal(approveReq.status, 200);
    const approvedJson = (await approveReq.json()) as {
      center: { id: string; coordinatorUids: string[] };
      initialInviteCode: string;
    };
    assert.equal(approvedJson.center.coordinatorUids.includes('coord-new'), true);
    const centerId = approvedJson.center.id;
    const memberCode = approvedJson.initialInviteCode;

    // 2. Members join with code; Coordinator invites Bhajan Team Admin by email -> inbox accept -> removal notification
    for (const actor of [teamActor, singerActor, otherMemberActor]) {
      const joined = await postJoinRoute(
        makeJsonReq(
          `http://localhost/api/centers/${centerId}/join`,
          'POST',
          { action: 'join', inviteCode: memberCode },
          actor,
        ),
        { params: Promise.resolve({ centerId }) },
      );
      assert.equal(joined.status, 200);
    }

    const createTeamInvite = await postTeamInvitesRoute(
      makeJsonReq(
        `http://localhost/api/centers/${centerId}/team-invites`,
        'POST',
        { targetEmail: 'anita@example.com' },
        reqActor,
      ),
      { params: Promise.resolve({ centerId }) },
    );
    assert.equal(createTeamInvite.status, 201);

    const teamInboxBefore = await getInboxRoute(
      makeJsonReq('http://localhost/api/centers/inbox', 'GET', undefined, teamActor),
    );
    const teamInboxJson = (await teamInboxBefore.json()) as {
      pendingTeamInvites: Array<{ id: string }>;
    };
    assert.equal(teamInboxJson.pendingTeamInvites.length, 1);

    const acceptTeamInvite = await postInviteRespondRoute(
      makeJsonReq(
        'http://localhost/api/centers/invites/respond',
        'POST',
        { inviteId: teamInboxJson.pendingTeamInvites[0].id, action: 'accept' },
        teamActor,
      ),
    );
    assert.equal(acceptTeamInvite.status, 200);
    const acceptedTeamJson = (await acceptTeamInvite.json()) as {
      membership: { role: string };
    };
    assert.equal(acceptedTeamJson.membership.role, 'bhajan_team');

    // Bhajan Team Admin CANNOT hand over coordinator or remove members
    const teamForbiddenRemove = await postMembersRoute(
      makeJsonReq(
        `http://localhost/api/centers/${centerId}/members`,
        'POST',
        { action: 'remove', targetUid: singerActor.uid },
        teamActor,
      ),
      { params: Promise.resolve({ centerId }) },
    );
    assert.equal(teamForbiddenRemove.status, 403);

    // 3. Bhajan Team Admin CAN create session, add manual slot, share session & submit unlisted lyrics to catalog
    const createSess = await postSessionsRoute(
      makeJsonReq(
        `http://localhost/api/centers/${centerId}/sessions`,
        'POST',
        {
          title: 'Shivarathri Bhajans',
          sessionDate: '2026-12-20',
          sessionType: 'festival',
          requestedMix: 'one_slow_one_fast',
          shareAccess: 'off',
        },
        teamActor,
      ),
      { params: Promise.resolve({ centerId }) },
    );
    assert.equal(createSess.status, 201);
    const { session: sess } = (await createSess.json()) as {
      session: { id: string; shareToken?: string };
    };

    // Unlisted bhajan signup with pitchUnsure + custom lyrics + 3rd speed
    const claimUnlisted = await postSignupRoute(
      makeJsonReq(
        `http://localhost/api/centers/${centerId}/sessions/${sess.id}/signup`,
        'POST',
        {
          action: 'claim',
          bhajanId: null,
          bhajanTitle: 'Center Special Devi Bhajan',
          deity: 'Devi',
          tempo: 'Slow',
          speedSlotKind: 'slow_medium',
          voice: 'gents',
          pitchUnsure: true,
          hasThirdSpeed: true,
          customLyrics: 'Line 1 Devi\nLine 2 3rd speed',
        },
        singerActor,
      ),
      { params: Promise.resolve({ centerId, sessionId: sess.id }) },
    );
    assert.equal(claimUnlisted.status, 200);
    const claimJson = (await claimUnlisted.json()) as { slot: { slotId: string } };
    const slotId = claimJson.slot.slotId;

    // 4. Private 1-on-1 Slot Thread isolation + suggest key + accept_key
    const nonOwnerRead = await getSlotThreadRoute(
      makeJsonReq(
        `http://localhost/api/centers/${centerId}/sessions/${sess.id}/slots/${slotId}/thread`,
        'GET',
        undefined,
        otherMemberActor,
      ),
      { params: Promise.resolve({ centerId, sessionId: sess.id, slotId }) },
    );
    assert.equal(nonOwnerRead.status, 403);

    const teamMsg = await postSlotThreadRoute(
      makeJsonReq(
        `http://localhost/api/centers/${centerId}/sessions/${sess.id}/slots/${slotId}/thread`,
        'POST',
        {
          body: 'Let us try 2 Pancham / D for you.',
          suggestedPitchRaw: '2 Pancham / D',
          coordinationStatus: 'needs_key',
        },
        teamActor,
      ),
      { params: Promise.resolve({ centerId, sessionId: sess.id, slotId }) },
    );
    assert.equal(teamMsg.status, 201);

    const singerAcceptKey = await postSignupRoute(
      makeJsonReq(
        `http://localhost/api/centers/${centerId}/sessions/${sess.id}/signup`,
        'POST',
        { action: 'accept_key', slotId },
        singerActor,
      ),
      { params: Promise.resolve({ centerId, sessionId: sess.id }) },
    );
    assert.equal(singerAcceptKey.status, 200);
    const acceptKeyJson = (await singerAcceptKey.json()) as {
      slot: { pitchRaw?: string; pitchUnsure?: boolean; coordinationStatus?: string };
    };
    assert.equal(acceptKeyJson.slot.pitchRaw, '2 Pancham / D');
    assert.equal(acceptKeyJson.slot.pitchUnsure, false);
    assert.equal(acceptKeyJson.slot.coordinationStatus, 'confirmed');

    // Submit unlisted lyrics to catalog moderation
    const promoteRes = await postSubmitSlotCatalogRoute(
      makeJsonReq(
        `http://localhost/api/centers/${centerId}/sessions/${sess.id}/slots/${slotId}/submit-to-catalog`,
        'POST',
        {},
        teamActor,
      ),
      { params: Promise.resolve({ centerId, sessionId: sess.id, slotId }) },
    );
    assert.equal(promoteRes.status, 201);

    // 5. Shareable session: off -> 404, comment -> comments + auto canEdit for same-center team
    const shareRes = await patchSessionByIdRoute(
      makeJsonReq(
        `http://localhost/api/centers/${centerId}/sessions/${sess.id}`,
        'PATCH',
        { action: 'set_share_access', shareAccess: 'comment' },
        teamActor,
      ),
      { params: Promise.resolve({ centerId, sessionId: sess.id }) },
    );
    const sharedSess = (await shareRes.json()) as { session: { shareToken: string } };
    const shareToken = sharedSess.session.shareToken;

    const anonShareGet = await getSharedSessionRoute(
      makeJsonReq(`http://localhost/api/centers/shared/${shareToken}`, 'GET'),
      { params: Promise.resolve({ shareToken }) },
    );
    assert.equal(anonShareGet.status, 200);
    const anonPayload = (await anonShareGet.json()) as {
      shareAccess: string;
      canEdit: boolean;
      canComment: boolean;
    };
    assert.equal(anonPayload.shareAccess, 'comment');
    assert.equal(anonPayload.canEdit, false);
    assert.equal(anonPayload.canComment, false);

    const memberShareGet = await getSharedSessionRoute(
      makeJsonReq(
        `http://localhost/api/centers/shared/${shareToken}`,
        'GET',
        undefined,
        otherMemberActor,
      ),
      { params: Promise.resolve({ shareToken }) },
    );
    const memberPayload = (await memberShareGet.json()) as {
      canEdit: boolean;
      canComment: boolean;
    };
    assert.equal(memberPayload.canEdit, false);
    assert.equal(memberPayload.canComment, true);

    const teamShareGet = await getSharedSessionRoute(
      makeJsonReq(
        `http://localhost/api/centers/shared/${shareToken}`,
        'GET',
        undefined,
        teamActor,
      ),
      { params: Promise.resolve({ shareToken }) },
    );
    const teamPayload = (await teamShareGet.json()) as { canEdit: boolean };
    assert.equal(teamPayload.canEdit, true);

    const commentRes = await postSharedSessionRoute(
      makeJsonReq(
        `http://localhost/api/centers/shared/${shareToken}`,
        'POST',
        { body: 'Great flow!' },
        otherMemberActor,
      ),
      { params: Promise.resolve({ shareToken }) },
    );
    assert.equal(commentRes.status, 201);

    // Mark session in_progress + set_live_slot
    const livePatch = await patchSessionByIdRoute(
      makeJsonReq(
        `http://localhost/api/centers/${centerId}/sessions/${sess.id}`,
        'PATCH',
        { action: 'decide_slot', slotId, nextStatus: 'selected' },
        teamActor,
      ),
      { params: Promise.resolve({ centerId, sessionId: sess.id }) },
    );
    assert.equal(livePatch.status, 200);

    const liveSet = await patchSessionByIdRoute(
      makeJsonReq(
        `http://localhost/api/centers/${centerId}/sessions/${sess.id}`,
        'PATCH',
        { action: 'set_live_slot', liveSlotId: slotId, markInProgress: true },
        teamActor,
      ),
      { params: Promise.resolve({ centerId, sessionId: sess.id }) },
    );
    assert.equal(liveSet.status, 200);
    const liveJson = (await liveSet.json()) as { session: { status: string; liveSlotId: string } };
    assert.equal(liveJson.session.status, 'in_progress');
    assert.equal(liveJson.session.liveSlotId, slotId);

    // 6. Coordinator removes Bhajan Team Admin -> notification delivered -> dismissed -> handover coordinator
    const remTeam = await postMembersRoute(
      makeJsonReq(
        `http://localhost/api/centers/${centerId}/members`,
        'POST',
        { action: 'remove_bhajan_team', targetUid: teamActor.uid },
        reqActor,
      ),
      { params: Promise.resolve({ centerId }) },
    );
    assert.equal(remTeam.status, 200);

    const teamInboxAfter = await getInboxRoute(
      makeJsonReq('http://localhost/api/centers/inbox', 'GET', undefined, teamActor),
    );
    const afterJson = (await teamInboxAfter.json()) as {
      notifications: Array<{ id: string; kind: string }>;
    };
    assert.equal(afterJson.notifications.some((n) => n.kind === 'bhajan_team_removed'), true);

    const dismissRes = await postInboxRoute(
      makeJsonReq(
        'http://localhost/api/centers/inbox',
        'POST',
        { action: 'dismiss', notificationId: afterJson.notifications[0].id },
        teamActor,
      ),
    );
    assert.equal(dismissRes.status, 200);

    const handover = await postMembersRoute(
      makeJsonReq(
        `http://localhost/api/centers/${centerId}/members`,
        'POST',
        {
          action: 'handover_coordinator',
          targetUid: singerActor.uid,
          stepDownRole: 'member',
        },
        reqActor,
      ),
      { params: Promise.resolve({ centerId }) },
    );
    assert.equal(handover.status, 200);
    const handoverJson = (await handover.json()) as {
      center: { coordinatorUids: string[] };
    };
    assert.equal(handoverJson.center.coordinatorUids.includes(singerActor.uid), true);
    assert.equal(handoverJson.center.coordinatorUids.includes(reqActor.uid), false);

    // 7. Universal Shared Playlist create + fetch
    const createPlaylist = await postSharedPlaylistRoute(
      makeJsonReq(
        'http://localhost/api/share/playlists',
        'POST',
        {
          title: 'Shivarathri Mix',
          items: [{ bhajanId: 'shiva-shambo', titleFallback: 'Shiva Shambo' }],
        },
        singerActor,
      ),
    );
    assert.equal(createPlaylist.status, 201);
    const createdPlaylistJson = (await createPlaylist.json()) as {
      playlist: { id: string; title: string };
    };
    const getPlaylist = await getSharedPlaylistRoute(
      makeJsonReq(
        `http://localhost/api/share/playlists/${createdPlaylistJson.playlist.id}`,
        'GET',
      ),
      { params: Promise.resolve({ shareId: createdPlaylistJson.playlist.id }) },
    );
    assert.equal(getPlaylist.status, 200);
    const gotPlaylistJson = (await getPlaylist.json()) as {
      playlist: { title: string; items: unknown[] };
    };
    assert.equal(gotPlaylistJson.playlist.title, 'Shivarathri Mix');
    assert.equal(gotPlaylistJson.playlist.items.length, 1);
  });

  it('Phase 4 scale-out: R2 live-session projection, ETag/304 on shared session GET, 10-shard memberCount & >10-center collectionGroup memberships', async () => {
    setLocalStoreEnv(makeTempDir());

    // 1. Live session projection excludes drafts/unshared sessions and publishes active shared sessions with short CDN TTL
    const sampleCenter = { id: 'ctr-1', name: 'Prasanthi Center', city: 'Puttaparthi', region: 'AP' };
    const draftSession = {
      id: 'sess-1',
      centerId: 'ctr-1',
      title: 'Thursday Bhajans',
      sessionDate: '2026-12-10',
      sessionType: 'weekly' as const,
      status: 'draft' as const,
      shareAccess: 'view' as const,
      shareToken: 'tok-live-1',
      slots: [],
      finalizedOrder: [],
      version: 2,
      createdByUid: 'coord-1',
      createdAt: '2026-12-06T00:00:00Z',
      updatedAt: '2026-12-06T00:00:00Z',
    };
    assert.equal(buildLiveSessionProjection(sampleCenter, draftSession), null);

    const liveSession = { ...draftSession, status: 'in_progress' as const, liveSlotId: 'slot-1' };
    const proj = buildLiveSessionProjection(sampleCenter, liveSession);
    assert.ok(proj);
    assert.equal(proj?.shareToken, 'tok-live-1');

    let capturedCacheControl = '';
    let capturedUrl = '';
    const published = await publishLiveSessionProjectionToR2(sampleCenter, liveSession, {
      configOverride: {
        accountId: 'acc',
        accessKeyId: 'key',
        secretAccessKey: 'secret',
        bucketName: 'bhajami-cdn',
        publicBaseUrl: 'https://cdn.bhajamisai.app',
        endpointHost: 'acc.r2.cloudflarestorage.com',
      },
      fetchImpl: (async (url: string | URL, init?: RequestInit) => {
        capturedUrl = String(url);
        const hdrs = (init?.headers ?? {}) as Record<string, string>;
        capturedCacheControl = hdrs['Cache-Control'] || '';
        return new Response('', { status: 200 });
      }) as typeof fetch,
    });
    assert.equal(published, true);
    assert.match(capturedUrl, /live-session\/tok-live-1\.json$/);
    assert.equal(capturedCacheControl, LIVE_SESSION_CACHE_CONTROL);

    // 2. Sharded memberCount spans 0..9 and rolls up base + shard deltas accurately
    assert.equal(CENTER_MEMBER_SHARD_COUNT, 10);
    assert.equal(pickMemberCountShardId(() => 0), '0');
    assert.equal(pickMemberCountShardId(() => 0.95), '9');
    const fakeDbForShards = {
      collection: () => ({
        doc: () => ({
          collection: () => ({
            get: async () => ({
              docs: [
                { data: () => ({ delta: 3 }) },
                { data: () => ({ delta: -1 }) },
                { data: () => ({ delta: 5 }) },
              ],
            }),
          }),
        }),
      }),
    } as unknown as Parameters<typeof readShardedCenterMemberCount>[0];
    const totalCount = await readShardedCenterMemberCount(fakeDbForShards, {
      id: 'ctr-1',
      memberCount: 10,
    });
    assert.equal(totalCount, 17);

    // 3. collectionGroup('members') fetches >10 centers including pending memberships
    const fakeMembersDocs = Array.from({ length: 12 }, (_, idx) => ({
      data: () => ({
        uid: 'devotee-many',
        centerId: `ctr-${idx + 1}`,
        role: 'member',
        status: idx === 11 ? 'pending' : 'active',
        displayLabel: 'Sai D.',
        joinedAt: '2026-12-06T00:00:00Z',
        updatedAt: '2026-12-06T00:00:00Z',
      }),
      ref: { parent: { parent: { id: `ctr-${idx + 1}` } } },
    }));
    const fakeDbForCg = {
      collectionGroup: () => ({
        where: () => ({
          get: async () => ({ docs: fakeMembersDocs }),
        }),
      }),
    } as unknown as Parameters<typeof fetchUserMembershipsByCollectionGroup>[0];
    const memberships = await fetchUserMembershipsByCollectionGroup(fakeDbForCg, 'devotee-many');
    assert.equal(memberships?.size, 12);
    assert.equal(memberships?.get('ctr-12')?.status, 'pending');

    // 4. GET /api/centers/shared/[shareToken] returns ETag + short public Cache-Control and 304 on If-None-Match
    const adminActor = { uid: 'etag-admin', name: 'Admin', isAdmin: true };
    const createCtr = await postCentersRoute(
      makeJsonReq(
        'http://localhost/api/centers',
        'POST',
        { name: 'ETag Test Center', city: 'Austin', joinMode: 'invite_code' },
        adminActor,
      ),
    );
    const { center } = (await createCtr.json()) as { center: { id: string } };
    const createSess = await postSessionsRoute(
      makeJsonReq(
        `http://localhost/api/centers/${center.id}/sessions`,
        'POST',
        { title: 'Live ETag Bhajans', sessionDate: '2026-12-10', shareAccess: 'view' },
        adminActor,
      ),
      { params: Promise.resolve({ centerId: center.id }) },
    );
    const { session } = (await createSess.json()) as { session: { id: string; shareToken: string } };
    const firstGet = await getSharedSessionRoute(
      makeJsonReq(`http://localhost/api/centers/shared/${session.shareToken}`, 'GET'),
      { params: Promise.resolve({ shareToken: session.shareToken }) },
    );
    assert.equal(firstGet.status, 200);
    const etag = firstGet.headers.get('etag');
    assert.ok(etag && etag.startsWith('W/"'));
    assert.equal(firstGet.headers.get('cache-control'), LIVE_SESSION_CACHE_CONTROL);

    const payload = (await firstGet.json()) as Parameters<typeof computeSharedSessionEtag>[0];
    assert.equal(computeSharedSessionEtag(payload), etag);

    const condReq = new NextRequest(
      `http://localhost/api/centers/shared/${session.shareToken}`,
      { method: 'GET', headers: { 'If-None-Match': etag! } },
    );
    const secondGet = await getSharedSessionRoute(condReq, {
      params: Promise.resolve({ shareToken: session.shareToken }),
    });
    assert.equal(secondGet.status, 304);
  });
});
