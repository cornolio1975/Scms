import { NextResponse } from 'next/server';
import { readPlatformKpis } from '@/lib/platform-kpis';
import { createClient } from '@/utils/supabase/server';
import { createPrivilegedClient } from '@/utils/supabase/privileged-client';

export const dynamic = 'force-dynamic';

function reply(body: object, status = 200) {
  return NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });
}

export async function GET() {
  try {
    const session = await createClient();
    const { data: { user }, error: authError } = await session.auth.getUser();
    if (authError && (!authError.status || authError.status >= 500 || authError.status === 429)) {
      throw authError;
    }
    if (!user) return reply({ error: 'Sign in again to refresh database totals.' }, 401);
    if (user.app_metadata?.must_change_password || user.user_metadata?.temp_password) {
      return reply({ error: 'Update your temporary password first.' }, 403);
    }

    const [profile, roles] = await Promise.all([
      session.from('profiles').select('status').eq('id', user.id).maybeSingle(),
      session.from('user_roles').select('role').eq('user_id', user.id),
    ]);
    if (profile.error || roles.error) throw profile.error || roles.error;
    if (profile.data?.status !== 'ACTIVE' ||
        !roles.data.some(({ role }) => role === 'SUPERADMIN' || role === 'SYSTEM_ADMIN')) {
      return reply({ error: 'Database totals require an active platform administrator account.' }, 403);
    }

    const kpis = await readPlatformKpis(createPrivilegedClient() ?? session);
    return reply({ kpis });
  } catch (error) {
    console.error('Unable to load platform metrics:', error);
    return reply({ error: 'Database totals could not be refreshed. Please retry.' }, 503);
  }
}
