'use client';

import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Check, Eye, Loader2, RefreshCw, Wallet } from 'lucide-react';
import { toast } from 'sonner';
import { PostRequestAxios } from '@/api-hooks/api-hooks';
import { DashButton, Panel, fieldClass, labelClass } from './dashboard-kit';

type Row = { memberId: string; name: string; userId: string; balance: number; used: number;
  allowance: number; additional: number; status: 'ready' | 'unchanged' | 'review' | 'skipped'; reason: string; applied?: boolean };
type Preview = { id: string; target: number; reason: string; rows: Row[]; next: string | null;
  members: number; credits: number; expiresAt: string; applied?: number; review?: number };
const statuses = { ready: 'Will add', unchanged: 'Already granted', review: 'Review', skipped: 'Skipped' };

export default function PremiumWalletUpgrade({ onApplied }: { onApplied?: () => void }) {
  const client = useQueryClient();
  const [target, setTarget] = useState('3');
  const [reason, setReason] = useState('Correct existing Premium phone unlock allowance');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState<'preview' | 'apply' | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const amount = Number(target);
  const valid = Number.isSafeInteger(amount) && amount >= 1 && amount <= 10000 && reason.trim().length >= 6;
  const completed = preview?.applied !== undefined;

  const previewBatch = async (after: string | null = cursor) => {
    if (!valid || busy) return;
    setBusy('preview');
    try {
      const [data, error] = await PostRequestAxios<Preview>('/platform/admin/premium-members/wallet-upgrade/preview',
        { target: amount, reason: reason.trim(), ...(after ? { after } : {}) });
      if (!data || error) throw Error(error?.message || 'Could not preview existing members');
      setPreview(data); setCursor(after);
    } catch (error) { toast.error(error instanceof Error ? error.message : 'Preview failed'); }
    finally { setBusy(null); }
  };
  const apply = async () => {
    if (!preview || completed || !preview.members || busy) return;
    setBusy('apply');
    try {
      const [data, error] = await PostRequestAxios<Preview>(
        '/platform/admin/premium-members/wallet-upgrade/' + preview.id + '/apply', {});
      if (!data || error) throw Error(error?.message || 'Could not apply correction. Retry this preview safely.');
      setPreview(data);
      void Promise.all(['premium-member-list', 'platform-audit', 'upgrade-stats', 'admin-users', 'admin-user-count', 'platform-summary', 'get-my-profile-for-success']
        .map(key => client.invalidateQueries({ queryKey: [key] })));
      onApplied?.();
      toast.success(`${data.applied ?? 0} members updated · ${data.credits} phone unlock credits added`);
    } catch (error) { toast.error(error instanceof Error ? error.message : 'Correction failed'); }
    finally { setBusy(null); }
  };

  return <Panel id="premium-wallet-fix" title="Fix existing Premium phone unlocks"
    description="Set a total phone unlock allowance for existing active Premium members. Preview every change before applying.">
    <p className="mb-4 rounded-lg bg-blue-50 p-3 text-[13px] leading-6 text-blue-950">
      3 wallet connections let a member unlock 3 different profiles’ contact details. Team-assisted connections do not unlock phone numbers.
      Previously granted and spent credits count toward this total. Extra purchased packages stay in the wallet.
    </p>
    <div className="grid gap-3 sm:grid-cols-[180px_minmax(0,1fr)]">
      <div><label className={labelClass} htmlFor="existing-premium-unlocks">Total phone unlock allowance</label>
        <input id="existing-premium-unlocks" type="number" min={1} max={10000} step={1} value={target} disabled={!!busy}
          onChange={event => { setTarget(event.target.value); setPreview(null); setCursor(null); }} className={fieldClass}/>
      </div>
      <div><label className={labelClass} htmlFor="premium-correction-reason">Admin reason</label>
        <input id="premium-correction-reason" value={reason} maxLength={500} disabled={!!busy}
          onChange={event => { setReason(event.target.value); setPreview(null); }} className={fieldClass}/>
      </div>
    </div>
    <div className="mt-4 flex flex-wrap gap-2">
      <DashButton tone="primary" disabled={!valid || !!busy} onClick={() => void previewBatch()}>
        {busy === 'preview' ? <Loader2 size={14} className="animate-spin"/> : <Eye size={14}/>}
        {preview ? 'Refresh preview' : 'Preview existing members'}
      </DashButton>
      {cursor && <DashButton disabled={!!busy} onClick={() => void previewBatch(null)}><RefreshCw size={14}/> Start over</DashButton>}
    </div>
    {preview && <div className="mt-5 space-y-3" aria-live="polite">
      <div className="rounded-lg border border-blue-100 bg-blue-50/40 p-3 text-sm">
        {completed ? <p className="font-semibold text-emerald-800"><Check className="mr-1 inline size-4"/>
          {preview.applied} members updated · {preview.credits} wallet credits added
        </p> : <p className="font-semibold text-blue-950">{preview.members} members will receive {preview.credits} wallet credits in total</p>}
        <p className="mt-1 text-xs text-slate-600">Up to 100 members per batch. Expired, refunded and paused accounts are skipped. Changed or unclear accounts require a new preview or individual review.</p>
      </div>
      {preview.rows.length ? <div className="max-h-[420px] overflow-auto rounded-lg border border-slate-200">
        <table className="w-full min-w-[700px] text-left text-xs">
          <thead className="sticky top-0 bg-slate-50"><tr>{['Member', 'Wallet before', 'Already used', 'Add', 'Wallet after', 'Result'].map(label =>
            <th key={label} className="px-3 py-3 font-semibold">{label}</th>)}</tr></thead>
          <tbody className="divide-y divide-slate-100">{preview.rows.map(row => <tr key={row.memberId}>
            <td className="px-3 py-3"><a className="font-semibold text-blue-800 hover:underline" href={'/dashboard/edit-profile/' + row.memberId}>{row.name}</a>
              <p className="text-slate-500">#{row.userId || row.memberId}</p></td>
            <td className="px-3 py-3 tabular-nums">{row.balance}</td>
            <td className="px-3 py-3 tabular-nums">{row.used}</td>
            <td className="px-3 py-3 font-semibold tabular-nums text-emerald-700">{row.status === 'ready' || row.applied ? '+' + row.additional : '—'}</td>
            <td className="px-3 py-3 tabular-nums">{row.balance + (row.status === 'ready' || row.applied ? row.additional : 0)}</td>
            <td className="max-w-64 px-3 py-3"><p className="font-semibold">{row.applied ? 'Added' : statuses[row.status]}</p>
              <p className="mt-1 text-slate-500">{row.reason}</p></td>
          </tr>)}</tbody>
        </table>
      </div> : <p className="text-sm text-slate-600">No more existing Premium members in this batch.</p>}
      <div className="flex flex-wrap gap-2">
        {!completed && <DashButton tone="primary" disabled={!!busy || !preview.members} onClick={() => void apply()}>
          {busy === 'apply' ? <Loader2 size={14} className="animate-spin"/> : <Wallet size={14}/>}
          Apply allowance to {preview.members} members (+{preview.credits} credits)
        </DashButton>}
        {preview.next && <DashButton disabled={!!busy} onClick={() => void previewBatch(preview.next)}>Preview next 100 members</DashButton>}
      </div>
    </div>}
  </Panel>;
}
