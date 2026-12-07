'use server';

import { createClient } from '@/utils/supabase/server';
import { createPrivilegedClient } from '@/utils/supabase/privileged-client';
import { revalidatePath } from 'next/cache';
import { reviewClubRegistration } from '@/lib/server/club-registration-review';
import { readPlatformKpis } from '@/lib/platform-kpis';
import { createClient as createServiceClient } from '@supabase/supabase-js';

function getAdminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) return null;
  return createServiceClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

/**
 * Server-side authorization for privileged club actions. Roles are read from the database for the
 * authenticated session; client-supplied identity, mock-store roles and browser state are never trusted.
 * Platform admins pass for any club; club admins pass only for their own club (when allowClubAdmin is set).
 */
async function authorizeClubAction(opts: { clubId?: string; allowClubAdmin?: boolean } = {}): Promise<{ ok: true; userId: string } | { ok: false; error: string }> {
  const session = await createClient();
  const { data: { user } } = await session.auth.getUser();
  if (!user) return { ok: false, error: 'Unauthorized: please sign in.' };
  if (user.app_metadata?.must_change_password || user.user_metadata?.temp_password) {
    return { ok: false, error: 'Update your temporary password first.' };
  }
  const db = getAdminClient() || session;
  const { data: roles, error } = await db.from('user_roles').select('role, club_id').eq('user_id', user.id);
  if (error) return { ok: false, error: 'Unable to verify permissions.' };
  if ((roles || []).some((r: any) => ['SUPERADMIN', 'SYSTEM_ADMIN'].includes(r.role))) return { ok: true, userId: user.id };
  if (opts.allowClubAdmin && opts.clubId && (roles || []).some((r: any) => ['CLUB_ADMIN', 'CLUB_CO_ADMIN'].includes(r.role) && r.club_id === opts.clubId)) {
    return { ok: true, userId: user.id };
  }
  return { ok: false, error: 'Forbidden: you do not have permission for this action.' };
}

/**
 * Platform KPIs for Superadmin Dashboard
 */
export async function getPlatformKpisAction() {
  try {
    const sessionClient = await createClient();
    const { data: { user } } = await sessionClient.auth.getUser();
    if (!user) return { success: false, error: 'Not authenticated' };
    const { data: roles } = await sessionClient.from('user_roles').select('role').eq('user_id', user.id);
    if (!roles?.some(r => ['SUPERADMIN', 'SYSTEM_ADMIN'].includes(r.role))) {
      return { success: false, error: 'Platform metrics are restricted to platform administrators' };
    }
    const adminClient = getAdminClient();
    // Never substitute browser/sample records for persisted platform metrics.
    // A publishable client cannot guarantee platform-wide counts under RLS.
    if (!adminClient || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
      return { success: false, error: 'Platform database metrics are unavailable: server configuration is incomplete.' };
    }
    const kpis = await readPlatformKpis(adminClient);
    return { success: true, kpis };

  } catch (error: any) {
    console.error('Error fetching platform KPIs:', error);
    return {
      success: false,
      error: error.message || 'Failed to fetch platform metrics'
    };
  }
}

/**
 * Synchronize all database data across all clubs and branches
 * Authoritatively reads clubs, branches, members, profiles, roles, and approvals
 */
export async function syncAllCloudDataAction() {
  try {
    const session = await createClient();
    const { data: { user } } = await session.auth.getUser();
    if (!user || user.app_metadata?.must_change_password || user.user_metadata?.temp_password) {
      return { success: false, error: 'Sign in with an active account to sync.' };
    }

    const { data: actor, error: actorError } = await session.from('profiles')
      .select('status').eq('id', user.id).maybeSingle();
    if (actorError || actor?.status !== 'ACTIVE') {
      return { success: false, error: 'Sign in with an active account to sync.' };
    }

    const { data: roles, error: roleError } = await session.from('user_roles')
      .select('role').eq('user_id', user.id);
    if (roleError) return { success: false, error: 'Unable to verify permissions.' };

    const isPlatformAdmin = roles?.some(({ role }) => ['SUPERADMIN', 'SYSTEM_ADMIN'].includes(role));
    const db = (isPlatformAdmin ? createPrivilegedClient() : null) ?? session;
    const [clubsRes, branchesRes, membersRes, approvalsRes, profilesRes, rolesRes] = await Promise.all([
      db.from('clubs').select('*').order('name'),
      db.from('club_branches').select('*').order('name'),
      db.from('members').select('*').order('created_at', { ascending: false }),
      db.from('approval_requests').select('*').order('created_at', { ascending: false }),
      db.from('profiles').select('*'),
      db.from('user_roles').select('*'),
    ]);
    if ([clubsRes, branchesRes, membersRes, approvalsRes, profilesRes, rolesRes].some(result => result.error)) {
      return { success: false, error: 'Failed to sync cloud data.' };
    }

    const rawClubs = clubsRes.data || [];
    const validClubs = rawClubs.filter((c: any) =>
      !c.name.toLowerCase().includes('test club') &&
      !c.name.toLowerCase().includes('ui test') &&
      !c.name.toLowerCase().includes('kt test') &&
      !c.name.toLowerCase().includes('lf club')
    );

    return {
      success: true,
      data: {
        clubs: validClubs,
        branches: branchesRes.data || [],
        members: membersRes.data || [],
        approvals: approvalsRes.data || [],
        profiles: profilesRes.data || [],
        userRoles: rolesRes.data || [],
      }
    };
  } catch {
    return { success: false, error: 'Failed to sync cloud data.' };
  }
}

