import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { ImageResponse } from 'next/og';
import type { NextRequest } from 'next/server';

export const runtime = 'nodejs';

let cachedIconDataUri: string | null | undefined;

function getBrandIconDataUri(): string | null {
  if (cachedIconDataUri !== undefined) return cachedIconDataUri;
  const candidates = [
    path.join(process.cwd(), 'public', 'images', 'brand', 'icon-gold.png'),
    path.join(process.cwd(), 'apps', 'web', 'public', 'images', 'brand', 'icon-gold.png'),
  ];
  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) {
        const bytes = fs.readFileSync(candidate);
        cachedIconDataUri = `data:image/png;base64,${bytes.toString('base64')}`;
        return cachedIconDataUri;
      }
    } catch {
      // try next candidate
    }
  }
  cachedIconDataUri = null;
  return null;
}

function cleanText(raw: string | null, fallback: string, maxLen: number): string {
  const normalized = (raw || '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!normalized) return fallback;
  if (normalized.length <= maxLen) return normalized;
  return `${normalized.slice(0, Math.max(1, maxLen - 1)).trimEnd()}…`;
}

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const mode = (params.get('mode') || 'home').trim().toLowerCase();
  const isProjector = mode === 'projector';

  const defaultBadge = isProjector
    ? 'PROJECTOR MODE'
    : mode === 'playlist'
      ? 'BHAJAN PLAYLIST'
      : mode === 'session'
        ? 'SAI CENTER SESSION'
        : mode === 'bhajan'
          ? 'SATHYA SAI BHAJAN'
          : 'SATHYA SAI BHAJANS';

  const badge = cleanText(params.get('badge'), defaultBadge, 34).toUpperCase();
  const title = cleanText(params.get('title'), 'bhaJamISai', 84);
  const subtitle = cleanText(
    params.get('subtitle'),
    isProjector
      ? 'Big-screen Mandir lyrics, dual script & audio playback'
      : 'Continuous Bhajan Stream · 10-Script Lyrics · Mandir Projector · Personal Playlists',
    145,
  );
  const metaLine = cleanText(params.get('meta'), '', 88);
  const iconDataUri = getBrandIconDataUri();

  const isLongTitle = title.length > 34;
  const titleFontSize = isLongTitle ? 48 : title === 'bhaJamISai' ? 68 : 56;

  // Dawn & Sacred Warmth palette for regular/home shares; Evening Sanctuary gold-navy for Projector shares
  const bgGradient = isProjector
    ? 'linear-gradient(135deg, #1b1528 0%, #241b35 55%, #2f2136 100%)'
    : 'linear-gradient(135deg, #fbf6ea 0%, #f5e8cf 56%, #edd8b3 100%)';
  const cardBg = isProjector ? 'rgba(38, 30, 56, 0.86)' : 'rgba(255, 251, 243, 0.88)';
  const borderColor = isProjector ? 'rgba(230, 178, 92, 0.42)' : 'rgba(176, 114, 34, 0.34)';
  const titleColor = isProjector ? '#fff8eb' : '#2d1c10';
  const subtitleColor = isProjector ? '#e2d4be' : '#5e4430';
  const badgeBg = isProjector ? 'rgba(230, 178, 92, 0.22)' : 'rgba(180, 92, 22, 0.14)';
  const badgeBorder = isProjector ? 'rgba(230, 178, 92, 0.55)' : 'rgba(180, 92, 22, 0.36)';
  const badgeColor = isProjector ? '#f5cb78' : '#9a430b';
  const accentColor = isProjector ? '#e6b25c' : '#b45309';

  return new ImageResponse(
    (
      <div
        style={{
          width: '1200px',
          height: '630px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          backgroundImage: bgGradient,
          padding: '44px',
          position: 'relative',
          fontFamily: 'sans-serif',
        }}
      >
        {/* Subtle decorative corner glow */}
        <div
          style={{
            position: 'absolute',
            top: '-110px',
            right: '-80px',
            width: '420px',
            height: '420px',
            borderRadius: '9999px',
            background: isProjector
              ? 'radial-gradient(circle, rgba(230,178,92,0.22) 0%, rgba(230,178,92,0) 70%)'
              : 'radial-gradient(circle, rgba(217,119,6,0.22) 0%, rgba(217,119,6,0) 70%)',
            display: 'flex',
          }}
        />
        <div
          style={{
            position: 'absolute',
            bottom: '-120px',
            left: '-90px',
            width: '440px',
            height: '440px',
            borderRadius: '9999px',
            background: isProjector
              ? 'radial-gradient(circle, rgba(180,83,9,0.2) 0%, rgba(180,83,9,0) 70%)'
              : 'radial-gradient(circle, rgba(180,83,9,0.16) 0%, rgba(180,83,9,0) 70%)',
            display: 'flex',
          }}
        />

        {/* Framed devotional card */}
        <div
          style={{
            width: '100%',
            height: '100%',
            display: 'flex',
            flexDirection: 'row',
            alignItems: 'center',
            gap: '48px',
            padding: '48px 56px',
            borderRadius: '32px',
            backgroundColor: cardBg,
            border: `2px solid ${borderColor}`,
            boxShadow: '0 24px 60px rgba(45, 28, 16, 0.16)',
          }}
        >
          {/* Brand Emblem Column */}
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
            }}
          >
            <div
              style={{
                width: '212px',
                height: '212px',
                borderRadius: '44px',
                padding: '10px',
                background: isProjector
                  ? 'linear-gradient(145deg, rgba(230,178,92,0.4), rgba(180,83,9,0.18))'
                  : 'linear-gradient(145deg, rgba(217,119,6,0.3), rgba(180,83,9,0.08))',
                border: `2px solid ${badgeBorder}`,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                boxShadow: '0 18px 40px rgba(120, 53, 15, 0.24)',
              }}
            >
              {iconDataUri ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={iconDataUri}
                  alt="bhaJamISai"
                  width={188}
                  height={188}
                  style={{
                    width: '188px',
                    height: '188px',
                    borderRadius: '36px',
                    objectFit: 'cover',
                  }}
                />
              ) : (
                <div
                  style={{
                    width: '188px',
                    height: '188px',
                    borderRadius: '36px',
                    backgroundColor: '#b45309',
                    color: '#fff',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontSize: '72px',
                    fontWeight: 800,
                  }}
                >
                  bJ
                </div>
              )}
            </div>
          </div>

          {/* Copy Column */}
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'center',
              flex: 1,
              gap: '18px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  padding: '8px 18px',
                  borderRadius: '999px',
                  backgroundColor: badgeBg,
                  border: `1.5px solid ${badgeBorder}`,
                  color: badgeColor,
                  fontSize: '20px',
                  fontWeight: 700,
                  letterSpacing: '0.08em',
                }}
              >
                {badge}
              </div>
            </div>

            <div
              style={{
                display: 'flex',
                color: titleColor,
                fontSize: `${titleFontSize}px`,
                fontWeight: 800,
                lineHeight: 1.12,
                letterSpacing: '-0.02em',
              }}
            >
              {title}
            </div>

            <div
              style={{
                display: 'flex',
                color: subtitleColor,
                fontSize: '26px',
                fontWeight: 500,
                lineHeight: 1.38,
              }}
            >
              {subtitle}
            </div>

            {metaLine ? (
              <div
                style={{
                  display: 'flex',
                  color: badgeColor,
                  fontSize: '22px',
                  fontWeight: 600,
                }}
              >
                {metaLine}
              </div>
            ) : null}

            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '14px',
                marginTop: '10px',
                paddingTop: '18px',
                borderTop: `1.5px solid ${borderColor}`,
              }}
            >
              <div
                style={{
                  width: '12px',
                  height: '12px',
                  borderRadius: '999px',
                  backgroundColor: accentColor,
                  display: 'flex',
                }}
              />
              <div
                style={{
                  display: 'flex',
                  color: titleColor,
                  fontSize: '23px',
                  fontWeight: 700,
                }}
              >
                bhajamisai.app
              </div>
              <div
                style={{
                  display: 'flex',
                  color: subtitleColor,
                  fontSize: '21px',
                  fontWeight: 500,
                }}
              >
                · Sai Bhajans Companion
              </div>
            </div>
          </div>
        </div>
      </div>
    ),
    {
      width: 1200,
      height: 630,
      headers: {
        'Cache-Control': 'public, max-age=86400, s-maxage=86400, stale-while-revalidate=604800',
      },
    },
  );
}
