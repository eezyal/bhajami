import type { Page } from '@playwright/test';
import { test, expect, waitForAppReady } from './fixtures';

const E2E_PERSONA_KEY = '__bhajami_e2e_persona';

async function enableLocalPersona(page: Page, persona: 'regular' | 'admin'): Promise<void> {
  await page.addInitScript(
    ({ key, value }) => {
      try {
        window.sessionStorage.setItem(key, value);
      } catch {
        // ignore
      }
    },
    { key: E2E_PERSONA_KEY, value: persona },
  );
}

test.describe('Signed-In Regular Devotee & Admin UI P0 Suite @p0', () => {
  test('P0-AUTH-1: Regular devotee sees personalized greeting, Liked tab, no Admin link, and is denied /admin/corrections', async ({
    page,
    isMobile,
    e2eEnv: _e2eEnv,
  }) => {
    await enableLocalPersona(page, 'regular');
    await page.goto('/');
    await waitForAppReady(page);

    await expect(page.locator('.home-devotional-greeting-title')).toHaveText('Sairam, Meera!');
    await expect(page.getByRole('link', { name: /Admin/i })).toHaveCount(0);

    // Liked tab is visible in primary nav (Desktop top nav or Mobile bottom nav)
    const likedTab = isMobile
      ? page.locator('.app-bottom-nav').getByRole('button', { name: /Liked/i })
      : page.locator('.app-nav-desktop').getByRole('button', { name: /Liked/i });
    await expect(likedTab).toBeVisible();

    // Direct navigation to /admin/corrections must block non-admin signed-in devotee
    await page.goto('/admin/corrections');
    await waitForAppReady(page);
    await expect(page.getByRole('tab', { name: /Email Outbox/i })).toHaveCount(0);
    await expect(page.getByText(/restricted|admin/i).first()).toBeVisible();
  });

  test('P0-AUTH-2: Regular devotee likes a bhajan, persists in Liked tab across reload, inspects Account sheet & signs out', async ({
    page,
    isMobile,
    e2eEnv: _e2eEnv,
  }) => {
    await enableLocalPersona(page, 'regular');
    await page.goto('/?bhajan=sundara-sundara-vinayaka&play=0');
    await waitForAppReady(page);

    const likeBtn = page.getByRole('button', { name: /^Like Sundara Sundara Vinayaka$/i }).first();
    await expect(likeBtn).toBeVisible();
    await likeBtn.click();

    // Navigate to Liked tab and confirm liked bhajan appears
    const likedTab = isMobile
      ? page.locator('.app-bottom-nav').getByRole('button', { name: /Liked/i })
      : page.locator('.app-nav-desktop').getByRole('button', { name: /Liked/i });
    await likedTab.click();
    await expect(page.getByText('Sundara Sundara Vinayaka').first()).toBeVisible();

    // Reload and verify Liked persistence
    await page.reload();
    await waitForAppReady(page);
    const likedTabAfter = isMobile
      ? page.locator('.app-bottom-nav').getByRole('button', { name: /Liked/i })
      : page.locator('.app-nav-desktop').getByRole('button', { name: /Liked/i });
    await likedTabAfter.click();
    await expect(page.getByText('Sundara Sundara Vinayaka').first()).toBeVisible();

    // Open Account dialog -> verify profile & sign out returns to guest "Sairam !!"
    await page.getByRole('button', { name: /Account|Meera/i }).first().click();
    await expect(page.getByText('meera.devotee@example.com')).toBeVisible();
    await expect(page.getByText(/My Suggestions/i).first()).toBeVisible();

    await page.getByRole('button', { name: /Sign Out/i }).click();
    await expect(page.locator('.home-devotional-greeting-title')).toHaveText('Sairam !!');
    await expect(likedTabAfter).toHaveCount(0);
  });

  test('P0-AUTH-3: Regular devotee submits attributed lyric suggestion (non-anonymous) & browses Centers', async ({
    page,
    isMobile,
    e2eEnv: _e2eEnv,
  }) => {
    await enableLocalPersona(page, 'regular');
    await page.goto('/?bhajan=aao-aao-nandalala&play=0');
    await waitForAppReady(page);

    // On mobile, Suggest lives inside the `⋯` More options sheet; on desktop it's directly visible
    if (isMobile) {
      await page.getByRole('button', { name: 'Filters, Share, and Suggest Change' }).click();
      await page
        .getByRole('region', { name: 'More stream options and filters' })
        .getByRole('button', { name: /Suggest/i })
        .click();
    } else {
      await page.getByRole('button', { name: /Suggest Change/i }).first().click();
    }
    await expect(page.locator('#corr-name')).toHaveValue('Meera Devotee');
    await expect(page.locator('#corr-email')).toHaveValue('meera.devotee@example.com');

    await page.locator('#corr-raga').fill('Bhimpalasi');
    await page.locator('#corr-reason').fill('Signed-in E2E metadata suggestion');
    await page.getByRole('button', { name: /Review Summary/i }).click();
    await expect(page.getByText('Submitter: Meera Devotee')).toBeVisible();

    const postPromise = page.waitForResponse(
      (res) => res.url().includes('/api/corrections') && res.request().method() === 'POST',
    );
    await page.getByRole('button', { name: /Confirm & Submit/i }).click();
    const postRes = await postPromise;
    expect(postRes.status()).toBe(201);
    const body = (await postRes.json()) as {
      correction: { submitterName: string; submitterUid: string | null };
    };
    expect(body.correction.submitterName).toBe('Meera Devotee');
    expect(body.correction.submitterUid).toBe('e2e-devotee-1');

    // Close dialog & verify Centers tab renders cleanly for signed-in devotee
    await page.getByRole('button', { name: /Done|Close/i }).first().click();
    const centersTab = isMobile
      ? page.locator('.app-bottom-nav').getByRole('button', { name: /Centers/i })
      : page.locator('.app-nav-desktop').getByRole('button', { name: /Centers/i });
    await centersTab.click();
    await expect(page.getByText(/Prasanthi Sai Center \(E2E\)/i).first()).toBeVisible();
  });

  test('P0-ADMIN-1: Admin sees Admin workbench link in header, approves a script-scoped fix, and inspects Outbox & Curation tabs', async ({
    page,
    request,
    e2eEnv: _e2eEnv,
  }) => {
    // Create an isolated correction specifically for this approval test so shared fixtures remain untouched
    const seedRes = await request.post('/api/corrections', {
      data: {
        bhajanId: 'aao-aao-nandalala',
        bhajanTitle: 'Aao Aao Nandalala',
        submissionType: 'alternate_lyrics',
        script: 'Telugu',
        proposedLyrics: ['ఆవో ఆవో నన్దలాలా', 'యశోదా కే బాల సాయి గోపాల'],
        reasonOrSource: 'E2E admin approval test',
        submitterName: 'Meera Devotee',
        submitterEmail: 'meera.devotee@example.com',
        submitterUid: 'e2e-devotee-1',
      },
    });
    expect(seedRes.status()).toBe(201);
    const seedJson = (await seedRes.json()) as { correction: { id: string } };
    const createdId = seedJson.correction.id;

    await enableLocalPersona(page, 'admin');
    await page.goto('/');
    await waitForAppReady(page);

    await expect(page.locator('.home-devotional-greeting-title')).toHaveText('Sairam, Srinivasa!');
    const adminLink = page.getByRole('link', { name: /Admin/i }).first();
    await expect(adminLink).toBeVisible();

    // Navigate directly to our isolated pending correction in the Admin Workbench
    await page.goto(`/admin/corrections?selected=${encodeURIComponent(createdId)}`);
    await waitForAppReady(page);
    await expect(page.getByText('Aao Aao Nandalala').first()).toBeVisible();
    await expect(page.getByText(/Meera Devotee/i).first()).toBeVisible();

    // Approve & Publish via Admin UI -> PATCH /api/corrections/:id returns 200
    const patchPromise = page.waitForResponse(
      (res) =>
        res.url().includes(`/api/corrections/${encodeURIComponent(createdId)}`) &&
        res.request().method() === 'PATCH',
    );
    await page.getByRole('button', { name: /Approve & Publish/i }).click();
    const patchRes = await patchPromise;
    expect(patchRes.status()).toBe(200);

    // Switch to Approved tab and verify the approved entry appears
    await page.getByRole('tab', { name: /Approved/i }).click();
    await expect(page.getByText('Aao Aao Nandalala').first()).toBeVisible();

    // Switch to Email Outbox and verify approval email renders inside sandboxed iframe
    await page.getByRole('tab', { name: /Email Outbox/i }).click();
    await expect(page.locator('iframe[sandbox=""]').first()).toBeVisible();

    // Exercise Pipeline Health, Center Requests, and Swami Sketches tabs with 0 errors
    await page.getByRole('tab', { name: /Pipeline Health/i }).click();
    await expect(page.getByText(/Catalog|Pipeline|Ingestion/i).first()).toBeVisible();

    await page.getByRole('tab', { name: /Center Requests/i }).click();
    await page.getByRole('tab', { name: /Swami Sketches/i }).click();
    await expect(page.getByText(/Swami|Sketch/i).first()).toBeVisible();
  });

  test('P0-AUTH-4: Signed-in devotee creates, renames, adds bhajans to, and plays personal playlists from Home (hidden for guests)', async ({
    page,
    e2eEnv: _e2eEnv,
  }) => {
    // 1. Signed-out guests do NOT see "My Playlists" on Home
    await page.goto('/');
    await waitForAppReady(page);
    await expect(page.getByRole('region', { name: 'My Playlists' })).toHaveCount(0);

    // 2. Signed-in regular devotee sees "My Playlists" shelf on Home
    await enableLocalPersona(page, 'regular');
    await page.goto('/');
    await waitForAppReady(page);

    const shelf = page.getByRole('region', { name: 'My Playlists' });
    await expect(shelf).toBeVisible();

    // 3. Create a named playlist right from Home
    await shelf.getByRole('button', { name: '+ New Playlist', exact: true }).click();
    await shelf.getByPlaceholder(/Playlist name/i).fill('Thursday Satsang');
    await shelf.getByPlaceholder(/Occasion or note/i).fill('Evening Choir');
    await shelf.getByRole('button', { name: 'Create Playlist', exact: true }).click();

    // Detail dialog opens automatically for the new playlist -> add a bhajan via inline Spotify-style search
    const detailDialog = page.locator('dialog.playlist-detail-dialog[open]');
    await expect(detailDialog).toBeVisible();
    await expect(detailDialog.getByRole('heading', { name: 'Thursday Satsang' })).toBeVisible();

    const addSearch = detailDialog.getByPlaceholder(/Search bhajans by title/i);
    await addSearch.fill('sundara');
    const sundaraRow = detailDialog
      .locator('.playlist-add-row')
      .filter({ hasText: 'Sundara Sundara Vinayaka' })
      .first();
    await sundaraRow.getByRole('button', { name: '+ Add', exact: true }).click();
    await expect(sundaraRow.getByRole('button', { name: '✓ Added', exact: true })).toBeVisible();

    // 4. Rename the playlist inside the detail dialog
    await detailDialog.getByRole('button', { name: /Rename/i }).click();
    await detailDialog.getByLabel('Playlist name').fill('Thursday Mandir Practice');
    await detailDialog.getByRole('button', { name: 'Save Name', exact: true }).click();
    await expect(detailDialog.getByRole('heading', { name: 'Thursday Mandir Practice' })).toBeVisible();
    await detailDialog.getByRole('button', { name: 'Close playlist details' }).click();
    await expect(detailDialog).toHaveCount(0);

    // 5. Add a second bhajan to the existing playlist via search results "+ Playlist" checklist modal
    const homeSearch = page.getByPlaceholder('Search bhajans, ragas, deities, beats… (/)');
    await homeSearch.fill('nandalala');
    const addToPlaylistBtn = page
      .getByRole('button', { name: /Add Aao Aao Nandalala to playlist/i })
      .first();
    await expect(addToPlaylistBtn).toBeVisible();
    await addToPlaylistBtn.click();

    const addModal = page.locator('dialog.playlist-modal-dialog[open]');
    await expect(addModal).toBeVisible();
    const plCheckbox = addModal
      .getByRole('checkbox')
      .filter({ hasText: 'Thursday Mandir Practice' })
      .first();
    await plCheckbox.click();
    await expect(plCheckbox).toHaveAttribute('aria-checked', 'true');
    await expect(plCheckbox).toContainText('2 bhajans');
    await addModal.getByRole('button', { name: 'Done', exact: true }).click();

    // 6. Reload Home and confirm renamed playlist + 2 bhajans persist cleanly with 0 horizontal overflow
    await page.goto('/');
    await waitForAppReady(page);
    await expect(page.getByRole('region', { name: 'My Playlists' })).toContainText(
      'Thursday Mandir Practice',
    );
    await expect(page.getByRole('region', { name: 'My Playlists' })).toContainText('2 bhajans');

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(overflow).toBeLessThanOrEqual(1);

    // 7. Clicking ▶ Play on the playlist card launches Stream Radio with that playlist
    await page
      .getByRole('region', { name: 'My Playlists' })
      .getByRole('button', { name: 'Play Thursday Mandir Practice', exact: true })
      .click();
    await expect(page.getByText('Sundara Sundara Vinayaka').first()).toBeVisible();
  });
});
