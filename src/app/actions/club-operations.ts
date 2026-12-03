'use server';

import { createClient } from '@/utils/supabase/server';
import { getServiceAdminClient, resolveAuthorizedScope, ScopeAuthorizationError } from '@/lib/server/athlete-data-scope';
import { attendanceDateRange, attendanceStatuses, malaysiaDate, paymentMethods, whatsappNumber } from '@/lib/club-operations';
import type { AttendancePeriod, AttendanceTimestamps, Collection, PaymentMethod } from '@/lib/club-operations';
import type { AttendanceStatus } from '@/types';

type Scope = { clubId: string; branchId?: string };
type Purpose = 'attendance' | 'attendance-correction' | 'collection';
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
  if (purpose === 'attendance-correction' &&
      (user.app_metadata?.must_change_password || user.user_metadata?.temp_password)) {
    throw new ScopeAuthorizationError(403, 'FORBIDDEN', 'Update your temporary password first.');
  }
  const admin = getServiceAdminClient();
  const scope = await resolveAuthorizedScope({
    adminClient: admin,
    userId: user.id,
    clubId: input.clubId,
    branchId: input.branchId,
    additionalRoles: purpose === 'attendance' ? ['COACH', 'ASSISTANT_COACH', 'STAFF'] : purpose === 'collection' ? ['FINANCE'] : [],
  });
  const clubId = scope.targetClub.id;
  const branchId = scope.targetBranch?.id;
  return {
    admin, userId: user.id, clubId, branchId,
    clubName: scope.targetClub.displayName || scope.targetClub.name,
    canSendWarning: scope.isClubAdmin || scope.isBranchManagerOnly,
    canCorrectAttendance: scope.isClubAdmin || scope.isBranchManagerOnly,
  };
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

async function loadScopedRoster(scope: Authorized) {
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
  return { members, branchName };
}

export async function loadCoachRoster(input: Scope): Promise<Failure | { members: RosterMember[] }> {
  try {
    const scope = await authorize(input, 'attendance');
    const { members } = await loadScopedRoster(scope);
    return { members };
  } catch (error) {
    return issue(error, 'Unable to load the roster. Please try again.');
  }
}

