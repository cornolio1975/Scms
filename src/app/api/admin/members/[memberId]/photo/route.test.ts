import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  session: vi.fn(),
  admin: vi.fn(),
  scope: vi.fn(),
  upload: vi.fn(),
}));

vi.mock('@/lib/club-operations', () => import('../../../../../../lib/club-operations'));
vi.mock('@/utils/supabase/server', () => ({ createClient: mocks.session }));
vi.mock('@/lib/server/athlete-data-scope', () => ({
  getServiceAdminClient: mocks.admin,
  resolveAuthorizedScope: mocks.scope,
  ScopeAuthorizationError: class extends Error {},
}));
vi.mock('@/lib/server/member-photos', () => ({
  attendancePhotoBucket: 'attendance-photos',
  attendancePhotoPath: (club: string, member: string) => club + '/' + member + '.jpg',
  readMemberPhoto: async () => new Uint8Array([255, 216, 255, 217]),
}));

import { ScopeAuthorizationError } from '@/lib/server/athlete-data-scope';
import { GET, POST } from './route';

const memberId = '00000000-0000-4000-8000-000000000001';
const context = { params: Promise.resolve({ memberId }) };
const url = 'https://scms.example/api/admin/members/' + memberId + '/photo';

function row(data: unknown) {
  const query = { select: () => query, eq: () => query, maybeSingle: async () => ({ data }) };
  return query;
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.session.mockResolvedValue({
    auth: { getUser: async () => ({ data: { user: { id: 'actor' } } }) },
    from: () => row({ status: 'ACTIVE' }),
  });
  mocks.admin.mockReturnValue({
    from: () => row({ id: memberId, club_id: 'club', branch_id: 'assigned-branch' }),
    storage: { from: () => ({ upload: mocks.upload }) },
  });
  mocks.upload.mockResolvedValue({ error: null });
});

function photoRequest() {
  const form = new FormData();
  form.set('photo', new Blob(['test fixture'], { type: 'image/jpeg' }), 'member.jpg');
  return new Request(url, { method: 'POST', body: form });
}

describe('member photo access', () => {
  it('rejects a signed-out photo request before using service credentials', async () => {
    mocks.session.mockResolvedValue({ auth: { getUser: async () => ({ data: { user: null } }) } });
    expect((await GET(new Request(url), context)).status).toBe(401);
    expect(mocks.admin).not.toHaveBeenCalled();
  });

  it('rejects replacement when the existing member is outside the caller scope', async () => {
    mocks.scope.mockRejectedValue(new ScopeAuthorizationError(403, 'FORBIDDEN', 'Denied'));
    expect((await POST(photoRequest(), context)).status).toBe(404);
    expect(mocks.upload).not.toHaveBeenCalled();
  });

  it('checks the existing member branch and uses the QR attendance photo path', async () => {
    const response = await POST(photoRequest(), context);
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(mocks.scope).toHaveBeenCalledWith(expect.objectContaining({ userId: 'actor', clubId: 'club', branchId: 'assigned-branch' }));
    expect(mocks.upload).toHaveBeenCalledWith('club/' + memberId + '.jpg', expect.any(Uint8Array), expect.objectContaining({ upsert: true }));
  });
});
