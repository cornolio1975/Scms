'use client';

import MemberAvatar from '@/components/Member/MemberAvatar';
import { useEffect, useRef, useState, useTransition } from 'react';
import {
  findAttendanceStudents, linkAttendanceParent, recordAttendanceWithQr, saveAttendancePhoto,
} from '@/app/actions/attendance-qr';
import type { AttendanceMode } from '@/app/actions/attendance-qr';
import { collectionDate } from '@/lib/club-operations';

type LookupResult = Awaited<ReturnType<typeof findAttendanceStudents>>;
type Student = NonNullable<LookupResult['students']>[number];
type Response = { error?: string; message?: string; checkedInAt?: string | null; checkedOutAt?: string | null };
const primary = 'rounded-lg bg-sky-700 px-4 py-2 font-semibold text-white disabled:opacity-60';
const secondary = 'rounded-lg border border-sky-700 px-4 py-2 font-semibold text-sky-800 disabled:opacity-60';
const inputStyle = 'rounded-lg border border-slate-300 px-3 py-2';

async function photoFile(file: File) {
  const image = await createImageBitmap(file);
  try {
    const ratio = Math.min(1, 640 / Math.max(image.width, image.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.width * ratio));
    canvas.height = Math.max(1, Math.round(image.height * ratio));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Image conversion unavailable');
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('Invalid image')), 'image/jpeg', 0.82);
    });
  } finally {
    image.close();
  }
}

