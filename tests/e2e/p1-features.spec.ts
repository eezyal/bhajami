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

    // Phase 4: Shared live session API emits ETag + short CDN cache-control and honors If-None-Match -> 304
    const sharedRes1 = await request.get('/api/centers/shared/e2e-shared-session-1');
    expect(sharedRes1.status()).toBe(200);
    const sharedEtag = sharedRes1.headers()['etag'];
    expect(sharedEtag).toMatch(/^W\/"[a-f0-9]+"$/);
    expect(sharedRes1.headers()['cache-control']).toContain('s-maxage=4');

    const sharedRes2 = await request.get('/api/centers/shared/e2e-shared-session-1', {
      headers: { 'If-None-Match': sharedEtag },
    });
    expect(sharedRes2.status()).toBe(304);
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
    expect(rangeRes.headers()['x-content-type-options']).toBe('nosniff');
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
    // Outbox HTML email preview must be sandboxed inside `<iframe sandbox="">` (XSS lockdown)
    const sandboxIframe = page.locator('iframe[sandbox=""]').first();
    await expect(sandboxIframe).toBeVisible();
    expect(await sandboxIframe.getAttribute('srcdoc')).toContain('Telugu');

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
    const shareRes = await request.post('/api/share/playlists', {
      headers: { 'x-bhajami-local-uid': 'e2e-playlist-creator' },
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

  test('P1-8: App Feedback dialog & no-PII daily activity ring buffer submission', async ({
    page,
    isMobile,
    e2eEnv: _e2eEnv,
  }) => {
    await page.goto('/');
    await waitForAppReady(page);

    // Open App Feedback from Desktop footer or Mobile brand menu
    if (isMobile) {
      await page.getByRole('button', { name: /bhaJamISai menu/i }).click();
      await page.getByRole('button', { name: 'App Feedback', exact: true }).click();
    } else {
      await page.getByRole('button', { name: 'App Feedback', exact: true }).click();
    }

    const heading = page.getByRole('heading', { name: /App Feedback & Crash Report/i });
    await expect(heading).toBeVisible();

    // Verify generous inner padding, viewport margins, and zero horizontal overflow on both Desktop & Mobile
    const dialog = page.locator('dialog[open]');
    const inner = dialog.locator('.dialog-inner');
    await expect(inner).toBeVisible();

    const padding = await inner.evaluate((el) => {
      const cs = getComputedStyle(el);
      return {
        top: parseFloat(cs.paddingTop),
        right: parseFloat(cs.paddingRight),
        bottom: parseFloat(cs.paddingBottom),
        left: parseFloat(cs.paddingLeft),
      };
    });
    expect(padding.top).toBeGreaterThanOrEqual(16);
    expect(padding.right).toBeGreaterThanOrEqual(16);
    expect(padding.bottom).toBeGreaterThanOrEqual(16);
    expect(padding.left).toBeGreaterThanOrEqual(16);

    const overflowCheck = await dialog.evaluate((el) => ({
      scrollWidth: el.scrollWidth,
      clientWidth: el.clientWidth,
      viewportWidth: window.innerWidth,
    }));
    expect(overflowCheck.scrollWidth).toBeLessThanOrEqual(overflowCheck.clientWidth + 1);

    const dialogBox = await dialog.boundingBox();
    const titleBox = await heading.boundingBox();
    const selectBox = await page.locator('#app-feedback-category').boundingBox();
    const messageBox = await page.locator('#app-feedback-message').boundingBox();
    const submitBox = await page.getByRole('button', { name: 'Send Feedback', exact: true }).boundingBox();
    expect(dialogBox).toBeTruthy();
    expect(titleBox).toBeTruthy();
    expect(selectBox).toBeTruthy();
    expect(messageBox).toBeTruthy();
    expect(submitBox).toBeTruthy();

    expect(dialogBox!.x).toBeGreaterThanOrEqual(8);
    expect(dialogBox!.x + dialogBox!.width).toBeLessThanOrEqual(overflowCheck.viewportWidth - 8);
    expect(titleBox!.y - dialogBox!.y).toBeGreaterThanOrEqual(16);
    expect(dialogBox!.y + dialogBox!.height - (submitBox!.y + submitBox!.height)).toBeGreaterThanOrEqual(16);

    for (const childBox of [titleBox!, selectBox!, messageBox!, submitBox!]) {
      expect(childBox.x - dialogBox!.x).toBeGreaterThanOrEqual(16);
      expect(dialogBox!.x + dialogBox!.width - (childBox.x + childBox.width)).toBeGreaterThanOrEqual(16);
    }

    await page.getByText(/Preview attached diagnostic log/i).click();
    const logPreview = await page.locator('dialog[open] pre').textContent();
    expect(logPreview).toContain('"act": "boot"');
    expect(logPreview).not.toContain('@');

    await page.locator('#app-feedback-category').selectOption('suggestion');
    await page.locator('#app-feedback-message').fill('E2E test: Love the Telugu transliteration switch!');

    const postPromise = page.waitForResponse(
      (res) => res.url().includes('/api/feedback') && res.request().method() === 'POST',
    );
    await page.getByRole('button', { name: 'Send Feedback', exact: true }).click();
    const postRes = await postPromise;
    expect(postRes.status()).toBe(201);
    await expect(page.getByText(/Thank you — your feedback has been received!/i)).toBeVisible();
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

  test('P1-13: Admin Workbench Metrics Dashboard & App Feedback Triage Tab', async ({
    page,
    isMobile,
    e2eEnv: _e2eEnv,
  }) => {
    test.skip(isMobile, 'Admin workbench triage workflow runs in desktop project');

    await page.goto('/admin/corrections');
    await waitForAppReady(page);

    // 1. Metrics Tab renders Live Users, DAU/WAU/MAU, and ad-blocker-proof Signed-In Script chart
    await page.getByRole('tab', { name: /^Metrics$/i }).click();
    await expect(page.getByRole('heading', { name: /Live Traffic & Script Metrics/i })).toBeVisible();
    await expect(page.getByText(/LIVE NOW \(GA4 REALTIME\)/i)).toBeVisible();
    await expect(page.getByText(/Signed-In Script Preferences/i)).toBeVisible();
    await expect(page.getByText(/14 devotees/i)).toBeVisible();

    // 2. App Feedback Tab displays seeded report, expands no-PII activity log, and triages status
    await page.getByRole('tab', { name: /App Feedback/i }).click();
    await expect(page.getByRole('heading', { name: /App Feedback & Crash Triage/i })).toBeVisible();
    const seededCard = page
      .locator('#admin-panel-app_feedback article')
      .filter({ hasText: 'Seeded E2E feedback report' })
      .first();
    await expect(seededCard).toBeVisible();

    // Expand collapsible daily activity log viewer on the seeded feedback item
    await seededCard.getByRole('button', { name: /View Attached Daily Activity Log/i }).click();
    await expect(seededCard.locator('pre')).toContainText('[script]');

    // Add triage note and transition new -> reviewed -> resolved
    const noteInput = seededCard.locator('#fb-note-fb_e2e_seed_001');
    await noteInput.fill('Verified in E2E triage test');

    const reviewPatch = page.waitForResponse(
      (res) =>
        res.url().includes('/api/feedback/fb_e2e_seed_001') && res.request().method() === 'PATCH',
    );
    await seededCard.getByRole('button', { name: 'Mark Reviewed', exact: true }).click();
    expect((await reviewPatch).status()).toBe(200);
    await expect(seededCard.locator('.badge-info-requested')).toHaveText('reviewed');

    const resolvePatch = page.waitForResponse(
      (res) =>
        res.url().includes('/api/feedback/fb_e2e_seed_001') && res.request().method() === 'PATCH',
    );
    await seededCard.getByRole('button', { name: 'Mark Resolved', exact: true }).click();
    expect((await resolvePatch).status()).toBe(200);
    await expect(seededCard.locator('.badge-verified')).toHaveText('resolved');
  });
});
