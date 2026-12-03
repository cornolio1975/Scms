'use client';

import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { MessageCircle, Printer, Receipt } from 'lucide-react';
import { loadFeeCollections, saveFeeCollection } from '@/app/actions/club-operations';
import PaymentReports from './PaymentReports';
import { useAuth } from '@/context/AuthContext';
import { collectionDate, invoiceNumber, money, paymentMethods, whatsappNumber } from '@/lib/club-operations';
import type { Collection, PaymentMethod } from '@/lib/club-operations';

interface FinanceModuleProps {
  clubId?: string;
  branchId?: string;
}

type PaymentMember = {
  id: string; full_name: string; member_no: string; phone: string | null; guardian_phone: string | null;
};

const field = 'mt-1 block min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900';
const primary = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-sky-700 px-4 text-sm font-semibold text-white hover:bg-sky-800 disabled:opacity-50';

export default function FinanceModule({ clubId, branchId }: FinanceModuleProps) {
  const { activeClub, activeBranch } = useAuth();
  const [tab, setTab] = useState<'payments' | 'reports'>('payments');
  const resolvedClubId = clubId || activeClub?.id;
  const resolvedBranchId = branchId === '__ALL__' ? undefined : branchId || activeBranch?.id;

  return (
    <section className="space-y-5 pb-10">
      <header className="border-b border-slate-200 pb-5">
        <h1 className="flex items-center gap-2 text-2xl font-bold text-slate-950">
          <Receipt size={23} className="text-sky-700" /> Fee & Payment Collection
        </h1>
        <div role="group" aria-label="Fee and payment views" className="mt-4 flex flex-wrap gap-2">
          {(['payments', 'reports'] as const).map(view => (
            <button key={view} type="button" aria-pressed={tab === view} onClick={() => setTab(view)}
              className={`min-h-11 rounded-lg border px-4 text-sm font-semibold ${tab === view
                ? 'border-sky-700 bg-sky-700 text-white' : 'border-slate-300 bg-white text-slate-700'}`}>
              {view === 'payments' ? 'Payments' : 'Payment Reports'}
            </button>
          ))}
        </div>
      </header>
      {resolvedClubId ? (
        <>
          <div hidden={tab !== 'payments'}>
            <Collections key={JSON.stringify([resolvedClubId, resolvedBranchId])}
              clubId={resolvedClubId} branchId={resolvedBranchId} />
          </div>
          {tab === 'reports' && (
            <PaymentReports key={JSON.stringify([resolvedClubId, resolvedBranchId])}
              clubId={resolvedClubId} branchId={resolvedBranchId} />
          )}
        </>
      ) : <p className="text-sm text-slate-600">Select a club to view payments.</p>}
    </section>
  );
}

