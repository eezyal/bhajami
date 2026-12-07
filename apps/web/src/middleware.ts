import { NextResponse, type NextRequest } from 'next/server';

const SOCIAL_LINK_PREVIEW_CRAWLER_RE =
  /whatsapp|facebookexternalhit|facebot|twitterbot|telegrambot|slackbot|discordbot|linkedinbot|pinterest|vkshare|embedly|quora link preview|applebot|skypeuripreview|line-poker|viber/i;

const SHARE_QUERY_KEYS = ['bhajan', 'playlist', 'sharedList', 'sessionShare'] as const;

export function middleware(request: NextRequest) {
  const { pathname, searchParams, search } = request.nextUrl;
  if (pathname !== '/' || !search) {
    return NextResponse.next();
  }

  const hasShareParam = SHARE_QUERY_KEYS.some((key) => {
    const val = searchParams.get(key);
    return Boolean(val && val.trim().length > 0);
  });
  if (!hasShareParam) {
    return NextResponse.next();
  }

  const userAgent = request.headers.get('user-agent') || '';
  if (!SOCIAL_LINK_PREVIEW_CRAWLER_RE.test(userAgent)) {
    return NextResponse.next();
  }

  const rewriteUrl = request.nextUrl.clone();
  rewriteUrl.pathname = '/api/share-preview';
  return NextResponse.rewrite(rewriteUrl);
}

export const config = {
  matcher: ['/'],
};
