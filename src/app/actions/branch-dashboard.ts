'use server';
import { createClient } from '@/utils/supabase/server';
import { resolveAuthorizedScope } from '@/lib/server/athlete-data-scope';
import { createPrivilegedClient } from '@/utils/supabase/privileged-client';

export async function getBranchDashboard(clubId?: string, branchId?: string) {
  try {
    const client = await createClient();
    const { data: { user } } = await client.auth.getUser();
    if (!user) throw new Error('Not authenticated');
    if (!clubId || !branchId) {
      const { data: roles, error } = await client.from('user_roles')
        .select('club_id, branch_id')
        .eq('user_id', user.id)
        .in('role', ['BRANCH_MANAGER', 'BRANCH_CO_ADMIN'])
        .order('granted_at');
      if (error) throw error;
      const assignment = roles.find(role => role.club_id && role.branch_id
        && (!clubId || role.club_id === clubId) && (!branchId || role.branch_id === branchId));
      if (!assignment) {
        return { success: false, error: 'No branch assigned. Contact your club administrator.' };
      }
      clubId = assignment.club_id;
      branchId = assignment.branch_id;
    }
    const admin = createPrivilegedClient();
    if (!admin) throw new Error('Supabase server credentials are unavailable');
    const scope = await resolveAuthorizedScope({ adminClient: admin, userId: user.id, clubId, branchId });
    if (!scope.targetBranch) throw new Error('Branch scope unavailable');
    const { count, error } = await admin.from('members').select('id', { count: 'exact', head: true }).eq('club_id', scope.targetClub.id).eq('branch_id', scope.targetBranch.id);
    if (error) throw error;
    return { success: true, branchName: scope.targetBranch.name, memberCount: count || 0 };
  } catch {
    return { success: false, error: 'Unable to load your assigned branch dashboard.' };
  }
}
