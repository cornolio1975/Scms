'use client';

import { useEffect, useState } from 'react';
import { Award } from 'lucide-react';
import { loadCoachRoster } from '@/app/actions/club-operations';
import { useAuth } from '@/context/AuthContext';
import CoachManagement from './CoachManagement';

export default function CoachConsole({ clubId, branchId }: { clubId?: string; branchId?: string }) {
  const { activeClub, activeBranch } = useAuth();
  const resolvedClubId = clubId || activeClub?.id;
  const resolvedBranchId = branchId === '__ALL__' ? undefined : branchId || activeBranch?.id;
  const [tab, setTab] = useState<'athletes' | 'coaches'>('athletes');
  const scopeKey = JSON.stringify([resolvedClubId, resolvedBranchId]);

  return (
    <section className="space-y-5 pb-10">
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold text-slate-950">
            <Award size={23} className="text-sky-700" /> Coach Console
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            {activeClub ? activeClub.displayName || activeClub.name : 'Select a club'}
            {activeBranch && branchId !== '__ALL__' ? ` • ${activeBranch.name}` : ' • All Club Dojos'}
          </p>
        </div>
        <div className="flex flex-wrap rounded-xl border border-slate-200 bg-slate-50 p-1">
          {(['athletes', 'coaches'] as const).map(option => (
            <button key={option} type="button" aria-pressed={tab === option} onClick={() => setTab(option)}
              className={`rounded-lg px-3 py-1.5 text-xs font-bold ${tab === option ? 'bg-white text-sky-700 shadow-xs' : 'text-slate-600 hover:text-slate-900'}`}>
              {option === 'athletes' ? 'Athletes & Progression' : 'Coaches'}
            </button>
          ))}
        </div>
      </header>
      {!resolvedClubId ? <p className="text-sm text-slate-600">Select a club to open Coach Console.</p> :
        tab === 'coaches' ? <CoachManagement key={scopeKey} clubId={resolvedClubId} branchId={resolvedBranchId} /> :
        <CoachRoster key={scopeKey} clubId={resolvedClubId} branchId={resolvedBranchId} />}
    </section>
  );
}

function CoachRoster({ clubId, branchId }: { clubId: string; branchId?: string }) {
  const [result, setResult] = useState<Awaited<ReturnType<typeof loadCoachRoster>>>();
  const [search, setSearch] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let cancelled = false;
    void loadCoachRoster({ clubId, branchId }).then(
      data => { if (!cancelled) setResult(data); },
      () => { if (!cancelled) setResult({ error: 'Unable to load the roster. Please try again.' }); },
    );
    return () => { cancelled = true; };
  }, [clubId, branchId, attempt]);

  if (!result) return <p role="status" className="text-sm text-slate-600">Loading roster…</p>;
  if ('error' in result) return (
    <div className="rounded-xl border border-slate-200 bg-white p-5 text-sm">
      <p role="alert">{result.error}</p>
      <button type="button" className="mt-3 font-semibold text-sky-700" onClick={() => {
        setResult(undefined);
        setAttempt(value => value + 1);
      }}>Try again</button>
    </div>
  );

  const query = search.trim().toLocaleLowerCase();
  const visibleMembers = result.members.filter(member =>
    member.full_name.toLocaleLowerCase().includes(query) ||
    member.member_no?.toLocaleLowerCase().includes(query) ||
    (member.branch_name || '').toLocaleLowerCase().includes(query)
  );

  return (
    <div className="rounded-xl border border-slate-200 bg-white shadow-sm">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 p-4">
        <label className="grid w-full max-w-sm gap-1 text-sm font-medium text-slate-700">
          Find a member
          <input type="search" value={search} onChange={event => setSearch(event.target.value)}
            placeholder="Name, member number, or dojo" className="min-h-11 rounded-lg border border-slate-300 px-3" />
        </label>
        <p className="text-sm text-slate-600">{result.members.length} active members</p>
      </div>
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
    </div>
  );
}
