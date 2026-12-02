import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { NextRequest } from 'next/server';
import { projectSelectedSessionSlotsToSlideshowItems } from '@bhajami/shared';
import { GET as getCentersRoute, POST as postCentersRoute } from '../src/app/api/centers/route';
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
  actorHeaders: { uid?: string; name?: string; isAdmin?: boolean } = {},
): NextRequest {
  const headers: Record<string, string> = {};
  if (body !== undefined) {
    headers['content-type'] = 'application/json';
  }
  if (actorHeaders.uid) headers['x-bhajami-local-uid'] = actorHeaders.uid;
  if (actorHeaders.name) headers['x-bhajami-local-name'] = actorHeaders.name;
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
    assert.equal(slideshowItems[0].customPitch, '2');
  });
});