function Collections({ clubId, branchId }: { clubId: string; branchId?: string }) {
  const [members, setMembers] = useState<PaymentMember[]>([]);
  const [clubName, setClubName] = useState('');
  const [collections, setCollections] = useState<Collection[]>([]);
  const [page, setPage] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [loadError, setLoadError] = useState('');
  const [saveError, setSaveError] = useState('');
  const [saving, setSaving] = useState(false);
  const [selected, setSelected] = useState<Collection | null>(null);
  const [phone, setPhone] = useState('');
  const [memberId, setMemberId] = useState('');
  const [memberSearch, setMemberSearch] = useState('');
  const paymentId = useRef<string | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const result = await loadFeeCollections({ clubId, branchId }, page);
        if (cancelled) return;
        if ('collections' in result) {
          setCollections(result.collections);
          setHasMore(result.hasMore);
          if ('members' in result) setMembers(result.members);
          if ('clubName' in result) setClubName(result.clubName);
          setLoaded(true);
        } else setLoadError(result.error);
      } catch {
        if (!cancelled) setLoadError('Unable to load payment collections.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => { cancelled = true; };
  }, [clubId, branchId, page, attempt]);

  useEffect(() => {
    if (selected && dialog.current && !dialog.current.open) dialog.current.showModal();
  }, [selected]);

  function refresh(nextPage: number) {
    setLoadError('');
    setLoading(true);
    setPage(nextPage);
    setAttempt(previous => previous + 1);
  }

  function openInvoice(collection: Collection) {
    const member = members.find(entry => entry.id === collection.member_id);
    setPhone([member?.guardian_phone, member?.phone].find(value => value && whatsappNumber(value)) || '');
    setSelected(collection);
  }

  async function collect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const form = event.currentTarget;
    const values = new FormData(form);
    const amount = String(values.get('amount') || '');
    if (!/^\d{1,6}(\.\d{1,2})?$/.test(amount)) {
      setSaveError('Enter a valid MYR amount with up to two decimal places.');
      return;
    }
    setSaving(true);
    setSaveError('');
    try {
      paymentId.current ||= crypto.randomUUID();
      const result = await saveFeeCollection({ clubId, branchId }, {
        id: paymentId.current, memberId,
        description: String(values.get('description') || ''),
        amountSen: Math.round(Number(amount) * 100),
        method: values.get('method') as PaymentMethod,
        reference: String(values.get('reference') || ''),
      });
      if ('collection' in result) {
        paymentId.current = null;
        form.reset();
        setMemberId('');
        setMemberSearch('');
        openInvoice(result.collection);
        refresh(0);
      } else setSaveError(result.error || 'Unable to save this payment.');
    } catch {
      setSaveError('Could not confirm the payment. Retry this form to check the same submission.');
    } finally {
      setSaving(false);
    }
  }

  const number = whatsappNumber(phone);
  const query = memberSearch.trim().toLocaleLowerCase();
  const visibleMembers = members.filter(member => member.id === memberId ||
    member.full_name.toLocaleLowerCase().includes(query) || member.member_no?.toLocaleLowerCase().includes(query));
  const message = selected ? [
    clubName, `Paid invoice ${invoiceNumber(selected)}`, '',
    `Member: ${selected.member_name}`, `For: ${selected.description}`,
    `Paid: ${money(selected.amount_sen)}`, `Method: ${selected.method}`,
    `Date: ${collectionDate(selected.collected_at)} (MYT)`,
    ...(selected.reference ? [`Reference: ${selected.reference}`] : []),
    'Balance due: RM 0.00',
  ].join('\n') : '';

  return (
    <div className="grid items-start gap-5 xl:grid-cols-[minmax(19rem,1fr)_minmax(0,2fr)]">
      <form onSubmit={collect} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
        <h2 className="mb-4 text-base font-semibold text-slate-950">Record a payment</h2>
        <fieldset disabled={saving || !loaded} className="space-y-3 text-sm font-medium text-slate-700">
          <label className="block">Find a member
            <input type="search" value={memberSearch} onChange={event => setMemberSearch(event.target.value)}
              placeholder="Name or member number" className={field} />
          </label>
          <label className="block">Member
            <select value={memberId} required onChange={event => setMemberId(event.target.value)} className={field}>
              <option value="">{visibleMembers.length ? 'Select a member' : 'No members found'}</option>
              {visibleMembers.map(member => <option key={member.id} value={member.id}>
                {member.full_name}{member.member_no ? ` · ${member.member_no}` : ''}
              </option>)}
            </select>
          </label>
          <label className="block">Payment for
            <input name="description" required maxLength={160} placeholder="e.g. December training fee" className={field} />
          </label>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-1 2xl:grid-cols-2">
            <label className="block">Amount (MYR)
              <input name="amount" type="number" inputMode="decimal" min="0.01" max="999999.99"
                step="0.01" required placeholder="0.00" className={field} />
            </label>
            <label className="block">Payment method
              <select name="method" className={field}>
                {paymentMethods.map(method => <option key={method}>{method}</option>)}
              </select>
            </label>
          </div>
          <label className="block">Transaction reference <span className="text-slate-500">(optional)</span>
            <input name="reference" maxLength={100} className={field} />
          </label>
          {saveError && <p role="alert" className="text-rose-700">{saveError}</p>}
          <button type="submit" disabled={!members.length} className={`${primary} w-full`}>
            {saving ? 'Saving payment…' : 'Save & issue invoice'}
          </button>
        </fieldset>
      </form>

      <div className="min-w-0 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
        <div className="border-b border-slate-200 p-4 sm:p-5">
          <h2 className="text-base font-semibold text-slate-950">Payment history</h2>
        </div>
        {loadError && <div role="alert" className="flex flex-wrap gap-3 p-4 text-sm text-rose-700">
          {loadError} <button type="button" onClick={() => refresh(page)} className="font-semibold underline">Try again</button>
        </div>}
        {loading && <p role="status" className="p-4 text-sm text-slate-600">Loading payments…</p>}
        {!loading && !loadError && !collections.length && <p className="p-4 text-sm text-slate-600">No payments recorded.</p>}
        {!loading && !loadError && collections.length > 0 && (
          <ul className="divide-y divide-slate-100">
            {collections.map(entry => (
              <li key={entry.id} className="flex flex-wrap items-center justify-between gap-x-5 gap-y-2 p-4 sm:px-5">
                <div className="min-w-0 flex-1 basis-40">
                  <p className="break-words text-sm font-semibold text-slate-900">{entry.member_name}</p>
                  <p className="break-words text-sm text-slate-600">{entry.description}</p>
                  <p className="mt-1 text-xs text-slate-500">{collectionDate(entry.collected_at)} · {entry.method}</p>
                </div>
                <div className="text-right">
                  <p className="text-sm font-semibold tabular-nums text-slate-900">{money(entry.amount_sen)}</p>
                  <button type="button" onClick={() => openInvoice(entry)}
                    className="min-h-10 text-sm font-semibold text-sky-700 hover:underline">
                    {invoiceNumber(entry)}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
        {(page > 0 || hasMore) && <div className="flex justify-between border-t border-slate-100 p-4 text-sm">
          <button type="button" disabled={loading || page === 0} onClick={() => refresh(page - 1)}
            className="font-semibold text-sky-700 disabled:opacity-40">Previous</button>
          <span className="text-slate-600">Page {page + 1}</span>
          <button type="button" disabled={loading || !hasMore || Boolean(loadError)} onClick={() => refresh(page + 1)}
            className="font-semibold text-sky-700 disabled:opacity-40">Next</button>
        </div>}
      </div>

      {selected && (
        <dialog ref={dialog} onClose={() => setSelected(null)} aria-labelledby="paid-invoice-title"
          className="m-auto max-h-[90dvh] w-[calc(100%-2rem)] max-w-md overflow-y-auto rounded-xl border border-slate-200 bg-white p-5 shadow-xl backdrop:bg-slate-950/60 print:fixed print:inset-0 print:m-0 print:max-h-none print:w-full print:max-w-none print:border-0 print:shadow-none">
          <style>{`@media print { body * { visibility: hidden; } .scms-print-invoice, .scms-print-invoice * { visibility: visible; } }`}</style>
          <div className="scms-print-invoice">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 id="paid-invoice-title" className="text-xl font-bold text-slate-950">Paid invoice</h2>
                <p className="text-sm text-slate-600">{clubName}</p>
              </div>
              <button type="button" onClick={() => dialog.current?.close()} className="min-h-10 text-sm font-semibold text-slate-600 print:hidden">Close</button>
            </div>
            <dl className="my-4 grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 rounded-lg bg-slate-50 p-4 text-sm">
              <dt>Invoice</dt><dd className="font-semibold">{invoiceNumber(selected)}</dd>
              <dt>Member</dt><dd className="break-words">{selected.member_name}</dd>
              <dt>Payment for</dt><dd className="break-words">{selected.description}</dd>
              <dt>Collected</dt><dd>{collectionDate(selected.collected_at)} MYT</dd>
              <dt>Method</dt><dd>{selected.method}</dd>
              {selected.reference && <><dt>Reference</dt><dd className="break-words">{selected.reference}</dd></>}
              <dt>Amount paid</dt><dd className="font-bold text-emerald-800">{money(selected.amount_sen)}</dd>
              <dt>Balance due</dt><dd>{money(0)}</dd>
            </dl>
          </div>
          <div className="space-y-3 print:hidden">
            <label className="block text-sm font-medium text-slate-700">Recipient WhatsApp number
              <input type="tel" autoComplete="off" value={phone} onChange={event => setPhone(event.target.value)}
                placeholder="+60 12 345 6789" className={field} />
            </label>
            <p className="text-xs text-slate-600">Check the recipient number, then tap Send in WhatsApp.</p>
            <div className="flex flex-wrap gap-2">
              {number ? <a href={`https://wa.me/${number}?text=${encodeURIComponent(message)}`}
                target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-emerald-700 px-4 text-sm font-semibold text-white hover:bg-emerald-800">
                <MessageCircle size={16} /> Send via WhatsApp
              </a> : <button type="button" disabled className="min-h-11 rounded-lg bg-slate-100 px-4 text-sm text-slate-500">Send via WhatsApp</button>}
              <button type="button" onClick={() => window.print()}
                className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-slate-300 px-4 text-sm font-semibold">
                <Printer size={16} /> Print
              </button>
            </div>
          </div>
        </dialog>
      )}
    </div>
  );
}
