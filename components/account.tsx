'use client';

import { useRef, useState } from 'react';
import type { User } from '@supabase/supabase-js';
import { cloudClient } from '@/lib/cloud';
import { cloudData, type SyncStatus, type WorkspaceData } from '@/lib/workspace';

const labels: Record<SyncStatus, string> = {
  loading: 'Opening workspace…', synced: 'Synced', saving: 'Saving…',
  offline: 'Sync paused', conflict: 'Sync conflict', unavailable: 'Cloud unavailable',
};

const button = 'rounded-xl border border-zinc-200 bg-white px-3 py-2 text-xs font-semibold text-zinc-800 hover:bg-zinc-100 disabled:opacity-50';

export function Account({ user, status, workspace, onImport, onRefresh }: {
  user: User | null;
  status: SyncStatus;
  workspace: WorkspaceData;
  onImport: () => void;
  onRefresh: (discard?: boolean) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [email, setEmail] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const client = cloudClient();
  const uncertain = ['saving', 'offline', 'conflict'].includes(status);

  async function authenticate() {
    if (!client || busy) return;
    setBusy(true);
    setMessage('');
    try {
      if (user) {
        const { error } = await client.auth.signOut({ scope: 'local' });
        if (error) throw error;
      } else {
        const { error } = await client.auth.signInWithOtp({
          email: email.trim(), options: { emailRedirectTo: window.location.origin },
        });
        if (error) throw error;
        setMessage('Check your email. Open the sign-in link in this browser on this device.');
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Unable to connect. Please retry.');
    } finally { setBusy(false); }
  }

  function download() {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([JSON.stringify(cloudData(workspace))], { type: 'application/json' }));
    link.download = 'rocket-workspace.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }

  return <>
    <button className={button} onClick={() => dialog.current?.showModal()}>
      {user ? labels[status] : client ? 'Sign in' : 'Local only'}
    </button>
    <dialog ref={dialog} aria-label="Account" className="m-auto w-[min(92vw,430px)] space-y-4 rounded-2xl bg-white p-6 text-sm text-zinc-700 shadow-xl backdrop:bg-black/40">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-bold text-zinc-950">{user ? 'Your workspace' : 'Account'}</h2>
        <button className={button} onClick={() => dialog.current?.close()}>Close</button>
      </div>
      {user ? <>
        <p className="break-all">{user.email} · {labels[status]}</p>
        {uncertain && <p className="text-amber-800">Changes may be unsaved. Keep this tab open or download a backup before leaving.</p>}
        {status === 'conflict' ? <>
          <p>Another device changed this workspace. Download your edits before reloading the cloud version.</p>
          <button className={button} onClick={() => {
            if (window.confirm('Discard unsynced edits on this device and reload the cloud workspace?')) onRefresh(true);
          }}>Reload cloud version</button>
        </> : <button className={button} disabled={busy || status === 'saving'} onClick={() => onRefresh()}>Sync now</button>}
        {status === 'synced' && <>
          <p>Copy guest resumes, documents and session settings from this device into this account. Existing items with matching IDs stay unchanged.</p>
          <button className={button} onClick={() => { onImport(); dialog.current?.close(); }}>Import guest workspace</button>
        </>}
        <button className={button} disabled={busy || status === 'saving'} onClick={() => {
          if (!uncertain || window.confirm('Sign out and lose unsynced edits?')) void authenticate();
        }}>Sign out</button>
      </> : client ? <form className="space-y-3" onSubmit={e => { e.preventDefault(); void authenticate(); }}>
        <p>Sign in or create an account to sync resumes, documents and session settings. Your guest workspace stays separate.</p>
        <label className="block">Email
          <input required type="email" autoComplete="email" className="mt-1 block w-full rounded-lg border p-2" value={email} onChange={e => setEmail(e.target.value)} />
        </label>
        <button disabled={busy} className={button}>{busy ? 'Sending…' : 'Email sign-in link'}</button>
      </form> : <p>Cloud sync isn’t configured. Your guest workspace is saved in this browser.</p>}
      <p className="text-xs text-zinc-500">Voice ID and personal API keys stay out of workspace sync and backups. Live transcripts are excluded.</p>
      {status !== 'unavailable' && <button className={button} onClick={download}>Download workspace JSON</button>}
      <p role="status">{message}</p>
    </dialog>
  </>;
}
