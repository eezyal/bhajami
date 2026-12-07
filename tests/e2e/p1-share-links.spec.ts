import type { Locator, Page, Route } from '@playwright/test';
import { test, expect, waitForAppReady } from './fixtures';

/**
 * P1 share-link fidelity suite: a shared bhajan / playlist link must open exactly what the
 * sender saw (script, dual script, aspect ratio, slide, paused position) and must never show a
 * misleading "Pause" while the browser is still blocking unmuted autoplay.
 */

const PROJECTOR_RATIO_STORAGE_KEY = 'bhajami_projector_ratio_v1';

/**
 * Realistic YouTube IFrame API double. `playVideo()` only starts playback after a real (trusted)
 * pointer/touch/key gesture on the page, mirroring Chrome/Safari unmuted-autoplay policy.
 * (`navigator.userActivation` can't be used: Playwright's `page.evaluate` grants activation.)
 */
async function installAutoplayPolicyYouTubeDouble(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const gestureState = { active: false };
    for (const type of ['pointerdown', 'touchend', 'keydown']) {
      window.addEventListener(
        type,
        (ev) => {
          if (ev.isTrusted) gestureState.active = true;
        },
        { capture: true },
      );
    }
    type YTEvent = { target: unknown; data?: number };
    type YTOptions = {
      playerVars?: Record<string, number | string>;
      events?: {
        onReady?: (ev: YTEvent) => void;
        onStateChange?: (ev: YTEvent) => void;
      };
    };
    function FakePlayer(this: Record<string, unknown>, _el: unknown, opts: YTOptions) {
      const self = this;
      const events = opts?.events ?? {};
      let state = -1;
      let time = Number(opts?.playerVars?.start ?? 0) || 0;
      const emit = (next: number) => {
        state = next;
        events.onStateChange?.({ target: self, data: next });
      };
      self.playVideo = () => {
        if (gestureState.active) emit(1);
      };
      self.pauseVideo = () => {
        if (state === 1) emit(2);
      };
      self.stopVideo = () => undefined;
      self.destroy = () => undefined;
      self.seekTo = (sec: number) => {
        time = sec;
      };
      self.loadVideoById = (args: { startSeconds?: number }) => {
        time = args?.startSeconds ?? 0;
        (self.playVideo as () => void)();
      };
      self.cueVideoById = (args: { startSeconds?: number }) => {
        time = args?.startSeconds ?? 0;
        state = 5;
      };
      self.getPlayerState = () => state;
      self.getCurrentTime = () => time;
      self.getDuration = () => 240;
      self.setPlaybackRate = () => undefined;
      self.getAvailablePlaybackRates = () => [0.5, 1, 1.5, 2];
      setTimeout(() => events.onReady?.({ target: self }), 20);
    }
    (window as unknown as { YT: unknown }).YT = { Player: FakePlayer };
  });
}

/** Captures share URLs from the Web Share API instead of opening the OS share sheet. */
async function captureShares(page: Page): Promise<void> {
  await page.addInitScript(() => {
    (window as unknown as { __sharedUrls: string[] }).__sharedUrls = [];
    Object.defineProperty(navigator, 'share', {
      configurable: true,
      value: async (data: { url?: string }) => {
        (window as unknown as { __sharedUrls: string[] }).__sharedUrls.push(data?.url ?? '');
      },
    });
  });
}

async function lastSharedUrl(page: Page): Promise<URL> {
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __sharedUrls: string[] }).__sharedUrls.length))
    .toBeGreaterThan(0);
  const raw = await page.evaluate(() => {
    const urls = (window as unknown as { __sharedUrls: string[] }).__sharedUrls;
    return urls[urls.length - 1];
  });
  return new URL(raw);
}

/** Serves a bhajan with a single embeddable YouTube recording (240 s) so playback state is deterministic. */
async function routeYouTubeOnlyBhajan(page: Page, bhajanId: string): Promise<void> {
  await page.route(`**/api/bhajans/${bhajanId}*`, async (route: Route) => {
    const response = await route.fetch();
    const json = (await response.json()) as { bhajan?: Record<string, unknown> };
    if (json.bhajan) {
      json.bhajan.recordings = [
        {
          id: 'yt_share_test',
          label: 'Share Test YouTube Recording',
          collection: 'youtube_community',
          youtubeVideoId: 'dQw4w9WgXcQ',
          durationSec: 240,
          embeddable: true,
        },
      ];
      delete json.bhajan.defaultRecordingId;
    }
    await route.fulfill({ response, contentType: 'application/json', body: JSON.stringify(json) });
  });
}

