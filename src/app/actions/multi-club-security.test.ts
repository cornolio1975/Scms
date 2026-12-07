import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ session: vi.fn(), privileged: vi.fn() }));
vi.mock('@/utils/supabase/server', () => ({ createClient: mocks.session }));
vi.mock('@/utils/supabase/privileged-client', () => ({ createPrivilegedClient: mocks.privileged }));
vi.mock('@/lib/server/club-registration-review', () => ({ reviewClubRegistration: vi.fn() }));
vi.mock('@/lib/platform-kpis', () => ({ readPlatformKpis: vi.fn() }));
import { syncAllCloudDataAction } from './multi-club';

function setup(user: { id: string } | null, status: string, role: string) {
  const from = vi.fn((table: string) => {
    const rows = table === 'user_roles' ? [{ role }] : [];
    const result = { data: rows, error: null };
    const query = {
      select: () => query,
      eq: () => query,
      order: async () => result,
      maybeSingle: async () => ({ data: { status }, error: null }),
      then: (resolve: (value: typeof result) => void) => Promise.resolve(result).then(resolve),
    };
    return query;
  });
  mocks.session.mockResolvedValue({
    auth: { getUser: async () => ({ data: { user } }) },
    from,
  });
  return from;
}

beforeEach(() => vi.resetAllMocks());

describe('cloud sync access', () => {
  it('rejects requests without a session before reading any records', async () => {
    const from = setup(null, 'ACTIVE', 'SUPERADMIN');
    await expect(syncAllCloudDataAction()).resolves.toMatchObject({ success: false });
    expect(from).not.toHaveBeenCalled();
    expect(mocks.privileged).not.toHaveBeenCalled();
  });

  it('rejects suspended accounts before reading member records', async () => {
    const from = setup({ id: 'actor' }, 'SUSPENDED', 'SUPERADMIN');
    await expect(syncAllCloudDataAction()).resolves.toMatchObject({ success: false });
    expect(from).not.toHaveBeenCalledWith('members');
    expect(mocks.privileged).not.toHaveBeenCalled();
  });

  it('uses the RLS-scoped session for a branch manager', async () => {
    const from = setup({ id: 'actor' }, 'ACTIVE', 'BRANCH_MANAGER');
    await expect(syncAllCloudDataAction()).resolves.toMatchObject({ success: true });
    expect(from).toHaveBeenCalledWith('members');
    expect(mocks.privileged).not.toHaveBeenCalled();
  });
});