export async function loadDailyAttendance(input: Scope, date: string): Promise<Failure | {
  clubName: string;
  branchName: string;
  members: RosterMember[];
  marks: Record<string, AttendanceStatus>;
  timestamps: Record<string, AttendanceTimestamps>;
}> {
  if (!validDate(date)) return { error: 'Select a valid attendance date.' };
  try {
    const scope = await authorize(input, 'attendance');
    const { members, branchName } = await loadScopedRoster(scope);
    const memberBranches = new Map(members.map(member => [member.id, member.branch_id]));
    const marks: Record<string, AttendanceStatus> = {};
    const timestamps: Record<string, AttendanceTimestamps> = {};
    const size = 500;
    for (let offset = 0;; offset += size) {
      let query = scope.admin.from('scms_daily_attendance')
        .select('member_id, branch_id, status, checked_in_at, checked_out_at')
        .eq('club_id', scope.clubId).eq('attendance_date', date);
      if (scope.branchId) query = query.eq('branch_id', scope.branchId);
      const { data, error } = await query.order('member_id').order('branch_id').range(offset, offset + size - 1);
      if (error) throw error;
      for (const row of data) {
        if (memberBranches.get(row.member_id) !== row.branch_id) continue;
        marks[row.member_id] = row.status;
        timestamps[row.member_id] = { checkedInAt: row.checked_in_at, checkedOutAt: row.checked_out_at };
      }
      if (data.length < size) return { clubName: scope.clubName, branchName, members, marks, timestamps };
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

type PaymentTotal = { amountSen: number; count: number };
type StudentPaymentSummary = PaymentTotal & {
  id: string;
  name: string;
  months: Record<string, PaymentTotal>;
};

export async function loadFeePaymentReport(
  input: Scope, period: 'Monthly' | 'Yearly', selectedDate: string,
): Promise<Failure | { students: StudentPaymentSummary[] }> {
  if (period !== 'Monthly' && period !== 'Yearly') return { error: 'Select Monthly or Yearly.' };
  const dates = attendanceDateRange(period, selectedDate);
  if (!dates) return { error: 'Select a valid month or year.' };

  try {
    const scope = await authorize(input, 'collection');
    const endExclusive = new Date(`${dates.end}T00:00:00Z`);
    endExclusive.setUTCDate(endExclusive.getUTCDate() + 1);
    const start = `${dates.start}T00:00:00+08:00`;
    const end = `${endExclusive.toISOString().slice(0, 10)}T00:00:00+08:00`;
    const monthFormat = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kuala_Lumpur', month: '2-digit',
    });
    const students = new Map<string, StudentPaymentSummary>();
    const batchSize = 500;
    let lastDocument = 0;

    for (;;) {
      let query = scope.admin.from('scms_fee_collections')
        .select('document_no,member_id,member_name,amount_sen,collected_at')
        .eq('club_id', scope.clubId).gte('collected_at', start).lt('collected_at', end)
        .gt('document_no', lastDocument);
      if (scope.branchId) query = query.eq('branch_id', scope.branchId);
      const { data, error } = await query.order('document_no').limit(batchSize);
      if (error) throw error;

      for (const payment of data) {
        let student = students.get(payment.member_id);
        if (!student) {
          student = { id: payment.member_id, name: payment.member_name, amountSen: 0, count: 0, months: {} };
          students.set(student.id, student);
        }
        student.name = payment.member_name;
        const month = monthFormat.format(new Date(payment.collected_at));
        const total = student.months[month] ??= { amountSen: 0, count: 0 };
        student.amountSen += payment.amount_sen;
        student.count += 1;
        total.amountSen += payment.amount_sen;
        total.count += 1;
      }

      if (data.length < batchSize) break;
      lastDocument = data[data.length - 1].document_no;
    }

    return { students: [...students.values()].sort((left, right) => left.name.localeCompare(right.name)) };
  } catch (error) {
    return issue(error, 'Unable to load the payment report. Please try again.');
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

type AbsenceWarning = {
  id: string;
  full_name: string;
  member_no: string;
  guardian_phone: string | null;
  phone: string | null;
  absence_days: number;
};

type ReportRow = {
  member_id: string;
  branch_id: string | null;
  attendance_date: string;
  status: AttendanceStatus;
  checked_in_at: string | null;
  checked_out_at: string | null;
  updated_at: string;
  name: string;
  number: string;
  branchName: string;
};

type AttendanceReport = {
  start: string;
  end: string;
  totals: { present: number; late: number; absent: number; excused: number };
  canSendWarning: boolean;
  canCorrectAttendance: boolean;
  warnings: Array<{ id: string; name: string; number: string; days: number; whatsappUrl: string | null }>;
  rows: ReportRow[];
  hasMore: boolean;
};

export async function loadAttendanceReport(
  input: Scope, period: AttendancePeriod, selectedDate: string, threshold: number, page: number,
): Promise<Failure | AttendanceReport> {
  const dates = attendanceDateRange(period, selectedDate);
  if (!dates || !Number.isInteger(threshold) || threshold < 2 || threshold > 365 ||
    !Number.isInteger(page) || page < 0 || page > 20000) return { error: 'Select a valid report period and absence threshold.' };

  try {
    const scope = await authorize(input, 'attendance');
    const size = 50;
    let query = scope.admin.from('scms_daily_attendance')
      .select('member_id,branch_id,attendance_date,status,checked_in_at,checked_out_at,updated_at')
      .eq('club_id', scope.clubId).gte('attendance_date', dates.start).lte('attendance_date', dates.end);
    if (scope.branchId) query = query.eq('branch_id', scope.branchId);

    const [summary, records, branches] = await Promise.all([
      scope.admin.rpc('scms_attendance_report_summary', {
        p_club_id: scope.clubId, p_branch_id: scope.branchId ?? null,
        p_start: dates.start, p_end: dates.end, p_threshold: threshold,
      }),
      query.order('attendance_date', { ascending: false }).order('member_id').order('branch_id')
        .range(page * size, (page + 1) * size),
      scope.admin.from('club_branches').select('id,name').eq('club_id', scope.clubId),
    ]);
    if (summary.error) throw summary.error;
    if (records.error) throw records.error;
    if (branches.error) throw branches.error;

    const marks = records.data.slice(0, size);
    const memberIds = [...new Set(marks.map(mark => mark.member_id))];
    const names = new Map<string, { full_name: string; member_no: string }>();
    if (memberIds.length) {
      const { data, error } = await scope.admin.from('members').select('id,full_name,member_no')
        .eq('club_id', scope.clubId).in('id', memberIds);
      if (error) throw error;
      for (const member of data) names.set(member.id, member);
    }
    const branchNames = new Map(branches.data.map(branch => [branch.id, branch.name]));
    const warnings = (summary.data.warnings as AbsenceWarning[]).map(member => {
      const number = scope.canSendWarning
        ? whatsappNumber(member.guardian_phone || '') || whatsappNumber(member.phone || '')
        : '';
      const message = `Hello, this is an attendance reminder from ${scope.clubName}. Our records show ${member.full_name} was marked absent on ${member.absence_days} days from ${dates.start} to ${dates.end}. Please contact your coach to discuss attendance or correct any record. Thank you.`;
      return {
        id: member.id, name: member.full_name, number: member.member_no, days: member.absence_days,
        whatsappUrl: number ? `https://wa.me/${number}?text=${encodeURIComponent(message)}` : null,
      };
    });

    return {
      ...dates, totals: summary.data.totals, warnings, canSendWarning: scope.canSendWarning,
      canCorrectAttendance: scope.canCorrectAttendance,
      rows: marks.map(mark => {
        const member = names.get(mark.member_id);
        return {
          ...mark, name: member?.full_name || 'Former member', number: member?.member_no || '',
          branchName: branchNames.get(mark.branch_id) || 'Club roster',
        };
      }),
      hasMore: records.data.length > size,
    };
  } catch (error) {
    return issue(error, 'Unable to load the attendance report. Try again.');
  }
}

type CorrectionRecord = Pick<ReportRow, 'member_id' | 'branch_id' | 'attendance_date' | 'updated_at'>;

function correctionTime(date: string, time: string) {
  if (time === '') return null;
  if (!/^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(time)) return undefined;
  const value = new Date(`${date}T${time.length === 5 ? `${time}:00` : time}+08:00`);
  return value.getTime() <= Date.now() ? value.toISOString() : undefined;
}

export async function correctAttendanceTimestamps(
  clubId: string, record: CorrectionRecord, changes: { checkIn?: string; checkOut?: string },
): Promise<{ saved: true } | Failure> {
  if (!validDate(record.attendance_date) || !uuidPattern.test(record.member_id) ||
      (record.branch_id !== null && !uuidPattern.test(record.branch_id)) ||
      !Number.isFinite(Date.parse(record.updated_at)) ||
      (changes.checkIn !== undefined && typeof changes.checkIn !== 'string') ||
      (changes.checkOut !== undefined && typeof changes.checkOut !== 'string')) {
    return { error: 'Select a valid attendance record and times.' };
  }

  try {
    const scope = await authorize({ clubId, branchId: record.branch_id ?? undefined }, 'attendance-correction');
    if (!scope.canCorrectAttendance || (scope.branchId ?? null) !== record.branch_id) {
      return { error: 'Only an admin or a manager for this dojo can correct this record.' };
    }

    const { data: mark, error } = await scope.admin.from('scms_daily_attendance')
      .select('status,checked_in_at,checked_out_at')
      .eq('club_id', scope.clubId).eq('member_id', record.member_id)
      .eq('attendance_date', record.attendance_date).eq('updated_at', record.updated_at)
      .filter('branch_id', record.branch_id === null ? 'is' : 'eq', record.branch_id ?? 'null')
      .maybeSingle();
    if (error) throw error;
    const stale = { error: 'This record changed. Reload the report before correcting it.' };
    if (!mark) return stale;

    const checkIn = changes.checkIn === undefined ? mark.checked_in_at as string | null
      : correctionTime(record.attendance_date, changes.checkIn);
    const checkOut = changes.checkOut === undefined ? mark.checked_out_at as string | null
      : correctionTime(record.attendance_date, changes.checkOut);
    if (checkIn === undefined || checkOut === undefined ||
        (checkOut && (!checkIn || Date.parse(checkOut) < Date.parse(checkIn)))) {
      return { error: 'Enter times in Malaysia time. Check-out requires a check-in and must be at or after it. Future times are unavailable.' };
    }

    if (checkIn === mark.checked_in_at && checkOut === mark.checked_out_at) return { saved: true };
    const { data, error: updateError } = await scope.admin.from('scms_daily_attendance').update({
      ...(checkIn !== mark.checked_in_at && { checked_in_at: checkIn, checked_in_by: checkIn ? scope.userId : null }),
      ...(checkOut !== mark.checked_out_at && { checked_out_at: checkOut, checked_out_by: checkOut ? scope.userId : null }),
      status: checkIn ? (mark.status === 'Late' ? 'Late' : 'Present') : 'Absent',
      updated_at: new Date(Math.max(Date.now(), Date.parse(record.updated_at) + 1)).toISOString(),
      recorded_by: scope.userId,
    }).eq('club_id', scope.clubId).eq('member_id', record.member_id)
      .eq('attendance_date', record.attendance_date).eq('updated_at', record.updated_at)
      .filter('branch_id', record.branch_id === null ? 'is' : 'eq', record.branch_id ?? 'null')
      .select('member_id').maybeSingle();
    if (updateError) throw updateError;
    return data ? { saved: true } : stale;
  } catch (error) {
    return issue(error, 'Unable to correct attendance. Try again.');
  }
}
