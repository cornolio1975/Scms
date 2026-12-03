'use server';

import { createHash, randomUUID } from 'node:crypto';
import { clubOperationUuidPattern, malaysiaDate } from '@/lib/club-operations';
import { getServiceAdminClient, resolveAuthorizedScope, ScopeAuthorizationError } from '@/lib/server/athlete-data-scope';
import { createClient } from '@/utils/supabase/server';

const hash = (token: string) => createHash('sha256').update(token).digest('hex');

export async function createAttendanceQr(input: { clubId: string; branchId?: string }, date: string) {
  if (date !== malaysiaDate()) return { error: 'QR check-in is available for today’s attendance.' };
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
    const token = randomUUID();
    const { data, error } = await admin.from('scms_attendance_qr_sessions').insert({
      token_hash: hash(token),
      club_id: scope.targetClub.id,
      branch_id: scope.targetBranch?.id ?? null,
      created_by: user.id,
      attendance_date: date,
    }).select('expires_at').single();
    if (error) throw error;
    return { token, expiresAt: data.expires_at as string };
  } catch (error) {
    if (error instanceof ScopeAuthorizationError) return { error: error.message };
    console.error('Unable to generate attendance QR', error);
    return { error: 'Could not generate the QR code. Try again.' };
  }
}

export async function checkInWithQr(token: string) {
  if (typeof token !== 'string' || !clubOperationUuidPattern.test(token)) {
    return { error: 'This attendance link is invalid.' };
  }

  try {
    const client = await createClient();
    const { data: { user } } = await client.auth.getUser();
    if (!user) return { error: 'Please sign in and open the attendance link again.' };
    if (user.app_metadata?.must_change_password || user.user_metadata?.temp_password) {
      return { error: 'Update your temporary password before checking in.' };
    }
    const { data, error } = await getServiceAdminClient().rpc('scms_check_in_with_qr', {
      p_token_hash: hash(token), p_user_id: user.id,
    });
    if (error) throw error;

    switch (data) {
      case 'recorded': return { message: 'Attendance recorded. You are marked present.' };
      case 'already_checked_in': return { message: 'Your attendance is already recorded.' };
      case 'expired': return { error: 'This QR code has expired. Ask your coach for a new code.' };
      case 'ineligible': return { error: 'Your account needs one active member record in this roster. Ask your coach to check your membership.' };
      case 'existing_mark': return { error: 'Your coach has already set your attendance. Ask them if it needs updating.' };
      default: return { error: 'Could not confirm attendance. Try again.' };
    }
  } catch (error) {
    console.error('Unable to record QR attendance', error);
    return { error: 'Could not confirm attendance. Try again.' };
  }
}
