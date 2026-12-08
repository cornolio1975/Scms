'use server';

import { createClient } from '@/utils/supabase/server';
import { createPrivilegedClient } from '@/utils/supabase/privileged-client';
import { resolveAuthorizedScope, ScopeAuthorizationError } from '@/lib/server/athlete-data-scope';
import { attendanceStatuses, malaysiaDate, paymentMethods } from '@/lib/club-operations';
import type { Collection, PaymentMethod } from '@/lib/club-operations';
import type { AttendanceStatus } from '@/types';

type Scope = { clubId?: string; branchId?: string };
type Purpose = 'attendance' | 'collection';
type Failure = { error: string };
type RosterMember = {
  id: string;
  branch_id: string | null;
  branch_name?: string | null;
  full_name: string;
  member_no: string;
  sport_data?: Record<string, any> | null;
};
type PaymentMember = RosterMember & { phone: string | null; guardian_phone: string | null };

const uuidPattern = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
const documentColumns = 'id, document_no, member_id, member_name, description, amount_sen, method, reference, collected_at';

async function authorize(input: Scope, purpose: Purpose) {
  const client = await createClient();
  const { data: { user } } = await client.auth.getUser();
  if (!user) throw new ScopeAuthorizationError(401, 'UNAUTHENTICATED', 'Please sign in again.');
  const admin = createPrivilegedClient();
  if (!admin) throw new Error('Supabase server credentials are unavailable');
  let { clubId: requestedClub, branchId: requestedBranch } = input;
  const attendanceRoles = ['COACH', 'ASSISTANT_COACH', 'STAFF'];
  if (purpose === 'attendance' && (!requestedClub || !requestedBranch)) {
    const { data: assignments, error } = await client.from('user_roles')
      .select('role, club_id, branch_id').eq('user_id', user.id).order('granted_at');
    if (error) throw error;
    const eligible = assignments.filter(r => r.club_id &&
      (!requestedClub || r.club_id === requestedClub) &&
      (!requestedBranch || r.branch_id === requestedBranch) &&
      ['CLUB_ADMIN', 'CLUB_CO_ADMIN', 'BRANCH_MANAGER', 'BRANCH_CO_ADMIN', ...attendanceRoles].includes(r.role));
    const hasClubAccess = assignments.some(r => ['SUPERADMIN', 'SYSTEM_ADMIN'].includes(r.role))
      || eligible.some(r => !r.branch_id && ['CLUB_ADMIN', 'CLUB_CO_ADMIN', ...attendanceRoles].includes(r.role));
    if (!requestedClub || !hasClubAccess) {
      const assigned = eligible.find(r => r.branch_id) || eligible[0];
      requestedClub ||= assigned?.club_id || undefined;
      requestedBranch ||= assigned?.branch_id || undefined;
    }
    if (!requestedClub) {
      throw new ScopeAuthorizationError(400, 'CLUB_REQUIRED', 'Select an assigned club to view attendance.');
    }
  }
  const scope = await resolveAuthorizedScope({
    adminClient: admin,
    userId: user.id,
    clubId: requestedClub,
    branchId: requestedBranch,
    additionalRoles: purpose === 'attendance' ? attendanceRoles : ['FINANCE'],
  });
  const clubId = scope.targetClub.id;
  const branchId = scope.targetBranch?.id;
  return { admin, userId: user.id, clubId, branchId, clubName: scope.targetClub.displayName || scope.targetClub.name };
}

type Authorized = Awaited<ReturnType<typeof authorize>>;

function memberQuery(scope: Authorized, purpose: Purpose) {
  let query = scope.admin.from('members')
    .select(purpose === 'collection'
      ? 'id, branch_id, full_name, member_no, phone, guardian_phone'
      : 'id, branch_id, full_name, member_no, sport_data')
    .eq('club_id', scope.clubId);
  if (scope.branchId) query = query.eq('branch_id', scope.branchId);
  if (purpose === 'attendance') query = query.in('status', ['Active', 'ACTIVE', 'active']);
  return query;
}

