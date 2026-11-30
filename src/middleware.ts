import { createServerClient, type CookieOptions } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'

export async function middleware(request: NextRequest) {
  let supabaseResponse = NextResponse.next({
    request,
  })

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll()
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value, options }) => request.cookies.set(name, value))
          supabaseResponse = NextResponse.next({
            request,
          })
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options)
          )
        },
      },
    }
  )

  const { data: { user } } = await supabase.auth.getUser()
  const pathname = request.nextUrl.pathname;

  function redirectWithinSite(location: string) {
    const response = new NextResponse(null, { status: 307, headers: { Location: location } });
    for (const cookie of supabaseResponse.cookies.getAll()) {
      response.cookies.set(cookie);
    }
    return response;
  }

  // Protect Dashboard Routes
  if (pathname.startsWith('/dashboard')) {
    if (!user) {
      return redirectWithinSite('/login');
    }

    if (user.app_metadata?.must_change_password || user.user_metadata?.temp_password) {
      return redirectWithinSite('/update-password');
    }

    const { data: roles, error: rolesError } = await supabase.from('user_roles')
      .select('role,club_id,branch_id').eq('user_id', user.id);
    if (rolesError) return new NextResponse('Unable to verify access', { status: 503 });
    const elevated = roles?.some(r => ['SUPERADMIN', 'SYSTEM_ADMIN', 'CLUB_ADMIN', 'CLUB_CO_ADMIN'].includes(r.role));
    const manager = roles?.find(r => ['BRANCH_MANAGER', 'BRANCH_CO_ADMIN'].includes(r.role));
    if (!elevated && manager) {
      const clubId = request.nextUrl.searchParams.get('club_id');
      const branchId = request.nextUrl.searchParams.get('branch_id');
      const matchedAssignment = roles?.find(r => ['BRANCH_MANAGER', 'BRANCH_CO_ADMIN'].includes(r.role)
        && (!clubId || clubId === r.club_id) && (!branchId || branchId === r.branch_id));
      if (!matchedAssignment) {
        return new NextResponse('Forbidden: assigned branch only', { status: 403 });
      }
      if (pathname !== '/dashboard/branch' && pathname !== '/dashboard/profile') {
        const params = new URLSearchParams();
        if (matchedAssignment.club_id) params.set('club_id', matchedAssignment.club_id);
        if (matchedAssignment.branch_id) params.set('branch_id', matchedAssignment.branch_id);
        const query = params.toString();
        return redirectWithinSite(query ? `/dashboard/branch?${query}` : '/dashboard/branch');
      }
    }
    const role = roles?.find(r => ['SUPERADMIN', 'CLUB_ADMIN'].includes(r.role))?.role || manager?.role || roles?.[0]?.role || 'MEMBER';

    // Route Protection Logic
    if (pathname.startsWith('/dashboard/club') && !['SUPERADMIN', 'CLUB_ADMIN'].includes(role)) {
      if (role === 'BRANCH_MANAGER') {
        return redirectWithinSite('/dashboard/branch');
      }
      return redirectWithinSite('/dashboard');
    }

    if (pathname.startsWith('/dashboard/branch') && !['SUPERADMIN', 'CLUB_ADMIN', 'BRANCH_MANAGER', 'BRANCH_CO_ADMIN'].includes(role)) {
      return redirectWithinSite('/dashboard');
    }
  }

  return supabaseResponse
}

export const config = {
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
  ],
}
