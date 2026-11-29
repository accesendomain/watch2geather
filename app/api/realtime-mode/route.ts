import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

export async function GET() {
  const configuredSocketUrl = process.env.NEXT_PUBLIC_SOCKET_URL?.trim() || null;
  const hasUpstash = Boolean(
    process.env.UPSTASH_REDIS_REST_URL?.trim() && process.env.UPSTASH_REDIS_REST_TOKEN?.trim()
  );

  return NextResponse.json(
    {
      websocketAvailable: Boolean(configuredSocketUrl),
      socketUrl: configuredSocketUrl,
      store: configuredSocketUrl ? 'websocket' : hasUpstash ? 'upstash' : 'memory',
    },
    {
      headers: {
        'Cache-Control': 'no-store, no-cache, must-revalidate',
      },
    }
  );
}
