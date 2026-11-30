import { NextRequest, NextResponse } from 'next/server';
import { getDashboardRouteForUser } from '@/utils/auth-routing';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const acceptsJson = request.headers.get('accept')?.includes('application/json');

  try {
    const { route, onboardingRequired } = await getDashboardRouteForUser();

    if (acceptsJson) {
      return NextResponse.json({
        success: true,
        destination: route,
        onboardingRequired,
      });
    }

    // Keep the browser on the public origin when Next.js runs behind a proxy.
    return new NextResponse(null, { status: 307, headers: { Location: route } });
  } catch (error) {
    console.error('Route dispatch error:', error);
    if (acceptsJson) {
      return NextResponse.json({ success: false, error: 'Authentication routing failed' }, { status: 500 });
    }
    return new NextResponse(null, { status: 307, headers: { Location: '/login?error=dispatch_failed' } });
  }
}
