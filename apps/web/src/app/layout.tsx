import type { Metadata, Viewport } from 'next';
import './globals.css';
import { FormValidationSync } from '@/components/FormValidationSync';

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#FBF8F1' },
    { media: '(prefers-color-scheme: dark)', color: '#121624' },
  ],
};

export const metadata: Metadata = {
  title: 'bhaJami — Sathya Sai Bhajans',
  description:
    'Sathya Sai Bhajans companion with continuous Bhajan Stream radio, login-synced Liked playlist, and Raga recommendations.',
  manifest: '/manifest.webmanifest',
  appleWebApp: {
    capable: true,
    title: 'bhaJami',
    statusBarStyle: 'default',
  },
};

const FOUC_BOOT_SCRIPT = `try{var d=document,r=d.documentElement,m=d.querySelector('meta[name="color-scheme"]'),t=localStorage.getItem("bhajami-theme")||localStorage.getItem("color-scheme")||"system",dk={"evening-sanctuary":1,"aethereal-lavender":1,"prashanthi-dusk":1,"human-values-dusk":1,dark:1},lt={"dawn-warmth":1,"stillness-minimal":1,"heritage-reverence":1,"olive-faithful":1,"terracotta-hope":1,"harmony-sky":1,"prashanthi-dawn":1,"human-values-dawn":1,light:1};if(t in dk||t in lt){if(m)m.content=t in dk?"dark":"light";if(t!=="light"&&t!=="dark")r.dataset.theme=t;else delete r.dataset.theme}else{if(m)m.content="light dark";delete r.dataset.theme}var ps=localStorage.getItem("bhajami-platform-style"),ua=(navigator.userAgent+" "+(navigator.platform||"")).toLowerCase();r.dataset.platformStyle=(ps==="ios"||ps==="android")?ps:(ua.indexOf("android")!==-1?"android":"ios")}catch{}`;

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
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
