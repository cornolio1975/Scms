'use client';

import { useState, useTransition } from 'react';
import { checkInWithQr } from '@/app/actions/attendance-qr';

export default function CheckInForm({ code }: { code: string }) {
  const [pending, startTransition] = useTransition();
  const [result, setResult] = useState<{ message?: string; error?: string }>();

  return (
    <>
      {!result?.message && <button type="button" disabled={pending}
        className="rounded-lg bg-sky-700 px-4 py-2 font-semibold text-white disabled:opacity-60"
        onClick={() => startTransition(async () => {
          try {
            setResult(await checkInWithQr(code));
          } catch {
            setResult({ error: 'Could not confirm attendance. Try again.' });
          }
        })}>
        {pending ? 'Checking in…' : 'Mark me present'}
      </button>}
      {result?.message && <p role="status" className="text-emerald-800">{result.message}</p>}
      {result?.error && <p role="alert" className="text-rose-800">{result.error}</p>}
    </>
  );
}
