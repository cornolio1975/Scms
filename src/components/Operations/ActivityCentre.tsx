'use client';

import { useEffect, useState } from 'react';
import { createClient } from '@/utils/supabase/client';

type AuditEntry = { id: string; action: string; entity_type: string; created_at: string | null };
const auditTime = new Intl.DateTimeFormat('en-MY', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kuala_Lumpur',
});

export default function ActivityCentre({ platform, clubId, branchId }: {
  platform: boolean;
  clubId?: string;
  branchId?: string;
}) {
  const [entries, setEntries] = useState<AuditEntry[]>();
  const [error, setError] = useState('');

  useEffect(() => {
    if (!platform && !clubId) return;
    let cancelled = false;
    async function load() {
      try {
        let query = createClient().from('audit_logs').select('id, action, entity_type, created_at');
        if (!platform && clubId) {
          query = query.eq('club_id', clubId);
          if (branchId && branchId !== '__ALL__') query = query.eq('branch_id', branchId);
        }
        const { data, error } = await query.order('created_at', { ascending: false }).limit(50);
        if (error) throw error;
        if (!cancelled) setEntries(data);
      } catch {
        if (!cancelled) setError('Unable to load audit activity. Open this page again to retry.');
      }
    }
    void load();
    return () => { cancelled = true; };
  }, [platform, clubId, branchId]);

  return (
    <section className="space-y-4">
      <h1 className="text-2xl font-bold text-slate-900">Activity Centre</h1>
      <p className="text-sm text-slate-600">Latest 50 audit events in {platform ? 'SCMS' : branchId && branchId !== '__ALL__' ? 'this branch' : 'this club'}.</p>
      {!platform && !clubId ? <p>Select a club to view activity.</p> : error ? (
        <p role="alert" className="text-sm text-rose-700">{error}</p>
      ) : !entries ? <p role="status">Loading audit activity…</p> : !entries.length ? (
        <p className="text-sm text-slate-600">No audit events recorded for this scope.</p>
      ) : (
        <ul className="divide-y divide-slate-200 rounded-xl border border-slate-200">
          {entries.map(entry => (
            <li key={entry.id} className="flex flex-wrap items-center justify-between gap-2 p-3 text-sm">
              <span className="font-medium">{entry.action.replaceAll('_', ' ')}</span>
              <span className="text-slate-600">{entry.entity_type} · {entry.created_at ? auditTime.format(new Date(entry.created_at)) : 'Date unavailable'}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