async function listMembers(scope: Authorized, purpose: Purpose) {
  const members: PaymentMember[] = [];
  const size = 500;
  for (let offset = 0;; offset += size) {
    const { data, error } = await memberQuery(scope, purpose)
      .order('full_name').order('id').range(offset, offset + size - 1);
    if (error) throw error;
    members.push(...data as unknown as PaymentMember[]);
    if (data.length < size) return members;
  }
}

function issue(error: unknown, fallback: string) {
  if (error instanceof ScopeAuthorizationError) return { error: error.message };
  console.error(fallback, error);
  return { error: fallback };
}

function validDate(date: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > malaysiaDate()) return false;
  const value = new Date(date);
  return !Number.isNaN(value.getTime()) && value.toISOString().slice(0, 10) === date;
}

export async function loadDailyAttendance(input: Scope, date: string): Promise<Failure | {
  clubId: string;
  branchId?: string;
  clubName: string;
  branchName: string;
  members: RosterMember[];
  marks: Record<string, AttendanceStatus>;
}> {
  if (!validDate(date)) return { error: 'Select a valid attendance date.' };
  try {
    const scope = await authorize(input, 'attendance');
    const [members, branchesRes] = await Promise.all([
      listMembers(scope, 'attendance') as Promise<RosterMember[]>,
      scope.admin.from('club_branches').select('id, name').eq('club_id', scope.clubId),
    ]);
    if (branchesRes.error) throw branchesRes.error;
    const branchNameMap = new Map((branchesRes.data || []).map((b: any) => [b.id, b.name]));
    members.forEach(m => {
      m.branch_name = m.branch_id ? (branchNameMap.get(m.branch_id) || null) : null;
    });
    const branchName = scope.branchId ? (branchNameMap.get(scope.branchId) || 'Assigned Dojo') : 'All Club Dojos';
    const memberBranches = new Map(members.map(member => [member.id, member.branch_id]));
    const marks: Record<string, AttendanceStatus> = {};
    const size = 500;
    for (let offset = 0;; offset += size) {
      let query = scope.admin.from('scms_daily_attendance')
        .select('member_id, branch_id, status').eq('club_id', scope.clubId).eq('attendance_date', date);
      if (scope.branchId) query = query.eq('branch_id', scope.branchId);
      const { data, error } = await query.order('member_id').order('branch_id').range(offset, offset + size - 1);
      if (error) throw error;
      for (const row of data) {
        if (memberBranches.get(row.member_id) === row.branch_id) marks[row.member_id] = row.status;
      }
      if (data.length < size) return { clubId: scope.clubId, branchId: scope.branchId, clubName: scope.clubName, branchName, members, marks };
    }
  } catch (error) {
    return issue(error, 'Unable to load attendance. Please try again.');
  }
}

export async function saveDailyAttendance(input: Scope, date: string, marks: Record<string, AttendanceStatus>) {
  const entries = Object.entries(marks);
  if (!validDate(date) || !entries.length || entries.some(([id, status]) =>
    !uuidPattern.test(id) || !attendanceStatuses.includes(status))) {
    return { error: 'Select a valid date and mark at least one member.' };
  }
  try {
    const scope = await authorize(input, 'attendance');
    const members = new Map((await listMembers(scope, 'attendance')).map(member => [member.id, member]));
    if (entries.some(([id]) => !members.has(id))) {
      return { error: 'The roster has changed. Reload the date and try again.' };
    }
    const updatedAt = new Date().toISOString();
    const { error } = await scope.admin.from('scms_daily_attendance').upsert(
      entries.map(([memberId, status]) => ({
        club_id: scope.clubId, branch_id: members.get(memberId)!.branch_id,
        member_id: memberId, attendance_date: date, status,
        recorded_by: scope.userId, updated_at: updatedAt,
      })),
      { onConflict: 'club_id,branch_id,attendance_date,member_id' },
    );
    if (error) throw error;
    return { saved: entries.length };
  } catch (error) {
    return issue(error, 'Attendance could not be saved. Your selections are still on screen.');
  }
}

