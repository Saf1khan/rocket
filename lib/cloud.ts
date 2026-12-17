import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { WorkspaceStore } from './workspace';

const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim();
let client: SupabaseClient | undefined;

export function cloudClient() {
  if (!url || !key || typeof window === 'undefined') return;
  client ??= createClient(url, key, { auth: { flowType: 'pkce' } });
  return client;
}

export function workspaceStore(client: SupabaseClient, owner: string): WorkspaceStore {
  const table = () => client.from('rocket_workspaces');
  return {
    async load() {
      const { data, error } = await table().select('revision,data').eq('user_id', owner).maybeSingle();
      if (error) throw error;
      return data;
    },
    async save(snapshot, expected) {
      const query = expected
        ? table().update(snapshot).eq('user_id', owner).eq('revision', expected)
        : table().insert({ user_id: owner, ...snapshot });
      const { data, error } = await query.select('revision').maybeSingle();
      if (error?.code === '23505') return false;
      if (error) throw error;
      return data?.revision === snapshot.revision;
    },
  };
}
