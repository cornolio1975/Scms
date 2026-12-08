import type { PlatformKpis } from './platform-kpis';

export async function fetchPlatformKpis(signal = AbortSignal.timeout(12000)) {
  const response = await fetch('/api/admin/platform-metrics', { cache: 'no-store', signal });
  const body: { kpis?: PlatformKpis; error?: string } = await response.json();
  if (response.ok && body.kpis) return { kpis: body.kpis };

  return {
    error: body.error || 'Database totals could not be refreshed. Please retry.',
    accessDenied: response.status === 401 || response.status === 403,
  };
}
