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

export const metadata: Metadata = {
  title: 'bhaJamISai — Sathya Sai Bhajans',
  description:
    'Sathya Sai Bhajans companion with continuous Bhajan Stream radio, login-synced Liked playlist, and Raga recommendations.',
  manifest: '/manifest.webmanifest',
  icons: {
    icon: '/images/brand/icon-gold.png?v=3',
    apple: '/images/brand/icon-gold.png?v=3',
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