/**
 * Filtered & Paginated Clubs List
 */
export async function getClubsListAction(params: {
  search?: string;
  status?: string;
  state?: string;
  approvalStatus?: string;
  sortBy?: 'name' | 'created_at' | 'status';
  sortOrder?: 'asc' | 'desc';
  page?: number;
  limit?: number;
}) {
  try {
    const authz = await authorizeClubAction();
    if (!authz.ok) return { success: false, error: authz.error } as any;
    const adminClient = getAdminClient();
    const { store } = await import('@/lib/store');
    const storeClubs = store.getClubs();
    const page = params.page || 1;
    const limit = params.limit || 10;

    let allClubs: any[] = [];
    let isDbAuthoritative = false;

    if (adminClient) {
      try {
        const { data, error } = await adminClient
          .from('clubs')
          .select(`
            id,
            name,
            display_name,
            short_name,
            registration_no,
            state,
            district,
            city,
            status,
            approval_status,
            email,
            phone,
            primary_admin_id,
            created_at,
            updated_at,
            club_branches(id),
            members(id)
          `);
        if (!error && data) {
          isDbAuthoritative = true;
          const filtered = data.filter(c =>
            !c.name.toLowerCase().includes('test club') &&
            !c.name.toLowerCase().includes('ui test') &&
            !c.name.toLowerCase().includes('kt test') &&
            !c.name.toLowerCase().includes('lf club')
          );
          allClubs = filtered.map(dc => ({
            id: dc.id,
            name: dc.name,
            display_name: dc.display_name || dc.name,
            short_name: dc.short_name || dc.display_name || dc.name,
            registration_no: dc.registration_no || '',
            state: dc.state || 'Selangor',
            district: dc.district || '',
            city: dc.city || '',
            status: dc.status || 'Active',
            approval_status: dc.approval_status || 'APPROVED',
            email: dc.email || '',
            phone: dc.phone || '',
            branchCount: Array.isArray(dc.club_branches) ? dc.club_branches.length : 0,
            memberCount: Array.isArray(dc.members) ? dc.members.length : 0,
            created_at: dc.created_at || new Date().toISOString(),
            updated_at: dc.updated_at || new Date().toISOString()
          }));
        }
      } catch (e) {
        console.warn('DB clubs query failed, using store:', e);
      }
    }

    if (!isDbAuthoritative) {
      allClubs = storeClubs.filter(sc => !sc.id.startsWith('Scms-CLUB-') && sc.id !== '11111111-1111-1111-1111-111111111111').map(sc => {
        const branches = store.getBranches(sc.id);
        const members = store.getMembers(sc.id);
        const safeDisplayName = (sc.displayName && sc.displayName.length <= 30)
          ? sc.displayName
          : (sc.shortName && sc.shortName.length <= 30 ? sc.shortName : sc.name.substring(0, 30).trim());

        return {
          id: sc.id,
          name: sc.name,
          display_name: safeDisplayName,
          short_name: sc.shortName,
          registration_no: sc.registrationNo,
          state: sc.state,
          district: sc.district || '',
          city: sc.city,
          status: sc.status,
          approval_status: (sc as any).approvalStatus || (sc.status === 'Active' ? 'APPROVED' : 'PENDING'),
          email: sc.email,
          phone: sc.phone,
          branchCount: branches.length || sc.branchCount || 1,
          memberCount: members.length || sc.memberCount || 0,
          created_at: sc.createdAt,
          updated_at: sc.updatedAt
        };
      });
    }

    // 3. Search Filter
    if (params.search && params.search.trim()) {
      const q = params.search.trim().toLowerCase();
      allClubs = allClubs.filter(c =>
        c.name.toLowerCase().includes(q) ||
        (c.display_name && c.display_name.toLowerCase().includes(q)) ||
        (c.short_name && c.short_name.toLowerCase().includes(q)) ||
        (c.registration_no && c.registration_no.toLowerCase().includes(q)) ||
        (c.state && c.state.toLowerCase().includes(q)) ||
        (c.district && c.district.toLowerCase().includes(q)) ||
        (c.city && c.city.toLowerCase().includes(q))
      );
    }

    // 4. Status Filter
    if (params.status && params.status !== 'ALL') {
      const s = params.status.toLowerCase();
      allClubs = allClubs.filter(c => c.status.toLowerCase() === s);
    }

    // 5. Approval Status Filter
    if (params.approvalStatus && params.approvalStatus !== 'ALL') {
      const a = params.approvalStatus.toUpperCase();
      allClubs = allClubs.filter(c => (c.approval_status || '').toUpperCase() === a);
    }

    // 6. State Filter
    if (params.state && params.state !== 'ALL') {
      const st = params.state.toLowerCase();
      allClubs = allClubs.filter(c => (c.state || '').toLowerCase().includes(st));
    }

    // 7. Sorting
    const sortCol = params.sortBy || 'name';
    const isAsc = params.sortOrder !== 'desc';
    allClubs.sort((a, b) => {
      const valA = (a[sortCol] || '').toString().toLowerCase();
      const valB = (b[sortCol] || '').toString().toLowerCase();
      return isAsc ? valA.localeCompare(valB) : valB.localeCompare(valA);
    });

    const total = allClubs.length;
    const totalPages = Math.max(1, Math.ceil(total / limit));
    const offset = (page - 1) * limit;
    const paginated = allClubs.slice(offset, offset + limit);

    return {
      success: true,
      clubs: paginated,
      total,
      page,
      limit,
      totalPages
    };
  } catch (error: any) {
    console.error('Error fetching clubs list:', error);
    return {
      success: false,
      clubs: [],
      total: 0,
      page: 1,
      limit: 10,
      totalPages: 0,
      error: error.message || 'Failed to fetch clubs'
    };
  }
}

