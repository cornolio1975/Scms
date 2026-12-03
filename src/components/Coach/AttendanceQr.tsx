'use client';

import { useState, useTransition } from 'react';
import { QrCode } from 'lucide-react';
import QRCode from 'qrcode';
import { createAttendanceQr } from '@/app/actions/attendance-qr';

export default function AttendanceQr({ clubId, branchId, date, scopeLabel, onRefresh }: {
  clubId: string;
  branchId?: string;
  date: string;
  scopeLabel: string;
  onRefresh: () => void;
}) {
  const [pending, startTransition] = useTransition();
  const [qr, setQr] = useState<{ image: string; url: string; expiresAt: string }>();
  const [error, setError] = useState('');

  function generate() {
    setError('');
    startTransition(async () => {
      try {
        const result = await createAttendanceQr({ clubId, branchId }, date);
        if ('error' in result) {
          setError(result.error || 'Could not generate an attendance QR code.');
          return;
        }
        const url = new URL('/attendance/check-in', window.location.origin);
        url.searchParams.set('code', result.token);
        const image = await QRCode.toDataURL(url.href, { width: 320, margin: 4 });
        setQr({ image, url: url.href, expiresAt: result.expiresAt });
      } catch {
        setError('Could not generate an attendance QR code. Try again.');
      }
    });
  }

  return (
    <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" onClick={generate} disabled={pending}
          className="inline-flex items-center gap-2 rounded-lg bg-sky-700 px-3 py-2 text-sm font-semibold text-white disabled:opacity-60">
          <QrCode size={16} /> {pending ? 'Generating…' : qr ? 'Generate a new QR code' : 'Generate attendance QR code'}
        </button>
        <button type="button" onClick={onRefresh} className="px-2 py-2 text-sm font-semibold text-sky-800">
          Refresh roster
        </button>
      </div>
      {qr && (
        <div className="flex flex-wrap items-center gap-4">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={qr.image} alt={`Attendance check-in QR code for ${scopeLabel}`} width={240} height={240} />
          <div className="space-y-2 text-sm text-slate-700">
            <p className="font-semibold">{scopeLabel}</p>
            <p>Members scan the code and sign in to mark themselves present.</p>
            <p>Expires at {new Intl.DateTimeFormat('en-MY', { timeStyle: 'short', timeZone: 'Asia/Kuala_Lumpur' })
              .format(new Date(qr.expiresAt))} MYT or at midnight, whichever comes first.</p>
            <a href={qr.url} target="_blank" rel="noreferrer" className="font-semibold text-sky-800 underline">
              Open check-in link
            </a>
          </div>
        </div>
      )}
      {error && <p role="alert" className="text-sm text-rose-800">{error}</p>}
    </section>
  );
}
