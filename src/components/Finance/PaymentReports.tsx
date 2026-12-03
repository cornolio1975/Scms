'use client';

import { useEffect, useState } from 'react';
import { loadFeePaymentReport } from '@/app/actions/club-operations';
import { malaysiaDate, money } from '@/lib/club-operations';

type Period = 'Monthly' | 'Yearly';
type Request = { period: Period; date: string };
type Report = Awaited<ReturnType<typeof loadFeePaymentReport>>;
const field = 'min-h-11 rounded-lg border border-slate-300 bg-white px-3 text-sm';
const months = Array.from({ length: 12 }, (_, index) => ({
  key: String(index + 1).padStart(2, '0'),
  name: new Intl.DateTimeFormat('en-MY', { month: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(2020, index, 1))),
}));

export default function PaymentReports({ clubId, branchId }: { clubId: string; branchId?: string }) {
  const today = malaysiaDate();
  const currentYear = Number(today.slice(0, 4));
  const [year, setYear] = useState(currentYear);
  const [month, setMonth] = useState(today.slice(5, 7));
  const [period, setPeriod] = useState<Period>('Monthly');
  const [search, setSearch] = useState('');
  const [studentId, setStudentId] = useState('');
  const [request, setRequest] = useState<Request>({ period: 'Monthly', date: `${today.slice(0, 7)}-01` });
  const [loaded, setLoaded] = useState<{ request: Request; report: Report }>();
  const report = loaded?.request === request ? loaded.report : undefined;

  useEffect(() => {
    let cancelled = false;
    void loadFeePaymentReport({ clubId, branchId }, request.period, request.date).then(
      report => { if (!cancelled) setLoaded({ request, report }); },
      () => { if (!cancelled) setLoaded({ request, report: { error: 'Unable to load the payment report. Please try again.' } }); },
    );
    return () => { cancelled = true; };
  }, [clubId, branchId, request]);

  const students = report && 'students' in report ? report.students : [];
  const selected = students.find(student => student.id === studentId);
  const query = search.trim().toLocaleLowerCase();
  const visible = selected ? [selected] : students.filter(student => student.name.toLocaleLowerCase().includes(query));
  const monthTotals = months.map(month => ({ ...month, amountSen: 0, count: 0 }));
  let total = 0;
  let count = 0;
  for (const student of visible) {
    total += student.amountSen;
    count += student.count;
    for (const month of monthTotals) {
      month.amountSen += student.months[month.key]?.amountSen ?? 0;
      month.count += student.months[month.key]?.count ?? 0;
    }
  }
  const reportYear = request.date.slice(0, 4);
  const reportMonth = months.find(month => month.key === request.date.slice(5, 7))?.name;

  return (
    <section className="space-y-5 rounded-xl border border-slate-200 bg-white p-4 text-slate-900 shadow-sm sm:p-5">
      <h2 className="text-lg font-bold">Payment Reports</h2>
      <form className="flex flex-wrap items-end gap-3" onSubmit={event => {
        event.preventDefault();
        setStudentId('');
        setRequest({ period, date: `${year}-${period === 'Monthly' ? month : '01'}-01` });
      }}>
        <label className="grid gap-1 text-sm font-medium">
          Period
          <select value={period} onChange={event => setPeriod(event.target.value as Period)} className={field}>
            <option>Monthly</option>
            <option>Yearly</option>
          </select>
        </label>
        <label className="grid gap-1 text-sm font-medium">
          Year
          <input required type="number" inputMode="numeric" min={1900} max={currentYear}
            value={year || ''} onChange={event => setYear(Number(event.target.value))}
            className={`${field} w-24`} />
        </label>
        {period === 'Monthly' && (
          <label className="grid gap-1 text-sm font-medium">
            Month
            <select value={month} onChange={event => setMonth(event.target.value)} className={field}>
              {months.map(month => <option key={month.key} value={month.key}>{month.name}</option>)}
            </select>
          </label>
        )}
        <button type="submit" className="min-h-11 rounded-lg bg-sky-700 px-4 text-sm font-semibold text-white">
          View report
        </button>
      </form>
      {!report ? <p role="status" className="text-sm text-slate-600">Loading payment report…</p> :
        'error' in report ? <p role="alert" className="text-sm text-rose-800">{report.error}</p> : (
          <>
            <div className="flex flex-wrap items-end gap-3">
              <label className="grid w-full max-w-sm gap-1 text-sm font-medium">
                Find a student
                <input type="search" value={search} className={field} placeholder="Student name"
                  onChange={event => { setSearch(event.target.value); setStudentId(''); }} />
              </label>
              {selected && <button type="button" onClick={() => setStudentId('')}
                className="min-h-11 font-semibold text-sky-700">Clear selected student</button>}
            </div>
            <p className="text-sm text-slate-600">
              {request.period === 'Monthly' ? `${reportMonth} ${reportYear}` : reportYear} · Collection dates in Malaysia time
              {selected && ` · ${selected.name}`}
            </p>
            <dl className="grid grid-cols-3 gap-2 rounded-lg bg-slate-50 p-3 sm:gap-4">
              <div><dt className="text-xs font-medium text-slate-600">Total collected</dt><dd className="font-bold">{money(total)}</dd></div>
              <div><dt className="text-xs font-medium text-slate-600">Payments</dt><dd className="font-bold">{count}</dd></div>
              <div><dt className="text-xs font-medium text-slate-600">Students</dt><dd className="font-bold">{visible.length}</dd></div>
            </dl>
            {request.period === 'Yearly' && (
              <div className="overflow-x-auto rounded-lg border border-slate-200">
                <table className="w-full text-left text-sm">
                  <caption className="px-3 py-2 text-left font-semibold">Monthly breakdown</caption>
                  <thead className="bg-slate-50"><tr>
                    <th scope="col" className="px-3 py-2">Month</th>
                    <th scope="col" className="px-3 py-2 text-right">Payments</th>
                    <th scope="col" className="px-3 py-2 text-right">Collected</th>
                  </tr></thead>
                  <tbody className="divide-y divide-slate-100">
                    {monthTotals.map(month => <tr key={month.key}>
                      <th scope="row" className="px-3 py-2 font-normal">{month.name}</th>
                      <td className="px-3 py-2 text-right tabular-nums">{month.count}</td>
                      <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{money(month.amountSen)}</td>
                    </tr>)}
                  </tbody>
                </table>
              </div>
            )}
            <div className="overflow-x-auto rounded-lg border border-slate-200">
              <table className="w-full text-left text-sm">
                <caption className="px-3 py-2 text-left font-semibold">Payments by student</caption>
                <thead className="bg-slate-50"><tr>
                  <th scope="col" className="px-3 py-2">Student</th>
                  <th scope="col" className="px-3 py-2 text-right">Payments</th>
                  <th scope="col" className="px-3 py-2 text-right">Collected</th>
                </tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {visible.map(student => <tr key={student.id}>
                    <th scope="row" className="px-3 py-2 font-medium">
                      {selected ? student.name : <button type="button" className="text-left font-semibold text-sky-700 hover:underline"
                        onClick={() => setStudentId(student.id)}>{student.name}</button>}
                    </th>
                    <td className="px-3 py-2 text-right tabular-nums">{student.count}</td>
                    <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{money(student.amountSen)}</td>
                  </tr>)}
                  {!visible.length && <tr><td colSpan={3} className="px-3 py-3 text-slate-600">
                    {students.length ? 'No students match your search.' : 'No payments were recorded for this period.'}
                  </td></tr>}
                </tbody>
              </table>
            </div>
          </>
        )}
    </section>
  );
}
