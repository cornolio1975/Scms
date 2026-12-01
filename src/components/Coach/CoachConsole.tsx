'use client';

import { useEffect, useState } from 'react';
import { CalendarCheck2, Save } from 'lucide-react';
import { loadDailyAttendance, saveDailyAttendance } from '@/app/actions/club-operations';
import { useAuth } from '@/context/AuthContext';
import { attendanceStatuses, malaysiaDate } from '@/lib/club-operations';
import type { AttendanceStatus } from '@/types';

interface CoachConsoleProps {
  clubId?: string;
  branchId?: string;
}

type Member = { id: string; full_name: string; member_no: string };

const statusStyles = {
  Present: 'border-emerald-200 bg-emerald-50 text-emerald-800',
  Absent: 'border-rose-200 bg-rose-50 text-rose-800',
  Late: 'border-amber-200 bg-amber-50 text-amber-900',
  Excused: 'border-sky-200 bg-sky-50 text-sky-800',
};

export default function CoachConsole({ clubId, branchId }: CoachConsoleProps) {
  const { activeClub, activeBranch } = useAuth();
  const resolvedClubId = clubId || activeClub?.id;
  const resolvedBranchId = branchId === '__ALL__' ? undefined : branchId || activeBranch?.id;
  const [date, setDate] = useState(malaysiaDate);

  return (
    <section className="space-y-5 pb-10">
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold text-slate-950">
            <CalendarCheck2 size={23} className="text-sky-700" /> Attendance
          </h1>
          <p className="mt-1 text-sm text-slate-600">Review and record the daily roster.</p>
        </div>
        <label className="grid gap-1 text-sm font-medium text-slate-700">
          Attendance date
          <input type="date" value={date} max={malaysiaDate()} required
            onChange={event => setDate(event.target.value)}
            className="min-h-11 rounded-lg border border-slate-300 bg-white px-3 text-slate-900" />
        </label>
      </header>
      {resolvedClubId && date ? (
        <DailyRoster key={JSON.stringify([resolvedClubId, resolvedBranchId, date])}
          clubId={resolvedClubId} branchId={resolvedBranchId} date={date} />
      ) : <p className="text-sm text-slate-600">{resolvedClubId ? 'Select a date.' : 'Select a club to view attendance.'}</p>}
    </section>
  );
}

function DailyRoster({ clubId, branchId, date }: { clubId: string; branchId?: string; date: string }) {
  const [members, setMembers] = useState<Member[]>([]);
  const [marks, setMarks] = useState<Record<string, AttendanceStatus>>({});
  const [changes, setChanges] = useState<Record<string, AttendanceStatus>>({});
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const result = await loadDailyAttendance({ clubId, branchId }, date);
        if (cancelled) return;
        if ('members' in result) {
          setMembers(result.members);
          setMarks(result.marks);
        } else setError(result.error);
      } catch {
        if (!cancelled) setError('Unable to load the roster. Please try again.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => { cancelled = true; };
  }, [clubId, branchId, date, attempt]);

  async function save() {
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const result = await saveDailyAttendance({ clubId, branchId }, date, changes);
      if ('saved' in result) {
        setMarks(previous => ({ ...previous, ...changes }));
        setChanges({});
        setNotice(`Saved attendance for ${result.saved} ${result.saved === 1 ? 'member' : 'members'}.`);
      } else setError(result.error || 'Attendance could not be saved.');
    } catch {
      setError('Could not confirm the save. Your selections are still on screen.');
    } finally {
      setSaving(false);
    }
  }

  if (loading) return <p role="status" className="text-sm text-slate-600">Loading roster…</p>;
  if (!members.length) return (
    <div className="rounded-xl border border-slate-200 bg-white p-5 text-sm">
      <p role={error ? 'alert' : undefined}>{error || 'There are no active members in this roster.'}</p>
      {error && <button type="button" className="mt-3 font-semibold text-sky-700" onClick={() => {
        setError('');
        setLoading(true);
        setAttempt(value => value + 1);
      }}>Try again</button>}
    </div>
  );

  const statuses = { ...marks, ...changes };
  const query = search.trim().toLocaleLowerCase();
  const visibleMembers = members.filter(member =>
    member.full_name.toLocaleLowerCase().includes(query) || member.member_no?.toLocaleLowerCase().includes(query)
  );
  const marked = members.filter(member => statuses[member.id]).length;

  return (
    <div className="rounded-xl border border-slate-200 bg-white shadow-sm">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 p-4">
        <label className="grid w-full max-w-sm gap-1 text-sm font-medium text-slate-700">
          Find a member
          <input type="search" value={search} onChange={event => setSearch(event.target.value)}
            placeholder="Name or member number" className="min-h-11 rounded-lg border border-slate-300 px-3" />
        </label>
        <p className="text-sm text-slate-600">{marked} of {members.length} marked</p>
      </div>
      <ul className="divide-y divide-slate-100">
        {visibleMembers.map(member => (
          <li key={member.id} className="flex flex-col gap-3 px-4 py-3 md:flex-row md:items-center md:justify-between">
            <div className="min-w-0">
              <p className="break-words font-semibold text-slate-900">{member.full_name}</p>
              <p className="text-xs text-slate-500">{member.member_no || 'Member'}</p>
            </div>
            <div role="group" aria-label={`Attendance for ${member.full_name}`}
              className="grid w-full max-w-sm grid-cols-4 gap-1.5">
              {attendanceStatuses.map(status => {
                const selected = statuses[member.id] === status;
                return <button key={status} type="button" aria-pressed={selected} disabled={saving}
                  onClick={() => {
                    setNotice('');
                    setChanges(previous => {
                      const next = { ...previous };
                      if (marks[member.id] === status) delete next[member.id];
                      else next[member.id] = status;
                      return next;
                    });
                  }}
                  className={`min-h-11 rounded-lg border px-1 text-xs font-semibold ${selected
                    ? statusStyles[status]
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'}`}>
                  {status}
                </button>;
              })}
            </div>
          </li>
        ))}
      </ul>
      {!visibleMembers.length && <p className="p-4 text-sm text-slate-600">No members match your search.</p>}
      <footer className="sticky bottom-0 flex flex-wrap items-center justify-between gap-3 rounded-b-xl border-t border-slate-200 bg-white p-4">
        <div className="text-sm">
          {error && <p role="alert" className="text-rose-700">{error}</p>}
          {notice && <p role="status" className="text-emerald-700">{notice}</p>}
          {!error && !notice && <p className="text-slate-600">{Object.keys(changes).length} unsaved changes</p>}
        </div>
        <button type="button" disabled={saving || !Object.keys(changes).length} onClick={save}
          className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-sky-700 px-4 text-sm font-semibold text-white hover:bg-sky-800 disabled:opacity-50">
          <Save size={16} /> {saving ? 'Saving…' : 'Save attendance'}
        </button>
      </footer>
    </div>
  );
}
