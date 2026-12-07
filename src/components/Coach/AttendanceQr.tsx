'use client';

import { useState, useTransition } from 'react';
import { QrCode } from 'lucide-react';
import QRCode from 'qrcode';
import { getAttendanceQr } from '@/app/actions/attendance-qr';

export default function AttendanceQr({ clubId, branchId, scopeLabel, onRefresh, refreshDisabled }: {
  clubId: string;
  branchId?: string;
  scopeLabel: string;
  onRefresh: () => void;
  refreshDisabled: boolean;
}) {
  const [pending, startTransition] = useTransition();
  const [qr, setQr] = useState<{ image: string; url: string }>();
  const [error, setError] = useState('');

  function generate() {
    setError('');
    startTransition(async () => {
      try {
        const result = await getAttendanceQr({ clubId, branchId });
        if ('error' in result) {
          setError(result.error || 'Could not generate an attendance QR code.');
          return;
        }
        const url = new URL('/attendance/check-in', window.location.origin);
        url.searchParams.set('code', result.token);
        const image = await QRCode.toDataURL(url.href, { width: 320, margin: 4 });
        setQr({ image, url: url.href });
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
          <QrCode size={16} /> {pending ? 'Loading…' : 'Show permanent attendance QR'}
        </button>
        <button type="button" onClick={onRefresh} disabled={refreshDisabled} className="px-2 py-2 text-sm font-semibold text-sky-800 disabled:opacity-60">
          Refresh roster
        </button>
      </div>
      {qr && (
        <div className="flex flex-wrap items-center gap-4">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={qr.image} alt={`Attendance QR code for ${scopeLabel}`} width={240} height={240} />
          <div className="space-y-2 text-sm text-slate-700">
            <p className="font-semibold">{scopeLabel}</p>
            <p>Print once for this roster. Students, linked parents and authorized staff use the same QR.</p>
            <div className="flex flex-wrap gap-3 font-semibold text-sky-800 underline">
              <a href={qr.image} download="scms-attendance-qr.png">Download QR for printing</a>
              <a href={qr.url} target="_blank" rel="noreferrer">Open attendance link</a>
            </div>
          </div>
        </div>
      )}
      {error && <p role="alert" className="text-sm text-rose-800">{error}</p>}
    </section>
  );
}
