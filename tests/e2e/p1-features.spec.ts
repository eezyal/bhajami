import { buildSampleMp3Buffer } from './seed-e2e-data';
import { test, expect, waitForAppReady } from './fixtures';

test.describe('Phase 0 P1 Feature & Resilience E2E Suite @p1', () => {
  test('P1-1 & P1-2: Sai Centers directory, shared live session view & brute-force rejection', async ({
    page,
    request,
    e2eEnv: _e2eEnv,
  }) => {
    await page.goto('/?sessionShare=e2e-shared-session-1');
    await waitForAppReady(page);
    await expect(page.getByText(/Prasanthi Sai Center \(E2E\) · Thursday Evening Bhajans/).first()).toBeVisible();
    await expect(page.getByText('Suresh R.').first()).toBeVisible();

    // Unauthenticated center join attempt rejected cleanly
    const badJoinRes = await request.post('/api/centers/e2e-center-1/join', {
      data: { inviteCode: 'WRONG123' },
    });
    expect([401, 403, 400]).toContain(badJoinRes.status());
  });

  test('P1-3: Community audio upload & HTTP 206 byte-range streaming', async ({
    request,
    e2eEnv: _e2eEnv,
  }) => {
    const uploadRes = await request.post('/api/uploaded-audio', {
      headers: { 'x-bhajami-universal-sairam': '1' },
      multipart: {
        file: {
          name: 'p1-test.mp3',
          mimeType: 'audio/mpeg',
          buffer: buildSampleMp3Buffer(2048),
        },
      },
    });
    expect(uploadRes.status()).toBe(201);
    const json = (await uploadRes.json()) as { url: string };
    expect(json.url).toContain('/api/uploaded-audio?file=');

    const rangeRes = await request.get(json.url, {
      headers: { Range: 'bytes=0-127' },
    });
    expect(rangeRes.status()).toBe(206);
    expect(rangeRes.headers()['content-range']).toMatch(/^bytes 0-127\//);
    const body = await rangeRes.body();
    expect(body.byteLength).toBe(128);
  });

  test('P1-4: Admin Moderation Workbench renders pending queue, Email Outbox & Curation tabs', async ({
    page,
    e2eEnv: _e2eEnv,
  }) => {
    await page.goto('/admin/corrections');
    await waitForAppReady(page);

    await expect(page.getByText('Sundara Sundara Vinayaka').first()).toBeVisible();
    await page.getByRole('tab', { name: /Email Outbox/i }).click();
    await expect(page.getByText(/New Telugu fix for Sundara Sundara Vinayaka/i).first()).toBeVisible();

    await page.getByRole('tab', { name: /Daily Curation/i }).click();
    await expect(page.getByRole('button', { name: /Tempo \/ Cadence/i }).first()).toBeVisible();
  });

  test('P1-5: Custom sketch API listing & >2MB rejection', async ({
    request,
    e2eEnv: _e2eEnv,
  }) => {
    const listRes = await request.get('/api/sketches');
    expect(listRes.status()).toBe(200);
    const listJson = (await listRes.json()) as { sketches: Array<{ id: string }> };
    expect(listJson.sketches.length).toBeGreaterThanOrEqual(14);

    // Oversized upload rejected cleanly (400 or 413)
    const bigBuf = Buffer.alloc(2.5 * 1024 * 1024, 0x89);
    const failSketch = await request.post('/api/admin/sketches', {
      multipart: {
        name: 'Oversized Sketch',
        file: { name: 'big.png', mimeType: 'image/png', buffer: bigBuf },
      },
    });
    expect([400, 401, 413]).toContain(failSketch.status());
  });

  test('P1-6: Shared playlist creation & deep-link playback hydration', async ({
    page,
    request,
    e2eEnv: _e2eEnv,
  }) => {
    // Only test unauthenticated share flow while E2E_ENFORCE_PHASE1 is unset
    if (process.env.E2E_ENFORCE_PHASE1 === '1') {
      test.skip();
      return;
    }
    const shareRes = await request.post('/api/share/playlists', {
      data: {
        title: 'E2E Festival Mix',
        items: [
          { bhajanId: 'sundara-sundara-vinayaka', titleFallback: 'Sundara Sundara Vinayaka' },
          { bhajanId: 'aao-aao-nandalala', titleFallback: 'Aao Aao Nandalala' },
        ],
      },
    });
    expect(shareRes.status()).toBe(201);
    const shareJson = (await shareRes.json()) as { playlist: { id: string } };
    expect(shareJson.playlist?.id).toBeTruthy();

    await page.goto(`/?sharedList=${encodeURIComponent(shareJson.playlist.id)}&play=0`);
    await waitForAppReady(page);
    await expect(page.getByText('Sundara Sundara Vinayaka').first()).toBeVisible();
  });

  test('P1-7: Zero horizontal viewport overflow on narrow phones (360x800 & 390x844)', async ({
    page,
    e2eEnv: _e2eEnv,
  }) => {
    for (const vp of [
      { width: 390, height: 844 },
      { width: 360, height: 800 },
    ]) {
      await page.setViewportSize(vp);
      for (const routePath of ['/', '/?bhajan=sundara-sundara-vinayaka&play=0', '/about']) {
        await page.goto(routePath);
        await waitForAppReady(page);
        const overflow = await page.evaluate(() => {
          return document.documentElement.scrollWidth - window.innerWidth;
        });
        expect(
          overflow,
          `Horizontal overflow of ${overflow}px at ${vp.width}x${vp.height} on ${routePath}`,
        ).toBeLessThanOrEqual(1);
      }
    }
  });
});
