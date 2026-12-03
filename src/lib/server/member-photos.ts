import type { SupabaseClient } from '@supabase/supabase-js';

export const attendancePhotoBucket = 'attendance-photos';
export const attendancePhotoPath = (clubId: string, memberId: string) => `${clubId}/${memberId}.jpg`;

export function trustedProfilePhoto(avatar: string | null | undefined, owner: string | null) {
  if (!avatar || !owner) return null;
  if (avatar.length <= 1_000_000 && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/.test(avatar)) return avatar;
  try {
    const url = new URL(avatar);
    const configured = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL || '');
    if (url.origin === configured.origin &&
        url.pathname.startsWith(`/storage/v1/object/public/avatars/${owner}/`)) return url.href;
  } catch {
    // Only show photos from the configured project or a stored raster image.
  }
  return null;
}

type ScopedMember = { id: string; club_id: string; profile_id?: string | null };

export async function getScopedMemberPhotos(admin: SupabaseClient, members: ScopedMember[], viewerId: string) {
  const photos = new Map<string, string>();
  const batchSize = 100;
  for (let offset = 0; offset < members.length; offset += batchSize) {
    const batch = members.slice(offset, offset + batchSize);
    const profileIds = [...new Set(batch.map(member => member.profile_id || member.id))];
    const profiles = await admin.from('profiles').select('id,avatar_url,photo_visibility').in('id', profileIds);
    if (profiles.error) continue;
    const byId = new Map(profiles.data.map(profile => [profile.id, profile]));
    const paths = new Map<string, string>();
    for (const member of batch) {
      const profile = byId.get(member.profile_id || member.id);
      if (profile?.photo_visibility === 'PRIVATE' && profile.id !== viewerId) continue;
      const photo = profile && trustedProfilePhoto(profile.avatar_url, profile.id);
      if (photo) photos.set(member.id, photo);
      paths.set(attendancePhotoPath(member.club_id, member.id), member.id);
    }
    if (!paths.size) continue;
    const signed = await admin.storage.from(attendancePhotoBucket).createSignedUrls([...paths.keys()], 900);
    for (const image of signed.data ?? []) {
      const memberId = image.path && paths.get(image.path);
      if (memberId && image.signedUrl && !photos.has(memberId)) photos.set(memberId, image.signedUrl);
    }
  }
  return photos;
}
