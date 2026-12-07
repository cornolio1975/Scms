import { createClient } from '@/utils/supabase/client';
import { avatarReference } from '@/lib/avatar-reference';

export async function uploadProfileAvatar(preview: string, owner: string) {
  const file = await (await fetch(preview)).blob();
  const extension = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' }[file.type];
  if (!extension || !file.size || file.size > 5 * 1024 * 1024) {
    throw new Error('Choose a JPEG, PNG, WebP or GIF photo under 5 MB.');
  }
  const { data, error } = await createClient().storage.from('avatars')
    .upload(owner + '/avatar_' + Date.now() + '.' + extension, file, { contentType: file.type });
  if (error || !data) throw new Error('Could not upload the profile photo. Please try again.');
  return avatarReference(data.path);
}
