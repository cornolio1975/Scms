import { afterEach, describe, expect, it, vi } from 'vitest';
import { avatarObjectPath, avatarPreview, avatarReference } from './avatar-reference';

const owner = '00000000-0000-4000-8000-000000000001';
const other = '00000000-0000-4000-8000-000000000002';
const path = owner + '/avatar_123.jpg';

afterEach(() => vi.unstubAllEnvs());

describe('private profile avatar references', () => {
  it('serves the owner through the authenticated route', () => {
    expect(avatarPreview(avatarReference(path), owner)).toBe('/api/user/avatar?path=' + encodeURIComponent(path));
  });

  it('rejects foreign directories and traversal', () => {
    expect(avatarObjectPath(avatarReference(path), other)).toBeNull();
    expect(avatarObjectPath(avatarReference(owner + '/../' + path), owner)).toBeNull();
  });

  it('normalizes old paths only from the configured project', () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://scms.example');
    const prefix = '/storage/v1/object/public/avatars/';
    expect(avatarObjectPath('https://scms.example' + prefix + path, owner)).toBe(path);
    expect(avatarPreview('https://unknown.example' + prefix + path, owner)).toBe('');
  });

  it('does not render arbitrary inline image types', () => {
    expect(avatarPreview('data:image/svg+xml;base64,AAAA', owner)).toBe('');
  });
});
