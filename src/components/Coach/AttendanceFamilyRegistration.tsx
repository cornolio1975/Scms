'use client';

import { useState, useTransition } from 'react';
import { saveAttendanceFamily } from '@/app/actions/attendance-family';

type RegistrationChild = {
  id: string;
  branch_id?: string | null;
  branch_name?: string | null;
  full_name: string;
  member_no: string;
};

export default function AttendanceFamilyRegistration({ clubId, members }: {
  clubId: string;
  members: RegistrationChild[];
}) {
  const dojos = new Map(members.flatMap(member => member.branch_id
    ? [[member.branch_id, member.branch_name || 'Assigned dojo'] as const]
    : []));
  const [selectedDojo, setSelectedDojo] = useState('');
  const [pending, startTransition] = useTransition();
  const [response, setResponse] = useState<Awaited<ReturnType<typeof saveAttendanceFamily>>>();
  const [copied, setCopied] = useState(false);
  const branchId = selectedDojo || (dojos.size === 1 ? [...dojos.keys()][0] : '');
  const inputStyle = 'min-h-10 rounded-lg border border-slate-300 px-3';

  return (
    <details className="rounded-xl border border-slate-200 bg-white p-4">
      <summary className="cursor-pointer text-sm font-semibold text-sky-800">Register a parent for QR attendance</summary>
      <form className="mt-4 space-y-3" onSubmit={event => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        setResponse(undefined);
        setCopied(false);
        startTransition(async () => {
          try {
            setResponse(await saveAttendanceFamily(form));
          } catch {
            setResponse({ error: 'Could not save the parent record.' });
          }
        });
      }}>
        <input type="hidden" name="clubId" value={clubId} />
        <fieldset className="grid gap-3 text-sm sm:grid-cols-2" disabled={pending}>
          <label className="grid gap-1">Parent or guardian name
            <input name="name" required maxLength={120} autoComplete="name" className={inputStyle} />
          </label>
          <label className="grid gap-1">Parent email
            <input name="email" type="email" required maxLength={254} autoComplete="email" className={inputStyle} />
          </label>
          <label className="grid gap-1">Parent phone number
            <input name="phone" type="tel" required maxLength={24} autoComplete="tel" className={inputStyle} />
          </label>
          <label className="grid gap-1">Last four digits of parent IC
            <input name="icLast4" required inputMode="numeric" pattern="[0-9]{4}" maxLength={4} className={inputStyle} />
          </label>
          <label className="grid gap-1 sm:col-span-2">Dojo
            <select name="branchId" required value={branchId} onChange={event => setSelectedDojo(event.target.value)} className={inputStyle}>
              <option value="">Select a dojo</option>
              {[...dojos].map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </select>
          </label>
          {branchId && (
            <fieldset key={branchId} className="max-h-52 overflow-y-auto rounded-lg border border-slate-200 p-3 sm:col-span-2">
              <legend className="px-1 font-medium">Children to link</legend>
              {members.filter(member => member.branch_id === branchId).map(member => (
                <label key={member.id} className="flex items-center gap-2 py-1.5">
                  <input type="checkbox" name="child" value={member.id} />
                  <span>{member.full_name} {member.member_no && <small className="text-slate-500">· {member.member_no}</small>}</span>
                </label>
              ))}
            </fieldset>
          )}
          <label className="flex items-center gap-2 sm:col-span-2">
            <input type="checkbox" name="replaceChildren" /> Replace existing child links with this selection and issue a new family code
          </label>
          <label className="flex items-center gap-2 sm:col-span-2">
            <input type="checkbox" name="replaceCode" /> Replace the family code for this email and dojo
          </label>
        </fieldset>
        <button type="submit" disabled={pending} className="min-h-11 rounded-lg bg-sky-700 px-4 font-semibold text-white disabled:opacity-60">
          {pending ? 'Saving…' : 'Save parent and link children'}
        </button>
        {response?.error && <p role="alert" className="text-sm text-rose-800">{response.error}</p>}
        {response?.success && (
          <div role="status" className="space-y-2 text-sm">
            <p>Parent saved and children linked.</p>
            {response.code && (
              <>
                <label className="grid max-w-sm gap-1">Family code to share privately with the parent
                  <input value={response.code} readOnly className={`${inputStyle} font-mono`} />
                </label>
                <button type="button" className="font-semibold text-sky-800" onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(response.code || '');
                    setCopied(true);
                  } catch {
                    setCopied(false);
                  }
                }}>{copied ? 'Copied' : 'Copy family code'}</button>
              </>
            )}
          </div>
        )}
      </form>
    </details>
  );
}
