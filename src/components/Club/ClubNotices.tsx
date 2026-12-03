'use client';

import { useEffect, useState, useTransition } from 'react';
import { loadClubNotices, publishClubNotice, withdrawClubNotice } from '@/app/actions/club-notices';

type Board = Extract<Awaited<ReturnType<typeof loadClubNotices>>, { notices: unknown }>;
const actionStyle = 'rounded-lg bg-sky-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60';

export default function ClubNotices({ clubId, branchId }: { clubId: string; branchId?: string }) {
  const [board, setBoard] = useState<Board>();
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [submissionId, setSubmissionId] = useState<string>();
  const [revision, setRevision] = useState(0);
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    let current = true;
    void loadClubNotices({ clubId, branchId }).then(result => {
      if (!current) return;
      if ('notices' in result && result.notices) setBoard(result);
      else {
        setBoard(undefined);
        setError(result.error || 'Unable to load notices.');
      }
    }).catch(() => {
      if (current) setError('Unable to load notices.');
    });
    return () => { current = false; };
  }, [clubId, branchId, revision]);

  function changeNotice(action: () => Promise<{ error: string } | { ok: boolean }>, success: string, complete?: () => void) {
    setError('');
    setMessage('');
    startTransition(async () => {
      try {
        const result = await action();
        if ('error' in result) {
          setError(result.error);
          return;
        }
        complete?.();
        setRevision(previous => previous + 1);
        setMessage(success);
      } catch {
        setError('Could not confirm the change. Try again.');
      }
    });
  }

  return (
    <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 text-slate-900">
      <h2 className="text-xl font-bold">Club notices</h2>
      {error && <div className="text-sm text-rose-800" role="alert">{error}{!board &&
        <button type="button" className="ml-3 font-semibold underline" onClick={() => {
          setError('');
          setRevision(value => value + 1);
        }}>Retry</button>}</div>}
      {message && <p role="status" className="text-sm text-emerald-800">{message}</p>}
      {!board && !error && <p role="status" className="text-sm text-slate-600">Loading notices…</p>}
      {board?.canManage && (
        <details className="rounded-xl border border-slate-200 bg-slate-50 p-4">
          <summary className="cursor-pointer text-sm font-semibold text-sky-800">New notice · {board.audience}</summary>
          <form className="mt-3 grid gap-3" onSubmit={event => {
            event.preventDefault();
            const id = submissionId || crypto.randomUUID();
            setSubmissionId(id);
            changeNotice(() => publishClubNotice({ clubId, branchId }, { id, title, body }), 'Notice published.', () => {
              setSubmissionId(undefined);
              setTitle('');
              setBody('');
            });
          }}>
            <label className="grid gap-1 text-sm font-semibold">
              Title
              <input required maxLength={120} disabled={pending} value={title}
                onChange={event => { setTitle(event.target.value); setSubmissionId(undefined); }}
                className="rounded-lg border border-slate-300 bg-white px-3 py-2" />
            </label>
            <label className="grid gap-1 text-sm font-semibold">
              Message
              <textarea required rows={4} maxLength={2000} disabled={pending} value={body}
                onChange={event => { setBody(event.target.value); setSubmissionId(undefined); }}
                className="rounded-lg border border-slate-300 bg-white px-3 py-2" />
            </label>
            <button type="submit" disabled={pending} className={`${actionStyle} justify-self-start`}>Publish notice</button>
          </form>
        </details>
      )}
      {board && !board.notices.length && <p className="text-sm text-slate-600">No active notices.</p>}
      {board?.notices.map(notice => (
        <article key={notice.id} className="space-y-2 border-t border-slate-200 pt-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h3 className="break-words font-semibold">{notice.title}</h3>
              <p className="text-xs text-slate-600">{notice.audience} · {new Intl.DateTimeFormat('en-MY', {
                dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kuala_Lumpur',
              }).format(new Date(notice.published_at))} MYT</p>
            </div>
            {notice.canWithdraw && <button type="button" disabled={pending}
              className="text-sm font-semibold text-rose-800 disabled:opacity-60" onClick={() => {
                if (window.confirm('Withdraw this notice? It will disappear for members.')) {
                  changeNotice(() => withdrawClubNotice({ clubId, branchId: notice.branch_id ?? undefined }, notice.id),
                    'Notice withdrawn.');
                }
              }}>Withdraw</button>}
          </div>
          <p className="whitespace-pre-wrap break-words text-sm text-slate-700">{notice.body}</p>
        </article>
      ))}
    </section>
  );
}
