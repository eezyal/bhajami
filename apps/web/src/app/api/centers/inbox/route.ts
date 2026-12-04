import { NextRequest, NextResponse } from 'next/server';
import { resolveCenterRequestActor } from '@/lib/center-auth';
import {
  dismissCenterNotification,
  handleCenterRouteError,
  listMyCenterInbox,
} from '@/lib/center-store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  try {
    const auth = await resolveCenterRequestActor(request);
    if (!auth.ok) return auth.response;
    const data = await listMyCenterInbox(auth.actor);
    return NextResponse.json(data);
  } catch (err) {
    return handleCenterRouteError(err, 'GET /api/centers/inbox');
  }
}

export async function POST(request: NextRequest) {
  try {
    const auth = await resolveCenterRequestActor(request);
    if (!auth.ok) return auth.response;
    const body = (await request.json()) as { action?: string; notificationId?: string };
    const res = await dismissCenterNotification(auth.actor, body?.notificationId || '');
    return NextResponse.json(res);
  } catch (err) {
    return handleCenterRouteError(err, 'POST /api/centers/inbox');
  }
}
