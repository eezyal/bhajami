import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { NextRequest } from 'next/server';
import {
  aggregateSignedInUserDocs,
  clearAdminMetricsCacheForTest,
  fetchGa4MetricsSnapshot,
  getAdminMetricsDashboard,
  parseGa4RealtimeResponse,
  parseGa4ScriptUsageResponse,
  parseGa4TrendResponse,
} from '../src/lib/admin-metrics';
import {
  loadVisitorMetricsSummary,
  recordFirstPartyVisit,
} from '../src/lib/visitor-metrics';
import { visitPingLimiter } from '../src/lib/request-security';
import { buildAppFeedbackRecord, saveAppFeedback } from '../src/lib/feedback-store';
import { GET as getAdminMetricsRoute } from '../src/app/api/admin/metrics/route';
import { POST as postVisitRoute } from '../src/app/api/metrics/visit/route';
import { GET as getFeedbackRoute } from '../src/app/api/feedback/route';
import { PATCH as patchFeedbackByIdRoute } from '../src/app/api/feedback/[id]/route';

const ORIGINAL_ENV = { ...process.env };
const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bhajami-phase5-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  clearAdminMetricsCacheForTest();
  visitPingLimiter.clear();
  for (const key of Object.keys(process.env)) {
    if (!(key in ORIGINAL_ENV)) delete process.env[key];
  }
  Object.assign(process.env, ORIGINAL_ENV);
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('Phase 5 Admin Metrics Dashboard & App Feedback Triage APIs', () => {
  it('parses GA4 Realtime, DAU/WAU/MAU 30-day trend, and script usage responses cleanly', async () => {
    const rt = parseGa4RealtimeResponse({
      rows: [
        { dimensionValues: [{ value: 'web' }], metricValues: [{ value: '42' }] },
        { dimensionValues: [{ value: 'iOS' }], metricValues: [{ value: '15' }] },
        { dimensionValues: [{ value: 'Android' }], metricValues: [{ value: '23' }] },
      ],
    });
    assert.deepEqual(rt, {
      totalActiveUsers: 80,
      webUsers: 42,
      iosUsers: 15,
      androidUsers: 23,
      otherUsers: 0,
    });

    const trend = parseGa4TrendResponse({
      rows: [
        {
          dimensionValues: [{ value: '20261205' }],
          metricValues: [{ value: '120' }, { value: '500' }, { value: '1400' }],
        },
        {
          dimensionValues: [{ value: '20261206' }],
          metricValues: [{ value: '185' }, { value: '620' }, { value: '1520' }],
        },
      ],
    });
    assert.deepEqual(trend.summary, { dau: 185, wau: 620, mau: 1520 });
    assert.equal(trend.trend30d.length, 2);
    assert.equal(trend.trend30d[1].date, '2026-12-06');

    const scripts = parseGa4ScriptUsageResponse({
      rows: [
        { dimensionValues: [{ value: 'telugu' }], metricValues: [{ value: '310' }, { value: '95' }] },
        { dimensionValues: [{ value: 'roman' }], metricValues: [{ value: '700' }, { value: '240' }] },
        { dimensionValues: [{ value: '(not set)' }], metricValues: [{ value: '50' }, { value: '10' }] },
      ],
    });
    assert.equal(scripts.length, 2);
    assert.equal(scripts[0].script, 'roman');
    assert.equal(scripts[1].script, 'telugu');

    let ga4Calls = 0;
    const mockFetch = (async (input: string | URL, init?: RequestInit) => {
      ga4Calls++;
      const url = String(input);
      const bodyStr = String(init?.body || '');
      if (url.endsWith(':runRealtimeReport')) {
        return new Response(
          JSON.stringify({
            rows: [{ dimensionValues: [{ value: 'web' }], metricValues: [{ value: '11' }] }],
          }),
          { status: 200 },
        );
      }
      if (bodyStr.includes('active1DayUsers')) {
        return new Response(
          JSON.stringify({
            rows: [
              {
                dimensionValues: [{ value: '20261206' }],
                metricValues: [{ value: '300' }, { value: '1200' }, { value: '4500' }],
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({
          rows: [
            { dimensionValues: [{ value: 'devanagari' }], metricValues: [{ value: '88' }, { value: '44' }] },
          ],
        }),
        { status: 200 },
      );
    }) as typeof fetch;

    const snap = await fetchGa4MetricsSnapshot({
      propertyId: '987654321',
      accessTokenOverride: 'test-token',
      fetchImpl: mockFetch,
    });
    assert.equal(snap.configured, true);
    assert.equal(snap.realtime.webUsers, 11);
    assert.equal(snap.summary.mau, 4500);
    assert.equal(snap.scriptUsage['7d'][0]?.script, 'devanagari');
    assert.equal(ga4Calls, 5);
  });

  it('caches GET /api/admin/metrics for 5 minutes, reads signedInSummary, and enforces admin auth in cloud mode', async () => {
    const dir = makeTempDir();
    process.env.DISABLE_CLOUD_FIRESTORE_SYNC = '1';
    process.env.BHAJAMI_DATA_DIR = dir;
    delete process.env.GA4_PROPERTY_ID;

    fs.writeFileSync(
      path.join(dir, 'admin-metrics-summary.json'),
      JSON.stringify({
        updatedAt: '2026-12-06T07:37:00Z',
        totalUsers: 42,
        scriptCounts: { roman: 25, telugu: 10, devanagari: 7 },
        themeCounts: { 'sacred-parchment': 20 },
        activeLast7d: 18,
        activeLast30d: 35,
      }),
    );

    const first = await getAdminMetricsDashboard();
    assert.equal(first.fromCache, false);
    assert.equal(first.ga4.configured, false);
    assert.equal(first.signedIn.totalUsers, 42);
    assert.equal(first.signedIn.scriptCounts.telugu, 10);
    assert.equal(first.visitors.totalUnique, 0);

    const second = await getAdminMetricsDashboard();
    assert.equal(second.fromCache, true);

    const routeRes = await getAdminMetricsRoute(
      new NextRequest('http://localhost/api/admin/metrics?refresh=1', { method: 'GET' }),
    );
    assert.equal(routeRes.status, 200);
    const routeJson = (await routeRes.json()) as {
      fromCache: boolean;
      signedIn: { totalUsers: number };
      visitors: { totalUnique: number };
    };
    assert.equal(routeJson.fromCache, false);
    assert.equal(routeJson.signedIn.totalUsers, 42);
    assert.equal(routeJson.visitors.totalUnique, 0);

    // Cloud mode blocks unauthenticated callers with 401
    delete process.env.DISABLE_CLOUD_FIRESTORE_SYNC;
    process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID = 'saibhajanverse';
    process.env.NEXT_PUBLIC_FIREBASE_API_KEY = 'fake-api-key';
    const unauthRes = await getAdminMetricsRoute(
      new NextRequest('http://localhost/api/admin/metrics', { method: 'GET' }),
    );
    assert.equal(unauthRes.status, 401);
  });

  it('triages App Feedback via PATCH /api/feedback/[id] with admin auth enforcement', async () => {
    const dir = makeTempDir();
    process.env.DISABLE_CLOUD_FIRESTORE_SYNC = '1';
    process.env.BHAJAMI_DATA_DIR = dir;

    const built = buildAppFeedbackRecord({
      category: 'bug',
      message: 'Audio seek bar briefly lagged on Safari.',
      platform: 'web_mobile',
      appVersion: '0.2.0',
      route: '/?bhajan=test',
      activityLog: {
        version: 1,
        date: '2026-12-06',
        events: [{ t: '12:00:00', act: 'boot', d: { platform: 'web_mobile' } }],
      },
    });
    assert.equal(built.ok, true);
    if (!built.ok) return;
    await saveAppFeedback(built.record);

    // Filter GET ?status=new
    const listNewRes = await getFeedbackRoute(
      new NextRequest('http://localhost/api/feedback?status=new', { method: 'GET' }),
    );
    assert.equal(listNewRes.status, 200);
    const listNewJson = (await listNewRes.json()) as { feedback: Array<{ id: string; status: string }> };
    assert.equal(listNewJson.feedback.length, 1);
    assert.equal(listNewJson.feedback[0].status, 'new');

    // Invalid status -> 400
    const badStatusRes = await patchFeedbackByIdRoute(
      new NextRequest(`http://localhost/api/feedback/${built.record.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'archived' }),
      }),
      { params: Promise.resolve({ id: built.record.id }) },
    );
    assert.equal(badStatusRes.status, 400);

    // Transition new -> reviewed -> resolved
    const revRes = await patchFeedbackByIdRoute(
      new NextRequest(`http://localhost/api/feedback/${built.record.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'reviewed', adminNote: 'Investigating Safari range seek' }),
      }),
      { params: Promise.resolve({ id: built.record.id }) },
    );
    assert.equal(revRes.status, 200);
    const revJson = (await revRes.json()) as { feedback: { status: string; adminNote: string } };
    assert.equal(revJson.feedback.status, 'reviewed');
    assert.equal(revJson.feedback.adminNote, 'Investigating Safari range seek');

    const resvRes = await patchFeedbackByIdRoute(
      new NextRequest(`http://localhost/api/feedback/${built.record.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'resolved', adminNote: 'Fixed in commit 65f2bcd' }),
      }),
      { params: Promise.resolve({ id: built.record.id }) },
    );
    assert.equal(resvRes.status, 200);
    const resvJson = (await resvRes.json()) as { feedback: { status: string; adminNote: string } };
    assert.equal(resvJson.feedback.status, 'resolved');

    // Missing ID -> 404
    const missingRes = await patchFeedbackByIdRoute(
      new NextRequest('http://localhost/api/feedback/fb_nonexistent', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'reviewed' }),
      }),
      { params: Promise.resolve({ id: 'fb_nonexistent' }) },
    );
    assert.equal(missingRes.status, 404);

    // Cloud mode enforces 401 for unauthenticated PATCH
    delete process.env.DISABLE_CLOUD_FIRESTORE_SYNC;
    process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID = 'saibhajanverse';
    process.env.NEXT_PUBLIC_FIREBASE_API_KEY = 'fake-api-key';
    const unauthPatch = await patchFeedbackByIdRoute(
      new NextRequest(`http://localhost/api/feedback/${built.record.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'resolved' }),
      }),
      { params: Promise.resolve({ id: built.record.id }) },
    );
    assert.equal(unauthPatch.status, 401);
  });

  it('validates POST /api/metrics/visit, deduplicates same-day pings, and tracks multi-day returning visitors', async () => {
    const dir = makeTempDir();
    process.env.DISABLE_CLOUD_FIRESTORE_SYNC = '1';
    process.env.BHAJAMI_DATA_DIR = dir;

    const badReq = new NextRequest('http://localhost/api/metrics/visit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ visitorId: 'short' }),
    });
    const badRes = await postVisitRoute(badReq);
    assert.equal(badRes.status, 400);

    const emptyReq = new NextRequest('http://localhost/api/metrics/visit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    const emptyRes = await postVisitRoute(emptyReq);
    assert.equal(emptyRes.status, 400);

    // Valid route call
    const okReq = new NextRequest('http://localhost/api/metrics/visit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        visitorId: 'visitor_alpha_1234567890',
        platform: 'web_desktop',
        script: 'roman',
      }),
    });
    const okRes = await postVisitRoute(okReq);
    assert.equal(okRes.status, 200);
    const okJson = (await okRes.json()) as { ok: boolean; counted: boolean; isNewVisitor: boolean };
    assert.equal(okJson.ok, true);
    assert.equal(okJson.counted, true);
    assert.equal(okJson.isNewVisitor, true);

    // Repeat ping on same day -> counted: false
    const repeatRes = await postVisitRoute(
      new NextRequest('http://localhost/api/metrics/visit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ visitorId: 'visitor_alpha_1234567890', platform: 'web_desktop' }),
      }),
    );
    const repeatJson = (await repeatRes.json()) as { counted: boolean; isNewVisitor: boolean };
    assert.equal(repeatJson.counted, false);
    assert.equal(repeatJson.isNewVisitor, false);

    // Reset local store and test multi-day deterministic counting with explicit dates
    const dir2 = makeTempDir();
    process.env.BHAJAMI_DATA_DIR = dir2;
    const day1 = new Date('2026-12-07T10:00:00Z');
    const day2 = new Date('2026-12-08T10:00:00Z');

    const p1 = await recordFirstPartyVisit({
      visitorId: 'visitor_beta_1234567890',
      platform: 'web_desktop',
      now: day1,
    });
    assert.deepEqual(p1, { ok: true, counted: true, isNewVisitor: true, day: '2026-12-07' });

    const p1Dup = await recordFirstPartyVisit({
      visitorId: 'visitor_beta_1234567890',
      platform: 'web_desktop',
      now: day1,
    });
    assert.deepEqual(p1Dup, { ok: true, counted: false, isNewVisitor: false, day: '2026-12-07' });

    const p2Return = await recordFirstPartyVisit({
      visitorId: 'visitor_beta_1234567890',
      platform: 'web_desktop',
      now: day2,
    });
    assert.deepEqual(p2Return, { ok: true, counted: true, isNewVisitor: false, day: '2026-12-08' });

    const p2New = await recordFirstPartyVisit({
      visitorId: 'visitor_gamma_1234567890',
      platform: 'web_mobile',
      now: day2,
    });
    assert.deepEqual(p2New, { ok: true, counted: true, isNewVisitor: true, day: '2026-12-08' });

    const summary = await loadVisitorMetricsSummary(day2);
    assert.equal(summary.totalUnique, 2);
    assert.equal(summary.activeToday, 2);
    assert.equal(summary.activeLast7d, 2);
    assert.equal(summary.activeLast30d, 2);
    assert.deepEqual(summary.byPlatform, { web_desktop: 1, web_mobile: 1 });
    assert.deepEqual(summary.trend30d, [
      { date: '2026-12-07', count: 1 },
      { date: '2026-12-08', count: 2 },
    ]);

    const dashboard = await getAdminMetricsDashboard({ forceRefresh: true });
    assert.equal(dashboard.visitors.totalUnique, 2);
  });

  it('aggregates nested preferences.theme, activeLast1d/7d/30d, listeners, favorites, and signupsByDay', () => {
    const now = new Date('2026-12-08T12:00:00Z');
    const summary = aggregateSignedInUserDocs(
      [
        {
          preferredScript: 'telugu',
          preferences: { theme: 'stillness-minimal' },
          createdAt: '2026-12-08T01:00:00Z',
          updatedAt: '2026-12-08T10:00:00Z',
          recentlyPlayed: ['b1'],
          favorites: ['b1', 'b2'],
        },
        {
          preferences: { preferredScript: 'Devanagari', theme: 'dawn-warmth' },
          createdAt: '2026-12-06T09:00:00Z',
          lastLoginAt: '2026-12-06T09:00:00Z',
          recentlyPlayed: ['b3'],
          favorites: [],
        },
        {
          theme: 'heritage-reverence',
          createdAt: '2026-11-20T09:00:00Z',
          updatedAt: '2026-11-20T09:00:00Z',
        },
      ],
      now,
      'live',
    );

    assert.equal(summary.source, 'live');
    assert.equal(summary.totalUsers, 3);
    assert.equal(summary.activeLast1d, 1);
    assert.equal(summary.activeLast7d, 2);
    assert.equal(summary.activeLast30d, 3);
    assert.equal(summary.activeListeners, 2);
    assert.equal(summary.usersWithFavorites, 1);
    assert.deepEqual(summary.scriptCounts, { telugu: 1, devanagari: 1, roman: 1 });
    assert.deepEqual(summary.themeCounts, {
      'stillness-minimal': 1,
      'dawn-warmth': 1,
      'heritage-reverence': 1,
    });
    assert.deepEqual(summary.signupsByDay, [
      { date: '2026-11-20', count: 1 },
      { date: '2026-12-06', count: 1 },
      { date: '2026-12-08', count: 1 },
    ]);
  });
});
