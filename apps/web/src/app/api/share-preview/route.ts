import type { NextRequest } from 'next/server';
import { getBhajanDetail } from '@/lib/catalog-store';
import { getSharedCenterSession, getSharedPlaylist } from '@/lib/center-store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const SITE_ORIGIN = (process.env.NEXT_PUBLIC_SITE_URL || 'https://bhajamisai.app').replace(/\/+$/, '');

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function truncateClean(text: string, maxLen: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  const cut = clean.slice(0, maxLen - 1);
  const spaceIdx = cut.lastIndexOf(' ');
  return `${(spaceIdx > maxLen * 0.6 ? cut.slice(0, spaceIdx) : cut).trimEnd()}…`;
}

/**
 * Lightweight HTML metadata responder rewritten to by `middleware.ts` for social link crawlers
 * (WhatsApp, iMessage, Telegram, Facebook, X, Slack, Discord) when sharing a specific bhajan,
 * projector link, playlist, or Sai Center session. Keeps `/` itself 100% static/ISR for browsers.
 */
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const bhajanParam = (params.get('bhajan') || '').trim();
  const modeParam = (params.get('mode') || '').trim().toLowerCase();
  const sharedListParam = (params.get('sharedList') || '').trim();
  const playlistParam = (params.get('playlist') || '').trim();
  const titleParam = (params.get('title') || '').trim();
  const sessionShareParam = (params.get('sessionShare') || '').trim();
  const isProjector = modeParam === 'projector';

  let ogTitle = 'bhaJamISai — Sathya Sai Bhajans';
  let ogDescription =
    'Listen to Sathya Sai Bhajans, read multi-script lyrics, project slides for Mandir satsangs, and build personal playlists.';
  let ogImageUrl = `${SITE_ORIGIN}/images/brand/og-share.png`;

  const canonicalUrl = `${SITE_ORIGIN}/${request.nextUrl.search}`;

  if (bhajanParam) {
    try {
      const detail = await getBhajanDetail(bhajanParam);
      if (detail) {
        const metaParts = [
          detail.deity,
          detail.raga?.name ? `Raga ${detail.raga.name}` : '',
          detail.beat ? `Beat: ${detail.beat}` : '',
        ].filter(Boolean);
        const modeSuffix = isProjector ? ' (Projector)' : '';
        ogTitle = `${detail.title}${modeSuffix} — bhaJamISai`;
        const meaningSnippet = detail.meaning ? truncateClean(detail.meaning, 120) : '';
        ogDescription =
          [
            metaParts.join(' · '),
            meaningSnippet ||
              (isProjector
                ? 'Open big-screen Mandir lyrics projection with multi-script & audio playback.'
                : 'Listen & follow multi-script lyrics on bhaJamISai.'),
          ]
            .filter(Boolean)
            .join(' — ');

        const imgParams = new URLSearchParams({
          mode: isProjector ? 'projector' : 'bhajan',
          title: detail.title,
          subtitle:
            metaParts.length > 0
              ? `${metaParts.join(' · ')}${isProjector ? ' · Mandir Lyrics Projection' : ' · Multi-Script Lyrics & Audio'}`
              : isProjector
                ? 'Big-screen Mandir lyrics projection & audio playback'
                : 'Sathya Sai Bhajan · Multi-Script Lyrics & Audio',
        });
        if (meaningSnippet) {
          imgParams.set('meta', truncateClean(meaningSnippet, 78));
        }
        ogImageUrl = `${SITE_ORIGIN}/api/og?${imgParams.toString()}`;
      }
    } catch {
      // Fall back safely to branded default card
    }
  } else if (sharedListParam) {
    try {
      const { playlist: shared } = await getSharedPlaylist(sharedListParam);
      if (shared?.title) {
        const count = Array.isArray(shared.items) ? shared.items.length : 0;
        const countLabel = count > 0 ? `${count} ${count === 1 ? 'bhajan' : 'bhajans'}` : 'Bhajan playlist';
        ogTitle = `${shared.title}${isProjector ? ' (Projector)' : ''} — bhaJamISai`;
        ogDescription = `${countLabel} · Listen, follow multi-script lyrics, or project slides on bhaJamISai.`;
        const imgParams = new URLSearchParams({
          mode: isProjector ? 'projector' : 'playlist',
          badge: isProjector ? 'PROJECTOR PLAYLIST' : 'BHAJAN PLAYLIST',
          title: shared.title,
          subtitle: `${countLabel} · Curated Sathya Sai Bhajans on bhaJamISai`,
        });
        ogImageUrl = `${SITE_ORIGIN}/api/og?${imgParams.toString()}`;
      }
    } catch {
      // Fall back to branded default card
    }
  } else if (playlistParam) {
    const ids = playlistParam
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const listTitle = truncateClean(titleParam || 'Bhajan Playlist', 80);
    const countLabel = `${ids.length} ${ids.length === 1 ? 'bhajan' : 'bhajans'}`;
    ogTitle = `${listTitle}${isProjector ? ' (Projector)' : ''} — bhaJamISai`;
    ogDescription = `${countLabel} · Listen, follow multi-script lyrics, or project slides on bhaJamISai.`;
    const imgParams = new URLSearchParams({
      mode: isProjector ? 'projector' : 'playlist',
      badge: isProjector ? 'PROJECTOR PLAYLIST' : 'BHAJAN PLAYLIST',
      title: listTitle,
      subtitle: `${countLabel} · Curated Sathya Sai Bhajans on bhaJamISai`,
    });
    ogImageUrl = `${SITE_ORIGIN}/api/og?${imgParams.toString()}`;
  } else if (sessionShareParam) {
    try {
      const sharedSession = await getSharedCenterSession(sessionShareParam, null);
      const sessionTitle = sharedSession?.session?.title || 'Sai Center Bhajan Session';
      const centerName = sharedSession?.center?.name || 'Sai Center';
      ogTitle = `${sessionTitle} · ${centerName} — bhaJamISai`;
      ogDescription = `Live bhajan session lineup and lyrics projection for ${centerName} on bhaJamISai.`;
      const imgParams = new URLSearchParams({
        mode: 'session',
        badge: 'SAI CENTER SESSION',
        title: sessionTitle,
        subtitle: `${centerName} · Live Bhajan Lineup & Lyrics Projection`,
      });
      ogImageUrl = `${SITE_ORIGIN}/api/og?${imgParams.toString()}`;
    } catch {
      const imgParams = new URLSearchParams({
        mode: 'session',
        badge: 'SAI CENTER SESSION',
        title: 'Sai Center Bhajan Session',
        subtitle: 'Live bhajan lineup & Mandir lyrics projection on bhaJamISai',
      });
      ogImageUrl = `${SITE_ORIGIN}/api/og?${imgParams.toString()}`;
    }
  }

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(ogTitle)}</title>
  <meta name="description" content="${escapeHtml(ogDescription)}" />
  <link rel="icon" href="${SITE_ORIGIN}/images/brand/icon-gold.png?v=3" />
  <link rel="apple-touch-icon" href="${SITE_ORIGIN}/images/brand/icon-gold.png?v=3" />
  <meta property="og:type" content="website" />
  <meta property="og:site_name" content="bhaJamISai" />
  <meta property="og:url" content="${escapeHtml(canonicalUrl)}" />
  <meta property="og:title" content="${escapeHtml(ogTitle)}" />
  <meta property="og:description" content="${escapeHtml(ogDescription)}" />
  <meta property="og:image" content="${escapeHtml(ogImageUrl)}" />
  <meta property="og:image:width" content="1200" />
  <meta property="og:image:height" content="630" />
  <meta property="og:image:type" content="image/png" />
  <meta property="og:image:alt" content="${escapeHtml(ogTitle)}" />
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content="${escapeHtml(ogTitle)}" />
  <meta name="twitter:description" content="${escapeHtml(ogDescription)}" />
  <meta name="twitter:image" content="${escapeHtml(ogImageUrl)}" />
</head>
<body>
  <main>
    <h1>${escapeHtml(ogTitle)}</h1>
    <p>${escapeHtml(ogDescription)}</p>
  </main>
</body>
</html>`;

  return new Response(html, {
    status: 200,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'public, max-age=300, s-maxage=3600, stale-while-revalidate=86400',
    },
  });
}
