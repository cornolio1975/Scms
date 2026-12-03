import type { Metadata } from 'next';
import Link from 'next/link';
import { clubOperationUuidPattern } from '@/lib/club-operations';
import { getServiceAdminClient } from '@/lib/server/athlete-data-scope';
import { createClient } from '@/utils/supabase/server';
import CheckInForm from './CheckInForm';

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
      const { data } = await getServiceAdminClient().rpc('scms_qr_can_assist', { p_code: code, p_user: user.id });
      canAssist = data === true;
    } catch {
      // Personal attendance is still available if staff access cannot be loaded.
    }
  }

  return (
    <main className="mx-auto max-w-md px-5 py-14">
      <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-6 text-slate-900 shadow-sm">
        <h1 className="text-2xl font-bold">Attendance check-in and check-out</h1>
        {!valid ? <p>This attendance link is invalid. Ask your coach for the current QR code.</p> :
          user ? <CheckInForm code={code} canAssist={canAssist} /> :
          <>
            <p>Students, parents and staff sign in with their SCMS account.</p>
            <Link className="inline-flex rounded-lg bg-sky-700 px-4 py-2 font-semibold text-white"
              href={{ pathname: '/login', query: { attendance: code } }}>Sign in to record attendance</Link>
          </>}
      </section>
    </main>
  );
}
