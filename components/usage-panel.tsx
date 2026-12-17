'use client';

import { useRef, useState } from 'react';
import { aiFetch } from '@/lib/ai-fetch';
import { creditCosts, type Usage, type Plan, type Feature } from '@/lib/usage';

const titles: Record<Feature, string> = {
  answer: 'Answers', coding: 'Coding & images', mock: 'Mock interview turns',
  live: 'Live connection tokens', pdf: 'PDF extraction', profile: 'Profile analysis', job: 'Job imports',
};
const button = 'rounded-xl border border-zinc-200 bg-white px-3 py-2 text-xs font-semibold text-zinc-800 hover:bg-zinc-100';

export function UsagePanel({ personal }: { personal: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [usage, setUsage] = useState<Usage & { plans: Record<Plan, number> }>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function refresh() {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const res = await aiFetch('/api/usage', { method: 'POST', signal: AbortSignal.timeout(12000) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      setUsage(data);
    } catch (err) {
      setUsage(undefined);
      setError(err instanceof Error ? err.message : 'Could not load usage.');
    } finally { setBusy(false); }
  }

  return <>
    <button className={button} onClick={() => { dialog.current?.showModal(); void refresh(); }}>Usage</button>
    <dialog ref={dialog} aria-label="Plan and usage" className="m-auto max-h-[90dvh] w-[min(94vw,480px)] space-y-4 rounded-2xl bg-white p-5 text-sm text-zinc-800 shadow-xl backdrop:bg-black/50">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-bold">Plan and usage</h2>
        <button className={button} onClick={() => dialog.current?.close()}>Close</button>
      </div>
      {personal && <p className="rounded-xl bg-sky-50 p-3 text-xs">Your personal Gemini key is active. Requests use its quota and skip Rocket credits.</p>}
      {error && <p role="alert" className="text-amber-800">{error}</p>}
      {usage && <>
        <section className="space-y-2 rounded-xl bg-zinc-900 p-4 text-white">
          <div className="flex justify-between text-xs">
            <strong className="capitalize">{usage.plan === 'guest' ? 'Shared guest pool' : usage.plan}</strong>
            <span>Resets {new Date(usage.resets).toLocaleDateString()}</span>
          </div>
          <p className="text-xl font-semibold">{usage.used} / {usage.limit} credits used</p>
          <progress aria-label="Credits spent" className="w-full accent-lime-400" max={usage.limit || 1} value={usage.used} />
          {usage.expires && <p className="text-xs">Pro through {new Date(usage.expires).toLocaleDateString()}</p>}
          {usage.blocked && <p className="text-xs text-amber-200">{usage.blocked === 'shared' ? 'Server budget exhausted.' : 'Monthly allowance exhausted.'}</p>}
        </section>
        {usage.storage === 'instance' && <p className="text-xs text-amber-800">Local meter only. Counts are shared within this server process and reset on restart.</p>}
        <table className="w-full text-left text-xs">
          <thead><tr><th>Feature</th><th>Credits each</th><th>Attempts</th><th>Used</th></tr></thead>
          <tbody>{(Object.keys(titles) as Feature[]).map(key => {
            const count = usage.counts[key] || 0;
            return <tr key={key} className="border-t border-zinc-100">
              <td className="py-2">{titles[key]}</td><td>{creditCosts[key]}</td><td>{count}</td><td>{creditCosts[key] * count}</td>
            </tr>;
          })}</tbody>
        </table>
        <p className="text-xs text-zinc-600">Monthly allowances · Guest pool {usage.plans.guest} · Free {usage.plans.free} · Pro {usage.plans.pro}</p>
        <p className="text-xs leading-relaxed text-zinc-500">Credits count provider attempts, including retries, checks and failed calls. Each audio channel and reconnect requests a token. Credits do not measure actual Gemini charges. Pro access is assigned by an administrator.</p>
      </>}
      <button className={button} onClick={refresh} disabled={busy}>{busy ? 'Checking…' : 'Refresh usage'}</button>
    </dialog>
  </>;
}
