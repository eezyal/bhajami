import type { Metadata, Viewport } from 'next';
import './globals.css';
import { FormValidationSync } from '@/components/FormValidationSync';
import { FOUC_BOOT_SCRIPT } from '@/lib/fouc-script';

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#F8F9F7' },
    { media: '(prefers-color-scheme: dark)', color: '#121624' },
  ],
};

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL || 'https://bhajamisai.app';

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: 'bhaJamISai — Sathya Sai Bhajans',
  description:
    'Sathya Sai Bhajans companion with continuous Bhajan Stream radio, multi-script lyrics, Mandir Projector mode, and personal playlists.',
  manifest: '/manifest.webmanifest',
  icons: {
    icon: '/images/brand/icon-gold.png?v=3',
    apple: '/images/brand/icon-gold.png?v=3',
  },
  openGraph: {
    type: 'website',
    siteName: 'bhaJamISai',
    url: '/',
    title: 'bhaJamISai — Sathya Sai Bhajans',
    description:
      'Listen to Sathya Sai Bhajans, read lyrics in 10 scripts, project slides for Mandir satsangs, and build personal playlists.',
    images: [
      {
        url: '/images/brand/og-share.png',
        width: 1200,
        height: 630,
        type: 'image/png',
        alt: 'bhaJamISai — Sathya Sai Bhajans',
      },
    ],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'bhaJamISai — Sathya Sai Bhajans',
    description:
      'Listen to Sathya Sai Bhajans, read lyrics in 10 scripts, project slides for Mandir satsangs, and build personal playlists.',
    images: ['/images/brand/og-share.png'],
  },
  appleWebApp: {
    capable: true,
    title: 'bhaJamISai',
    statusBarStyle: 'default',
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" data-theme="stillness-minimal" suppressHydrationWarning>
      <head>
        <meta name="color-scheme" content="light dark" />
        <script dangerouslySetInnerHTML={{ __html: FOUC_BOOT_SCRIPT }} />
      </head>
      <body>
        <FormValidationSync />
        {children}
      </body>
    </html>
  );
}
