'use client';
import { useEffect, useState } from 'react';

type BranchDashboardResult =
  | { success: true; branchName: string; memberCount: number }
  | { success: false; error: string };

export default function BranchDashboard({ clubId, branchId, onSelectModule }: { clubId?: string; branchId?: string; onSelectModule: (id: string) => void }) {
  const [result, setResult] = useState<BranchDashboardResult | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams();
    if (clubId) params.set('club_id', clubId);
    if (branchId) params.set('branch_id', branchId);
    setResult(null);
    fetch(`/api/branch/dashboard?${params}`, { signal: controller.signal, cache: 'no-store' })
      .then(async response => {
        const data: BranchDashboardResult = await response.json();
        if (!controller.signal.aborted) setResult(data);
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setResult({ success: false, error: 'Unable to load your assigned branch dashboard.' });
        }
      });
    return () => controller.abort();
  }, [clubId, branchId]);
  if (!result) return <p>Loading your branch dashboard…</p>;
  if (!result.success) return <p role="alert">{result.error}</p>;
  return <section className="space-y-5">
    <h1 className="text-2xl font-bold">{result.branchName}</h1>
    <p>You can manage records for your assigned branch only.</p>
    <div className="p-6 bg-sky-50 rounded-xl"><p>Branch members</p><strong className="text-3xl">{result.memberCount}</strong></div>
    <button className="px-4 py-3 bg-sky-600 text-white rounded-xl" onClick={() => onSelectModule('members')}>Manage Branch Members</button>
  </section>;
}