function projectorDialog(page: Page): Locator {
  return page.getByRole('dialog', { name: /Lyrics projection/i });
}

/** The real transport Play/Pause button (excludes the "Tap anywhere to play" pill). */
function transportToggle(dialog: Locator): Locator {
  return dialog.locator('button.btn[data-play-toggle="true"]').first();
}

async function selectProjectionScript(dialog: Locator, label: RegExp): Promise<void> {
  const select = dialog.locator('select[aria-label="Projection script"]');
  if ((await select.count()) > 0) {
    const value = await select.evaluate(
      (el: HTMLSelectElement, src: string) =>
        Array.from(el.options).find((o) => new RegExp(src, 'i').test(o.text))?.value ?? '',
      label.source,
    );
    expect(value, `No projection script option matching ${label}`).not.toBe('');
    await select.selectOption(value);
    return;
  }
  await dialog.getByRole('group', { name: 'Projection script' }).getByRole('button', { name: label }).click();
}

async function selectedProjectionScriptLabel(dialog: Locator): Promise<string> {
  const select = dialog.locator('select[aria-label="Projection script"]');
  if ((await select.count()) > 0) {
    return select.evaluate((el: HTMLSelectElement) => el.options[el.selectedIndex]?.text ?? '');
  }
  return (
    (await dialog
      .getByRole('group', { name: 'Projection script' })
      .locator('button[aria-pressed="true"]')
      .textContent()) ?? ''
  );
}

