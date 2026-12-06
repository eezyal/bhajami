import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  ACTIVITY_LOG_VERSION,
  MAX_ACTIVITY_LOG_BYTES,
  MAX_ACTIVITY_LOG_EVENTS,
  appendDailyActivityEvent,
  createEmptyDailyActivityLog,
  sanitizeActivityDetails,
  sanitizeDailyActivityLogPayload,
} from '../src/activity-log';

describe('Phase 1 privacy-safe daily activity ring buffer', () => {
  it('rolls over automatically at midnight UTC and resets prior-day events', () => {
    const day1 = new Date('2026-12-05T23:59:50.000Z');
    const day2 = new Date('2026-12-06T00:00:05.000Z');

    let log = createEmptyDailyActivityLog(day1);
    log = appendDailyActivityEvent(log, { act: 'boot', d: { platform: 'web_desktop' } }, day1);
    log = appendDailyActivityEvent(log, { act: 'nav', d: { view: 'stream' } }, day1);
    assert.equal(log.date, '2026-12-05');
    assert.equal(log.events.length, 2);

    // Midnight UTC rollover clears previous day's events
    log = appendDailyActivityEvent(log, { act: 'bhajan_open', d: { bhajanId: 'aao-aao-nandalala' } }, day2);
    assert.equal(log.date, '2026-12-06');
    assert.equal(log.events.length, 1);
    assert.equal(log.events[0].act, 'bhajan_open');
    assert.equal(log.events[0].t, '00:00:05');
  });

  it('enforces the 100-event ring buffer cap and <= 16 KB serialized byte limit', () => {
    const now = new Date('2026-12-06T12:00:00.000Z');
    let log = createEmptyDailyActivityLog(now);
    for (let i = 0; i < 140; i++) {
      log = appendDailyActivityEvent(
        log,
        {
          act: 'bhajan_open',
          d: {
            bhajanId: `bhajan-item-${String(i).padStart(3, '0')}`,
            script: 'telugu',
            route: '/stream',
            ms: i * 10,
          },
        },
        now,
      );
    }

    assert.ok(log.events.length <= MAX_ACTIVITY_LOG_EVENTS);
    assert.equal(log.events[log.events.length - 1].d?.bhajanId, 'bhajan-item-139');
    assert.ok(Buffer.byteLength(JSON.stringify(log), 'utf-8') <= MAX_ACTIVITY_LOG_BYTES);
  });

  it('strips non-allowlisted keys and redacts emails, JWTs, and sensitive query parameters', () => {
    const cleaned = sanitizeActivityDetails({
      platform: 'web_mobile',
      view: 'home',
      route: '/centers?invite=SECRET123&email=devotee@example.com',
      errorName: 'devotee@example.com leaked',
      digest: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.sig',
      // Disallowed PII keys MUST be dropped completely
      email: 'devotee@example.com',
      displayName: 'Suresh',
      uid: 'uid_secret_123',
      query: 'my private search query',
      inviteCode: 'ABC12345',
    });

    assert.ok(cleaned);
    assert.equal(cleaned.platform, 'web_mobile');
    assert.equal(cleaned.view, 'home');
    assert.equal(cleaned.route, '/centers');
    assert.equal(cleaned.errorName, '[redacted]');
    assert.equal(cleaned.digest, '[redacted]');
    assert.equal('email' in cleaned, false);
    assert.equal('displayName' in cleaned, false);
    assert.equal('uid' in cleaned, false);
    assert.equal('query' in cleaned, false);
    assert.equal('inviteCode' in cleaned, false);
  });

  it('sanitizes untrusted JSON activityLog payloads on the server before storage', () => {
    const sanitized = sanitizeDailyActivityLogPayload({
      version: ACTIVITY_LOG_VERSION,
      date: '2026-12-06',
      events: [
        {
          t: '14:22:01',
          act: 'search',
          d: {
            resultCount: 12,
            hasFacet: true,
            searchText: 'SHOULD BE DROPPED',
            submitterEmail: 'should@drop.com',
          },
        },
        {
          t: '99:99:99',
          act: 'injected_action',
          d: { view: 'home' },
        },
      ],
    });

    assert.ok(sanitized);
    assert.equal(sanitized.date, '2026-12-06');
    assert.equal(sanitized.events.length, 1);
    assert.equal(sanitized.events[0].act, 'search');
    assert.deepEqual(sanitized.events[0].d, { resultCount: 12, hasFacet: true });

    // Invalid date string normalizes cleanly to YYYY-MM-DD and non-objects return null
    const normalized = sanitizeDailyActivityLogPayload({ version: 1, date: 'not-a-date', events: [] });
    assert.ok(normalized);
    assert.match(normalized.date, /^\d{4}-\d{2}-\d{2}$/);
    assert.equal(sanitizeDailyActivityLogPayload('not-an-object'), null);
    assert.equal(sanitizeDailyActivityLogPayload([]), null);
  });
});
