'use client';

import { useState, useTransition } from 'react';
import { recordAttendanceWithQr } from '@/app/actions/attendance-qr';
import { collectionDate } from '@/lib/club-operations';

export default function CheckInForm({ code }: { code: string }) {
  const [pending, startTransition] = useTransition();
  const [result, setResult] = useState<Awaited<ReturnType<typeof recordAttendanceWithQr>>>();

  function record(direction: 'in' | 'out') {
    startTransition(async () => {
      try {
        setResult(await recordAttendanceWithQr(code, direction));
      } catch {
        setResult({ error: 'Could not confirm attendance. Try again.' });
      }
    });
  }

  return (
    <>
      <div className="flex flex-wrap gap-3">
        <button type="button" disabled={pending} onClick={() => record('in')}
          className="rounded-lg bg-sky-700 px-4 py-2 font-semibold text-white disabled:opacity-60">
          Check in
        </button>
        <button type="button" disabled={pending} onClick={() => record('out')}
          className="rounded-lg border border-sky-700 px-4 py-2 font-semibold text-sky-800 disabled:opacity-60">
          Check out
        </button>
      </div>
      {pending && <p role="status">Recording attendance…</p>}
      {result && ('error' in result ? <p role="alert" className="text-rose-800">{result.error}</p> : (
        <>
          <p role="status" className="text-emerald-800">{result.message}</p>
          {result.checkedInAt && <p className="text-sm">Check-in · {collectionDate(result.checkedInAt)} MYT</p>}
          {result.checkedOutAt && <p className="text-sm">Check-out · {collectionDate(result.checkedOutAt)} MYT</p>}
        </>
      ))}
    </>
  );
}
