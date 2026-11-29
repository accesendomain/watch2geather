import WatchRoomClient from '@/components/WatchRoomClient';
import { generateRoomCode } from '@/lib/samples';

export const dynamic = 'force-dynamic';

export default async function HomePage({
  searchParams,
}: {
  searchParams: Promise<{ room?: string }>;
}) {
  const resolved = await searchParams;
  const rawRoom = resolved?.room
    ?.trim()
    .toLowerCase()
    .replace(/[^a-z0-9-_]/g, '')
    .slice(0, 32);

  const initialRoomId = rawRoom || generateRoomCode();

  return <WatchRoomClient initialRoomId={initialRoomId} />;
}
