'use server';

import { createHash } from 'node:crypto';
import { clubOperationUuidPattern } from '@/lib/club-operations';
import type { AttendanceTimestamps } from '@/lib/club-operations';
import { getServiceAdminClient, resolveAuthorizedScope, ScopeAuthorizationError } from '@/lib/server/athlete-data-scope';
import { createClient } from '@/utils/supabase/server';

export async function getAttendanceQr(input: { clubId: string; branchId?: string }) {
  try {
    const client = await createClient();
    const { data: { user } } = await client.auth.getUser();
    if (!user) return { error: 'Please sign in again.' };
    if (user.app_metadata?.must_change_password || user.user_metadata?.temp_password) {
      return { error: 'Update your temporary password first.' };
    }

    const admin = getServiceAdminClient();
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

export async function recordAttendanceWithQr(token: string, direction: 'in' | 'out'): Promise<
  { error: string } | ({ message: string } & Partial<AttendanceTimestamps>)
> {
  if (typeof token !== 'string' || !clubOperationUuidPattern.test(token) || !['in', 'out'].includes(direction)) {
    return { error: 'This attendance link is invalid.' };
  }

  try {
    const client = await createClient();
    const { data: { user } } = await client.auth.getUser();
    if (!user) return { error: 'Please sign in and open the attendance link again.' };
    if (user.app_metadata?.must_change_password || user.user_metadata?.temp_password) {
      return { error: 'Update your temporary password before recording attendance.' };
    }

    const admin = getServiceAdminClient();
    const { data, error } = await admin.rpc('scms_record_attendance_qr', {
      p_code: token, p_user_id: user.id, p_direction: direction,
    });
    if (error) throw error;

    const timestamps = {
      checkedInAt: data?.checked_in_at as string | null,
      checkedOutAt: data?.checked_out_at as string | null,
    };
    switch (data?.outcome) {
      case 'checked_in': return { ...timestamps, message: 'Check-in recorded.' };
      case 'checked_out': return { ...timestamps, message: 'Check-out recorded.' };
      case 'already_in': return { ...timestamps, message: 'Your check-in is already recorded.' };
      case 'already_out': return { ...timestamps, message: 'Your check-out is already recorded.' };
      case 'unknown_code': {
        // An old printed session can finish its original short-lived check-in window.
        if (direction === 'in') {
          const legacy = await admin.rpc('scms_check_in_with_qr', {
            p_token_hash: createHash('sha256').update(token).digest('hex'), p_user_id: user.id,
          });
          if (legacy.error) throw legacy.error;
          if (legacy.data === 'recorded' || legacy.data === 'already_checked_in') {
            return { message: 'Attendance is marked present. Use your dojo’s permanent QR to record check-in and check-out times.' };
          }
        }
        return { error: 'Ask your coach for your dojo’s permanent attendance QR code.' };
      }
      case 'ineligible': return { error: 'Your account needs one active member record in this roster. Ask your coach to check your membership.' };
      case 'existing_mark': return { error: 'Your coach has already set your attendance. Ask them if it needs updating.' };
      case 'check_in_required': return { error: 'Record your check-in before checking out.' };
      default: return { error: 'Could not confirm attendance. Try again.' };
    }
  } catch (error) {
    console.error('Unable to record QR attendance', error);
    return { error: 'Could not confirm attendance. Try again.' };
  }
}
