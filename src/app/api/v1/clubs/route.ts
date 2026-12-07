import { NextResponse } from 'next/server';

function retiredClubEndpoint() {
  return NextResponse.json(
    { error: 'This endpoint has been retired. Use the SCMS portal for club management.' },
    { status: 410, headers: { 'Cache-Control': 'no-store' } },
  );
}

export const GET = retiredClubEndpoint;
export const POST = retiredClubEndpoint;
