import { clubOperationUuidPattern } from '@/lib/club-operations';
import { getServiceAdminClient, resolveAuthorizedScope, ScopeAuthorizationError } from '@/lib/server/athlete-data-scope';
import { attendancePhotoBucket, attendancePhotoPath, readMemberPhoto } from '@/lib/server/member-photos';
import { createClient } from '@/utils/supabase/server';

type MemberPhotoBucket = ReturnType<ReturnType<typeof getServiceAdminClient>['storage']['from']>;

const headers = { 'Cache-Control': 'private, no-store' };
type RouteContext = { params: Promise<{ memberId: string }> };

async function withMemberPhoto(
  context: RouteContext,
  action: (bucket: MemberPhotoBucket, path: string) => Promise<Response>,
) {
  try {
    const session = await createClient();
    const { data: { user } } = await session.auth.getUser();
    if (!user) return Response.json({ error: 'Sign in to manage member photos.' }, { status: 401, headers });
    if (user.app_metadata?.must_change_password) {
      return Response.json({ error: 'Update your temporary password first.' }, { status: 403, headers });
    }

    const { memberId } = await context.params;
    if (!clubOperationUuidPattern.test(memberId)) {
      return Response.json({ error: 'Member not found.' }, { status: 404, headers });
    }

    const { data: actor } = await session.from('profiles').select('status').eq('id', user.id).maybeSingle();
    if (actor?.status !== 'ACTIVE') {
      return Response.json({ error: 'An active account is required.' }, { status: 403, headers });
    }

    const adminClient = getServiceAdminClient();
    const { data: member, error } = await adminClient.from('members')
      .select('id,club_id,branch_id').eq('id', memberId).maybeSingle();
    if (error) throw error;
    if (!member) return Response.json({ error: 'Member not found.' }, { status: 404, headers });

    await resolveAuthorizedScope({
      adminClient, userId: user.id, clubId: member.club_id, branchId: member.branch_id,
    });
    return await action(adminClient.storage.from(attendancePhotoBucket), attendancePhotoPath(member.club_id, member.id));
  } catch (error) {
    if (error instanceof ScopeAuthorizationError) {
      return Response.json({ error: 'Member not found.' }, { status: 404, headers });
    }
    return Response.json({ error: 'Could not access the member photo.' }, { status: 500, headers });
  }
}

export async function GET(_request: Request, context: RouteContext) {
  return withMemberPhoto(context, async (bucket, path) => {
    const { data } = await bucket.download(path);
    return new Response(data, { status: data ? 200 : 404, headers: { ...headers, 'Content-Type': 'image/jpeg' } });
  });
}

export async function POST(request: Request, context: RouteContext) {
  const fetchSite = request.headers.get('sec-fetch-site');
  if (fetchSite && fetchSite !== 'same-origin') {
    return Response.json({ error: 'Use the SCMS member profile to upload a photo.' }, { status: 403, headers });
  }
  return withMemberPhoto(context, async (bucket, path) => {
    const size = Number(request.headers.get('content-length'));
    if (size > 720000) return Response.json({ error: 'Choose a photo under 700 KB.' }, { status: 413, headers });

    const form = await request.formData().catch(() => null);
    const bytes = await readMemberPhoto(form?.get('photo') ?? null);
    if (!bytes) return Response.json({ error: 'Choose a valid JPEG photo under 700 KB.' }, { status: 400, headers });

    const { error } = await bucket.upload(path, bytes, { upsert: true, contentType: 'image/jpeg', cacheControl: '0' });
    if (error) throw error;
    return Response.json({ message: 'Member photo saved.' }, { headers });
  });
}