test.describe('P1 Share-link fidelity & honest autoplay @p1', () => {
  test('P1-9: Projector share link carries script, dual script, aspect ratio & paused position and restores them', async ({
    page,
    isMobile,
    e2eEnv: _e2eEnv,
  }) => {
    test.skip(isMobile, 'Sender controls live in the desktop projector top bar');
    await installAutoplayPolicyYouTubeDouble(page);
    await captureShares(page);
    await routeYouTubeOnlyBhajan(page, 'sundara-sundara-vinayaka');

    await page.goto('/?bhajan=sundara-sundara-vinayaka&mode=projector&play=0');
    await waitForAppReady(page);
    const dialog = projectorDialog(page);
    await expect(dialog).toBeVisible();

    // Sender: Telugu script + Dual Script + 16:9 + paused at 1:15
    await selectProjectionScript(dialog, /Telugu/);
    const dualBtn = dialog.getByRole('button', { name: 'Dual Script' });
    await dualBtn.click();
    await expect(dualBtn).toHaveAttribute('aria-pressed', 'true');
    const ratioGroup = dialog.getByRole('group', { name: 'Projector aspect ratio' });
    await ratioGroup.getByRole('button', { name: '16:9' }).click();
    await expect(ratioGroup.getByRole('button', { name: '16:9' })).toHaveAttribute('aria-pressed', 'true');

    const seek = dialog.getByLabel('Seek playback position');
    await expect(seek).toBeEnabled();
    await expect(seek).toHaveAttribute('max', '240');
    await seek.fill('75');
    await expect(seek).toHaveValue('75');
    await expect(transportToggle(dialog)).toHaveText('▶ Play');

    await dialog.getByRole('button', { name: '↗ Share' }).click();
    const shared = await lastSharedUrl(page);
    expect(shared.searchParams.get('bhajan')).toBe('sundara-sundara-vinayaka');
    expect(shared.searchParams.get('mode')).toBe('projector');
    expect(shared.searchParams.get('script')).toBe('telugu');
    expect(shared.searchParams.get('dual')).toBe('1');
    expect(shared.searchParams.get('ratio')).toBe('16x9');
    expect(shared.searchParams.get('t')).toBe('75');
    expect(shared.searchParams.get('play')).toBe('0');

    // Recipient: reset the locally-saved ratio so only the link can restore 16:9
    await page.evaluate((key) => localStorage.setItem(key, 'auto'), PROJECTOR_RATIO_STORAGE_KEY);
    await page.goto(`${shared.pathname}${shared.search}`);
    await waitForAppReady(page);
    const recipient = projectorDialog(page);
    await expect(recipient).toBeVisible();

    await expect.poll(() => selectedProjectionScriptLabel(recipient)).toMatch(/Telugu/);
    await expect(recipient.getByRole('button', { name: 'Dual Script' })).toHaveAttribute('aria-pressed', 'true');
    await expect(
      recipient.getByRole('group', { name: 'Projector aspect ratio' }).getByRole('button', { name: '16:9' }),
    ).toHaveAttribute('aria-pressed', 'true');
    const recipientSeek = recipient.getByLabel('Seek playback position');
    await expect(recipientSeek).toHaveValue('75');
    await expect(recipientSeek).toHaveAttribute('aria-valuetext', '1:15 of 4:00');

    // Paused link opens paused at 1:15; Play resumes from there
    const toggle = transportToggle(recipient);
    await expect(toggle).toHaveText('▶ Play');
    await toggle.click();
    await expect(toggle).toHaveText('⏸ Pause');
    await expect(recipientSeek).toHaveValue('75');
  });

  test('P1-10: Shared projector link shows Play + tap-to-start while autoplay is blocked, never a false Pause', async ({
    page,
    e2eEnv: _e2eEnv,
  }) => {
    await installAutoplayPolicyYouTubeDouble(page);
    await routeYouTubeOnlyBhajan(page, 'sundara-sundara-vinayaka');

    await page.goto('/?bhajan=sundara-sundara-vinayaka&mode=projector&play=1');
    await waitForAppReady(page);
    const dialog = projectorDialog(page);
    await expect(dialog).toBeVisible();
    const toggle = transportToggle(dialog);

    // Autoplay was requested but no user gesture yet: honest Play state + tap prompt
    await expect(toggle).toHaveAccessibleName(/Play$/);
    const pill = dialog.locator('.slideshow-autoplay-pill');
    await expect(pill).toBeVisible({ timeout: 8_000 });
    await expect(pill).toHaveText(/Tap anywhere to play/);
    await expect(toggle).toHaveAccessibleName(/Play$/);
    await expect(toggle).not.toHaveAccessibleName(/Pause/);

    // A single tap starts real playback and flips the control to Pause
    await pill.click();
    await expect(toggle).toHaveAccessibleName(/Pause$/);
    await expect(pill).toBeHidden();

    // Labels are plain Play / Pause (no "Audio"/"Video" suffix)
    const name = (await toggle.getAttribute('aria-label')) ?? (await toggle.textContent()) ?? '';
    expect(name).not.toMatch(/Audio|Video/);
  });

  test('P1-11: Playlist projector share carries current slide, script & aspect ratio and restores them', async ({
    page,
    isMobile,
    e2eEnv: _e2eEnv,
  }) => {
    test.skip(isMobile, 'Sender controls live in the desktop projector top bar');
    await captureShares(page);

    await page.goto('/?playlist=aao-aao-nandalala,sundara-sundara-vinayaka&mode=projector&play=0');
    await waitForAppReady(page);
    const dialog = projectorDialog(page);
    await expect(dialog).toBeVisible();

    await dialog.getByRole('button', { name: 'Next Bhajan ▶' }).click();
    await expect(dialog.locator('.slideshow-title')).toHaveText(/Sundara Sundara Vinayaka/);
    await selectProjectionScript(dialog, /Telugu/);
    const ratioGroup = dialog.getByRole('group', { name: 'Projector aspect ratio' });
    await ratioGroup.getByRole('button', { name: '6:4' }).click();

    await dialog.getByRole('button', { name: '↗ Share' }).click();
    const shared = await lastSharedUrl(page);
    expect(shared.searchParams.get('playlist')).toBe('aao-aao-nandalala,sundara-sundara-vinayaka');
    expect(shared.searchParams.get('mode')).toBe('projector');
    expect(shared.searchParams.get('i')).toBe('1');
    expect(shared.searchParams.get('script')).toBe('telugu');
    expect(shared.searchParams.get('ratio')).toBe('6x4');

    await page.evaluate((key) => localStorage.setItem(key, 'auto'), PROJECTOR_RATIO_STORAGE_KEY);
    await page.goto(`${shared.pathname}${shared.search}`);
    await waitForAppReady(page);
    const recipient = projectorDialog(page);
    await expect(recipient).toBeVisible();
    await expect(recipient.locator('.slideshow-title')).toHaveText(/Sundara Sundara Vinayaka/);
    await expect(recipient.locator('.slideshow-deck-badge')).toHaveText(/2\/2/);
    await expect.poll(() => selectedProjectionScriptLabel(recipient)).toMatch(/Telugu/);
    await expect(
      recipient.getByRole('group', { name: 'Projector aspect ratio' }).getByRole('button', { name: '6:4' }),
    ).toHaveAttribute('aria-pressed', 'true');
  });

  test('P1-12: Saved shared-playlist link (sharedList) honors slide, script, dual script & ratio params', async ({
    page,
    request,
    isMobile,
    e2eEnv: _e2eEnv,
  }) => {
    test.skip(isMobile, 'Projector toggles asserted via the desktop top bar');
    const shareRes = await request.post('/api/share/playlists', {
      headers: { 'x-bhajami-local-uid': 'e2e-share-fidelity' },
      data: {
        title: 'E2E Share Fidelity Mix',
        items: [
          { bhajanId: 'aao-aao-nandalala', titleFallback: 'Aao Aao Nandalala' },
          { bhajanId: 'sundara-sundara-vinayaka', titleFallback: 'Sundara Sundara Vinayaka' },
        ],
      },
    });
    expect(shareRes.status()).toBe(201);
    const { playlist } = (await shareRes.json()) as { playlist: { id: string } };

    await page.evaluate((key) => localStorage.setItem(key, 'auto'), PROJECTOR_RATIO_STORAGE_KEY).catch(
      () => undefined,
    );
    await page.goto(
      `/?sharedList=${encodeURIComponent(playlist.id)}&mode=projector&play=0&i=1&script=telugu&dual=1&ratio=6x4`,
    );
    await waitForAppReady(page);
    const dialog = projectorDialog(page);
    await expect(dialog).toBeVisible();
    await expect(dialog.locator('.slideshow-title')).toHaveText(/Sundara Sundara Vinayaka/);
    await expect(dialog.locator('.slideshow-deck-badge')).toHaveText(/E2E Share Fidelity Mix · 2\/2/);
    await expect.poll(() => selectedProjectionScriptLabel(dialog)).toMatch(/Telugu/);
    await expect(dialog.getByRole('button', { name: 'Dual Script' })).toHaveAttribute('aria-pressed', 'true');
    await expect(
      dialog.getByRole('group', { name: 'Projector aspect ratio' }).getByRole('button', { name: '6:4' }),
    ).toHaveAttribute('aria-pressed', 'true');
  });

  test('P1-14: Social media OpenGraph card & WhatsApp crawler share preview (site, bhajan & projector)', async ({
    request,
    isMobile,
    e2eEnv: _e2eEnv,
  }) => {
    test.skip(isMobile, 'HTTP metadata contract is viewport-independent');

    // 1. Site root includes OpenGraph & Twitter card image tags + valid <300KB PNG asset
    const homeRes = await request.get('/');
    expect(homeRes.status()).toBe(200);
    const homeHtml = await homeRes.text();
    expect(homeHtml).toContain('property="og:image"');
    expect(homeHtml).toContain('og-share.png');
    expect(homeHtml).toContain('name="twitter:card" content="summary_large_image"');

    const staticOgRes = await request.get('/images/brand/og-share.png');
    expect(staticOgRes.status()).toBe(200);
    expect(staticOgRes.headers()['content-type']).toContain('image/png');
    const staticOgBytes = await staticOgRes.body();
    expect(staticOgBytes.byteLength).toBeGreaterThan(10_000);
    expect(staticOgBytes.byteLength).toBeLessThan(300_000);

    // 2. Dynamic /api/og renders crisp <300KB PNG for projector shares
    const dynOgRes = await request.get('/api/og?mode=projector&title=Aao+Aao+Nandalala');
    expect(dynOgRes.status()).toBe(200);
    expect(dynOgRes.headers()['content-type']).toContain('image/png');
    const dynOgBytes = await dynOgRes.body();
    expect(dynOgBytes.byteLength).toBeGreaterThan(10_000);
    expect(dynOgBytes.byteLength).toBeLessThan(300_000);

    // 3. WhatsApp crawler requesting a shared bhajan projector link receives dynamic OG metadata
    const waRes = await request.get('/?bhajan=aao-aao-nandalala&mode=projector', {
      headers: { 'user-agent': 'WhatsApp/2.23.20.0' },
    });
    expect(waRes.status()).toBe(200);
    const waHtml = await waRes.text();
    expect(waHtml).toContain('Aao Aao Nandalala (Projector)');
    expect(waHtml).toContain('/api/og?');
    expect(waHtml).toContain('mode=projector');
  });

  test('P1-15: Projector auto dual-column, dual-language pagination, and meaning Read more callout', async ({
    page,
    isMobile,
    e2eEnv: _e2eEnv,
  }) => {
    test.skip(isMobile, 'Desktop projector layout geometry and dual-language pagination');

    const longMeaning =
      'O Lord Sai Nandalala, embodiment of eternal divine love and bliss, come dance gracefully in the sanctuary of our hearts, filling every corner of our lives with peace, devotion, righteousness, and unwavering surrender at Your lotus feet always and forevermore.';
    const hugeRomanLines = [
      'Aao Aao Nandalala Part One Line 1',
      'Radha Madhava Gopala Line 2',
      'Brindavana Sanchara Line 3',
      'Murali Manohara Line 4',
      '',
      'Devaki Nandana Gopala Line 5',
      'Yashoda Bala Krishna Line 6',
      'Shyama Sundara Mohana Line 7',
      'Sai Gopala Parthi Natha Line 8',
      '',
      'Panduranga Vitthala Line 9',
      'Pandhari Natha Vitthala Line 10',
      'Bhakta Vatsala Dayala Line 11',
      'Karuna Sagara Sai Line 12',
      '',
      'Jaya Jaya Gopala Part Two Final Line 13',
      'Jaya Jaya Nandalala Final Line 14',
      'Jaya Jaya Sai Rama Final Line 15',
      'Om Sai Ram Final Line 16',
    ];
    const hugeDevaLines = hugeRomanLines.map((line, i) =>
      line === '' ? '' : `आओ आओ नन्दलाल पंक्ति ${i + 1} साई गोपाल`,
    );

    await page.route('**/api/bhajans/aao-aao-nandalala*', async (route) => {
      const response = await route.fetch();
      const json = (await response.json()) as {
        bhajan: { meaning?: string; lyricsSets?: Array<{ language: string; script: string; lines: string[] }> };
      };
      json.bhajan.meaning = longMeaning;
      json.bhajan.lyricsSets = [
        { language: 'Hindi / Sanskrit', script: 'roman', lines: hugeRomanLines },
        { language: 'Devanagari', script: 'devanagari', lines: hugeDevaLines },
      ];
      await route.fulfill({ response, json });
    });

    await page.goto('/?bhajan=aao-aao-nandalala&mode=projector&play=0');
    await waitForAppReady(page);
    const dialog = projectorDialog(page);
    await expect(dialog).toBeVisible();

    // 1. Regular mode with huge lyrics automatically switches to balanced 2-column layout
    const lyricsGrid = dialog.locator('.slideshow-lyrics-grid');
    await expect(lyricsGrid).toHaveAttribute('data-projector-layout', 'single_script_dual_column');
    await expect(dialog.locator('.slideshow-lyrics-col')).toHaveCount(2);

    // 2. First line is visible and NEVER clipped behind the title/metadata header
    const headBox = await dialog.locator('.slideshow-head').boundingBox();
    const firstLine = dialog.locator('.slideshow-lyric-line').first();
    await expect(firstLine).toContainText('Aao Aao Nandalala Part One Line 1');
    const firstLineBox = await firstLine.boundingBox();
    expect(headBox).not.toBeNull();
    expect(firstLineBox).not.toBeNull();
    expect(firstLineBox!.y).toBeGreaterThanOrEqual(headBox!.y + headBox!.height - 2);

    // 3. Wordy meaning is truncated with "Read more" -> opens callout -> "Go back to Slide" escapes back
    const readMoreBtn = dialog.getByRole('button', { name: 'Read more' });
    await expect(readMoreBtn).toBeVisible();
    await readMoreBtn.click();
    const meaningCallout = dialog.locator('.slideshow-meaning-callout-backdrop');
    await expect(meaningCallout).toBeVisible();
    await expect(meaningCallout).toContainText('unwavering surrender at Your lotus feet always and forevermore.');
    await meaningCallout.getByRole('button', { name: /Go back to Slide/i }).click();
    await expect(meaningCallout).toBeHidden();

    // 4. Dual Script mode on huge lyrics paginates into Part 1 -> Part 2 across both languages
    await dialog.getByRole('button', { name: 'Dual Script' }).click();
    await expect(lyricsGrid).toHaveAttribute('data-projector-layout', 'dual_script_paginated');
    await expect(dialog.locator('.slideshow-part-indicator')).toContainText('Part 1 of');
    await expect(dialog.locator('.slideshow-lyrics-col').first()).toContainText('Part One Line 1');
    await expect(dialog.locator('.slideshow-lyrics-col').nth(1)).toContainText('पंक्ति 1');

    // Advance to Part 2 and verify final verse appears cleanly
    await dialog.locator('.slideshow-part-bar').getByRole('button', { name: /Part 2/i }).click();
    await expect(dialog.locator('.slideshow-part-indicator')).toContainText('Part 2 of');
    await expect(dialog.locator('.slideshow-lyrics-col').first()).toContainText('Part Two Final Line 13');
    await expect(dialog.locator('.slideshow-lyrics-col').nth(1)).toContainText('पंक्ति 19');
  });
});