/**
 * Comprehensive Club Details for Workspace (6 Tabs)
 */
export async function getClubDetailsAction(clubId: string) {
  try {
    const authz = await authorizeClubAction({ clubId, allowClubAdmin: true });
    if (!authz.ok) return { success: false, error: authz.error } as any;
    const adminClient = getAdminClient();
    const { store } = await import('@/lib/store');

    // 1. Check Store first for Scms- clubs or matched clubs
    const mockClub = store.getClubById(clubId) || store.getClubs().find(c => c.id === clubId || c.name.toLowerCase() === clubId.toLowerCase());
    if (mockClub || clubId.startsWith('Scms-')) {
      const clubObj = mockClub || store.getClubById('Scms-CLUB-000001')!;
      const mockBranches = store.getBranches(clubObj.id);
      const mockMembers = store.getMembers(clubObj.id);
      const mockUsers = store.users.filter(u => u.roles.some(r => r.clubId === clubObj.id));
      const safeDisplayName = (clubObj.displayName && clubObj.displayName.length <= 30)
        ? clubObj.displayName
        : (clubObj.shortName && clubObj.shortName.length <= 30
            ? clubObj.shortName
            : (clubObj.name.length <= 30 ? clubObj.name : clubObj.name.substring(0, 30).trim()));

      const clubApprovals = store.approvals.filter(a => a.clubId === clubObj.id);
      if (clubApprovals.length === 0) {
        clubApprovals.push({
          id: `Scms-APP-${clubObj.id}`,
          type: 'Club Registration',
          title: `Club Registration & Affiliation: ${clubObj.name}`,
          clubId: clubObj.id,
          clubName: clubObj.name,
          submittedByUserId: clubObj.primaryAdminId || 'usr-clubadmin',
          submittedByName: clubObj.primaryAdminName || 'Club Admin',
          submittedAt: clubObj.createdAt,
          status: clubObj.status === 'Active' ? 'Approved' : 'Pending',
          reviewedByName: 'Dato’ Sri Shanker',
          reviewedAt: clubObj.status === 'Active' ? clubObj.updatedAt : undefined,
          decisionNotes: 'Official club governance verified and approved.',
          payload: { registrationNo: clubObj.registrationNo, sport: clubObj.sport }
        });
      }

      return {
        success: true,
        club: {
          ...clubObj,
          display_name: safeDisplayName,
          displayName: safeDisplayName,
          registration_no: clubObj.registrationNo,
          established_year: clubObj.establishedYear,
          district: clubObj.district || '',
          internal_notes: (clubObj as any).internalNotes || '',
          primary_admin_name: clubObj.primaryAdminName,
          primary_admin_email: clubObj.primaryAdminEmail,
          primary_admin_phone: clubObj.primaryAdminPhone || clubObj.phone,
          approval_status: (clubObj as any).approvalStatus || (clubObj.status === 'Active' ? 'APPROVED' : 'PENDING'),
        },
        branches: mockBranches,
        officials: mockUsers.map(u => ({
          id: u.id,
          role: u.roles.find(r => r.clubId === clubObj.id)?.role || u.activeRole || 'CLUB_ADMIN',
          club_id: clubObj.id,
          profiles: { id: u.id, full_name: u.fullName, email: u.email, phone: u.phone, status: u.status }
        })),
        members: mockMembers.map(m => ({
          id: m.id,
          fullName: m.fullName,
          email: m.email,
          phone: m.phone,
          status: m.status,
          roles: m.roles || (m.isAthlete ? ['ATHLETE'] : ['MEMBER']),
          branchId: m.branchId
        })),
        approvals: clubApprovals.map(a => ({
          id: a.id,
          request_type: a.type,
          status: a.status,
          created_at: a.submittedAt,
          reviewed_at: a.reviewedAt,
          reviewed_by: a.reviewedByName,
          decision_notes: a.decisionNotes,
        })),
        karateTech: { links: [], history: [], totalSynced: 0, totalConflicts: 0, totalFailed: 0 },
        auditLogs: []
      };
    }

    const supabase = adminClient || (await createClient());

    // 2. Club Record from Supabase
    const { data: club, error: clubErr } = await supabase
      .from('clubs')
      .select('*')
      .eq('id', clubId)
      .single();

    if (clubErr || !club) {
      return { success: false, error: 'Club not found' };
    }

    // 2. Branches
    const { data: branches } = await supabase
      .from('club_branches')
      .select('*')
      .eq('club_id', clubId)
      .order('name', { ascending: true });

    // 3. User Roles / Officials
    const { data: roles } = await supabase
      .from('user_roles')
      .select(`
        id,
        role,
        club_id,
        branch_id,
        user_id,
        profiles (
          id,
          full_name,
          email,
          phone,
          status
        )
      `)
      .eq('club_id', clubId);

    // 4. All Members for Member Assignment (from user_roles & profiles)
    const memberMap = new Map<string, any>();
    if (roles) {
      roles.forEach((mr: any) => {
        if (mr.profiles) {
          if (!memberMap.has(mr.profiles.id)) {
            memberMap.set(mr.profiles.id, {
              id: mr.profiles.id,
              fullName: mr.profiles.full_name,
              email: mr.profiles.email,
              phone: mr.profiles.phone,
              status: mr.profiles.status || 'Active',
              roles: [mr.role],
              branchId: mr.branch_id
            });
          } else {
            memberMap.get(mr.profiles.id).roles.push(mr.role);
          }
        }
      });
    }

    // 5. Approval Requests
    const { data: approvals } = await supabase
      .from('approval_requests')
      .select('*')
      .eq('club_id', clubId)
      .order('created_at', { ascending: false });

    // 6. KarateTech Sync Statistics
    const { data: syncLinks } = await supabase
      .from('scms_karatetech_participant_links')
      .select('*')
      .eq('club_id', clubId);

    const { data: syncHistory } = await supabase
      .from('sync_history')
      .select('*')
      .eq('scms_club_id', clubId)
      .order('created_at', { ascending: false })
      .limit(10);

    // 7. Audit Logs
    const { data: auditLogs } = await supabase
      .from('audit_logs')
      .select('*')
      .eq('club_id', clubId)
      .order('created_at', { ascending: false })
      .limit(25);

    return {
      success: true,
      club,
      branches: branches || [],
      officials: roles || [],
      members: Array.from(memberMap.values()),
      approvals: approvals || [],
      karateTech: {
        links: syncLinks || [],
        history: syncHistory || [],
        totalSynced: (syncLinks || []).filter(l => l.sync_status === 'SYNCED').length,
        totalConflicts: (syncLinks || []).filter(l => l.sync_status === 'CONFLICT').length,
        totalFailed: (syncLinks || []).filter(l => l.sync_status === 'FAILED').length
      },
      auditLogs: auditLogs || []
    };
  } catch (error: any) {
    console.error('Error fetching club details:', error);
    return { success: false, error: error.message };
  }
}

