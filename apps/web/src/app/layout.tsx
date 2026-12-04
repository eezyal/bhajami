import type { Metadata, Viewport } from 'next';
import './globals.css';
import { FormValidationSync } from '@/components/FormValidationSync';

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

const FOUC_BOOT_SCRIPT = `try{var d=document,r=d.documentElement,m=d.querySelector('meta[name="color-scheme"]'),t=localStorage.getItem("bhajami-theme")||localStorage.getItem("color-scheme")||"stillness-minimal",dk={"evening-sanctuary":1,"aethereal-lavender":1,"prashanthi-dusk":1,"human-values-dusk":1,dark:1},lt={"dawn-warmth":1,"stillness-minimal":1,"heritage-reverence":1,"olive-faithful":1,"terracotta-hope":1,"harmony-sky":1,"prashanthi-dawn":1,"human-values-dawn":1,light:1};if(t in dk||t in lt){if(m)m.content=t in dk?"dark":"light";if(t==="light")r.dataset.theme="stillness-minimal";else if(t!=="dark")r.dataset.theme=t;else delete r.dataset.theme}else{if(m)m.content="light dark";delete r.dataset.theme}var ps=localStorage.getItem("bhajami-platform-style"),ua=(navigator.userAgent+" "+(navigator.platform||"")).toLowerCase();r.dataset.platformStyle=(ps==="ios"||ps==="android")?ps:(ua.indexOf("android")!==-1?"android":"ios");var sks=["01-krishna-idol","02-double-abhaya","03-chin-rest-smile","04-serene-closeup","05-radiant-joy","06-contemplative-hand","07-lingam-darshan","08-abhaya-letter","09-walking-shadow","10-young-sai-standing","11-blessing-smile-closeup","12-serene-listening","13-ecstatic-bhajan","14-silence-contemplation"],pool=sks.map(function(id){return{id:id,lightUrl:"/images/sketch/mask-"+id+".png",darkUrl:"/images/sketch/mask-dark-"+id+".png"}});try{var cp=JSON.parse(localStorage.getItem("bhajami-sketch-pool-v1")||"[]");if(Array.isArray(cp)){for(var ci=0;ci<cp.length;ci++){var it=cp[ci];if(it&&typeof it.id==="string"&&/^[a-z0-9][a-z0-9-]{2,79}$/.test(it.id)&&typeof it.lightUrl==="string"&&typeof it.darkUrl==="string"&&(it.lightUrl.indexOf("/api/sketches/asset?id=")===0||it.lightUrl.indexOf("/images/sketch/")===0)&&(it.darkUrl.indexOf("/api/sketches/asset?id=")===0||it.darkUrl.indexOf("/images/sketch/")===0)&&!/["'()\\\\\\s]/.test(it.lightUrl)&&!/["'()\\\\\\s]/.test(it.darkUrl)){pool.push({id:it.id,lightUrl:it.lightUrl,darkUrl:it.darkUrl})}}}}catch(e){}var ls=null;try{ls=sessionStorage.getItem("bhajami-last-sketch")}catch(e){}var pl=ls&&pool.length>1?pool.filter(function(x){return x.id!==ls}):pool,pick=pl[Math.floor(Math.random()*pl.length)]||pool[0];r.dataset.sketch=pick.id;r.style.setProperty("--sketch-bg-mask",'url("'+pick.lightUrl+'")');r.style.setProperty("--sketch-bg-mask-dark",'url("'+pick.darkUrl+'")');try{sessionStorage.setItem("bhajami-last-sketch",pick.id)}catch(e){}}catch{}`;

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
