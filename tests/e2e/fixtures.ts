import { test as base, expect, type Page } from '@playwright/test';

export type E2EThemeOption = 'stillness-minimal' | 'evening-sanctuary';

export interface E2EProjectOptions {
  bhajamiTheme: E2EThemeOption;
  deterministicVisual: boolean;
}

interface GlobalCheckHandles {
  allowOfflineConsoleErrors: () => void;
  setOfflineMode: (offline: boolean) => Promise<void>;
}

const TINY_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

export const test = base.extend<E2EProjectOptions & { e2eEnv: GlobalCheckHandles }>({
  bhajamiTheme: ['stillness-minimal', { option: true }],
  deterministicVisual: [true, { option: true }],

  e2eEnv: async ({ page, context, bhajamiTheme, deterministicVisual }, use) => {
    const pageErrors: string[] = [];
    const consoleErrors: string[] = [];
    let ignoreOfflineConsole = false;

    page.on('pageerror', (err) => {
      pageErrors.push(err?.stack || err?.message || String(err));
    });

    page.on('console', (msg) => {
      if (msg.type() !== 'error') return;
      const text = msg.text();
      if (
        ignoreOfflineConsole &&
        /(ERR_INTERNET_DISCONNECTED|Failed to fetch|net::ERR_FAILED|NetworkError)/i.test(text)
      ) {
        return;
      }
      // Playwright injects addInitScript into all child frames; Chromium intentionally blocks it inside `<iframe sandbox="" srcDoc=...>`
      if (
        /Blocked script execution in 'about:srcdoc' because the document's frame is sandboxed/i.test(
          text,
        )
      ) {
        return;
      }
      consoleErrors.push(text);
    });

    // Lock theme + deterministic sketch picker (`Math.random() => 0`) + capture CSP violations
    await page.addInitScript(
      ({ theme, lockRandom }) => {
        try {
          if (!localStorage.getItem('bhajami-theme')) {
            localStorage.setItem('bhajami-theme', theme);
          }
          localStorage.setItem('bhajami-platform-style', 'ios');
          sessionStorage.removeItem('bhajami-last-sketch');
        } catch {
          // ignore
        }
        if (lockRandom) {
          Math.random = () => 0;
        }
        (window as unknown as { __e2eCspViolations?: string[] }).__e2eCspViolations = [];
        document.addEventListener('securitypolicyviolation', (ev) => {
          const entry = `${ev.violatedDirective}:${ev.blockedURI || 'inline'}`;
          (window as unknown as { __e2eCspViolations?: string[] }).__e2eCspViolations?.push(entry);
        });
      },
      { theme: bhajamiTheme, lockRandom: deterministicVisual },
    );

    // Fulfill external hosts deterministically so headless browser checks never flake on external networks
    await context.route('**/*', async (route) => {
      const urlStr = route.request().url();
      let parsed: URL;
      try {
        parsed = new URL(urlStr);
      } catch {
        return route.continue();
      }
      const host = parsed.hostname.toLowerCase();
      if (
        host === '127.0.0.1' ||
        host === 'localhost' ||
        parsed.protocol === 'data:' ||
        parsed.protocol === 'blob:'
      ) {
        return route.continue();
      }
      if (host.includes('youtube.com') || host.includes('youtube-nocookie.com')) {
        if (parsed.pathname.includes('iframe_api')) {
          return route.fulfill({
            status: 200,
            contentType: 'application/javascript',
            body: 'window.YT = window.YT || { Player: function(el, opts){ if(opts&&opts.events&&opts.events.onReady){ setTimeout(function(){ opts.events.onReady({ target: { playVideo:function(){}, pauseVideo:function(){}, seekTo:function(){}, destroy:function(){}, getDuration:function(){return 120;}, getCurrentTime:function(){return 0;} } }); }, 10); } } }; if(window.onYouTubeIframeAPIReady){ window.onYouTubeIframeAPIReady(); }',
          });
        }
        return route.fulfill({
          status: 200,
          contentType: 'text/html',
          body: '<!doctype html><html><body style="margin:0;background:#111;color:#fff;display:flex;align-items:center;justify-content:center;font-family:sans-serif">YouTube Embed Placeholder</body></html>',
        });
      }
      if (host.includes('ytimg.com') || host.includes('googleusercontent.com')) {
        return route.fulfill({
          status: 200,
          contentType: 'image/png',
          body: Buffer.from(TINY_PNG_BASE64, 'base64'),
        });
      }
      if (host.includes('fonts.googleapis.com')) {
        return route.fulfill({ status: 200, contentType: 'text/css', body: '' });
      }
      if (host.includes('sairhythms.sathyasai.org') || host.includes('sssmediacentre.org')) {
        const sampleRate = 8000;
        const dataSize = 1600;
        const wav = Buffer.alloc(44 + dataSize, 0x80);
        wav.write('RIFF', 0, 'ascii');
        wav.writeUInt32LE(36 + dataSize, 4);
        wav.write('WAVE', 8, 'ascii');
        wav.write('fmt ', 12, 'ascii');
        wav.writeUInt32LE(16, 16);
        wav.writeUInt16LE(1, 20);
        wav.writeUInt16LE(1, 22);
        wav.writeUInt32LE(sampleRate, 24);
        wav.writeUInt32LE(sampleRate, 28);
        wav.writeUInt16LE(1, 32);
        wav.writeUInt16LE(8, 34);
        wav.write('data', 36, 'ascii');
        wav.writeUInt32LE(dataSize, 40);
        return route.fulfill({
          status: 200,
          headers: {
            'Content-Type': 'audio/wav',
            'Content-Length': String(wav.length),
            'Accept-Ranges': 'bytes',
            'Access-Control-Allow-Origin': '*',
          },
          body: wav,
        });
      }
      return route.fulfill({ status: 204, body: '' });
    });

    await use({
      allowOfflineConsoleErrors: () => {
        ignoreOfflineConsole = true;
      },
      setOfflineMode: async (offline: boolean) => {
        if (offline) ignoreOfflineConsole = true;
        await context.setOffline(offline);
      },
    });

    // Global invariants checked at end of every test
    expect(pageErrors, `Uncaught pageerror exceptions: ${pageErrors.join('\n')}`).toEqual([]);
    expect(consoleErrors, `Console error messages: ${consoleErrors.join('\n')}`).toEqual([]);

    const cspViolations = await page
      .evaluate(() => (window as unknown as { __e2eCspViolations?: string[] }).__e2eCspViolations ?? [])
      .catch(() => [] as string[]);
    expect(cspViolations, `CSP violations detected: ${cspViolations.join(', ')}`).toEqual([]);
  },
});

