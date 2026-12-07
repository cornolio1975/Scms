const avatarPathPattern = /^[a-f0-9-]{36}\/avatar_[0-9]+\.(?:jpg|png|webp|gif)$/i;
const privatePrefix = 'private-avatar:';

export function avatarReference(path: string) {
  return privatePrefix + path;
}

export function avatarObjectPath(reference: unknown, owner: string | null | undefined) {
  if (typeof reference !== 'string' || !owner) return null;
  let path: string;
  if (reference.startsWith(privatePrefix)) {
    path = reference.slice(privatePrefix.length);
  } else {
    try {
      const url = new URL(reference);
      const prefix = '/storage/v1/object/public/avatars/';
      if (url.origin !== new URL(process.env.NEXT_PUBLIC_SUPABASE_URL || '').origin ||
          !url.pathname.startsWith(prefix)) return null;
      path = url.pathname.slice(prefix.length);
    } catch {
      return null;
    }
  }
  return avatarPathPattern.test(path) && path.startsWith(owner + '/') ? path : null;
}

export function avatarPreview(reference: string, owner?: string) {
  if (/^data:image\/(?:jpeg|png|webp|gif);base64,[A-Za-z0-9+/]+=*$/.test(reference)) return reference;
  const path = avatarObjectPath(reference, owner);
  return path ? '/api/user/avatar?path=' + encodeURIComponent(path) : '';
}
