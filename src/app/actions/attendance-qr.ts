'use server';

import { clubOperationUuidPattern } from '@/lib/club-operations';
import { resolveAuthorizedScope, ScopeAuthorizationError } from '@/lib/server/athlete-data-scope';
import { attendancePhotoBucket, attendancePhotoPath, trustedProfilePhoto } from '@/lib/server/member-photos';
import { createPrivilegedClient } from '@/utils/supabase/privileged-client';
import { createClient } from '@/utils/supabase/server';

export async function getAttendanceQr(input: { clubId: string; branchId?: string }) {
  try {
    const client = await createClient();
    const { data: { user } } = await client.auth.getUser();
    if (!user) return { error: 'Please sign in again.' };
    if (user.app_metadata?.must_change_password || user.user_metadata?.temp_password) {
      return { error: 'Update your temporary password first.' };
    }

    const admin = createPrivilegedClient();
    if (!admin) throw new Error('Supabase server credentials are unavailable');
    const scope = await resolveAuthorizedScope({
      adminClient: admin, userId: user.id, ...input, additionalRoles: ['COACH', 'ASSISTANT_COACH', 'STAFF'],
    });
    const { data, error } = await admin.rpc('scms_get_or_create_attendance_qr', {
      p_club_id: scope.targetClub.id,
      p_branch_id: scope.targetBranch?.id ?? null,
    });
    if (error || typeof data !== 'string') throw error ?? new Error('Missing QR code');
    return { token: data };
  } catch (error) {
    if (error instanceof ScopeAuthorizationError) return { error: error.message };
    console.error('Unable to load the attendance QR', error);
    return { error: 'Could not load the QR code. Try again.' };
  }
}

export type AttendanceMode = 'self' | 'parent' | 'staff';
type ScanInput = { code: string; digits: string; mode: AttendanceMode };
type ScanAction = 'lookup' | 'in' | 'out' | 'photo' | 'link';
type Candidate = {
  member_id: string;
  club_id: string;
  branch_id: string | null;
  full_name: string;
  member_no: string;
  branch_name: string;
  avatar_url: string | null;
  avatar_owner: string | null;
  can_link_parent: boolean;
};

async function runScan(input: ScanInput, action: ScanAction, memberId?: string, parentEmail?: string) {
  if (!clubOperationUuidPattern.test(input.code) || !/^[0-9]{4}$/.test(input.digits) ||
    !['self', 'parent', 'staff'].includes(input.mode) || (action !== 'lookup' && !clubOperationUuidPattern.test(memberId || ''))) {
    return { error: 'Choose an attendance mode and enter four digits.' };
  }

  try {
    const client = await createClient();
    const { data: { user } } = await client.auth.getUser();
    if (!user) return { error: 'Sign in and open the attendance link again.' };
    if (user.app_metadata?.must_change_password || user.user_metadata?.temp_password) {
      return { error: 'Update your temporary password before recording attendance.' };
    }

    const admin = createPrivilegedClient();
    if (!admin) throw new Error('Supabase server credentials are unavailable');
    const { data, error } = await admin.rpc('scms_qr_attendance_workflow_by_mode', {
      p_code: input.code, p_user: user.id, p_digits: input.digits, p_mode: input.mode,
      p_action: action, p_member: memberId ?? null, p_parent_email: parentEmail ?? null,
    });
    if (error) {
      console.error('QR attendance request failed', { action, code: error.code });
      return { error: 'Attendance could not be verified. Try again.' };
    }

    const messages: Record<string, string> = {
      invalid: 'This action is unavailable for your account.',
      unknown_code: 'Ask your coach for your dojo’s permanent attendance QR code.',
      no_match: input.mode === 'parent'
        ? 'No linked child matched. Check your registered IC or phone digits, or ask staff to check the account link.'
        : 'No eligible student matched. Check the digits or ask staff for help.',
      too_many: 'Too many records matched. Ask the coach to record attendance from the roster.',
      wait: 'Too many attempts. Wait up to five minutes before trying again.',
      existing_mark: 'The coach has already marked this attendance. Ask them if it needs updating.',
      check_in_required: 'Record the student’s check-in before checking out.',
      parent_missing: 'No verified SCMS account was found for that email.',
    };
    if (messages[data?.outcome]) return { error: messages[data.outcome] };
    if (!data?.outcome) return { error: 'Attendance could not be verified. Try again.' };
    return { data, admin };
  } catch {
    return { error: 'Attendance could not be verified. Try again.' };
  }
}

