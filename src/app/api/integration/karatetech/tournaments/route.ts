import { readKarateTechTournaments } from '@/lib/server/karatetech-tournaments';

export const dynamic = 'force-dynamic';

export async function GET() {
  return readKarateTechTournaments();
}