/**
 * Superadmin Status & Approval Updates (Approve, Reject, Suspend, Reactivate)
 */
export async function updateClubStatusAction(params: {
  clubId: string;
  status: 'Active' | 'Suspended' | 'Pending Approval' | 'Rejected' | 'Draft';
  approvalStatus?: 'APPROVED' | 'PENDING' | 'REJECTED';
  reason?: string;
}) {
  try {
    const authz = await authorizeClubAction();
    if (!authz.ok) return { success: false, error: authz.error } as any;
    const adminClient = getAdminClient();
    const effectiveApproval = params.approvalStatus || (params.status === 'Active' ? 'APPROVED' : params.status === 'Rejected' ? 'REJECTED' : 'PENDING');

    if (adminClient && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(params.clubId)) {
      const { data: club, error: clubError } = await adminClient.from('clubs')
        .select('status, primary_admin_id').eq('id', params.clubId).maybeSingle();
      if (clubError) throw clubError;
      if (club?.status === 'PENDING_APPROVAL' && club.primary_admin_id) {
        const { data: registration, error } = await adminClient.from('approval_requests')
          .select('id').eq('club_id', params.clubId).eq('user_id', club.primary_admin_id)
          .eq('requested_role', 'CLUB_ADMIN').eq('status', 'PENDING_APPROVAL')
          .is('branch_id', null).maybeSingle();
        if (error) throw error;
        if (registration) {
          if (params.status !== 'Active' && params.status !== 'Rejected') {
            return { success: false, error: 'Approve or reject this club registration first.' };
          }
          const result = await reviewClubRegistration(adminClient, registration.id, authz.userId,
            params.status === 'Active' ? 'APPROVE' : 'REJECT');
          if ('error' in result) return { success: false, error: result.error };
          revalidatePath('/dashboard');
          return { ...result, status: params.status, approvalStatus: effectiveApproval };
        }
      }
    }

    // 1. In-memory / Mock Store Support
    const { store } = await import('@/lib/store');
    const mockClub = store.getClubById(params.clubId) || store.getClubs().find(c => c.id === params.clubId || c.name.toLowerCase() === params.clubId.toLowerCase());
    if (mockClub) {
      mockClub.status = params.status as any;
      (mockClub as any).approvalStatus = effectiveApproval;
      (mockClub as any).approval_status = effectiveApproval;
      mockClub.updatedAt = new Date().toISOString();

      // Update approval records in store
      const app = store.approvals.find(a => a.clubId === mockClub.id);
      if (app) {
        app.status = effectiveApproval === 'APPROVED' ? 'Approved' : effectiveApproval === 'REJECTED' ? 'Rejected' : 'Pending';
        app.reviewedByName = 'SuperAdmin';
        app.reviewedAt = new Date().toISOString();
        if (params.reason) app.decisionNotes = params.reason;
      } else {
        store.approvals.unshift({
          id: `Scms-APP-${Date.now()}`,
          type: 'Club Profile Change',
          title: `Status update: ${mockClub.name}`,
          clubId: mockClub.id,
          clubName: mockClub.name,
          submittedByUserId: 'usr-superadmin-01',
          submittedByName: 'SuperAdmin',
          submittedAt: new Date().toISOString(),
          status: effectiveApproval === 'APPROVED' ? 'Approved' : effectiveApproval === 'REJECTED' ? 'Rejected' : 'Pending',
          reviewedByName: 'SuperAdmin',
          reviewedAt: new Date().toISOString(),
          decisionNotes: params.reason || `Status updated to ${params.status}`,
          payload: {}
        });
      }

      store.logActivity(
        'SuperAdmin',
        `Club Status: ${params.status}`,
        `Club "${mockClub.name}" status changed to ${params.status} (${effectiveApproval})${params.reason ? ': ' + params.reason : ''}`,
        'APPROVAL',
        mockClub.id
      );
    }

    // 2. Supabase DB update via adminClient (bypasses RLS)
    if (adminClient) {
      try {
        const updates: Record<string, any> = {
          status: params.status,
          approval_status: effectiveApproval,
          updated_at: new Date().toISOString()
        };

        // If UUID or match by ID or Name
        const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(params.clubId);
        if (isUuid) {
          await adminClient.from('clubs').update(updates).eq('id', params.clubId);
          await adminClient.from('approval_requests').update({
            status: effectiveApproval === 'APPROVED' ? 'APPROVED' : effectiveApproval === 'REJECTED' ? 'REJECTED' : 'PENDING_APPROVAL',
            reviewed_at: new Date().toISOString()
          }).eq('club_id', params.clubId).neq('requested_role', 'CLUB_ADMIN');
        } else if (mockClub) {
          await adminClient.from('clubs').update(updates).ilike('name', mockClub.name);
        }
      } catch (dbErr) {
        console.warn('Supabase DB club status update warning:', dbErr);
      }
    }

    revalidatePath('/dashboard');
    return {
      success: true,
      status: params.status,
      approvalStatus: effectiveApproval
    };
  } catch (error: any) {
    console.error('Error updating club status:', error);
    return { success: false, error: error.message };
  }
}

