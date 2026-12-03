'use client';

import { useEffect, useState, useTransition } from 'react';
import { assignTournamentCoach, loadDojoCoaches, loadTournamentCoaches, removeTournamentCoach, setDojoCoach } from '@/app/actions/coach-management';
import { type KarateTechTournament } from '@/lib/integrations/karateTech';
import MemberAvatar from '@/components/Member/MemberAvatar';

type DojoBoard = Awaited<ReturnType<typeof loadDojoCoaches>>;
type TournamentBoard = Awaited<ReturnType<typeof loadTournamentCoaches>>;
type Change = { ok?: boolean; error?: string };
const panel = 'space-y-4 rounded-2xl border border-slate-200 bg-white p-4 text-slate-900 sm:p-5';
const field = 'min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm';
const primary = 'rounded-lg bg-sky-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60';
const remove = 'rounded-lg px-3 py-2 text-sm font-semibold text-rose-800 disabled:opacity-60';

function useCoachChange() {
  const [revision, setRevision] = useState(0);
  const [feedback, setFeedback] = useState<{ message?: string; error?: string }>({});
  const [pending, startTransition] = useTransition();
  function change(action: () => Promise<Change>, message: string, clear?: () => void) {
    setFeedback({});
    startTransition(async () => {
      try {
        const result = await action();
        if (!result.ok) {
          setFeedback({ error: result.error || 'Could not confirm the change.' });
          return;
        }
        clear?.();
        setFeedback({ message });
        setRevision(value => value + 1);
      } catch {
        setFeedback({ error: 'Could not confirm the change. Try again.' });
      }
    });
  }
  return { revision, feedback, pending, change };
}

