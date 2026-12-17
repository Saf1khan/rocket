import type { InterviewSession, SavedDocument, SavedResume } from './sessions';
import type { VoiceProfile } from './voiceprint';

export interface CloudData {
  resumes: SavedResume[];
  documents: SavedDocument[];
  sessions: InterviewSession[];
}

export interface WorkspaceData extends CloudData {
  voiceProfile: VoiceProfile | null;
  voiceThreshold: number;
  byokKey: string;
}

export const emptyWorkspace: WorkspaceData = {
  resumes: [], documents: [], sessions: [], voiceProfile: null, voiceThreshold: 0.72, byokKey: '',
};

export const guestKey = 'rocket_workspace_v3';

export function cloudData({ resumes, documents, sessions }: CloudData): CloudData {
  return { resumes, documents, sessions };
}

export function deviceData({ voiceProfile, voiceThreshold, byokKey }: WorkspaceData) {
  return { voiceProfile, voiceThreshold, byokKey };
}

export function readLocal(owner?: string): WorkspaceData {
  const raw = owner ? localStorage.getItem('rocket_device_' + owner)
    : localStorage.getItem(guestKey) || localStorage.getItem('rocket_workspace_v2');
  if (!raw) return emptyWorkspace;
  const data = { ...emptyWorkspace, ...JSON.parse(raw) };
  if (owner) return { ...emptyWorkspace, ...deviceData(data) };
  if (![data.resumes, data.documents, data.sessions].every(Array.isArray)) throw new Error('Invalid workspace');
  return data;
}

export function importGuest(current: WorkspaceData, guest: CloudData): WorkspaceData {
  function add<T extends { id: string }>(saved: T[], incoming: T[]) {
    const ids = new Set(saved.map(item => item.id));
    return [...saved, ...incoming.filter(item => !ids.has(item.id))];
  }
  return {
    ...current,
    resumes: add(current.resumes, guest.resumes),
    documents: add(current.documents, guest.documents),
    sessions: add(current.sessions, guest.sessions),
  };
}

export type Snapshot = { revision: string; data: CloudData };
export interface WorkspaceStore {
  load(): Promise<Snapshot | null>;
  save(snapshot: Snapshot, expected: string | null): Promise<boolean>;
}

export type SyncStatus = 'loading' | 'synced' | 'saving' | 'offline' | 'conflict' | 'unavailable';

// Serialize writes and retain the newest edits made while a request is in flight.
export class WorkspaceSync {
  private revision: string | null = null;
  private pending?: Snapshot;
  private writing = false;
  private reading = false;
  private stopped = false;
  private blocked = false;
  private loaded = false;

  constructor(private store: WorkspaceStore, private apply: (data: CloudData) => void,
    private status: (value: SyncStatus) => void) {}

  stop() { this.stopped = true; }

  async refresh(discard = false) {
    if (this.stopped || this.reading || this.writing || (this.blocked && !discard)) return;
    if (this.pending && !discard) return this.flush();
    this.reading = true;
    const before = this.revision;
    const toDiscard = this.pending;
    try {
      const row = await this.store.load();
      if (this.stopped || this.revision !== before || this.pending !== toDiscard) return;
      if (!this.loaded || discard || (row?.revision ?? null) !== this.revision) {
        this.apply(row ? cloudData(row.data) : cloudData(emptyWorkspace));
      }
      this.loaded = true;
      this.revision = row?.revision ?? null;
      this.blocked = false;
      this.pending = undefined;
      this.status('synced');
    } catch {
      if (!this.stopped && !this.pending) this.status(this.loaded ? 'offline' : 'unavailable');
    } finally {
      this.reading = false;
    }
  }

  change(data: CloudData) {
    if (!this.loaded || this.stopped) return;
    this.pending = { data: cloudData(data), revision: crypto.randomUUID() };
    return this.flush();
  }

  private async flush() {
    if (this.writing || this.blocked || this.stopped) return;
    this.writing = true;
    this.status('saving');
    try {
      while (this.pending && !this.stopped) {
        const next = this.pending;
        const saved = await this.store.save(next, this.revision);
        if (this.stopped) return;
        if (!saved) {
          // A successful save can lose its HTTP response.
          const remote = await this.store.load();
          if (this.stopped) return;
          if (remote?.revision !== next.revision) {
            this.blocked = true;
            this.status('conflict');
            return;
          }
        }
        this.revision = next.revision;
        if (next === this.pending) this.pending = undefined;
      }
      if (!this.stopped) this.status('synced');
    } catch {
      if (!this.stopped) this.status('offline');
    } finally {
      this.writing = false;
    }
  }
}