export default function CheckInForm({ code, canAssist }: { code: string; canAssist: boolean }) {
  const [digits, setDigits] = useState('');
  const [mode, setMode] = useState<AttendanceMode>('self');
  const [pending, startTransition] = useTransition();
  const [lookupError, setLookupError] = useState('');
  const [students, setStudents] = useState<Student[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [receipt, setReceipt] = useState<Response>();
  const [parentEmail, setParentEmail] = useState('');
  const [profileFeedback, setProfileFeedback] = useState<Response>();
  const digitInput = useRef<HTMLInputElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);

  const scan = { code, digits, mode };
  const assisted = mode === 'staff';
  const selected = students.find(student => student.id === selectedId);
  const hasMatches = students.length > 0;

  useEffect(() => {
    if (hasMatches && dialog.current && !dialog.current.open) dialog.current.showModal();
  }, [hasMatches]);

  function resetAttendance() {
    dialog.current?.close();
    setStudents([]);
    setSelectedId('');
    setDigits('');
    setLookupError('');
    setReceipt(undefined);
    setProfileFeedback(undefined);
    setParentEmail('');
  }

  function cancelAttendance() {
    resetAttendance();
    digitInput.current?.focus();
  }

  function closeAttendance() {
    resetAttendance();
    window.location.replace('https://spsportdatasolution.org/clubs/senshi_goju-ryu/');
  }

  function lookup(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLookupError('');
    startTransition(async () => {
      try {
        const result = await findAttendanceStudents(scan);
        if (result.students?.length) {
          setStudents(result.students);
          setSelectedId(result.students.length === 1 ? result.students[0].id : '');
        } else setLookupError(result.error || 'No matching student.');
      } catch {
        setLookupError('Could not find the student. Try again.');
      }
    });
  }

  function record(direction: 'in' | 'out') {
    if (!selected || pending || receipt?.message) return;
    if (direction === 'out' && !window.confirm(`Check out ${selected.name} now?`)) return;
    startTransition(async () => {
      try {
        setReceipt(await recordAttendanceWithQr(scan, selected.id, direction));
      } catch {
        setReceipt({ error: 'Could not confirm attendance. Try again.' });
      }
    });
  }

  function uploadPhoto(file: File) {
    if (!selected) return;
    setProfileFeedback(undefined);
    startTransition(async () => {
      try {
        const form = new FormData();
        form.set('photo', await photoFile(file), 'attendance.jpg');
        const result = await saveAttendancePhoto(scan, selected.id, form);
        if ('photo' in result) {
          setStudents(current => current.map(student =>
            student.id === selected.id ? { ...student, photo: result.photo ?? null } : student));
        }
        setProfileFeedback(result);
      } catch {
        setProfileFeedback({ error: 'Could not read the image. Try a JPG or PNG photo.' });
      }
    });
  }

  function linkParent(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected) return;
    setProfileFeedback(undefined);
    startTransition(async () => {
      try {
        const result = await linkAttendanceParent(scan, selected.id, parentEmail);
        setProfileFeedback(result);
        if ('message' in result) setParentEmail('');
      } catch {
        setProfileFeedback({ error: 'Could not link the parent account.' });
      }
    });
  }

  return (
    <>
      <form className="space-y-4" onSubmit={lookup}>
        <fieldset className="space-y-2" disabled={pending}>
          <legend className="text-sm font-medium">Attendance mode</legend>
          <div className="grid gap-2 sm:grid-cols-3">
            {([
              ['self', 'Myself'],
              ['parent', 'My child'],
              ['staff', 'Staff assistance'],
            ] as const).map(([value, label]) => (
              <button key={value} type="button" aria-pressed={mode === value}
                disabled={value === 'staff' && !canAssist}
                className={`${mode === value ? primary : secondary} min-h-11`}
                onClick={() => {
                  if (mode === value) return;
                  resetAttendance();
                  setMode(value);
                }}>
                {label}
              </button>
            ))}
          </div>
        </fieldset>
        <label className="grid gap-1 text-sm font-medium">
          {mode === 'parent' ? 'Last four digits of your registered IC or phone number'
            : mode === 'self' ? 'Last four digits of your registered ID'
            : 'Last four digits of the student’s registered ID'}
          <input ref={digitInput} className={inputStyle} value={digits} inputMode="numeric" type="password" pattern="[0-9]{4}"
            maxLength={4} autoComplete="off" required disabled={pending}
            onChange={event => setDigits(event.target.value.replace(/[^0-9]/g, '').slice(0, 4))} />
        </label>
        <div className="flex flex-wrap gap-2">
          <button className={`${primary} min-h-11`} type="submit" disabled={pending || digits.length !== 4}>
            {pending && !hasMatches ? 'Checking…' : mode === 'parent' ? 'Find my children' : mode === 'self' ? 'Find my record' : 'Find student'}
          </button>
          <button type="button" className={`${secondary} min-h-11`} onClick={cancelAttendance} disabled={pending}>
            Cancel
          </button>
          <button type="button" className={`${secondary} min-h-11`} onClick={closeAttendance} disabled={pending}>
            Close
          </button>
        </div>
        {lookupError && <p role="alert" className="text-sm text-rose-800">{lookupError}</p>}
      </form>

      {hasMatches && (
        <dialog ref={dialog} aria-labelledby="student-preview-title"
          onCancel={event => { event.preventDefault(); if (!pending) cancelAttendance(); }}
          className="m-auto max-h-[90vh] w-[calc(100%-2rem)] max-w-md overflow-y-auto rounded-2xl border border-slate-200 bg-white p-5 text-slate-900 shadow-lg backdrop:bg-slate-900/40">
          <div className="space-y-4">
            <div className="flex items-start justify-between gap-3">
              <h2 id="student-preview-title" className="text-lg font-bold">
              {receipt?.message ? 'Attendance confirmation' : 'Confirm student'}
            </h2>
              {!receipt?.message && (
                <button type="button" disabled={pending} onClick={cancelAttendance} className="min-h-11 text-sm font-semibold text-sky-800">
                  Cancel
                </button>
              )}
            </div>
            {students.length > 1 && !receipt?.message && (
              <label className="grid gap-1 text-sm font-medium">
                {mode === 'parent' ? 'Choose your child.' : 'Several students match. Choose the correct student.'}
                <select className={inputStyle} value={selectedId} disabled={pending} onChange={event => {
                  setSelectedId(event.target.value);
                  setReceipt(undefined);
                  setProfileFeedback(undefined);
                  setParentEmail('');
                }}>
                  <option value="">Select a student</option>
                  {students.map(student => <option key={student.id} value={student.id}>
                    {student.name} · {student.memberNumber}
                  </option>)}
                </select>
              </label>
            )}
            {selected && (
              <>
                <div className="flex items-center gap-4 rounded-xl border border-slate-200 bg-slate-50 p-3">
                  <MemberAvatar gender={selected.gender} src={selected.photo}
                    alt="Student photo" className="h-20 w-20 rounded-xl" />
                  <div className="min-w-0">
                    <p className="break-words font-semibold">{selected.name}</p>
                    <p className="text-sm text-slate-600">{selected.branch}</p>
                    <p className="text-xs text-slate-600">{selected.memberNumber}</p>
                  </div>
                </div>
                {!receipt?.message && (
                  <div className="flex flex-wrap gap-3">
                    <button type="button" disabled={pending} onClick={() => record('in')} className={primary}>Check in</button>
                    <button type="button" disabled={pending} onClick={() => record('out')} className={secondary}>Check out</button>
                  </div>
                )}
                {receipt?.error && <p role="alert" className="text-sm text-rose-800">{receipt.error}</p>}
                {receipt?.message && (
                  <div className="space-y-3 text-sm">
                    <div role="status" className="space-y-1">
                      <p className="font-semibold text-emerald-800">{receipt.message}</p>
                      {receipt.checkedInAt && <p>Check-in · {collectionDate(receipt.checkedInAt)} MYT</p>}
                      {receipt.checkedOutAt && <p>Check-out · {collectionDate(receipt.checkedOutAt)} MYT</p>}
                      <p className="text-slate-600">For a correction, contact your branch manager or club admin.</p>
                    </div>
                    <button type="button" disabled={pending} onClick={closeAttendance} className={`${primary} w-full`}>
                      Close
                    </button>
                    {mode === 'parent' && students.length > 1 && (
                      <button type="button" className={secondary} onClick={() => {
                        setReceipt(undefined);
                        setSelectedId('');
                      }}>
                        Choose another child
                      </button>
                    )}
                  </div>
                )}

                {assisted && !receipt?.message && (
                  <details className="space-y-3 rounded-lg border border-slate-200 p-3 text-sm">
                    <summary className="cursor-pointer font-semibold text-sky-800">Manage attendance profile</summary>
                    <label className="grid gap-1 font-medium">
                      Take or upload a student photo
                      <input type="file" accept="image/*" disabled={pending} onChange={event => {
                        const file = event.target.files?.[0];
                        event.target.value = '';
                        if (file) uploadPhoto(file);
                      }} className="max-w-full text-sm" />
                    </label>
                    {selected.canLinkParent && (
                      <form className="space-y-2" onSubmit={linkParent}>
                        <p className="text-slate-600">Verify the guardian’s relationship before granting attendance access.</p>
                        <label className="grid gap-1 font-medium">
                          Parent’s SCMS email
                          <input type="email" maxLength={254} required value={parentEmail} disabled={pending}
                            onChange={event => setParentEmail(event.target.value)} className={inputStyle} />
                        </label>
                        <button type="submit" disabled={pending} className={secondary}>Link parent account</button>
                      </form>
                    )}
                    {profileFeedback?.error && <p role="alert" className="text-rose-800">{profileFeedback.error}</p>}
                    {profileFeedback?.message && <p role="status" className="text-emerald-800">{profileFeedback.message}</p>}
                  </details>
                )}
              </>
            )}
            {pending && <p role="status" className="text-sm text-slate-600">Saving…</p>}
          </div>
        </dialog>
      )}
    </>
  );
}
