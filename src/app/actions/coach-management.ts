'use server';

import { clubOperationUuidPattern } from '@/lib/club-operations';
import { getServiceAdminClient, resolveAuthorizedScope, ScopeAuthorizationError } from '@/lib/server/athlete-data-scope';
import { getScopedMemberPhotos } from '@/lib/server/member-photos';
import { readKarateTechTournaments } from '@/lib/server/karatetech-tournaments';
import { createClient } from '@/utils/supabase/server';

type Scope = { clubId: string; branchId?: string };
type RosterMember = {
  id: string;
  name: string;
  memberNumber: string;
  gender: string | null;
  branchId: string | null;
  branchName: string;
  profileId: string | null;
  active: boolean;
  isCoach: boolean;
};

async function authorizeCoachManagement(input: Scope, write: boolean) {
  const client = await createClient();
  const { data: { user } } = await client.auth.getUser();
  if (!user) throw new ScopeAuthorizationError(401, 'UNAUTHENTICATED', 'Sign in to manage coaches.');
  if (user.app_metadata?.must_change_password || user.user_metadata?.temp_password) {
    throw new ScopeAuthorizationError(403, 'TEMPORARY_PASSWORD', 'Update your temporary password first.');
  }
  const admin = getServiceAdminClient();
  const { data: profile, error } = await admin.from('profiles').select('status').eq('id', user.id).maybeSingle();
  if (error) throw error;
  if (['PENDING', 'INACTIVE', 'SUSPENDED'].includes(profile?.status)) {
    throw new ScopeAuthorizationError(403, 'INACTIVE_ACCOUNT', 'Your account is currently inactive.');
  }
  const scope = await resolveAuthorizedScope({
    adminClient: admin, userId: user.id, ...input,
    additionalRoles: write ? [] : ['COACH', 'ASSISTANT_COACH'],
  });
  return { admin, userId: user.id, scope };
}

type Authorized = Awaited<ReturnType<typeof authorizeCoachManagement>>;

function failure(error: unknown, message: string) {
  if (error instanceof ScopeAuthorizationError) return { error: error.message };
  console.error(message, error);
  return { error: message };
}

async function coachRoster({ admin, scope }: Authorized) {
  const members: RosterMember[] = [];
  const clubId = scope.targetClub.id;
  const branchId = scope.targetBranch?.id;
  const size = 300;
  for (let offset = 0;; offset += size) {
    let query = admin.from('members').select(
      'id,full_name,member_no,gender,branch_id,profile_id,status,member_roles!member_roles_member_id_fkey(role,club_id,branch_id)',
    ).eq('club_id', clubId);
    if (branchId) query = query.eq('branch_id', branchId);
    const { data, error } = await query.order('full_name').order('id').range(offset, offset + size - 1);
    if (error) throw error;

    members.push(...data.map(member => {
      const branch = scope.clubBranches.get(member.branch_id);
      return {
        id: member.id, name: member.full_name, memberNumber: member.member_no, gender: member.gender,
        branchId: member.branch_id, profileId: member.profile_id,
        branchName: branch?.displayName || branch?.name || 'Club roster',
        active: String(member.status).toLowerCase() === 'active',
        isCoach: member.member_roles.some(role =>
          role.role === 'COACH' && role.club_id === clubId && role.branch_id === member.branch_id
        ),
      };
    }));
    if (data.length < size) return members;
  }
}

export async function loadDojoCoaches(input: Scope) {
  try {
    const authorized = await authorizeCoachManagement(input, false);
    const { scope } = authorized;
    const canManage = scope.isClubAdmin || scope.isBranchManagerOnly;
    const roster = (await coachRoster(authorized)).filter(member => canManage || member.isCoach);
    const photos = await getScopedMemberPhotos(authorized.admin, roster.filter(member => member.isCoach)
      .map(member => ({ id: member.id, club_id: scope.targetClub.id, profile_id: member.profileId })), authorized.userId)
      .catch(() => new Map<string, string>());
    return {
      members: roster.map(({ profileId, ...member }) => ({ ...member, photoUrl: photos.get(member.id) })),
      canManage,
      canAssignTournaments: scope.isClubAdmin,
    };
  } catch (error) {
    return failure(error, 'Unable to load dojo coaches.');
  }
}