/**
 * Superadmin Updates Private Internal Notes
 */
export async function updateClubInternalNotesAction(clubId: string, internalNotes: string) {
  try {
    if (clubId.startsWith('Scms-')) {
      const { store } = await import('@/lib/store');
      store.updateClub(clubId, { internalNotes }, 'SuperAdmin');
      return { success: true };
    }

    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();

    if (!user) return { success: false, error: 'Authentication required' };

    const { data: userRoles } = await supabase
      .from('user_roles')
      .select('role')
      .eq('user_id', user.id);

    const isSuperAdmin = userRoles?.some((r: any) => r.role === 'SUPERADMIN' || r.role === 'SYSTEM_ADMIN');
    if (!isSuperAdmin) {
      return { success: false, error: 'Unauthorized: Only Superadmins can edit internal notes.' };
    }

    const { error } = await supabase
      .from('clubs')
      .update({
        internal_notes: internalNotes,
        updated_at: new Date().toISOString()
      })
      .eq('id', clubId);

    if (error) throw error;

    await supabase.from('audit_logs').insert({
      user_id: user.id,
      club_id: clubId,
      action: 'CLUB_INTERNAL_NOTES_UPDATED',
      entity_type: 'CLUB',
      entity_id: clubId,
      changes: { updatedBy: user.email, timestamp: new Date().toISOString() }
    });

    return { success: true };
  } catch (error: any) {
    return { success: false, error: error.message };
  }
}

/**
 * Load authoritative club, branches (with manager details), and merged officials+members roster
 */
