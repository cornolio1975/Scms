'use client';

import { useState } from 'react';
import type { FormEvent } from 'react';
import { createClient } from '@/utils/supabase/client';

export default function AttendanceSignIn() {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const inputStyle = 'rounded-lg border border-slate-300 px-3 py-2';

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const form = new FormData(event.currentTarget);
    setPending(true);
    setError('');

    try {
      const { error: authError } = await createClient().auth.signInWithPassword({
        email: String(form.get('email') ?? '').trim(),
        password: String(form.get('password') ?? ''),
      });
      if (authError) {
        setError(authError.code === 'invalid_credentials'
          ? 'Check your email and password and try again.'
          : 'Could not sign in. Try again or ask your branch manager for help.');
        setPending(false);
        return;
      }
      window.location.reload();
    } catch {
      setError('Could not sign in. Try again or ask your branch manager for help.');
      setPending(false);
    }
  }

  return (
    <form onSubmit={signIn}>
      <fieldset disabled={pending} className="space-y-4">
        <p className="text-sm text-slate-600">Verify your SCMS account to record attendance on this page.</p>
        <label className="grid gap-1 text-sm font-medium">
          Email
          <input name="email" type="email" autoComplete="username" required className={inputStyle} />
        </label>
        <label className="grid gap-1 text-sm font-medium">
          Password
          <input name="password" type="password" autoComplete="current-password" required className={inputStyle} />
        </label>
        <button type="submit" className="rounded-lg bg-sky-700 px-4 py-2 font-semibold text-white disabled:opacity-60">
          {pending ? 'Verifying…' : 'Continue to attendance'}
        </button>
        {error && <p role="alert" className="text-sm text-rose-800">{error}</p>}
      </fieldset>
    </form>
  );
}
