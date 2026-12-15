import { getOverB2BBotApiHandler } from '@/lib/bot-api';

export const dynamic = 'force-dynamic';

async function handle(req: Request): Promise<Response> {
  return getOverB2BBotApiHandler()(req);
}

export const GET = handle;
export const POST = handle;
export const PUT = handle;
export const PATCH = handle;
export const DELETE = handle;
