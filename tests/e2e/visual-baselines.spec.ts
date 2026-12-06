import { test, expect, waitForAppReady, assertNoBrokenImagesAndSketches } from './fixtures';

test.describe('Phase 0 Visual Golden Baselines @p0 @visual', () => {
  test('Home screen & search results match golden baselines', async ({ page, e2eEnv: _e2eEnv }) => {
    await page.goto('/');
    await waitForAppReady(page);
    await expect(page.getByText('Sairam !!')).toBeVisible();
    await assertNoBrokenImagesAndSketches(page);

    await expect(page).toHaveScreenshot('home.png', { fullPage: false });

    const searchInput = page.getByPlaceholder('Search bhajans, ragas, deities, beats… (/)');
    await searchInput.fill('sundara');
    await expect(page.getByText('Sundara Sundara Vinayaka').first()).toBeVisible();
    await page.waitForTimeout(150);

    await expect(page).toHaveScreenshot('search-results.png', { fullPage: false });
  });

  test('Reader (Roman, Telugu), Suggest Fix dialog, and Projector match golden baselines', async ({
    page,
    e2eEnv: _e2eEnv,
  }) => {
    await page.goto('/?bhajan=sundara-sundara-vinayaka&play=0');
    await waitForAppReady(page);
    await expect(page.getByText('Subha Mangala Dayaka Vinayaka').first()).toBeVisible();
    await assertNoBrokenImagesAndSketches(page);

    await expect(page).toHaveScreenshot('reader-roman.png', { fullPage: false });

    // Switch script to Telugu (derived from Devanagari)
    const scriptSelect = page.getByLabel('Lyrics script (temporary for this bhajan)');
    const teluguValue = await scriptSelect.evaluate((el: HTMLSelectElement) => {
      const opt = Array.from(el.options).find((o) => /Telugu/i.test(o.text));
      return opt?.value ?? '';
    });
    expect(teluguValue).not.toBe('');
    await scriptSelect.selectOption(teluguValue);
    await expect(page.getByText(/సున్దర సున్దర వినాయక/).first()).toBeVisible();

    await expect(page).toHaveScreenshot('reader-telugu.png', { fullPage: false });

    // Open script-scoped Suggest fix dialog
    await page.getByRole('button', { name: 'Suggest fix', exact: true }).click();
    await expect(page.getByText(/Roman lyrics and other scripts will remain unchanged/i)).toBeVisible();
    await page.waitForTimeout(150);

    await expect(page).toHaveScreenshot('suggest-fix-dialog.png', { fullPage: false });

    await page.getByRole('button', { name: 'Cancel', exact: true }).click();

    // Open Projector overlay via deep-link
    await page.goto('/?bhajan=sundara-sundara-vinayaka&mode=projector&play=0');
    await waitForAppReady(page);
    await expect(page.getByText('Subha Mangala Dayaka Vinayaka').first()).toBeVisible();

    await expect(page).toHaveScreenshot('projector-overlay.png', { fullPage: false });
  });

  test('About Us page matches golden baseline', async ({ page, e2eEnv: _e2eEnv }) => {
    await page.goto('/about');
    await waitForAppReady(page);
    await expect(page.getByRole('heading', { name: 'About Us' })).toBeVisible();
    await assertNoBrokenImagesAndSketches(page);

    await expect(page).toHaveScreenshot('about-page.png', { fullPage: false });
  });
});