export async function setDojoCoach(input: Scope, memberId: string, assign: boolean) {
  if (!clubOperationUuidPattern.test(memberId) || typeof assign !== 'boolean') return { error: 'Select a valid dojo member.' };
  try {
    const { admin, userId, scope } = await authorizeCoachManagement(input, true);
    const { data, error } = await admin.rpc('scms_set_dojo_coach', {
      p_actor: userId, p_club: scope.targetClub.id, p_branch: scope.targetBranch?.id ?? null,
      p_member: memberId, p_assign: assign,
    });
    if (error) throw error;
    if (data === 'forbidden') return { error: 'You do not have permission to manage coaches in this dojo.' };
    if (data !== 'ok') return { error: 'This member is unavailable in your dojo.' };
    return { ok: true };
  } catch (error) {
    return failure(error, 'Unable to update the dojo coach assignment.');
  }
}

async function authorizeTournamentCoaches(clubId: string) {
  const authorized = await authorizeCoachManagement({ clubId }, true);
  if (!authorized.scope.isClubAdmin) {
    throw new ScopeAuthorizationError(403, 'TOURNAMENT_COACH_SCOPE', 'Tournament coach assignments require club administrator access.');
  }
  return authorized;
}

export async function loadTournamentCoaches(clubId: string) {
  try {
    const authorized = await authorizeTournamentCoaches(clubId);
    const { admin, scope } = authorized;
    const roster = await coachRoster(authorized);
    const byId = new Map(roster.map(member => [member.id, member]));
    const size = 200;
    const assignments = [];
    for (let offset = 0;; offset += size) {
      const { data, error } = await admin.from('scms_tournament_coaches')
        .select('id,tournament_id,tournament_name,tournament_date,member_id,branch_id')
        .eq('club_id', scope.targetClub.id)
        .order('tournament_date', { ascending: false }).order('id').range(offset, offset + size - 1);
      if (error) throw error;
      assignments.push(...data.map(assignment => {
        const coach = byId.get(assignment.member_id);
        const branch = scope.clubBranches.get(assignment.branch_id);
        return {
          id: assignment.id, tournamentId: assignment.tournament_id, tournamentName: assignment.tournament_name,
          tournamentDate: assignment.tournament_date, memberId: assignment.member_id,
          coachName: coach?.name || 'Former club member',
          branchName: branch?.displayName || branch?.name || 'Club roster',
          currentCoach: Boolean(coach?.active && coach.isCoach && coach.branchId === assignment.branch_id),
        };
      }));
      if (data.length < size) break;
    }
    return { coaches: roster.filter(member => member.active && member.isCoach)
      .map(({ id, name, branchName }) => ({ id, name, branchName })), assignments };
  } catch (error) {
    return failure(error, 'Unable to load tournament coaches.');
  }
}

export async function assignTournamentCoach(clubId: string, tournamentId: string, memberId: string) {
  if (!clubOperationUuidPattern.test(memberId) || typeof tournamentId !== 'string' ||
    tournamentId.length < 1 || tournamentId.length > 128) return { error: 'Select a tournament and an active dojo coach.' };
  try {
    const { admin, userId, scope } = await authorizeTournamentCoaches(clubId);
    const response = await readKarateTechTournaments();
    const catalog = await response.json();
    const event = response.ok && catalog.success === true && Array.isArray(catalog.data?.tournaments)
      ? catalog.data.tournaments.find((item: { tournamentId?: unknown }) => item?.tournamentId === tournamentId)
      : null;
    if (!event || !['published', 'open'].includes(String(event.status).toLowerCase()) ||
      typeof event.tournamentName !== 'string' || event.tournamentName.length > 240 ||
      !/^\d{4}-\d{2}-\d{2}$/.test(event.tournamentDate)) {
      return { error: 'The selected published tournament is unavailable. Refresh the tournament list.' };
    }

    const { data, error } = await admin.rpc('scms_set_tournament_coach', {
      p_actor: userId, p_club: scope.targetClub.id, p_member: memberId,
      p_tournament: tournamentId, p_name: event.tournamentName, p_date: event.tournamentDate, p_remove_id: null,
    });
    if (error) throw error;
    if (data !== 'ok') return { error: 'The coach is no longer eligible for this assignment.' };
    return { ok: true };
  } catch (error) {
    return failure(error, 'Unable to assign the tournament coach.');
  }
}

export async function removeTournamentCoach(clubId: string, assignmentId: string) {
  if (!clubOperationUuidPattern.test(assignmentId)) return { error: 'Select a valid coach assignment.' };
  try {
    const { admin, userId, scope } = await authorizeTournamentCoaches(clubId);
    const { data, error } = await admin.rpc('scms_set_tournament_coach', {
      p_actor: userId, p_club: scope.targetClub.id, p_member: null, p_tournament: null,
      p_name: null, p_date: null, p_remove_id: assignmentId,
    });
    if (error) throw error;
    if (data !== 'ok') return { error: 'This tournament assignment is unavailable.' };
    return { ok: true };
  } catch (error) {
    return failure(error, 'Unable to remove the tournament coach.');
  }
}
