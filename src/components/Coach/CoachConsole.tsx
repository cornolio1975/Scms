'use client';

import { useEffect, useState } from 'react';
import { Award, CalendarCheck2, GitBranch, Save, Users } from 'lucide-react';
import { loadDailyAttendance, saveDailyAttendance } from '@/app/actions/club-operations';
import AttendanceQr from './AttendanceQr';
import AttendanceReports from './AttendanceReports';
import CoachManagement from './CoachManagement';
import { useAuth } from '@/context/AuthContext';
import { attendanceStatuses, attendanceTime, malaysiaDate } from '@/lib/club-operations';
import type { AttendanceStatus } from '@/types';
import type { AttendanceTimestamps } from '@/lib/club-operations';

interface CoachConsoleProps {
  clubId?: string;
  branchId?: string;
  initialTab?: 'attendance' | 'reports';
}

type Member = {
  id: string;
  branch_id?: string | null;
  branch_name?: string | null;
  full_name: string;
  member_no: string;
  sport_data?: Record<string, any> | null;
};

const statusStyles = {
  Present: 'border-emerald-200 bg-emerald-50 text-emerald-800',
  Absent: 'border-rose-200 bg-rose-50 text-rose-800',
  Late: 'border-amber-200 bg-amber-50 text-amber-900',
  Excused: 'border-sky-200 bg-sky-50 text-sky-800',
};

