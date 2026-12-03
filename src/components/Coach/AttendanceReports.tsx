'use client';

import { useEffect, useState } from 'react';
import { loadAttendanceReport } from '@/app/actions/club-operations';
import { attendancePeriods, attendanceTime, malaysiaDate } from '@/lib/club-operations';
import type { AttendancePeriod } from '@/lib/club-operations';

type ReportRequest = { period: AttendancePeriod; date: string; threshold: number; page: number };
type Report = Awaited<ReturnType<typeof loadAttendanceReport>>;
const inputStyle = 'rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm';
const buttonStyle = 'rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold disabled:opacity-50';

export default function AttendanceReports({ clubId, branchId }: { clubId: string; branchId?: string }) {
  const [date, setDate] = useState(malaysiaDate);
  const [period, setPeriod] = useState<AttendancePeriod>('Daily');
  const [threshold, setThreshold] = useState(3);
  const [request, setRequest] = useState<ReportRequest>(() => ({
    date: malaysiaDate(), period: 'Daily', threshold: 3, page: 0,
  }));
  const [loaded, setLoaded] = useState<{ request: ReportRequest; report: Report }>();
  const report = loaded?.request === request ? loaded.report : undefined;

  useEffect(() => {
    let cancelled = false;
    void loadAttendanceReport({ clubId, branchId }, request.period, request.date, request.threshold, request.page)
      .then(result => {
        if (!cancelled) setLoaded({ request, report: result });
      })
      .catch(() => {
        if (!cancelled) setLoaded({ request, report: { error: 'Unable to load the attendance report. Try again.' } });
      });
    return () => { cancelled = true; };
  }, [clubId, branchId, request]);

  return (
    <section className="space-y-5 rounded-2xl border border-slate-200 bg-white p-4 text-slate-900 sm:p-5">
      <h2 className="text-xl font-bold">Attendance reports</h2>
      <form className="flex flex-wrap items-end gap-3" onSubmit={event => {
        event.preventDefault();
        setRequest({ date, period, threshold, page: 0 });
      }}>
        <label className="grid gap-1 text-sm font-medium">
          Period
          <select className={inputStyle} value={period} onChange={event => setPeriod(event.target.value as AttendancePeriod)}>
            {attendancePeriods.map(value => <option key={value}>{value}</option>)}
          </select>
        </label>
        <label className="grid gap-1 text-sm font-medium">
          Date in period
          <input className={inputStyle} type="date" required max={malaysiaDate()} value={date}
            onChange={event => setDate(event.target.value)} />
        </label>
        <label className="grid gap-1 text-sm font-medium">
          Flag after absent days
          <input className={`${inputStyle} w-28`} type="number" required min={2} max={365} value={threshold || ''}
            onChange={event => setThreshold(Number(event.target.value))} />
        </label>
        <button className="rounded-lg bg-sky-700 px-4 py-2 text-sm font-semibold text-white" type="submit">
          View report
        </button>
      </form>

      {!report ? <p role="status" className="text-sm text-slate-600">Loading attendance report…</p> :
        'error' in report ? <p role="alert" className="text-sm text-rose-800">{report.error}</p> : (
          <>
            <p className="text-sm text-slate-600">
              {request.period} · {report.start}{report.end !== report.start ? ` to ${report.end}` : ''} · Malaysia time
            </p>
            <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {Object.entries(report.totals).map(([status, value]) => (
                <div key={status} className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                  <dt className="text-sm font-medium capitalize text-slate-700">{status}</dt>
                  <dd className="text-xl font-bold">{value}</dd>
                </div>
              ))}
            </dl>
            <section className="space-y-2">
              <h3 className="font-semibold">Frequent absences</h3>
              <p className="text-sm text-slate-600">Flags students with {request.threshold} or more days marked Absent in this period.</p>
              {!report.warnings.length && <p className="text-sm text-slate-600">No students meet this threshold.</p>}
              {report.canSendWarning && report.warnings.length > 0 && <p className="text-sm text-slate-600">
                WhatsApp opens a draft to the guardian’s number when available. Review it before sending.
              </p>}
              {report.warnings.length > 0 && (
                <ul className="divide-y divide-slate-200 rounded-lg border border-amber-200 bg-amber-50 px-3">
                  {report.warnings.map(item => (
                    <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
                      <span><strong>{item.name}</strong>{item.number ? ` · ${item.number}` : ''} · {item.days} absent days</span>
                      {item.whatsappUrl ? <a href={item.whatsappUrl} target="_blank" rel="noopener noreferrer"
                        className="rounded-lg bg-emerald-700 px-3 py-2 font-semibold text-white">Open WhatsApp warning</a> :
                        report.canSendWarning && <span className="text-slate-600">No WhatsApp number on file</span>}
                    </li>
                  ))}
                </ul>
              )}
            </section>
            <section className="space-y-2">
              <h3 className="font-semibold">Attendance records</h3>
              {!report.rows.length ? <p className="text-sm text-slate-600">No attendance recorded for this page.</p> : (
                <div className="overflow-x-auto rounded-lg border border-slate-200">
                  <table className="w-full min-w-[640px] text-left text-sm">
                    <thead className="bg-slate-50">
                      <tr>{['Date', 'Student', 'Dojo', 'Status', 'Check-in', 'Check-out'].map(label => (
                        <th scope="col" key={label} className="px-3 py-2 font-semibold">{label}</th>
                      ))}</tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {report.rows.map(row => (
                        <tr key={JSON.stringify([row.member_id, row.branch_id, row.attendance_date])}>
                          <td className="whitespace-nowrap px-3 py-2">{row.attendance_date}</td>
                          <td className="px-3 py-2">{row.name}{row.number && <span className="block text-xs text-slate-600">{row.number}</span>}</td>
                          <td className="px-3 py-2">{row.branchName}</td>
                          <td className="px-3 py-2">{row.status}</td>
                          <td className="whitespace-nowrap px-3 py-2">{row.checked_in_at ? attendanceTime(row.checked_in_at) : '—'}</td>
                          <td className="whitespace-nowrap px-3 py-2">{row.checked_out_at ? attendanceTime(row.checked_out_at) : '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {(request.page > 0 || report.hasMore) && (
                <nav aria-label="Attendance report pages" className="flex items-center gap-3">
                  <button type="button" className={buttonStyle} disabled={!request.page}
                    onClick={() => setRequest({ ...request, page: request.page - 1 })}>Previous</button>
                  <span className="text-sm">Page {request.page + 1}</span>
                  <button type="button" className={buttonStyle} disabled={!report.hasMore}
                    onClick={() => setRequest({ ...request, page: request.page + 1 })}>Next</button>
                </nav>
              )}
            </section>
          </>
        )}
    </section>
  );
}
