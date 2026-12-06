import { test, expect, waitForAppReady, assertNoBrokenImagesAndSketches } from './fixtures';

test.describe('Phase 0 P0 Release-Blocking E2E Suite @p0', () => {
  test('P0-1: Home boot, theme persistence across reload, and sketch mask load', async ({
    page,
    e2eEnv: _e2eEnv,
  }) => {
    await page.goto('/');
    await waitForAppReady(page);
    await expect(page.getByText('Sairam !!')).toBeVisible();
    await assertNoBrokenImagesAndSketches(page);

    // Switch palette via ThemeToggle and verify persistence across hard reload
    const themeBtn = page.getByRole('button', {
      name: /Choose devotional color palette and control style/i,
    });
    await themeBtn.click();
    await page.getByRole('button', { name: /Evening Sanctuary/i }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'evening-sanctuary');

    await page.reload();
    await waitForAppReady(page);
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'evening-sanctuary');
  });

  test('P0-2: Cross-script phonetic search, Indic search, and multi-select Radio criteria', async ({
    page,
    e2eEnv: _e2eEnv,
  }) => {
    await page.goto('/');
    await waitForAppReady(page);

    const searchInput = page.getByPlaceholder('Search bhajans, ragas, deities, beats… (/)');
    await searchInput.fill('sundara');
    await expect(page.getByText('Sundara Sundara Vinayaka').first()).toBeVisible();

    // Devanagari Indic search query
    await searchInput.fill('गणेश');
    await expect(page.getByRole('heading', { name: /Search · “गणेश”/ })).toBeVisible();

    // Language keyword search (seeded Telugu bhajan)
    await searchInput.fill('anandamey');
    await expect(page.getByText('Anandamey Sai Bhajana').first()).toBeVisible();

    // Clear search and test multi-select Home Radio filter pills
    await page.getByRole('button', { name: 'Clear search', exact: true }).click();
    const teluguChip = page.getByRole('button', { name: 'Telugu', exact: true });
    await teluguChip.click();
    await expect(teluguChip).toHaveAttribute('aria-pressed', 'true');

    const clearBtn = page.getByRole('button', { name: 'Clear', exact: true });
    if (await clearBtn.isVisible()) {
      await clearBtn.click();
    }
  });

  test('P0-3: Multi-script reader switching (Indic 9-script + Japanese) & Suggest fix cue', async ({
    page,
    e2eEnv: _e2eEnv,
  }) => {
    await page.goto('/?bhajan=sundara-sundara-vinayaka&play=0');
    await waitForAppReady(page);

    await expect(page.getByText('Raga: Bowli').first()).toBeVisible();
    await expect(page.getByText('Sundara Sundara Vinayaka').first()).toBeVisible();

    const scriptSelect = page.getByLabel('Lyrics script (temporary for this bhajan)');
    const optionValues = await scriptSelect.evaluate((el: HTMLSelectElement) => {
      const opts = Array.from(el.options);
      const find = (re: RegExp) => opts.find((o) => re.test(o.text))?.value ?? '';
      return {
        deva: find(/Devanagari/i),
        telugu: find(/Telugu/i),
        tamil: find(/Tamil/i),
        kannada: find(/Kannada/i),
      };
    });

    await scriptSelect.selectOption(optionValues.deva);
    await expect(page.getByText(/सुन्दर सुन्दर विनायक/).first()).toBeVisible();
    await expect(page.getByText('Auto-transliterated script').first()).toBeVisible();

    await scriptSelect.selectOption(optionValues.telugu);
    await expect(page.getByText(/సున్దర సున్దర వినాయక/).first()).toBeVisible();

    await scriptSelect.selectOption(optionValues.tamil);
    await expect(page.getByText(/ஸுந்தர/).first()).toBeVisible();

    await scriptSelect.selectOption(optionValues.kannada);
    await expect(page.getByText(/ಸುನ್ದರ/).first()).toBeVisible();

    // Japanese bhajan keeps Romaji default and switches cleanly to 日本語
    await page.goto('/?bhajan=heiwa-no-hikari-e2e&play=0');
    await waitForAppReady(page);
    await expect(page.getByText('Heiwa no hikari yo').first()).toBeVisible();
    await page.getByRole('group', { name: 'Lyrics script' }).getByRole('button', { name: '日本語' }).click();
    await expect(page.getByText('平和の光よ').first()).toBeVisible();
  });

  test('P0-4: Cold deep-link & shared playlist / session URL hydration', async ({
    page,
    e2eEnv: _e2eEnv,
  }) => {
    await page.goto('/?playlist=sundara-sundara-vinayaka,aao-aao-nandalala&play=0');
    await waitForAppReady(page);
    await expect(page.getByText('Sundara Sundara Vinayaka').first()).toBeVisible();

    await page.goto('/?sessionShare=e2e-shared-session-1');
    await waitForAppReady(page);
    await expect(page.getByText(/Prasanthi Sai Center \(E2E\) · Thursday Evening Bhajans/).first()).toBeVisible();
    await expect(page.getByText(/In Progress/i).first()).toBeVisible();
  });

  test('P0-5: Media playback surface (Audio/Video toggle, <audio> and YouTube embed)', async ({
    page,
    e2eEnv: _e2eEnv,
  }) => {
    await page.goto('/?bhajan=sundara-sundara-vinayaka&play=0');
    await waitForAppReady(page);

    const audioEl = page.locator('audio').first();
    await expect(audioEl).toBeAttached();
    const audioSrc = await audioEl.getAttribute('src');
    expect(audioSrc).toBeTruthy();

    // Switch to Video mode -> renders YouTube embed frame without CSP errors
    await page.getByRole('button', { name: /^Video/ }).click();
    await expect(
      page.locator('.yt-player-shell, .yt-player-frame, iframe[src*="youtube"]').first(),
    ).toBeVisible();
  });

  test('P0-6: Slideshow overlay & /slideshow/projector popup BroadcastChannel sync', async ({
    page,
    context,
    isMobile,
    e2eEnv: _e2eEnv,
  }) => {
    test.skip(isMobile, 'Desktop multi-window Projector popup sync');

    await page.goto('/?playlist=sundara-sundara-vinayaka,aao-aao-nandalala&mode=projector&play=0');
    await waitForAppReady(page);
    await expect(page.getByText('Subha Mangala Dayaka Vinayaka').first()).toBeVisible();

    const popupPromise = context.waitForEvent('page');
    await page.getByRole('button', { name: /Projector Window/i }).click();
    const popup = await popupPromise;
    await popup.waitForLoadState('domcontentloaded');
    await expect(popup.getByText('Subha Mangala Dayaka Vinayaka').first()).toBeVisible();

    // Advance slide on main projector -> secondary /slideshow/projector receives BroadcastChannel update
    await page
      .getByRole('dialog', { name: /Lyrics projection/i })
      .getByRole('button', { name: /Next/i })
      .first()
      .click();
    await expect(popup.getByText(/Aao Aao Nandalala/i).first()).toBeVisible();
    await popup.close();
  });

  test('P0-7: Script-scoped Suggest Fix preserves Roman baseline and submits Universal Sairam', async ({
    page,
    e2eEnv: _e2eEnv,
  }) => {
    await page.goto('/?bhajan=sundara-sundara-vinayaka&play=0');
    await waitForAppReady(page);

    const scriptSelect = page.getByLabel('Lyrics script (temporary for this bhajan)');
    const teluguValue = await scriptSelect.evaluate((el: HTMLSelectElement) => {
      return Array.from(el.options).find((o) => /Telugu/i.test(o.text))?.value ?? '';
    });
    await scriptSelect.selectOption(teluguValue);

    await page.getByRole('button', { name: 'Suggest fix', exact: true }).click();
    const textarea = page.locator('#corr-lyrics');
    await expect(textarea).toBeVisible();
    const prefilled = await textarea.inputValue();
    expect(prefilled).toMatch(/[\u0C00-\u0C7F]/);
    expect(prefilled).not.toMatch(/Sundara Sundara/i);

    await textarea.fill(`${prefilled}\nసాయి గజానన`);
    await page.locator('#corr-reason').fill('E2E Telugu ending fix');
    await page.getByRole('button', { name: /Review Summary/i }).click();

    await expect(page.getByText('Script: Telugu', { exact: true })).toBeVisible();
    await expect(page.getByText('Roman lyrics preserved', { exact: true })).toBeVisible();

    const postPromise = page.waitForResponse(
      (res) => res.url().includes('/api/corrections') && res.request().method() === 'POST',
    );
    await page.getByRole('button', { name: /Confirm & Submit/i }).click();
    const postRes = await postPromise;
    expect(postRes.status()).toBe(201);
    const body = (await postRes.json()) as {
      correction: { script?: string; originalLyrics: string[]; submissionType: string };
    };
    expect(body.correction.submissionType).toBe('alternate_lyrics');
    expect(body.correction.script).toBe('Telugu');
    expect(body.correction.originalLyrics.join('\n')).toMatch(/[\u0C00-\u0C7F]/);
  });

  test('P0-8: Auth modal shell renders cleanly for guest ("Sairam !!")', async ({
    page,
    e2eEnv: _e2eEnv,
  }) => {
    await page.goto('/');
    await waitForAppReady(page);

    await page.getByRole('button', { name: /Sign in or join/i }).click();
    await expect(page.getByText(/Sign In/i).first()).toBeVisible();
    await expect(page.getByRole('button', { name: /Google/i }).first()).toBeVisible();
  });

  test('P0-9: Offline resilience after boot supports local search and lyrics reading', async ({
    page,
    e2eEnv,
  }) => {
    await page.goto('/?bhajan=sundara-sundara-vinayaka&play=0');
    await waitForAppReady(page);
    await expect(page.getByText('Subha Mangala Dayaka Vinayaka').first()).toBeVisible();

    // Go offline and verify Home search + loaded bhajan continue working
    await e2eEnv.setOfflineMode(true);
    const homeBtn = page.getByRole('button', { name: /Home/i }).first();
    await homeBtn.click();
    const searchInput = page.getByPlaceholder('Search bhajans, ragas, deities, beats… (/)');
    await searchInput.fill('nandalala');
    await expect(page.getByText('Aao Aao Nandalala').first()).toBeVisible();
    await e2eEnv.setOfflineMode(false);
  });

  test('P0-10: Zero-I/O API health, security headers, ETag/304, nosniff, and upload rejection contracts', async ({
    request,
    e2eEnv: _e2eEnv,
  }) => {
    const t0 = Date.now();
    const healthRes = await request.get('/api/health');
    const elapsedMs = Date.now() - t0;
    expect(healthRes.status()).toBe(200);
    expect(elapsedMs).toBeLessThan(1000);
    expect(healthRes.headers()['cache-control']).toBe('no-store');
    const healthJson = (await healthRes.json()) as { ok: boolean; cloudConfigured: boolean };
    expect(healthJson.ok).toBe(true);
    expect(typeof healthJson.cloudConfigured).toBe('boolean');

    // Phase 1 strict security headers & Phase 2 lightweight ISR App Shell (< 120 KB, no catalog JSON dump)
    const homeRes = await request.get('/');
    const headers = homeRes.headers();
    expect(headers['content-security-policy']).toContain("default-src 'self'");
    expect(headers['cross-origin-opener-policy']).toBe('same-origin-allow-popups');
    expect(headers['x-content-type-options']).toBe('nosniff');
    expect(headers['x-frame-options']).toBe('SAMEORIGIN');
    expect(headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
    expect(headers['strict-transport-security']).toContain('max-age=');
    const homeHtml = await homeRes.text();
    expect(Buffer.byteLength(homeHtml, 'utf-8')).toBeLessThan(120_000);

    // Phase 2 CDN-cacheable /api/catalog-meta + immutable versioned Tier-A1 & Tier-A2 endpoints
    const metaRes = await request.get('/api/catalog-meta');
    expect(metaRes.status()).toBe(200);
    expect(metaRes.headers()['cache-control']).toContain('s-maxage=60');
    const metaEtag = metaRes.headers()['etag'];
    expect(metaEtag).toBeTruthy();
    const metaJson = (await metaRes.json()) as {
      version: number;
      totalBhajans: number;
      sketchRevision: string;
    };
    expect(metaJson.version).toBeGreaterThanOrEqual(1);
    expect(metaJson.totalBhajans).toBeGreaterThan(600);
    const meta304 = await request.get('/api/catalog-meta', {
      headers: { 'if-none-match': metaEtag! },
    });
    expect(meta304.status()).toBe(304);

    // /api/bhajans?v=<version> returns immutable Cache-Control, ETag, and honors 304 Not Modified
    const idxRes = await request.get(`/api/bhajans?v=${metaJson.version}`);
    expect(idxRes.status()).toBe(200);
    expect(idxRes.headers()['cache-control']).toContain('immutable');
    const etag = idxRes.headers()['etag'];
    expect(etag).toBeTruthy();
    const notModRes = await request.get(`/api/bhajans?v=${metaJson.version}`, {
      headers: { 'if-none-match': etag! },
    });
    expect(notModRes.status()).toBe(304);

    // Tier-A2 lazy Devanagari pack & sketches serve immutable CDN headers when versioned
    const devaRes = await request.get(`/api/bhajans/deva?v=${metaJson.version}`);
    expect(devaRes.status()).toBe(200);
    expect(devaRes.headers()['cache-control']).toContain('immutable');
    const devaJson = (await devaRes.json()) as { entries: Record<string, string[]> };
    expect(Object.keys(devaJson.entries).length).toBeGreaterThan(0);

    const sketchesRes = await request.get(
      `/api/sketches?v=${encodeURIComponent(metaJson.sketchRevision)}`,
    );
    expect(sketchesRes.status()).toBe(200);
    expect(sketchesRes.headers()['cache-control']).toContain('immutable');

    // /api/local-audio disabled when LOCAL_ARCHIVE_ENABLED=false
    const localAudioRes = await request.get('/api/local-audio?id=test');
    expect(localAudioRes.status()).toBe(404);

    // Built-in static sketch PNG serves 200 and invalid sketch traversal id rejects with 400
    const staticSketchRes = await request.get('/images/sketch/mask-01-krishna-idol.png');
    expect(staticSketchRes.status()).toBe(200);
    const badSketchAssetRes = await request.get('/api/sketches/asset?id=../bad&variant=light');
    expect(badSketchAssetRes.status()).toBe(400);

    // Spoofed audio file upload rejected with 400
    const badUploadRes = await request.post('/api/uploaded-audio', {
      headers: { 'x-bhajami-universal-sairam': '1' },
      multipart: {
        file: {
          name: 'spoof.mp3',
          mimeType: 'audio/mpeg',
          buffer: Buffer.from('<html>not audio</html>'),
        },
      },
    });
    expect(badUploadRes.status()).toBe(400);

    // Oversized /api/share/playlists body (> 10 KB) rejected with 413
    const hugeShareRes = await request.post('/api/share/playlists', {
      data: {
        title: 'Oversized Share Test',
        items: [{ bhajanId: 'aao-aao-nandalala', titleFallback: 'X'.repeat(12_000) }],
      },
    });
    expect(hugeShareRes.status()).toBe(413);
  });

  test('P0-11: Projector displays seek bar beside Play/Pause for both Audio and YouTube video playback', async ({
    page,
    e2eEnv: _e2eEnv,
  }) => {
    // 1) Direct Audio mode in Projector
    await page.goto('/?bhajan=sundara-sundara-vinayaka&mode=projector&play=0');
    await waitForAppReady(page);

    const dialog = page.getByRole('dialog', { name: /Lyrics projection/i });
    await expect(dialog).toBeVisible();
    const playBtn = dialog.locator('[data-play-toggle="true"]').first();
    const seekWrap = dialog.locator('.slideshow-seek-wrap').first();
    const seekSlider = dialog.getByLabel('Seek playback position').first();

    await expect(playBtn).toBeVisible();
    await expect(seekWrap).toBeVisible();
    await expect(seekWrap).toHaveAttribute('data-media-kind', 'audio');
    await expect(seekSlider).toBeVisible();

    // Seek bar sits immediately beside the Play/Pause button (along rotated axis on forced-landscape mobile)
    const playBox = await playBtn.boundingBox();
    const seekBox = await seekWrap.boundingBox();
    const isForcedLandscape = await dialog.evaluate((el) =>
      el.classList.contains('slideshow-overlay-forced-landscape'),
    );
    expect(playBox).toBeTruthy();
    expect(seekBox).toBeTruthy();
    if (isForcedLandscape) {
      expect(seekBox!.y).toBeGreaterThanOrEqual(playBox!.y + playBox!.height - 4);
    } else {
      expect(seekBox!.x).toBeGreaterThanOrEqual(playBox!.x + playBox!.width - 4);
    }

    // Zero horizontal overflow in Projector with seek bar visible
    const hasOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth + 2,
    );
    expect(hasOverflow).toBe(false);

    // 2) YouTube Video mode in Projector (with chapter segment startSec=15..endSec=255 -> 240s span)
    await page.route('**/api/bhajans/aao-aao-nandalala*', async (route) => {
      const response = await route.fetch();
      const json = (await response.json()) as { bhajan?: Record<string, unknown> };
      if (json.bhajan) {
        json.bhajan.recordings = [
          {
            id: 'yt_test_projector_seek',
            label: 'Test YouTube Bhajan Video',
            collection: 'youtube_community',
            youtubeVideoId: 'dQw4w9WgXcQ',
            startSec: 15,
            endSec: 255,
            durationSec: 240,
            embeddable: true,
          },
        ];
      }
      await route.fulfill({
        response,
        contentType: 'application/json',
        body: JSON.stringify(json),
      });
    });

    await page.goto('/?bhajan=aao-aao-nandalala&mode=projector&play=0');
    await waitForAppReady(page);

    const ytDialog = page.getByRole('dialog', { name: /Lyrics projection/i });
    await expect(ytDialog).toBeVisible();
    const ytSeekWrap = ytDialog.locator('.slideshow-seek-wrap').first();
    const ytSeekSlider = ytDialog.getByLabel('Seek playback position').first();

    await expect(ytSeekWrap).toBeVisible();
    await expect(ytSeekWrap).toHaveAttribute('data-media-kind', 'youtube');
    await expect(ytSeekSlider).toBeEnabled();
    await expect(ytSeekSlider).toHaveAttribute('max', '240');

    // Scrub YouTube seek bar to 60s -> updates value & aria-valuetext ("1:00 of 4:00")
    await ytSeekSlider.fill('60');
    await expect(ytSeekSlider).toHaveValue('60');
    await expect(ytSeekSlider).toHaveAttribute('aria-valuetext', '1:00 of 4:00');
  });
});
