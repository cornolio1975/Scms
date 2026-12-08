'use client';

import { useState } from 'react';
import { loadAttendanceReport } from '@/app/actions/club-operations';
import { malaysiaDate } from '@/lib/club-operations';

function periodStart(today: string, period: string) {
  if (period === 'month') return today.slice(0, 7) + '-01';
  if (period === 'year') return today.slice(0, 4) + '-01-01';
  if (period === 'week') {
    const date = new Date(today);
    date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
    return date.toISOString().slice(0, 10);
  }
  return today;
}

export default function AttendanceReports({ clubId, branchId }: { clubId?: string; branchId?: string }) {
  const today = malaysiaDate();
  const [period, setPeriod] = useState('month');
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<Awaited<ReturnType<typeof loadAttendanceReport>>>();
  const start = periodStart(today, period);
  const report = result && 'report' in result ? result.report : undefined;

  async function refresh() {
    setLoading(true);
    setResult(undefined);
    try {
      setResult(await loadAttendanceReport({ clubId, branchId: branchId === '__ALL__' ? undefined : branchId }, start, today));
    } catch {
      setResult({ error: 'Unable to load attendance reports. Try again.' });
    } finally {
      setLoading(false);
    }
  }

  return (
    <section className="space-y-5">
      <h1 className="text-2xl font-bold text-slate-900">Attendance Reports</h1>
      <div className="flex flex-wrap items-end gap-3">
        <label className="grid gap-1 text-sm font-semibold">
          Report period
          <select value={period} disabled={loading} onChange={event => {
            setPeriod(event.target.value);
            setResult(undefined);
          }} className="min-h-11 rounded-lg border border-slate-300 bg-white px-3">
            <option value="day">Today</option>
            <option value="week">This week</option>
            <option value="month">This month</option>
            <option value="year">This year</option>
          </select>
        </label>
        <button type="button" onClick={refresh} disabled={loading} className="min-h-11 rounded-lg bg-sky-700 px-4 text-sm font-semibold text-white disabled:opacity-60">
          {loading ? 'Loading…' : 'Load report'}
        </button>
      </div>
      <p className="text-sm text-slate-600">{start} to {today} (Malaysia time)</p>
      {result && 'error' in result && <p role="alert" className="text-sm text-rose-700">{result.error}</p>}
      {report && (
        <>
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {Object.entries(report.totals).map(([status, total]) => (
              <div key={status} className="rounded-xl border border-slate-200 p-4">
                <dt className="text-sm capitalize text-slate-600">{status}</dt>
                <dd className="text-xl font-bold">{total}</dd>
              </div>
            ))}
          </dl>
          <h2 className="font-bold text-slate-900">Members with three or more absences</h2>
          {report.warnings.length ? (
            <ul className="divide-y divide-slate-200 rounded-xl border border-slate-200">
              {report.warnings.map(member => (
                <li key={member.id} className="flex justify-between gap-3 p-3 text-sm">
                  <span>{member.full_name}</span><span>{member.absence_days} days</span>
                </li>
              ))}
            </ul>
          ) : <p className="text-sm text-slate-600">No members reached the absence threshold in this period.</p>}
        </>
      )}
    </section>
  );
}
