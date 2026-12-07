import type { Metadata } from 'next';
import { clubOperationUuidPattern } from '@/lib/club-operations';
import { createPrivilegedClient } from '@/utils/supabase/privileged-client';
import { createClient } from '@/utils/supabase/server';
import CheckInForm from './CheckInForm';
import AttendanceSignIn from './AttendanceSignIn';
import FamilyAttendance from './FamilyAttendance';

export const metadata: Metadata = {
  title: 'Attendance | SCMS',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

export default async function CheckInPage({ searchParams }: { searchParams: Promise<{ code?: string | string[] }> }) {
  const { code } = await searchParams;
  const valid = typeof code === 'string' && clubOperationUuidPattern.test(code);
  const client = valid ? await createClient() : null;
  const auth = client ? await client.auth.getUser() : null;
  const user = auth?.data.user;
  let canAssist = false;
  if (valid && user) {
    try {
      const admin = createPrivilegedClient();
      const result = await admin?.rpc('scms_qr_can_assist', { p_code: code, p_user: user.id });
      canAssist = result?.data === true;
    } catch {
      // Personal attendance is still available if staff access cannot be loaded.
    }
  }

  return (
    <main className="mx-auto max-w-md px-5 py-14">
      <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-6 text-slate-900 shadow-sm">
        <h1 className="text-2xl font-bold">Attendance check-in and check-out</h1>
        {!valid ? <p>This attendance link is invalid. Ask your coach for the current QR code.</p> : (
          <>
            <FamilyAttendance code={code} initiallyOpen={!user} />
            {user && (user.app_metadata?.must_change_password || user.user_metadata?.temp_password) ?
              <p>Update your temporary password in SCMS before recording student or staff attendance.</p> :
              user ? <CheckInForm code={code} canAssist={canAssist} /> : (
                <details>
                  <summary className="cursor-pointer font-semibold text-sky-800">Student or staff sign-in</summary>
                  <div className="mt-3"><AttendanceSignIn /></div>
                </details>
              )}
          </>
        )}
      </section>
    </main>
  );
}
