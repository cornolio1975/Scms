import { avatarObjectPath, avatarReference } from '@/lib/avatar-reference';
import { createClient } from '@/utils/supabase/server';

const headers = { 'Cache-Control': 'private, no-store' };
const imageTypes = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);

export async function GET(request: Request) {
  const session = await createClient();
  const { data: { user } } = await session.auth.getUser();
  if (!user) return new Response(null, { status: 401, headers });

  const requestedPath = new URL(request.url).searchParams.get('path');
  const path = requestedPath && avatarObjectPath(avatarReference(requestedPath), user.id);
  if (!path) return new Response(null, { status: 404, headers });

  const { data, error } = await session.storage.from('avatars').download(path);
  if (error || !data || !imageTypes.has(data.type)) return new Response(null, { status: 404, headers });

  return new Response(data, { headers: { ...headers, 'Content-Type': data.type } });
}
