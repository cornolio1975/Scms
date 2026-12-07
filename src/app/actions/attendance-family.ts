'use server';

import { createHash, randomBytes } from 'node:crypto';
import { clubOperationUuidPattern as uuid } from '@/lib/club-operations';
import { createPrivilegedClient } from '@/utils/supabase/privileged-client';
import { createClient } from '@/utils/supabase/server';

function hash(code: string) {
  return createHash('sha256').update(code).digest('hex');
}

export async function saveAttendanceFamily(form: FormData) {
  const read = (key: string) => String(form.get(key) ?? '').trim();
  const name = read('name');
  const email = read('email').toLowerCase();
  const phone = read('phone').replace(/[\s+().-]/g, '');
  const icLast4 = read('icLast4');
  const clubId = read('clubId');
  const branchId = read('branchId');
  const children = [...new Set(form.getAll('child').map(String))];
  if (!name || name.length > 120 || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
    || !/^[0-9]{7,15}$/.test(phone) || !/^[0-9]{4}$/.test(icLast4)
    || !uuid.test(clubId) || !uuid.test(branchId) || !children.length || children.length > 30
    || children.some(id => !uuid.test(id))) {
    return { error: 'Enter the parent details and select at least one child from the same dojo.' };
  }

  const session = await createClient();
  const { data: { user } } = await session.auth.getUser();
  if (!user || user.app_metadata?.must_change_password || user.user_metadata?.temp_password) {
    return { error: 'Sign in with an active administrator account.' };
  }
  const admin = createPrivilegedClient();
  if (!admin) return { error: 'Parent registration is temporarily unavailable.' };
  const code = randomBytes(16).toString('base64url');
  const registration = {
    p_actor: user.id, p_club: clubId, p_branch: branchId, p_name: name, p_email: email,
    p_phone: phone, p_ic_last4: icLast4, p_hash: hash(code), p_children: children,
    p_replace_code: form.get('replaceCode') === 'on',
  };
  const { data, error } = form.get('replaceChildren') === 'on'
    ? await admin.rpc('scms_save_attendance_family_access', { ...registration, p_replace_children: true })
    : await admin.rpc('scms_save_attendance_family', registration);
  if (error) {
    return { error: error.code === '42501' || error.code === '22023' ? error.message : 'Could not save the parent record.' };
  }
  return { success: true, code: data === true ? code : undefined };
}

export async function submitFamilyAttendanceQr(
  input: { qr: string; familyCode: string; digits: string },
  action: 'lookup' | 'in' | 'out',
  childId?: string,
) {
  const invalidCredentials = 'Could not verify family access. Check your code and digits, or try again in five minutes.';
  if (!input || typeof input.qr !== 'string' || typeof input.familyCode !== 'string' || typeof input.digits !== 'string') {
    return { error: invalidCredentials };
  }
  const familyCode = input.familyCode.trim();
  if (!uuid.test(input.qr) || !/^[A-Za-z0-9_-]{22}$/.test(familyCode) || !/^[0-9]{4}$/.test(input.digits)
    || !['lookup', 'in', 'out'].includes(action) || (action !== 'lookup' && (typeof childId !== 'string' || !uuid.test(childId)))) {
    return { error: invalidCredentials };
  }
  const admin = createPrivilegedClient();
  if (!admin) return { error: 'Attendance is temporarily unavailable.' };
  const { data, error } = await admin.rpc('scms_family_qr_attendance', {
    p_qr: input.qr, p_hash: hash(familyCode), p_digits: input.digits, p_action: action, p_member: childId ?? null,
  });
  if (error) return { error: 'Could not confirm attendance. Please try again.' };
  if (data?.outcome === 'matched') return { children: data.children as { id: string; name: string }[] };

  const messages: Record<string, string> = {
    checked_in: 'Check-in recorded.', checked_out: 'Check-out recorded.',
    already_in: 'Check-in is already recorded.', already_out: 'Check-out is already recorded.',
  };
  const message = messages[data?.outcome];
  if (message) return { message, checkedInAt: data.checked_in_at as string | null, checkedOutAt: data.checked_out_at as string | null };
  if (data?.outcome === 'check_in_required') return { error: 'Check in before checking out.' };
  if (data?.outcome === 'existing_mark') return { error: 'Ask your coach to review the existing attendance mark.' };
  return { error: invalidCredentials };
}
