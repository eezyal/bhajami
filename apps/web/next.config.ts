import crypto from 'node:crypto';
import os from 'node:os';
import type { NextConfig } from 'next';
import { FOUC_BOOT_SCRIPT } from './src/lib/fouc-script';

function getLanAllowedDevOrigins(): string[] {
  const origins = new Set<string>(['localhost', '127.0.0.1']);
  const host = os.hostname().trim();
  if (host) {
    origins.add(host);
    if (!host.endsWith('.local')) {
      origins.add(`${host}.local`);
    }
  }
  for (const entries of Object.values(os.networkInterfaces())) {
    for (const info of entries ?? []) {
      if (info.family === 'IPv4' && !info.internal && info.address) {
        origins.add(info.address);
      }
    }
  }
  return Array.from(origins);
}

const authProject = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID || 'saibhajanverse';
// Exported build-time FOUC script hash (ready for strict hash-only CSP once RSC inline chunks use nonces/static shell)
export const FOUC_SCRIPT_SHA256 = crypto
  .createHash('sha256')
  .update(FOUC_BOOT_SCRIPT, 'utf8')
  .digest('base64');

function buildContentSecurityPolicy(): string {
  const isDev = process.env.NODE_ENV !== 'production';
  // Note: Next.js 15 App Router emits inline `self.__next_f.push(...)` hydration scripts without nonces on
  // cached/static routes; adding a bare 'sha256-...' token in script-src would make browsers ignore 'unsafe-inline'
  // and block Next.js hydration. We therefore keep 'self' + 'unsafe-inline' with strict origin allowlists,
  // object-src 'none', base-uri 'self', frame-ancestors 'self', and form-action 'self'.
  const scriptSrc = [
    "'self'",
    "'unsafe-inline'",
    ...(isDev ? ["'unsafe-eval'"] : []),
    'https://www.youtube.com',
    'https://s.ytimg.com',
    'https://apis.google.com',
    'https://accounts.google.com',
    'https://challenges.cloudflare.com',
    'https://www.googletagmanager.com',
    'https://www.google-analytics.com',
  ].join(' ');

  return [
    "default-src 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    "frame-ancestors 'self'",
    "form-action 'self'",
    `script-src ${scriptSrc}`,
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' data: https://fonts.gstatic.com",
    "img-src 'self' data: blob: https://i.ytimg.com https://lh3.googleusercontent.com https://*.googleusercontent.com https://storage.googleapis.com https://cdn.bhajamisai.app",
    "media-src 'self' blob: https://sairhythms.sathyasai.org https://*.sathyasai.org https://*.sssmediacentre.org https://sssmediacentre.org https://storage.googleapis.com https://firebasestorage.googleapis.com https://cdn.bhajamisai.app",
    `frame-src 'self' https://www.youtube.com https://www.youtube-nocookie.com https://accounts.google.com https://challenges.cloudflare.com https://${authProject}.firebaseapp.com`,
    "connect-src 'self' https://firestore.googleapis.com https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://www.googleapis.com https://challenges.cloudflare.com https://www.google-analytics.com https://analytics.google.com https://*.analytics.google.com https://firebase.googleapis.com https://firebaseinstallations.googleapis.com https://cdn.bhajamisai.app https://storage.googleapis.com",
  ].join('; ');
}

const SECURITY_HEADERS = [
  { key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
  // MUST remain same-origin-allow-popups so Google signInWithPopup & /slideshow/projector work
  { key: 'Cross-Origin-Opener-Policy', value: 'same-origin-allow-popups' },
  { key: 'Permissions-Policy', value: 'camera=(), geolocation=(), microphone=(self)' },
  { key: 'Content-Security-Policy', value: buildContentSecurityPolicy() },
];

const nextConfig: NextConfig = {
  distDir: process.env.NEXT_DIST_DIR || '.next',
  allowedDevOrigins: getLanAllowedDevOrigins(),
  transpilePackages: ['@bhajami/shared'],
  images: {
    unoptimized: true,
  },
  webpack(config, { isServer, webpack }) {
    if (!isServer) {
      config.plugins = config.plugins ?? [];
      config.plugins.push(
        new webpack.NormalModuleReplacementPlugin(
          /^node:/,
          (resource: { request: string }) => {
            resource.request = resource.request.replace(/^node:/, '');
          },
        ),
      );
      config.resolve.fallback = {
        ...(config.resolve.fallback ?? {}),
        fs: false,
        https: false,
        http: false,
        path: false,
        os: false,
        stream: false,
        zlib: false,
      };
    }
    return config;
  },
  async headers() {
    return [
      {
        source: '/.well-known/apple-app-site-association',
        headers: [
          { key: 'Content-Type', value: 'application/json; charset=utf-8' },
          { key: 'Cache-Control', value: 'public, max-age=3600' },
        ],
      },
      {
        source: '/.well-known/assetlinks.json',
        headers: [
          { key: 'Content-Type', value: 'application/json; charset=utf-8' },
          { key: 'Cache-Control', value: 'public, max-age=3600' },
        ],
      },
      {
        source: '/:path*',
        headers: SECURITY_HEADERS,
      },
    ];
  },
  async rewrites() {
    return [
      {
        source: '/__/auth/:path*',
        destination: `https://${authProject}.firebaseapp.com/__/auth/:path*`,
      },
      {
        source: '/__/firebase/init.json',
        destination: `https://${authProject}.firebaseapp.com/__/firebase/init.json`,
      },
    ];
  },
};

export default nextConfig;
