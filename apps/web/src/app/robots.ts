import type { MetadataRoute } from 'next';
import { SITE_ORIGIN } from '@/lib/seo';

export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: '*',
      allow: '/',
      disallow: [
        '/admin/',
        '/api/',
        '/__/auth/',
        '/__/firebase/',
        '/*?bhajan=',
        '/*?*bhajan=',
        '/*?*mode=projector',
        '/*?*play=',
        '/*?*edit=',
        '/*?*makeSlides=',
      ],
    },
    sitemap: `${SITE_ORIGIN}/sitemap.xml`,
  };
}