export async function getClubRosterForManagementAction(clubId: string) {
  try {
    if (!clubId || clubId.startsWith('Scms-')) {
      return { success: false, error: 'Local mock club' };
    }
    const session = await createClient();
    const { data: { user } } = await session.auth.getUser();
    if (!user) return { success: false, error: 'Unauthorized: please sign in.' };

    const { data: callerRoles, error: callerRolesErr } = await session
      .from('user_roles')
      .select('role, club_id')
      .eq('user_id', user.id);
    if (callerRolesErr) return { success: false, error: 'Unable to verify permissions.' };

    const isPlatformAdmin =
      (callerRoles || []).some(r => ['SUPERADMIN', 'SYSTEM_ADMIN'].includes(r.role));
    const isClubMemberRole = (callerRoles || []).some((r: any) => r.club_id === clubId);
    if (!isPlatformAdmin && !isClubMemberRole) {
      return { success: false, error: 'Forbidden: you do not have access to this club.' };
    }

    const canReadClubRoster = isPlatformAdmin || (callerRoles || []).some(r =>
      r.club_id === clubId && ['CLUB_ADMIN', 'CLUB_CO_ADMIN'].includes(r.role)
    );
    const adminClient = (canReadClubRoster ? createPrivilegedClient() : null) || session;
    const [clubRes, branchesRes, rolesRes, membersRes] = await Promise.all([
      adminClient.from('clubs').select('*').eq('id', clubId).maybeSingle(),
      adminClient.from('club_branches').select('*').eq('club_id', clubId).order('name'),
      adminClient.from('user_roles').select('user_id, role, branch_id, profiles(id, full_name, email, phone, status)').eq('club_id', clubId),
      adminClient.from('members').select('id, profile_id, branch_id, full_name, email, phone, status, member_no').eq('club_id', clubId).order('full_name'),
    ]);

    const clubData: any = clubRes.data ? { ...clubRes.data } : null;
    const branchesData: any[] = branchesRes.data || [];

    // Fetch profiles for primary_admin_id and branch manager_ids in case they aren't in rolesRes
    const extraProfileIds = new Set<string>();
    if (clubData?.primary_admin_id) extraProfileIds.add(clubData.primary_admin_id);
    branchesData.forEach(b => {
      if (b.manager_id) extraProfileIds.add(b.manager_id);
    });

    const profileMap = new Map<string, any>();
    (rolesRes.data || []).forEach((r: any) => {
      if (r.profiles?.id) profileMap.set(r.profiles.id, r.profiles);
    });
    const missingProfileIds = Array.from(extraProfileIds).filter(id => !profileMap.has(id));
    if (missingProfileIds.length > 0) {
      const { data: extraProfiles } = await adminClient
        .from('profiles')
        .select('id, full_name, email, phone, status')
        .in('id', missingProfileIds);
      (extraProfiles || []).forEach((p: any) => profileMap.set(p.id, p));
    }

    if (clubData?.primary_admin_id && profileMap.has(clubData.primary_admin_id)) {
      const pa = profileMap.get(clubData.primary_admin_id);
      clubData.primary_admin_name = pa.full_name;
      clubData.primary_admin_email = pa.email;
      clubData.primary_admin_phone = pa.phone;
    }

    const enrichedBranches = branchesData.map(b => {
      const mgr = b.manager_id ? profileMap.get(b.manager_id) : null;
      return {
        ...b,
        manager_name: mgr?.full_name || b.manager_name || null,
        manager_email: mgr?.email || b.manager_email || null,
      };
    });

    // Merge user_roles + club_branches.manager_id + members into unified roster
    const rosterMap = new Map<string, any>();

    (rolesRes.data || []).forEach((r: any) => {
      const p = r.profiles;
      if (!p?.id) return;
      if (!rosterMap.has(p.id)) {
        rosterMap.set(p.id, {
          id: p.id,
          profileId: p.id,
          full_name: p.full_name || 'Official',
          fullName: p.full_name || 'Official',
          email: p.email || '',
          phone: p.phone || '',
          roles: [r.role],
          branchId: r.branch_id || null,
        });
      } else {
        const entry = rosterMap.get(p.id);
        if (!entry.roles.includes(r.role)) entry.roles.push(r.role);
        if (!entry.branchId && r.branch_id) entry.branchId = r.branch_id;
      }
    });

    // Ensure branch managers from club_branches are represented with BRANCH_MANAGER + branchId
    enrichedBranches.forEach(b => {
      if (!b.manager_id) return;
      const p = profileMap.get(b.manager_id);
      if (!rosterMap.has(b.manager_id)) {
        rosterMap.set(b.manager_id, {
          id: b.manager_id,
          profileId: b.manager_id,
          full_name: p?.full_name || b.manager_name || 'Branch Manager',
          fullName: p?.full_name || b.manager_name || 'Branch Manager',
          email: p?.email || b.manager_email || '',
          phone: p?.phone || '',
          roles: ['BRANCH_MANAGER'],
          branchId: b.id,
        });
      } else {
        const entry = rosterMap.get(b.manager_id);
        if (!entry.roles.includes('BRANCH_MANAGER')) entry.roles.push('BRANCH_MANAGER');
        if (!entry.branchId) entry.branchId = b.id;
      }
    });

    // Ensure primary admin is represented
    if (clubData?.primary_admin_id) {
      const pa = profileMap.get(clubData.primary_admin_id);
      if (!rosterMap.has(clubData.primary_admin_id)) {
        rosterMap.set(clubData.primary_admin_id, {
          id: clubData.primary_admin_id,
          profileId: clubData.primary_admin_id,
          full_name: pa?.full_name || clubData.primary_admin_name || 'Club Admin',
          fullName: pa?.full_name || clubData.primary_admin_name || 'Club Admin',
          email: pa?.email || clubData.primary_admin_email || '',
          phone: pa?.phone || clubData.primary_admin_phone || '',
          roles: ['CLUB_ADMIN'],
          branchId: null,
        });
      } else {
        const entry = rosterMap.get(clubData.primary_admin_id);
        if (!entry.roles.includes('CLUB_ADMIN')) entry.roles.push('CLUB_ADMIN');
      }
    }

    // Merge all club members so they can be appointed as Officials, Admins, or Branch Managers
    (membersRes.data || []).forEach((m: any) => {
      const key = m.profile_id || m.id;
      const existingByEmail = m.email
        ? Array.from(rosterMap.values()).find(r => r.email && r.email.toLowerCase() === m.email.toLowerCase())
        : null;
      const targetEntry = rosterMap.get(key) || existingByEmail;
      if (targetEntry) {
        targetEntry.memberId = m.id;
        if (!targetEntry.branchId && m.branch_id) targetEntry.branchId = m.branch_id;
        if (!targetEntry.phone && m.phone) targetEntry.phone = m.phone;
      } else {
        rosterMap.set(key, {
          id: m.profile_id || m.id,
          profileId: m.profile_id || null,
          memberId: m.id,
          full_name: m.full_name,
          fullName: m.full_name,
          email: m.email || '',
          phone: m.phone || '',
          roles: ['MEMBER'],
          branchId: m.branch_id || null,
        });
      }
    });

    return {
      success: true,
      club: clubData,
      branches: enrichedBranches,
      roster: Array.from(rosterMap.values()),
    };
  } catch (error: any) {
    return { success: false, error: error.message || 'Unable to load club roster.' };
  }
}

/**
 * Assign or Change Primary Club Admin
 */
