'use client';

import { useEffect, useState, useTransition } from 'react';
import { correctAttendanceTimestamps, loadAttendanceReport } from '@/app/actions/club-operations';
import { attendancePeriods, attendanceTime, malaysiaDate } from '@/lib/club-operations';
import type { AttendancePeriod } from '@/lib/club-operations';

type ReportRequest = { period: AttendancePeriod; date: string; threshold: number; page: number };
type Report = Awaited<ReturnType<typeof loadAttendanceReport>>;
type ReportRow = Exclude<Report, { error: string }>['rows'][number];
const inputStyle = 'rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm';
const buttonStyle = 'rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold disabled:opacity-50';

function malaysiaTimeInput(timestamp: string | null) {
  if (!timestamp) return '';
  const format = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kuala_Lumpur', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  });
  return format.format(new Date(timestamp));
}

function AttendanceCorrection({ clubId, row, onCancel, onSaved }: {
  clubId: string; row: ReportRow; onCancel: () => void; onSaved: () => void;
}) {
  const initialIn = malaysiaTimeInput(row.checked_in_at);
  const initialOut = malaysiaTimeInput(row.checked_out_at);
  const [checkIn, setCheckIn] = useState(initialIn);
  const [checkOut, setCheckOut] = useState(initialOut);
  const [error, setError] = useState('');
  const [pending, startTransition] = useTransition();

  return (
    <form className="space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-3" onSubmit={event => {
      event.preventDefault();
      setError('');
      startTransition(async () => {
        try {
          const result = await correctAttendanceTimestamps(clubId, {
            member_id: row.member_id, branch_id: row.branch_id,
            attendance_date: row.attendance_date, updated_at: row.updated_at,
          }, {
            checkIn: checkIn !== initialIn ? checkIn : undefined,
            checkOut: checkOut !== initialOut ? checkOut : undefined,
          });
          if ('error' in result) setError(result.error);
          else onSaved();
        } catch {
          setError('Unable to confirm the correction. Reload the report and try again.');
        }
      });
    }}>
      <h4 className="font-semibold">Correct attendance · {row.name} · {row.attendance_date}</h4>
      <p className="text-sm text-slate-600">Times are in Malaysia time. Clear check-out to undo an accidental check-out. Clearing both times marks the student Absent.</p>
      <fieldset disabled={pending} className="flex flex-wrap items-end gap-3">
        <label className="grid gap-1 text-sm font-medium">
          Check-in
          <input type="time" step="1" autoFocus className={inputStyle} value={checkIn} onChange={event => setCheckIn(event.target.value)} />
        </label>
        <label className="grid gap-1 text-sm font-medium">
          Check-out
          <input type="time" step="1" className={inputStyle} value={checkOut} onChange={event => setCheckOut(event.target.value)} />
        </label>
        <button type="button" className={buttonStyle} onClick={() => setCheckOut('')}>Clear check-out</button>
        <button type="button" className={buttonStyle} onClick={() => { setCheckIn(''); setCheckOut(''); }}>Clear both</button>
        <button type="submit" className={buttonStyle} disabled={checkIn === initialIn && checkOut === initialOut}>Save correction</button>
        <button type="button" className={buttonStyle} onClick={onCancel}>Cancel</button>
      </fieldset>
      {pending && <p role="status" className="text-sm">Saving correction…</p>}
      {error && <p role="alert" className="text-sm text-rose-800">{error}</p>}
    </form>
  );
}

export default function AttendanceReports({ clubId, branchId }: { clubId: string; branchId?: string }) {
  const [date, setDate] = useState(malaysiaDate);
  const [period, setPeriod] = useState<AttendancePeriod>('Daily');
  const [threshold, setThreshold] = useState(3);
  const [request, setRequest] = useState<ReportRequest>(() => ({
    date: malaysiaDate(), period: 'Daily', threshold: 3, page: 0,
  }));
  const [loaded, setLoaded] = useState<{ request: ReportRequest; report: Report }>();
  const [correction, setCorrection] = useState<{ request: ReportRequest; clubId: string; branchId?: string; row: ReportRow }>();
  const [saved, setSaved] = useState(false);
  const editing = correction?.request === request && correction.clubId === clubId && correction.branchId === branchId
    ? correction.row : undefined;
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
        setSaved(false);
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

      {saved && <p role="status" className="text-sm text-emerald-800">Attendance correction saved.</p>}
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
              {report.canCorrectAttendance && editing && (
                <AttendanceCorrection key={JSON.stringify([editing.member_id, editing.branch_id, editing.attendance_date])}
                  clubId={clubId} row={editing} onCancel={() => setCorrection(undefined)} onSaved={() => {
                    setCorrection(undefined);
                    setSaved(true);
                    setRequest(current => ({ ...current }));
                  }} />
              )}
              {!report.rows.length ? <p className="text-sm text-slate-600">No attendance recorded for this page.</p> : (
                <div className="overflow-x-auto rounded-lg border border-slate-200">
                  <table className="w-full min-w-[640px] text-left text-sm">
                    <thead className="bg-slate-50">
                      <tr>{['Date', 'Student', 'Dojo', 'Status', 'Check-in', 'Check-out', ...(report.canCorrectAttendance ? ['Actions'] : [])].map(label => (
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
                          {report.canCorrectAttendance && <td className="px-3 py-2">
                            <button type="button" className={buttonStyle} disabled={Boolean(editing)} onClick={() => {
                              setSaved(false);
                              setCorrection({ request, clubId, branchId, row });
                            }}>Edit times</button>
                          </td>}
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