async function collectionHistory(scope: Authorized, page: number) {
  const size = 25;
  let query = scope.admin.from('scms_fee_collections').select(documentColumns).eq('club_id', scope.clubId);
  if (scope.branchId) query = query.eq('branch_id', scope.branchId);
  const { data, error } = await query.order('collected_at', { ascending: false })
    .order('document_no', { ascending: false }).range(page * size, (page + 1) * size);
  if (error) throw error;
  return { collections: data.slice(0, size) as Collection[], hasMore: data.length > size };
}

export async function loadFeeCollections(input: Scope, page = 0) {
  if (!Number.isSafeInteger(page) || page < 0 || page > 10000) return { error: 'Invalid page.' };
  try {
    const scope = await authorize(input, 'collection');
    const history = await collectionHistory(scope, page);
    if (page > 0) return history;
    return { ...history, members: await listMembers(scope, 'collection'), clubName: scope.clubName };
  } catch (error) {
    return issue(error, 'Unable to load payment collections. Please try again.');
  }
}

export async function saveFeeCollection(input: Scope, payment: {
  id: string; memberId: string; description: string; amountSen: number; method: PaymentMethod; reference: string;
}) {
  const description = payment.description.trim();
  const reference = payment.reference.trim() || null;
  if (!uuidPattern.test(payment.id) || !uuidPattern.test(payment.memberId) ||
      !description || description.length > 160 || (reference && reference.length > 100) ||
      !Number.isSafeInteger(payment.amountSen) || payment.amountSen < 1 || payment.amountSen > 99999999 ||
      !paymentMethods.includes(payment.method)) {
    return { error: 'Check the member, description, amount and payment method.' };
  }
  try {
    const scope = await authorize(input, 'collection');
    const findSaved = async () => {
      let query = scope.admin.from('scms_fee_collections')
        .select(`club_id, branch_id, collected_by, ${documentColumns}`).eq('id', payment.id).eq('club_id', scope.clubId);
      if (scope.branchId) query = query.eq('branch_id', scope.branchId);
      const { data, error } = await query.maybeSingle();
      if (error) throw error;
      return data;
    };
    let saved = await findSaved();
    if (!saved) {
      const { data: member, error: memberError } = await memberQuery(scope, 'collection').eq('id', payment.memberId).maybeSingle();
      if (memberError) throw memberError;
      const selected = member as unknown as PaymentMember | null;
      if (!selected) return { error: 'Select a member from this club or branch.' };

      const { error } = await scope.admin.from('scms_fee_collections').insert({
        id: payment.id, club_id: scope.clubId, branch_id: selected.branch_id,
        member_id: selected.id, member_name: selected.full_name, description,
        amount_sen: payment.amountSen, method: payment.method, reference, collected_by: scope.userId,
      });
      if (error && error.code !== '23505') throw error;
      saved = await findSaved();
    }
    if (!saved || saved.collected_by !== scope.userId || saved.member_id !== payment.memberId ||
        saved.description !== description || saved.amount_sen !== payment.amountSen ||
        saved.method !== payment.method || saved.reference !== reference) {
      return { error: 'This payment reference was already used for a different submission. Review payment history before recording again.' };
    }
    const { club_id, branch_id, collected_by, ...collection } = saved;
    return { collection: collection as Collection };
  } catch (error) {
    return issue(error, 'Could not confirm the payment. Retry this form to check the same submission.');
  }
}

export async function loadAttendanceReport(input: Scope, start: string, end: string) {
  if (!validDate(start) || !validDate(end) || start > end ||
      Date.parse(end) - Date.parse(start) > 365 * 86_400_000) {
    return { error: 'Choose a valid report period of up to one year.' };
  }

  try {
    const scope = await authorize(input, 'attendance');
    const { data, error } = await scope.admin.rpc('scms_attendance_report_summary', {
      p_club_id: scope.clubId,
      p_branch_id: scope.branchId ?? null,
      p_start: start,
      p_end: end,
      p_threshold: 3,
    });
    if (error) throw error;
    return {
      report: data as {
        totals: Record<Lowercase<AttendanceStatus>, number>;
        warnings: { id: string; full_name: string; absence_days: number }[];
      },
    };
  } catch (error) {
    return issue(error, 'Unable to load attendance reports. Try again.');
  }
}
