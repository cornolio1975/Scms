import type { SupabaseClient } from '@supabase/supabase-js';
import { avatarObjectPath } from '@/lib/avatar-reference';

export const attendancePhotoBucket = 'attendance-photos';
export const attendancePhotoPath = (clubId: string, memberId: string) => `${clubId}/${memberId}.jpg`;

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
    const avatarPaths = new Map<string, string[]>();
    for (const member of batch) {
      const profile = byId.get(member.profile_id || member.id);
      if (profile?.photo_visibility === 'PRIVATE' && profile.id !== viewerId) continue;
      if (profile && (profile.id === viewerId || ['PUBLIC', 'CLUB_ONLY'].includes(profile.photo_visibility))) {
        const avatarPath = avatarObjectPath(profile.avatar_url, profile.id);
        if (avatarPath) avatarPaths.set(avatarPath, [...(avatarPaths.get(avatarPath) ?? []), member.id]);
      }
      paths.set(attendancePhotoPath(member.club_id, member.id), member.id);
    }
    if (avatarPaths.size) {
      const signedAvatars = await admin.storage.from('avatars').createSignedUrls([...avatarPaths.keys()], 180);
      for (const image of signedAvatars.data ?? []) {
        if (!image.path || !image.signedUrl) continue;
        for (const id of avatarPaths.get(image.path) ?? []) photos.set(id, image.signedUrl);
      }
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

export async function readMemberPhoto(photo: FormDataEntryValue | null) {
  if (!(photo instanceof File) || photo.type !== 'image/jpeg' || photo.size < 4 || photo.size > 700000) {
    return null;
  }
  const bytes = new Uint8Array(await photo.arrayBuffer());
  const valid = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff &&
    bytes[bytes.length - 2] === 0xff && bytes[bytes.length - 1] === 0xd9;
  return valid ? bytes : null;
}
