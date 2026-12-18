import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/utils/supabase/server';
import { normalizeScopeIds } from '@/lib/server/athlete-data-scope';

export const dynamic = 'force-dynamic';

function reply(body: object, status = 200) {
  return NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });
}

export async function GET(request: NextRequest) {
  let step = 'session';
  try {
    const client = await createClient();
    const { data: { user }, error: authError } = await client.auth.getUser();
    if (authError && (!authError.status || authError.status >= 500 || authError.status === 429)) {
      throw authError;
    }
    if (!user) return reply({ success: false, error: 'Your session has expired. Please sign in again.' }, 401);
    if (user.app_metadata?.must_change_password || user.user_metadata?.temp_password) {
      return reply({ success: false, error: 'Update your temporary password first.' }, 403);
    }

    const { searchParams } = request.nextUrl;
    const requested = normalizeScopeIds(searchParams.get('club_id'), searchParams.get('branch_id'));
    const requestedClub = requested.clubId.toLowerCase();
    const requestedBranch = requested.branchId.toLowerCase();

    // Use the signed-in user's own assignments and let Supabase enforce row-level access.
    step = 'assignments';
    const { data: roles, error: roleError } = await client.from('user_roles')
      .select('club_id, branch_id')
      .eq('user_id', user.id)
      .in('role', ['BRANCH_MANAGER', 'BRANCH_CO_ADMIN'])
      .order('granted_at')
      .order('id');
    if (roleError) throw roleError;

    const assignments = roles.filter(role => role.branch_id
      && (!requestedBranch || role.branch_id === requestedBranch)
      && (!requestedClub || !role.club_id || role.club_id === requestedClub));
    if (!assignments.length) {
      return reply({ success: false, error: 'No matching branch assignment. Contact your club administrator.' }, 403);
    }

    step = 'branch';
    const { data: branches, error: branchError } = await client.from('club_branches')
      .select('id, club_id, name')
      .in('id', [...new Set(assignments.map(role => role.branch_id))]);
    if (branchError) throw branchError;

    const branchesById = new Map(branches.map(branch => [branch.id, branch]));
    const assignment = assignments.find(role => {
      const branch = branchesById.get(role.branch_id);
      return branch?.club_id && (!role.club_id || branch.club_id === role.club_id)
        && (!requestedClub || branch.club_id === requestedClub);
    });
    const branch = assignment && branchesById.get(assignment.branch_id);
    if (!branch) {
      return reply({ success: false, error: 'Your assigned branch is unavailable. Contact your club administrator.' }, 403);
    }

    step = 'member count';
    const { count, error } = await client.from('members')
      .select('id', { count: 'exact', head: true })
      .eq('club_id', branch.club_id)
      .eq('branch_id', branch.id);
    if (error) throw error;
    return reply({ success: true, branchName: branch.name, memberCount: count ?? 0 });
  } catch {
    console.error('Branch dashboard request failed at', step);
    return reply({ success: false, error: 'Unable to load your assigned branch dashboard.' }, 503);
  }
}