export async function assignClubAdminAction(
  clubIdOrPayload: string | { clubId: string; targetUserId: string; adminName?: string; adminEmail?: string },
  legacyTargetUserId?: string
) {
  try {
    const clubId = typeof clubIdOrPayload === 'string' ? clubIdOrPayload : clubIdOrPayload.clubId;
    const targetUserId = typeof clubIdOrPayload === 'string' ? legacyTargetUserId! : clubIdOrPayload.targetUserId;
    const adminName = typeof clubIdOrPayload === 'object' ? clubIdOrPayload.adminName : undefined;
    const adminEmail = typeof clubIdOrPayload === 'object' ? clubIdOrPayload.adminEmail : undefined;

    if (!clubId || !targetUserId) {
      return { success: false, error: 'Club ID and Target User/Member ID are required.' };
    }

    if (clubId.startsWith('Scms-')) {
      const { store } = await import('@/lib/store');
      store.assignClubAdmin(clubId, targetUserId);
      revalidatePath('/dashboard');
      return { success: true };
    }

    const authz = await authorizeClubAction({ clubId, allowClubAdmin: true });
    if (!authz.ok) return { success: false, error: authz.error };

    const adminClient = getAdminClient();
    if (!adminClient) return { success: false, error: 'Database service unavailable.' };

    // Resolve profile ID from targetUserId, members.profile_id, or email
    let resolvedUserId = '';
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(targetUserId)) {
      const { data: profileMatch } = await adminClient.from('profiles').select('id').eq('id', targetUserId).maybeSingle();
      if (profileMatch?.id) {
        resolvedUserId = profileMatch.id;
      } else {
        const { data: memberMatch } = await adminClient.from('members').select('profile_id, email').eq('id', targetUserId).maybeSingle();
        if (memberMatch?.profile_id) resolvedUserId = memberMatch.profile_id;
      }
    }
    if (!resolvedUserId && adminEmail) {
      const { data: profileByEmail } = await adminClient
        .from('profiles')
        .select('id')
        .ilike('email', adminEmail.trim())
        .maybeSingle();
      if (profileByEmail?.id) resolvedUserId = profileByEmail.id;
    }

    if (!resolvedUserId) {
      return { success: false, error: 'Selected member does not have a registered user account yet. Please ensure they have an account/email first.' };
    }

    // 1. Grant CLUB_ADMIN role in user_roles (idempotent)
    const { data: existingRole } = await adminClient
      .from('user_roles')
      .select('id')
      .eq('user_id', resolvedUserId)
      .eq('club_id', clubId)
      .eq('role', 'CLUB_ADMIN')
      .maybeSingle();
    if (!existingRole) {
      const { error: roleError } = await adminClient
        .from('user_roles')
        .insert({
          user_id: resolvedUserId,
          club_id: clubId,
          branch_id: null,
          role: 'CLUB_ADMIN'
        });
      if (roleError) return { success: false, error: roleError.message };
    }

    // 2. Set primary_admin_id in clubs
    const { error: clubError } = await adminClient
      .from('clubs')
      .update({
        primary_admin_id: resolvedUserId,
        updated_at: new Date().toISOString()
      })
      .eq('id', clubId);

    if (clubError) throw clubError;

    // 3. Audit Log
    await adminClient.from('audit_logs').insert({
      user_id: authz.userId,
      club_id: clubId,
      action: 'CLUB_ADMIN_ASSIGNED',
      entity_type: 'CLUB',
      entity_id: clubId,
      changes: {
        assignedAdminUserId: resolvedUserId,
        assignedAdminName: adminName || null,
        assignedAdminEmail: adminEmail || null,
        timestamp: new Date().toISOString()
      }
    });

    revalidatePath('/dashboard');
    return { success: true, resolvedUserId };
  } catch (error: any) {
    return { success: false, error: error.message };
  }
}

/**
 * Appoint an Official or Staff Role (Coach, Co-Admin, Officer, Staff, Branch Manager)
 */
export async function assignClubOfficialRoleAction(params: {
  clubId: string;
  targetId: string;
  role: string;
  branchId?: string;
  memberName?: string;
  memberEmail?: string;
}) {
  try {
    const { clubId, targetId, role, branchId, memberName, memberEmail } = params;
    if (!clubId || !targetId || !role) {
      return { success: false, error: 'Club ID, target member, and role are required.' };
    }

    const clubOfficialRoles = [
      'CLUB_CO_ADMIN', 'BRANCH_MANAGER', 'COACH', 'ASSISTANT_COACH',
      'REGISTRATION_OFFICER', 'OFFICIAL', 'SECRETARY', 'TREASURER', 'STAFF',
    ];
    if (!clubOfficialRoles.includes(role)) {
      return { success: false, error: 'Choose a club official role.' };
    }
    if (role === 'BRANCH_MANAGER' && !branchId) {
      return { success: false, error: 'Choose a branch for the branch manager.' };
    }

    if (role === 'BRANCH_MANAGER' && branchId) {
      return await assignBranchManagerAction({
        clubId,
        branchId,
        targetUserId: targetId,
        managerName: memberName,
        managerEmail: memberEmail,
      });
    }

    const authz = await authorizeClubAction({ clubId, allowClubAdmin: true });
    if (!authz.ok) return { success: false, error: authz.error };

    const adminClient = getAdminClient();
    if (!adminClient) return { success: false, error: 'Database service unavailable.' };

    if (branchId) {
      const { data: branch, error } = await adminClient.from('club_branches')
        .select('id').eq('id', branchId).eq('club_id', clubId).maybeSingle();
      if (error || !branch) return { success: false, error: 'Choose a branch in the selected club.' };
    }

    let resolvedUserId = '';
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(targetId)) {
      const { data: profileMatch } = await adminClient.from('profiles').select('id').eq('id', targetId).maybeSingle();
      if (profileMatch?.id) {
        resolvedUserId = profileMatch.id;
      } else {
        const { data: memberMatch } = await adminClient.from('members').select('profile_id').eq('id', targetId).maybeSingle();
        if (memberMatch?.profile_id) resolvedUserId = memberMatch.profile_id;
      }
    }
    if (!resolvedUserId && memberEmail) {
      const { data: profileByEmail } = await adminClient
        .from('profiles')
        .select('id')
        .ilike('email', memberEmail.trim())
        .maybeSingle();
      if (profileByEmail?.id) resolvedUserId = profileByEmail.id;
    }

    if (!resolvedUserId) {
      return { success: false, error: 'This member does not have a login/profile account yet. Invite or register their account first.' };
    }

    const { data: existing } = await adminClient
      .from('user_roles')
      .select('id')
      .eq('user_id', resolvedUserId)
      .eq('club_id', clubId)
      .eq('role', role)
      .maybeSingle();

    if (existing?.id) {
      const { error: updErr } = await adminClient
        .from('user_roles')
        .update({ branch_id: branchId || null })
        .eq('id', existing.id);
      if (updErr) return { success: false, error: updErr.message };
    } else {
      const { error: insErr } = await adminClient
        .from('user_roles')
        .insert({
          user_id: resolvedUserId,
          club_id: clubId,
          branch_id: branchId || null,
          role,
        });
      if (insErr) return { success: false, error: insErr.message };
    }

    revalidatePath('/dashboard');
    return { success: true, resolvedUserId };
  } catch (error: any) {
    return { success: false, error: error.message || 'Failed to assign official role' };
  }
}

