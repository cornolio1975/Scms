import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { createClient } = vi.hoisted(() => ({ createClient: vi.fn() }));
vi.mock('@/utils/supabase/server', () => ({ createClient }));
vi.mock('@/lib/server/athlete-data-scope', () => import('../../../../lib/server/athlete-data-scope'));

import { GET } from './route';

const clubId = '11111111-1111-1111-1111-111111111111';
const branchId = '22222222-2222-2222-2222-222222222222';
const otherBranch = '33333333-3333-3333-3333-333333333333';

function query(result: object) {
  const response = Promise.resolve(result);
  const builder = {
    select: vi.fn(() => builder),
    eq: vi.fn(() => builder),
    in: vi.fn(() => builder),
    order: vi.fn(() => builder),
    then: response.then.bind(response),
  };
  return builder;
}

function session(assignedClub: string | null = clubId, signedIn = true) {
  const roles = query({ data: [{ club_id: assignedClub, branch_id: branchId }] });
  const branches = query({ data: [{ id: branchId, club_id: clubId, name: 'Assigned branch' }] });
  const members = query({ count: 7 });
  const tables = { user_roles: roles, club_branches: branches, members };
  const from = vi.fn((table: keyof typeof tables) => tables[table]);
  createClient.mockResolvedValue({
    auth: { getUser: async () => ({ data: { user: signedIn ? { id: 'manager' } : null } }) },
    from,
  });
  return { from, roles, branches, members };
}

function request(search = '') {
  return new NextRequest(`https://scms.example/api/branch/dashboard${search}`);
}

beforeEach(() => vi.resetAllMocks());

describe('branch dashboard access', () => {
  it('loads the assigned branch using only the signed-in Supabase client', async () => {
    const { roles, branches, members } = session();
    const response = await GET(request());

    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(await response.json()).toEqual({ success: true, branchName: 'Assigned branch', memberCount: 7 });
    expect(roles.eq).toHaveBeenCalledWith('user_id', 'manager');
    expect(branches.in).toHaveBeenCalledWith('id', [branchId]);
    expect(members.eq.mock.calls).toEqual([['club_id', clubId], ['branch_id', branchId]]);
  });

  it('loads legacy branch links for an assignment that has only a branch ID', async () => {
    session(null);
    const response = await GET(request('?club_id=Scms-CLUB-000001&branch_id=Scms-CLUB-000001-B001'));

    expect(response.status).toBe(200);
  });

  it('rejects an unassigned branch, even when the request names the correct club', async () => {
    const { from } = session();
    const response = await GET(request(`?club_id=${clubId}&branch_id=${otherBranch}`));

    expect(response.status).toBe(403);
    expect(from.mock.calls).toEqual([['user_roles']]);
  });

  it('rejects signed-out requests before querying branch data', async () => {
    const { from } = session(null, false);
    const response = await GET(request());

    expect(response.status).toBe(401);
    expect(from).not.toHaveBeenCalled();
  });
});
