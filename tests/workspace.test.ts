import { expect, it, vi } from 'vitest';
import { cloudData, emptyWorkspace, importGuest, WorkspaceSync, type Snapshot } from '@/lib/workspace';
import { createSavedResume } from '@/lib/sessions';

const first = { ...emptyWorkspace, resumes: [createSavedResume('Example', 'Example CV')] };
const second = { ...first, resumes: [createSavedResume('Updated', 'Edited CV')] };

it('excludes device data and preserves existing items on repeated guest import', () => {
  const guest = { ...first, byokKey: 'private', voiceProfile: null };
  const account = importGuest(emptyWorkspace, guest);
  expect(importGuest(account, guest)).toEqual(account);
  expect(account.byokKey).toBe('');
  expect(Object.keys(cloudData(guest))).toEqual(['resumes', 'documents', 'sessions']);
});

it('serializes overlapping edits against the last acknowledged revision', async () => {
  const save = vi.fn(async (_snapshot: Snapshot, expected: string | null) => expected !== '');
  const sync = new WorkspaceSync({ load: async () => null, save }, vi.fn(), vi.fn());
  await sync.refresh();
  const writing = sync.change(first);
  sync.change(second);
  await writing;
  expect(save.mock.calls[0][1]).toBeNull();
  expect(save.mock.calls[1][1]).toBe(save.mock.calls[0][0].revision);
  expect(save.mock.calls[1][0].data).toEqual(cloudData(second));
});

it('blocks writes after a conflict until explicit reload', async () => {
  const save = vi.fn(async () => false);
  const status = vi.fn();
  const apply = vi.fn();
  const sync = new WorkspaceSync({ load: async () => ({ revision: 'remote', data: second }), save }, apply, status);
  await sync.refresh();
  await sync.change(first);
  await sync.refresh();
  expect(status).toHaveBeenLastCalledWith('conflict');
  expect(save).toHaveBeenCalledOnce();
  await sync.refresh(true);
  expect(apply).toHaveBeenLastCalledWith(cloudData(second));
  expect(status).toHaveBeenLastCalledWith('synced');
});

it('retries a failed save and recognizes a lost acknowledgement', async () => {
  let remote: Snapshot | null = null;
  const status = vi.fn();
  const sync = new WorkspaceSync({
    load: async () => remote,
    save: async snapshot => {
      if (remote) return false;
      remote = snapshot;
      throw new Error('offline');
    },
  }, vi.fn(), status);
  await sync.refresh();
  await sync.change(first);
  expect(status).toHaveBeenLastCalledWith('offline');
  await sync.refresh();
  expect(status).toHaveBeenLastCalledWith('synced');
});

it('never loads a signed-out account into the next workspace', async () => {
  const apply = vi.fn();
  const sync = new WorkspaceSync({ load: async () => ({ revision: 'old', data: first }), save: vi.fn() }, apply, vi.fn());
  const loading = sync.refresh();
  sync.stop();
  await loading;
  expect(apply).not.toHaveBeenCalled();
});