/**
 * Assign Branch Manager to a Branch from Club Members
 */
export async function assignBranchManagerAction(params: {
  clubId: string;
  branchId: string;
  targetUserId: string;
  managerName?: string;
  managerEmail?: string;
}) {
  try {
    const { assignManager } = await import('@/lib/server/branch-manager');
    const result = await assignManager(params);
    revalidatePath('/dashboard');
    return { success: true as const, ...result };
  } catch (error: any) {
    return { success: false as const, accountCreated: false, error: error.message || 'Unable to assign manager' };
  }
}

/**
 * Export Clubs to CSV string
 */
export async function exportClubsCsvAction(filters?: {
  search?: string;
  status?: string;
  state?: string;
  approvalStatus?: string;
}) {
  try {
    const authz = await authorizeClubAction();
    if (!authz.ok) return { success: false, error: authz.error };
    const listRes = await getClubsListAction({
      search: filters?.search,
      status: filters?.status,
      state: filters?.state,
      approvalStatus: filters?.approvalStatus,
      page: 1,
      limit: 1000
    });

    if (!listRes.success || !listRes.clubs) {
      return { success: false, error: 'No clubs found for export' };
    }

    const headers = [
      'Club ID',
      'Official Name',
      'Display Name (KT 3.0)',
      'Registration No',
      'State',
      'District',
      'City',
      'Status',
      'Approval Status',
      'Branches Count',
      'Members Count',
      'Email',
      'Phone',
      'Created At'
    ];

    const escapeCsv = (val: any) => {
      if (val === null || val === undefined) return '""';
      const str = String(val).replace(/"/g, '""');
      return `"${str}"`;
    };

    const rows = listRes.clubs.map((c: any) => [
      escapeCsv(c.id),
      escapeCsv(c.name),
      escapeCsv(c.display_name || c.name),
      escapeCsv(c.registration_no || 'N/A'),
      escapeCsv(c.state || 'N/A'),
      escapeCsv(c.district || 'N/A'),
      escapeCsv(c.city || 'N/A'),
      escapeCsv(c.status),
      escapeCsv(c.approval_status || 'PENDING'),
      escapeCsv(c.branchCount),
      escapeCsv(c.memberCount),
      escapeCsv(c.email || 'N/A'),
      escapeCsv(c.phone || 'N/A'),
      escapeCsv(c.created_at ? new Date(c.created_at).toISOString().split('T')[0] : 'N/A')
    ]);

    const csvContent = [headers.join(','), ...rows.map((r: string[]) => r.join(','))].join('\n');
    return { success: true, csv: csvContent };
  } catch (error: any) {
    return { success: false, error: error.message };
  }
}

/**
 * Permanently delete a club and its associated entities
 */
export async function deleteClubAction(clubId: string, operatorName: string = 'SuperAdmin') {
  try {
    const authz = await authorizeClubAction();
    if (!authz.ok) return { success: false, error: authz.error };
    const adminClient = getAdminClient();

    // 1. Delete from in-memory / localStorage store
    try {
      const { store } = await import('@/lib/store');
      store.deleteClub(clubId, operatorName);
    } catch (storeErr) {
      console.warn('Error deleting from store:', storeErr);
    }

    // 2. Delete from Supabase if connected
    if (adminClient && !clubId.startsWith('Scms-')) {
      try {
        // Child tables must be deleted in foreign-key dependency order
        await adminClient.from('scms_karatetech_participant_links').delete().eq('club_id', clubId);
        await adminClient.from('sync_history').delete().eq('club_id', clubId);
        await adminClient.from('sync_jobs').delete().eq('club_id', clubId);
        await adminClient.from('member_roles').delete().eq('club_id', clubId);
        await adminClient.from('members').delete().eq('club_id', clubId);
        await adminClient.from('approval_requests').delete().eq('club_id', clubId);
        await adminClient.from('user_roles').delete().eq('club_id', clubId);
        await adminClient.from('audit_logs').delete().eq('club_id', clubId);
        await adminClient.from('csv_history').delete().eq('club_id', clubId);
        await adminClient.from('club_branches').delete().eq('club_id', clubId);
        const { error: delError } = await adminClient.from('clubs').delete().eq('id', clubId);
        if (delError) {
          return { success: false, error: delError.message };
        }
      } catch (dbErr: any) {
        return { success: false, error: dbErr?.message || 'Database error deleting club' };
      }
    }

    revalidatePath('/dashboard/superadmin');
    revalidatePath('/dashboard');
    return { success: true };
  } catch (error: any) {
    return { success: false, error: error.message };
  }
}