export async function findAttendanceStudents(input: ScanInput) {
  const result = await runScan(input, 'lookup');
  if ('error' in result) return { error: result.error || 'Unable to find students.' };
  if (result.data.outcome !== 'matched') return { error: 'Unable to find students.' };

  const candidates = result.data.candidates as Candidate[];
  const { data: members } = await result.admin.from('members').select('id,gender')
    .in('id', candidates.map(candidate => candidate.member_id));
  const genders = new Map((members ?? []).map(member => [member.id, member.gender]));
  const students = await Promise.all(candidates.map(async candidate => {
    const path = attendancePhotoPath(candidate.club_id, candidate.member_id);
    const photo = await result.admin.storage.from(attendancePhotoBucket).createSignedUrl(path, 180);
    return {
      id: candidate.member_id, name: candidate.full_name, branch: candidate.branch_name,
      memberNumber: candidate.member_no, gender: genders.get(candidate.member_id) as string | undefined,
      photo: photo.data?.signedUrl || trustedProfilePhoto(candidate.avatar_url, candidate.avatar_owner),
      canLinkParent: candidate.can_link_parent,
    };
  }));
  return { students };
}

export async function recordAttendanceWithQr(input: ScanInput, memberId: string, direction: 'in' | 'out') {
  if (direction !== 'in' && direction !== 'out') return { error: 'Choose check-in or check-out.' };
  const result = await runScan(input, direction, memberId);
  if ('error' in result) return { error: result.error || 'Could not record attendance.' };
  const messages: Record<string, string> = {
    checked_in: 'Check-in recorded.',
    checked_out: 'Check-out recorded.',
    already_in: 'Check-in is already recorded.',
    already_out: 'Check-out is already recorded.',
  };
  const message = messages[result.data.outcome];
  if (!message) return { error: 'Could not record attendance.' };
  return {
    message,
    checkedInAt: result.data.checked_in_at as string | null,
    checkedOutAt: result.data.checked_out_at as string | null,
  };
}

export async function saveAttendancePhoto(input: ScanInput, memberId: string, formData: FormData) {
  if (input.mode !== 'staff') return { error: 'This action requires staff assistance.' };
  const photo = formData.get('photo');
  if (!(photo instanceof File) || photo.type !== 'image/jpeg' || photo.size < 4 || photo.size > 700000) {
    return { error: 'Choose a JPEG photo under 700 KB.' };
  }
  const bytes = new Uint8Array(await photo.arrayBuffer());
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff ||
    bytes[bytes.length - 2] !== 0xff || bytes[bytes.length - 1] !== 0xd9) return { error: 'Choose a valid JPEG photo.' };

  const result = await runScan(input, 'photo', memberId);
  if ('error' in result) return { error: result.error || 'Could not verify photo access.' };
  if (result.data.outcome !== 'photo_allowed') return { error: 'Could not verify photo access.' };

  const bucket = result.admin.storage.from(attendancePhotoBucket);
  const path = attendancePhotoPath(result.data.club_id, memberId);
  const uploaded = await bucket.upload(path, bytes, { upsert: true, contentType: 'image/jpeg', cacheControl: '0' });
  if (uploaded.error) return { error: 'Could not save the photo. Try again.' };
  const preview = await bucket.createSignedUrl(path, 180);
  return { photo: preview.data?.signedUrl ?? null, message: 'Student photo saved.' };
}

export async function linkAttendanceParent(input: ScanInput, memberId: string, parentEmail: string) {
  const email = typeof parentEmail === 'string' ? parentEmail.trim() : '';
  if (input.mode !== 'staff' || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { error: 'Enter the email of the parent’s verified SCMS account.' };
  }
  const result = await runScan(input, 'link', memberId, email);
  if ('error' in result) return { error: result.error || 'Could not link the parent account.' };
  return result.data.outcome === 'parent_linked'
    ? { message: 'Parent account linked.' }
    : { error: 'Could not link the parent account.' };
}