export { expect };

export async function waitForAppReady(page: Page): Promise<void> {
  await page.waitForLoadState('domcontentloaded');
  await page.waitForFunction(
    () => {
      const ds = document.documentElement.dataset;
      if (!ds.theme) return false;
      // On the ISR App Shell (`/`), wait until local-first Tier-A1 catalog hydration completes
      if (ds.catalogReady === 'false') return false;
      return true;
    },
    null,
    { timeout: 10_000 },
  );
  await page
    .evaluate(async () => {
      if (document.fonts?.ready) {
        await document.fonts.ready;
      }
    })
    .catch(() => undefined);
  await page.waitForTimeout(150);
}

export async function assertNoBrokenImagesAndSketches(page: Page): Promise<void> {
  const brokenImages = await page.evaluate(() => {
    const imgs = Array.from(document.querySelectorAll('img'));
    const bad: string[] = [];
    for (const img of imgs) {
      const style = window.getComputedStyle(img);
      if (style.display === 'none' || style.visibility === 'hidden') continue;
      if (!img.complete || img.naturalWidth === 0) {
        bad.push(img.getAttribute('src') || img.alt || 'unknown-img');
      }
    }
    return bad;
  });
  expect(brokenImages, `Broken visible images: ${brokenImages.join(', ')}`).toEqual([]);

  const sketchUrls = await page.evaluate(() => {
    const rootStyle = document.documentElement.style;
    const rawLight = rootStyle.getPropertyValue('--sketch-bg-mask') || '';
    const rawDark = rootStyle.getPropertyValue('--sketch-bg-mask-dark') || '';
    const extract = (val: string): string | null => {
      const m = val.match(/url\(["']?([^"')]+)["']?\)/i);
      return m ? m[1] : null;
    };
    return [extract(rawLight), extract(rawDark)].filter((u): u is string => Boolean(u));
  });

  if (sketchUrls.length > 0) {
    for (const url of sketchUrls) {
      const resp = await page.request.get(url);
      expect(resp.status(), `Sketch asset ${url} failed`).toBe(200);
    }
  }
}
