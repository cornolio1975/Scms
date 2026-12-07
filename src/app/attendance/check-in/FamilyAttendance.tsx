'use client';

import { useState, useTransition } from 'react';
import { submitFamilyAttendanceQr } from '@/app/actions/attendance-family';
import { collectionDate } from '@/lib/club-operations';

type Child = { id: string; name: string };

export default function FamilyAttendance({ code, initiallyOpen = false }: { code: string; initiallyOpen?: boolean }) {
  const [credentials, setCredentials] = useState({ familyCode: '', digits: '' });
  const [children, setChildren] = useState<Child[]>([]);
  const [childId, setChildId] = useState('');
  const [result, setResult] = useState<Awaited<ReturnType<typeof submitFamilyAttendanceQr>>>();
  const [pending, startTransition] = useTransition();
  const field = 'min-h-11 rounded-lg border border-slate-300 px-3';
  const button = 'min-h-11 rounded-lg bg-sky-700 px-4 text-sm font-semibold text-white disabled:opacity-60';

  function run(action: 'lookup' | 'in' | 'out') {
    if (pending) return;
    setResult(undefined);
    if (action === 'lookup') {
      setChildren([]);
      setChildId('');
    }
    startTransition(async () => {
      try {
        const response = await submitFamilyAttendanceQr({ qr: code, ...credentials }, action, childId || undefined);
        if (response.children) {
          setChildren(response.children);
          setChildId(response.children.length === 1 ? response.children[0].id : '');
        }
        setResult(response);
      } catch {
        setResult({ error: 'Could not confirm attendance. Please try again.' });
      }
    });
  }

  function update(fieldName: 'familyCode' | 'digits', value: string) {
    setCredentials(previous => ({ ...previous, [fieldName]: value }));
    setChildren([]);
    setChildId('');
    setResult(undefined);
  }

  return (
    <details open={initiallyOpen || undefined} className="rounded-xl border border-slate-200 p-4">
      <summary className="cursor-pointer font-semibold text-sky-800">My child · Family code</summary>
      <form className="mt-3 space-y-3" onSubmit={event => { event.preventDefault(); run('lookup'); }}>
        <fieldset disabled={pending} className="grid gap-3 text-sm">
          <label className="grid gap-1">Private family code from your dojo
            <input className={field} autoComplete="off" autoCapitalize="none" spellCheck={false} type="password"
              required value={credentials.familyCode} onChange={event => update('familyCode', event.target.value)} />
          </label>
          <label className="grid gap-1">Last four digits of your registered IC or phone number
            <input className={field} autoComplete="off" inputMode="numeric" type="password" required pattern="[0-9]{4}"
              maxLength={4} value={credentials.digits} onChange={event => update('digits', event.target.value.replace(/[^0-9]/g, ''))} />
          </label>
          <button type="submit" className={button}>{pending ? 'Please wait…' : 'Find my children'}</button>
        </fieldset>
      </form>
      {!!children.length && (
        <div className="mt-4 space-y-3">
          <label className="grid gap-1 text-sm">Choose your child
            <select className={field} value={childId} disabled={pending} onChange={event => {
              setChildId(event.target.value);
              setResult(undefined);
            }}>
              <option value="">Select a child</option>
              {children.map(child => <option key={child.id} value={child.id}>{child.name}</option>)}
            </select>
          </label>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={button} disabled={!childId || pending} onClick={() => run('in')}>Check in</button>
            <button type="button" className={button} disabled={!childId || pending} onClick={() => {
              if (window.confirm('Check out the selected child now?')) run('out');
            }}>Check out</button>
          </div>
        </div>
      )}
      {result?.error && <p role="alert" className="mt-3 text-sm text-rose-800">{result.error}</p>}
      {result?.message && (
        <div role="status" className="mt-3 text-sm text-emerald-800">
          <p>{result.message}</p>
          {result.checkedInAt && <p>Check-in · {collectionDate(result.checkedInAt)} MYT</p>}
          {result.checkedOutAt && <p>Check-out · {collectionDate(result.checkedOutAt)} MYT</p>}
        </div>
      )}
    </details>
  );
}
