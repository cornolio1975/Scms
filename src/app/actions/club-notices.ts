'use server';

import { clubOperationUuidPattern } from '@/lib/club-operations';
import { getServiceAdminClient, resolveAuthorizedScope, ScopeAuthorizationError } from '@/lib/server/athlete-data-scope';
import { createClient } from '@/utils/supabase/server';

type Scope = { clubId: string; branchId?: string };

async function noticeUser() {
  const client = await createClient();
  const { data: { user } } = await client.auth.getUser();
  if (!user || user.app_metadata?.must_change_password || user.user_metadata?.temp_password) {
    throw new ScopeAuthorizationError(401, 'UNAUTHENTICATED', 'Sign in with your current password to view club notices.');
  }
  return { admin: getServiceAdminClient(), userId: user.id };
}

function failure(error: unknown, message: string) {
  if (error instanceof ScopeAuthorizationError) return { error: error.message };
  console.error(message, error);
  return { error: message };
}

export async function loadClubNotices({ clubId, branchId }: Scope) {
  if (!clubOperationUuidPattern.test(clubId) || (branchId && !clubOperationUuidPattern.test(branchId))) {
    return { error: 'Select a valid club or branch.' };
  }

  try {
    const { admin, userId } = await noticeUser();
    const [club, assignments, members, branches, profile] = await Promise.all([
      admin.from('clubs').select('primary_admin_id').eq('id', clubId).maybeSingle(),
      admin.from('user_roles').select('role,club_id,branch_id').eq('user_id', userId),
      admin.from('members').select('branch_id').eq('club_id', clubId)
        .in('status', ['Active', 'ACTIVE', 'active']).or(`profile_id.eq.${userId},id.eq.${userId}`),
      admin.from('club_branches').select('id,name').eq('club_id', clubId),
      admin.from('profiles').select('status').eq('id', userId).maybeSingle(),
    ]);
    for (const result of [club, assignments, members, branches, profile]) {
      if (result.error) throw result.error;
    }
    if (['PENDING', 'INACTIVE', 'SUSPENDED'].includes(profile.data?.status)) {
      return { error: 'Your account is currently inactive.' };
    }
    const branchNames = new Map((branches.data ?? []).map(branch => [branch.id, branch.name]));
    if (!club.data || (branchId && !branchNames.has(branchId))) return { error: 'Club or branch unavailable.' };
    const roles = assignments.data ?? [];
    const globalAdmin = roles.some(row => ['SUPERADMIN', 'SYSTEM_ADMIN'].includes(row.role));
    const clubRoles = roles.filter(row => row.club_id === clubId);
    const clubAdmin = globalAdmin || club.data.primary_admin_id === userId ||
      clubRoles.some(row => ['CLUB_ADMIN', 'CLUB_CO_ADMIN'].includes(row.role));
    const managers = roles.filter(row => ['BRANCH_MANAGER', 'BRANCH_CO_ADMIN'].includes(row.role)
      && branchNames.has(row.branch_id));
    const canManage = clubAdmin || Boolean(branchId && managers.some(row => row.branch_id === branchId));
    const permitted = new Set<string>([...clubRoles, ...managers, ...(members.data ?? [])]
      .map(row => row.branch_id).filter(id => branchNames.has(id)));
    const hasClubMembership = clubAdmin || clubRoles.length > 0 || permitted.size > 0 || Boolean(members.data?.length);
    const clubWide = clubAdmin;

    if (!hasClubMembership || (branchId && !clubWide && !permitted.has(branchId))) {
      return { error: 'You do not have access to notices for this club or branch.' };
    }
    const visibleBranches = branchId ? [branchId] : [...permitted];
    let query = admin.from('scms_club_notices')
      .select('id,branch_id,title,body,published_at').eq('club_id', clubId).is('withdrawn_at', null);
    if (branchId || !clubWide) {
      query = visibleBranches.length
        ? query.or(`branch_id.is.null,branch_id.in.(${visibleBranches.join(',')})`)
        : query.is('branch_id', null);
    }
    const result = await query.order('published_at', { ascending: false }).order('id').limit(50);
    if (result.error) throw result.error;

    return {
      canManage,
      audience: branchId ? branchNames.get(branchId) : 'Whole club',
      notices: result.data.map(notice => ({
        ...notice,
        audience: notice.branch_id ? branchNames.get(notice.branch_id) : 'Whole club',
        canWithdraw: clubAdmin || managers.some(row => row.branch_id === notice.branch_id),
      })),
    };
  } catch (error) {
    return failure(error, 'Unable to load notices.');
  }
}

async function manageNotice(input: Scope) {
  const { admin, userId } = await noticeUser();
  const { data: profile, error } = await admin.from('profiles').select('status').eq('id', userId).maybeSingle();
  if (error) throw error;
  if (['PENDING', 'INACTIVE', 'SUSPENDED'].includes(profile?.status)) {
    throw new ScopeAuthorizationError(403, 'INACTIVE_ACCOUNT', 'Your account is currently inactive.');
  }
  const scope = await resolveAuthorizedScope({ adminClient: admin, userId, ...input });
  return { admin, userId, clubId: scope.targetClub.id, branchId: scope.targetBranch?.id };
}

export async function publishClubNotice(input: Scope, fields: { id: string; title: string; body: string }) {
  const title = typeof fields.title === 'string' ? fields.title.trim() : '';
  const body = typeof fields.body === 'string' ? fields.body.trim() : '';
  if (!clubOperationUuidPattern.test(fields.id) || !title || title.length > 120 || !body || body.length > 2000) {
    return { error: 'Enter a title of up to 120 characters and a message of up to 2,000 characters.' };
  }
  try {
    const scope = await manageNotice(input);
    const row = { id: fields.id, club_id: scope.clubId, branch_id: scope.branchId ?? null,
      title, body, created_by: scope.userId };
    const { error } = await scope.admin.from('scms_club_notices').insert(row);
    if (error?.code === '23505') {
      const { data, error: lookupError } = await scope.admin.from('scms_club_notices')
        .select('club_id,branch_id,created_by,title,body').eq('id', row.id).maybeSingle();
      if (lookupError) throw lookupError;
      if (data && data.club_id === row.club_id && data.branch_id === row.branch_id && data.created_by === row.created_by &&
        data.title === row.title && data.body === row.body) return { ok: true };
      return { error: 'This submission already exists. Refresh notices and try again.' };
    }
    if (error) throw error;
    return { ok: true };
  } catch (error) {
    return failure(error, 'Unable to publish the notice.');
  }
}

export async function withdrawClubNotice(input: Scope, id: string) {
  if (!clubOperationUuidPattern.test(id)) return { error: 'Invalid notice.' };
  try {
    const scope = await manageNotice(input);
    const update = scope.admin.from('scms_club_notices').update({ withdrawn_at: new Date().toISOString() })
      .eq('club_id', scope.clubId).eq('id', id).is('withdrawn_at', null);
    const query = scope.branchId ? update.eq('branch_id', scope.branchId) : update.is('branch_id', null);
    const { error } = await query;
    if (error) throw error;
    return { ok: true };
  } catch (error) {
    return failure(error, 'Unable to withdraw the notice.');
  }
}