export default function CoachConsole({ clubId, branchId, initialTab = 'attendance' }: CoachConsoleProps) {
  const { activeClub, activeBranch } = useAuth();
  const resolvedClubId = clubId || activeClub?.id;
  const resolvedBranchId = branchId === '__ALL__' ? undefined : branchId || activeBranch?.id;
  const [date, setDate] = useState(malaysiaDate);
  const [consoleTab, setConsoleTab] = useState<'attendance' | 'athletes' | 'reports' | 'coaches'>(initialTab);

  return (
    <section className="space-y-5 pb-10">
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold text-slate-950">
            <Award size={23} className="text-sky-700" /> Coach Console &amp; Attendance
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            {activeClub ? `${activeClub.displayName || activeClub.name}` : 'Select a club'}
            {activeBranch && branchId !== '__ALL__' ? ` • ${activeBranch.name}` : ' • All Club Dojos'}
          </p>
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <div className="flex flex-wrap rounded-xl border border-slate-200 bg-slate-50 p-1">
            <button
              type="button"
              onClick={() => setConsoleTab('attendance')}
              className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition-colors ${
                consoleTab === 'attendance' ? 'bg-white text-sky-700 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <CalendarCheck2 size={14} />
              <span>Daily Attendance</span>
            </button>
            <button
              type="button"
              onClick={() => setConsoleTab('athletes')}
              className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition-colors ${
                consoleTab === 'athletes' ? 'bg-white text-sky-700 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Users size={14} />
              <span>Athletes &amp; Progression</span>
            </button>
            <button type="button" onClick={() => setConsoleTab('coaches')}
              className={`rounded-lg px-3 py-1.5 text-xs font-bold transition-colors ${consoleTab === 'coaches' ? 'bg-white text-sky-700 shadow-xs' : 'text-slate-600 hover:text-slate-900'}`}>
              Coaches
            </button>
            <button type="button" onClick={() => setConsoleTab('reports')}
              className={`rounded-lg px-3 py-1.5 text-xs font-bold transition-colors ${consoleTab === 'reports' ? 'bg-white text-sky-700 shadow-xs' : 'text-slate-600 hover:text-slate-900'}`}>
              Attendance reports
            </button>
          </div>

          {consoleTab === 'attendance' && <label className="grid gap-1 text-xs font-semibold text-slate-700">
            Attendance date
            <input type="date" value={date} max={malaysiaDate()} required
              onChange={event => setDate(event.target.value)}
              className="min-h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900" />
          </label>}
        </div>
      </header>
      {resolvedClubId && consoleTab === 'coaches' ? (
        <CoachManagement key={JSON.stringify([resolvedClubId, resolvedBranchId])}
          clubId={resolvedClubId} branchId={resolvedBranchId} />
      ) : resolvedClubId && consoleTab === 'reports' ? (
        <AttendanceReports key={JSON.stringify([resolvedClubId, resolvedBranchId])}
          clubId={resolvedClubId} branchId={resolvedBranchId} />
      ) : (consoleTab === 'attendance' || consoleTab === 'athletes') && resolvedClubId && date ? (
        <DailyRoster
          key={JSON.stringify([resolvedClubId, resolvedBranchId, date])}
          clubId={resolvedClubId}
          branchId={resolvedBranchId}
          date={date}
          activeTab={consoleTab}
        />
      ) : <p className="text-sm text-slate-600">{resolvedClubId ? 'Select a date.' : 'Select a club to view attendance.'}</p>}
    </section>
  );
}

function DailyRoster({
  clubId,
  branchId,
  date,
  activeTab,
}: {
  clubId: string;
  branchId?: string;
  date: string;
  activeTab: 'attendance' | 'athletes';
}) {
  const [members, setMembers] = useState<Member[]>([]);
  const [scopeLabel, setScopeLabel] = useState<string>('');
  const [marks, setMarks] = useState<Record<string, AttendanceStatus>>({});
  const [timestamps, setTimestamps] = useState<Record<string, AttendanceTimestamps>>({});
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
          setTimestamps(result.timestamps);
          setScopeLabel(`${result.clubName} • ${result.branchName}`);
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
  const qr = activeTab === 'attendance' && !error && (
    <AttendanceQr clubId={clubId} branchId={branchId} scopeLabel={scopeLabel}
      onRefresh={() => {
        setError('');
        setAttempt(value => value + 1);
      }} />
  );
  if (!members.length) return (
    <div className="space-y-4">
      {qr}
      <div className="rounded-xl border border-slate-200 bg-white p-5 text-sm">
        <p role={error ? 'alert' : undefined}>{error || 'There are no active members in this roster.'}</p>
        {error && <button type="button" className="mt-3 font-semibold text-sky-700" onClick={() => {
          setError('');
          setLoading(true);
          setAttempt(value => value + 1);
        }}>Try again</button>}
      </div>
    </div>
  );

  const statuses = { ...marks, ...changes };
  const query = search.trim().toLocaleLowerCase();
  const visibleMembers = members.filter(member =>
    member.full_name.toLocaleLowerCase().includes(query) ||
    member.member_no?.toLocaleLowerCase().includes(query) ||
    (member.branch_name || '').toLocaleLowerCase().includes(query)
  );
  const marked = members.filter(member => statuses[member.id]).length;
  const presentCount = members.filter(member => statuses[member.id] === 'Present').length;
  const lateExcusedCount = members.filter(member => ['Late', 'Excused'].includes(statuses[member.id] || '')).length;
  const absentCount = members.filter(member => statuses[member.id] === 'Absent').length;

  return (
    <div className="space-y-4">
      {qr}
      {/* Live Summary KPIs */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-2xs">
          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">Active Roster</span>
          <span className="mt-1 block text-2xl font-black text-slate-900">{members.length}</span>
          <span className="text-[11px] text-slate-500 truncate block">{scopeLabel || 'Club Roster'}</span>
        </div>
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50/50 p-3.5 shadow-2xs">
          <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-700 block">Present</span>
          <span className="mt-1 block text-2xl font-black text-emerald-700">{presentCount}</span>
          <span className="text-[11px] text-emerald-600">{date}</span>
        </div>
        <div className="rounded-2xl border border-amber-200 bg-amber-50/50 p-3.5 shadow-2xs">
          <span className="text-[10px] font-bold uppercase tracking-wider text-amber-700 block">Late / Excused</span>
          <span className="mt-1 block text-2xl font-black text-amber-700">{lateExcusedCount}</span>
          <span className="text-[11px] text-amber-600">Recorded today</span>
        </div>
        <div className="rounded-2xl border border-rose-200 bg-rose-50/50 p-3.5 shadow-2xs">
          <span className="text-[10px] font-bold uppercase tracking-wider text-rose-700 block">Absent</span>
          <span className="mt-1 block text-2xl font-black text-rose-700">{absentCount}</span>
          <span className="text-[11px] text-rose-600">{marked} of {members.length} marked</span>
        </div>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 p-4">
          <label className="grid w-full max-w-sm gap-1 text-sm font-medium text-slate-700">
            Find a member
            <input type="search" value={search} onChange={event => setSearch(event.target.value)}
              placeholder="Name, member number, or dojo" className="min-h-11 rounded-lg border border-slate-300 px-3" />
          </label>
          <p className="text-sm text-slate-600">{marked} of {members.length} marked</p>
        </div>

        {activeTab === 'attendance' ? (
          <>
            <ul className="divide-y divide-slate-100">
              {visibleMembers.map(member => {
                const belt = member.sport_data?.beltRank;
                const discipline = member.sport_data?.preferredDiscipline;
                const times = timestamps[member.id];
                return (
                  <li key={member.id} className="flex flex-col gap-3 px-4 py-3 md:flex-row md:items-center md:justify-between">
                    <div className="min-w-0">
                      <p className="break-words font-semibold text-slate-900">{member.full_name}</p>
                      {times?.checkedInAt && (
                        <p className="mt-1 text-xs text-slate-600">
                          In {attendanceTime(times.checkedInAt)}
                          {times.checkedOutAt && ` · Out ${attendanceTime(times.checkedOutAt)}`} MYT
                        </p>
                      )}
                      <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                        <span>{member.member_no || 'Member'}</span>
                        {member.branch_name && (
                          <span className="inline-flex items-center gap-1 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700">
                            <GitBranch size={10} /> {member.branch_name}
                          </span>
                        )}
                        {belt && (
                          <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 border border-amber-200">
                            {belt}
                          </span>
                        )}
                        {discipline && (
                          <span className="rounded bg-sky-50 px-1.5 py-0.5 text-[10px] font-semibold text-sky-800 border border-sky-200">
                            {discipline}
                          </span>
                        )}
                      </div>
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
                );
              })}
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
          </>
        ) : (
          <div className="divide-y divide-slate-100">
            {visibleMembers.map(member => {
              const belt = member.sport_data?.beltRank || 'Unassigned Belt';
              const discipline = member.sport_data?.preferredDiscipline || 'General Training';
              const weight = member.sport_data?.weightKg ? `${member.sport_data.weightKg} kg` : '—';
              return (
                <div key={member.id} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <p className="font-semibold text-slate-900">{member.full_name}</p>
                    <p className="text-xs text-slate-500">
                      {member.member_no || 'Member'} • {member.branch_name || 'Main Club'}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="rounded-lg bg-amber-50 px-2.5 py-1 font-semibold text-amber-800 border border-amber-200">
                      {belt}
                    </span>
                    <span className="rounded-lg bg-sky-50 px-2.5 py-1 font-semibold text-sky-800 border border-sky-200">
                      {discipline}
                    </span>
                    <span className="rounded-lg bg-slate-100 px-2.5 py-1 font-semibold text-slate-700">
                      Weight: {weight}
                    </span>
                  </div>
                </div>
              );
            })}
            {!visibleMembers.length && <p className="p-4 text-sm text-slate-600">No members match your search.</p>}
          </div>
        )}
      </div>
    </div>
  );
}
