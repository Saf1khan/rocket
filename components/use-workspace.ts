'use client';

import { useEffect, useRef, useState } from 'react';
import { cloudClient, workspaceStore } from '@/lib/cloud';
import {
  deviceData, emptyWorkspace, guestKey, importGuest, readLocal, WorkspaceSync,
  type SyncStatus, type WorkspaceData,
} from '@/lib/workspace';

export function useWorkspace(owner?: string) {
  const [workspace, setWorkspace] = useState(emptyWorkspace);
  const [status, setStatus] = useState<SyncStatus>('loading');
  const [warning, setWarning] = useState('');
  const current = useRef(emptyWorkspace);
  const sync = useRef<WorkspaceSync | null>(null);
  const mounted = useRef(false);

  useEffect(() => {
    mounted.current = true;
    let cancelled = false;
    const refresh = () => { if (!document.hidden) void sync.current?.refresh(); };
    queueMicrotask(() => {
      if (cancelled) return;
      try {
        current.current = readLocal(owner);
        setWorkspace(current.current);
      } catch {
        setWarning('Unable to read browser storage. Check storage permissions before editing.');
      }
      const client = cloudClient();
      if (!owner || !client) {
        setStatus('synced');
        return;
      }
      sync.current = new WorkspaceSync(workspaceStore(client, owner), data => {
        current.current = { ...current.current, ...data };
        setWorkspace(current.current);
      }, setStatus);
      void sync.current.refresh();
    });
    const timer = owner ? setInterval(refresh, 60000) : undefined;
    window.addEventListener('online', refresh);
    window.addEventListener('focus', refresh);
    return () => {
      cancelled = true;
      mounted.current = false;
      sync.current?.stop();
      clearInterval(timer);
      window.removeEventListener('online', refresh);
      window.removeEventListener('focus', refresh);
    };
  }, [owner]);

  useEffect(() => {
    if (!owner || !['saving', 'offline', 'conflict'].includes(status)) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = true;
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [owner, status]);

  function persistWorkspace(update: (prev: WorkspaceData) => WorkspaceData) {
    if (!mounted.current) return;
    const prev = current.current;
    const next = update(prev);
    current.current = next;
    setWorkspace(next);
    try {
      if (owner) localStorage.setItem('rocket_device_' + owner, JSON.stringify(deviceData(next)));
      else localStorage.setItem(guestKey, JSON.stringify(next));
      setWarning('');
    } catch {
      setWarning('Browser storage failed. Device changes may be lost when this tab closes.');
    }
    if (next.sessions !== prev.sessions || next.documents !== prev.documents || next.resumes !== prev.resumes) {
      void sync.current?.change(next);
    }
  }

  function copyGuest() {
    try {
      const guest = readLocal();
      persistWorkspace(prev => importGuest(prev, guest));
    } catch { setWarning('Could not read guest workspace. No guest items imported.'); }
  }

  return { workspace, status, warning, persistWorkspace, copyGuest,
    refresh: (discard = false) => sync.current?.refresh(discard) };
}
