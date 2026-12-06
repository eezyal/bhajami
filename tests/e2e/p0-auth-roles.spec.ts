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
});