export default function CoachManagement({ clubId, branchId }: { clubId: string; branchId?: string }) {
  const [board, setBoard] = useState<DojoBoard>();
  const [studentId, setStudentId] = useState('');
  const [showTournaments, setShowTournaments] = useState(false);
  const { revision, feedback, pending, change } = useCoachChange();

  useEffect(() => {
    let active = true;
    void loadDojoCoaches({ clubId, branchId }).then(result => {
      if (active) setBoard(result);
    }).catch(() => {
      if (active) setBoard({ error: 'Unable to load dojo coaches.' });
    });
    return () => { active = false; };
  }, [clubId, branchId, revision]);

  const data = board && 'members' in board ? board : undefined;
  const coaches = data?.members?.filter(member => member.isCoach) ?? [];
  const eligible = data?.members?.filter(member => member.active && !member.isCoach) ?? [];

  return (
    <div className="space-y-5">
      <section className={panel}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-xl font-bold">Dojo coaches</h2>
          {data?.canAssignTournaments && <button type="button" className="text-sm font-semibold text-sky-800 underline"
            onClick={() => setShowTournaments(value => !value)} aria-expanded={showTournaments}>
            {showTournaments ? 'Hide tournament coaches' : 'Manage tournament coaches'}
          </button>}
        </div>
        {!board && <p role="status" className="text-sm text-slate-600">Loading dojo coaches…</p>}
        {board && 'error' in board && <p role="alert" className="text-sm text-rose-800">{board.error}</p>}
        {feedback.error && <p role="alert" className="text-sm text-rose-800">{feedback.error}</p>}
        {feedback.message && <p role="status" className="text-sm text-emerald-800">{feedback.message}</p>}
        {data?.canManage && eligible.length > 0 && (
          <form className="flex flex-wrap items-end gap-3" onSubmit={event => {
            event.preventDefault();
            change(() => setDojoCoach({ clubId, branchId }, studentId, true), 'Student assigned as a dojo coach.', () => setStudentId(''));
          }}>
            <label className="grid min-w-[14rem] flex-1 gap-1 text-sm font-medium">
              Student from this roster
              <select className={field} required value={studentId} disabled={pending} onChange={event => setStudentId(event.target.value)}>
                <option value="">Select an active student</option>
                {eligible.map(member => <option value={member.id} key={member.id}>
                  {member.name} · {member.memberNumber} · {member.branchName}
                </option>)}
              </select>
            </label>
            <button type="submit" disabled={!studentId || pending} className={primary}>Assign as coach</button>
          </form>
        )}
        {data && coaches.length === 0 && <p className="text-sm text-slate-600">No coaches assigned to this roster yet.</p>}
        {coaches.length > 0 && (
          <ul className="divide-y divide-slate-200 rounded-xl border border-slate-200 px-3">
            {coaches.map(coach => (
              <li key={coach.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
                <div className="flex items-center gap-3">
                  <MemberAvatar src={coach.photoUrl} gender={coach.gender} className="h-9 w-9 rounded-full" />
                  <div>
                    <strong>{coach.name}</strong>
                    <div className="text-slate-600">{coach.branchName}{!coach.active && ' · Inactive member'}</div>
                  </div>
                </div>
                {data?.canManage && <button type="button" disabled={pending} className={remove}
                  aria-label={`Remove coach assignment for ${coach.name}`}
                  onClick={() => change(() => setDojoCoach({ clubId, branchId }, coach.id, false),
                    'Dojo coach assignment removed.')}>Remove coach assignment</button>}
              </li>
            ))}
          </ul>
        )}
      </section>
      {showTournaments && data?.canAssignTournaments && <TournamentCoaches key={clubId} clubId={clubId} revisionHint={revision} />}
    </div>
  );
}

export function TournamentCoaches({ clubId, revisionHint }: { clubId: string; revisionHint?: number }) {
  const [board, setBoard] = useState<TournamentBoard>();
  const [tournaments, setTournaments] = useState<KarateTechTournament[]>([]);
  const [eventsLoaded, setEventsLoaded] = useState(false);
  const [eventsError, setEventsError] = useState(false);
  const [memberId, setMemberId] = useState('');
  const [tournamentId, setTournamentId] = useState('');
  const { revision, feedback, pending, change } = useCoachChange();

  useEffect(() => {
    let active = true;
    void loadTournamentCoaches(clubId).then(result => {
      if (active) setBoard(result);
    }).catch(() => {
      if (active) setBoard({ error: 'Unable to load tournament coaches.' });
    });
    return () => { active = false; };
  }, [clubId, revision, revisionHint]);

  useEffect(() => {
    let active = true;
    void fetch('/api/integration/karatetech/tournaments', { cache: 'no-store' }).then(async response => {
      const catalog = await response.json();
      if (!response.ok || !catalog.success || !Array.isArray(catalog.data?.tournaments)) {
        throw new Error('Tournament catalog unavailable');
      }
      const events: KarateTechTournament[] = catalog.data.tournaments;
      if (active) setTournaments(events.filter(event => ['published', 'open'].includes(String(event.status).toLowerCase())));
    }).catch(() => {
      if (active) setEventsError(true);
    }).finally(() => {
      if (active) setEventsLoaded(true);
    });
    return () => { active = false; };
  }, []);

  const data = board && 'coaches' in board ? board : undefined;
  const coaches = data?.coaches ?? [];
  const assignments = data?.assignments ?? [];
  const alreadyAssigned = assignments.some(record => record.tournamentId === tournamentId && record.memberId === memberId);

  return (
    <section className={panel}>
      <h2 className="text-xl font-bold">Tournament coaches</h2>
      <p className="text-sm text-slate-600">Assign dojo coaches to published KarateTech tournaments in the SCMS club roster.</p>
      {!board && <p role="status" className="text-sm text-slate-600">Loading tournament coaches…</p>}
      {board && 'error' in board && <p role="alert" className="text-sm text-rose-800">{board.error}</p>}
      {feedback.error && <p role="alert" className="text-sm text-rose-800">{feedback.error}</p>}
      {feedback.message && <p role="status" className="text-sm text-emerald-800">{feedback.message}</p>}
      {data && (
        <>
          {coaches.length === 0 && <p className="text-sm text-slate-600">Assign an active dojo coach before adding them to a tournament.</p>}
          {eventsError && <p role="alert" className="text-sm text-rose-800">Unable to load published tournaments.</p>}
          {eventsLoaded && !eventsError && tournaments.length === 0 && <p className="text-sm text-slate-600">No published tournaments are available.</p>}
          {coaches.length > 0 && !eventsLoaded && <p role="status" className="text-sm text-slate-600">Loading published tournaments…</p>}
          {coaches.length > 0 && tournaments.length > 0 && (
            <form className="flex flex-wrap items-end gap-3" onSubmit={event => {
              event.preventDefault();
              change(() => assignTournamentCoach(clubId, tournamentId, memberId), 'Tournament coach assigned.', () => setMemberId(''));
            }}>
              <label className="grid min-w-[13rem] flex-1 gap-1 text-sm font-medium">
                Tournament
                <select className={field} required value={tournamentId} disabled={pending} onChange={event => setTournamentId(event.target.value)}>
                  <option value="">Select a tournament</option>
                  {tournaments.map(event => <option key={event.tournamentId} value={event.tournamentId}>
                    {event.tournamentName} · {event.tournamentDate}
                  </option>)}
                </select>
              </label>
              <label className="grid min-w-[13rem] flex-1 gap-1 text-sm font-medium">
                Dojo coach
                <select className={field} required value={memberId} disabled={pending} onChange={event => setMemberId(event.target.value)}>
                  <option value="">Select a coach</option>
                  {coaches.map(coach => <option key={coach.id} value={coach.id}>{coach.name} · {coach.branchName}</option>)}
                </select>
              </label>
              <button type="submit" disabled={pending || !tournamentId || !memberId || alreadyAssigned}
                className={primary}>{alreadyAssigned ? 'Already assigned' : 'Assign to tournament'}</button>
            </form>
          )}
          {assignments.length === 0 ? <p className="text-sm text-slate-600">No tournament coach assignments yet.</p> : (
            <ul className="divide-y divide-slate-200 rounded-xl border border-slate-200 px-3">
              {assignments.map(assignment => (
                <li key={assignment.id} className="flex flex-wrap justify-between gap-3 py-3 text-sm">
                  <div>
                    <strong>{assignment.tournamentName}</strong>
                    <p>{assignment.coachName} · {assignment.branchName}</p>
                    <p className="text-slate-600">{assignment.tournamentDate}{!assignment.currentCoach && ' · Coach assignment needs review'}</p>
                  </div>
                  <button type="button" className={remove} disabled={pending}
                    aria-label={`Remove ${assignment.coachName} from ${assignment.tournamentName}`}
                    onClick={() => change(() => removeTournamentCoach(clubId, assignment.id), 'Tournament coach removed.')}>Remove</button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
