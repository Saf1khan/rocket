import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { expect, it } from 'vitest';
import type { Usage } from '@/lib/usage';

it('guards plan changes, verifies limits and serializes the last credit', async () => {
  const db = new PGlite();
  const user = '11111111-1111-4111-8111-111111111111';
  const limits = { guest: 2, free: 1, pro: 6, shared: 5 };
  async function meter(owner: string | null, cost: number) {
    const res = await db.query<{ usage: Usage }>(
      'select public.rocket_meter($1, $2, $3, $4) as usage', [owner, 'answer', cost, limits]);
    return res.rows[0].usage;
  }
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create role service_role;
      create schema auth;
      create table auth.users (id uuid primary key);
      insert into auth.users values ('${user}');
    `);
    await db.exec(readFileSync('supabase/migrations/202612170002_usage.sql', 'utf8'));
    await db.exec('set role authenticated');
    await expect(meter(user, 0)).rejects.toThrow(/permission denied/);
    await expect(db.exec('delete from rocket_usage')).rejects.toThrow(/permission denied/);
    await expect(db.exec('update rocket_subscriptions set pro_until = now()')).rejects.toThrow(/permission denied/);
    await db.exec('reset role; set role service_role');
    const attempts = await Promise.all([meter(user, 1), meter(user, 1)]);
    expect(attempts.filter(row => !row.blocked)).toHaveLength(1);
    expect(await meter(user, 0)).toMatchObject({ plan: 'free', used: 1, blocked: 'account', counts: { answer: 1 } });
    expect(await meter(null, 1)).toMatchObject({ plan: 'guest', used: 1 });
    await db.exec(`reset role; insert into rocket_subscriptions values ('${user}', now() + interval '1 day'); set role service_role`);
    expect(await meter(user, 3)).toMatchObject({ plan: 'pro', limit: 6, used: 4 });
    expect(await meter(null, 1)).toMatchObject({ blocked: 'shared', used: 1 });
    await db.exec("reset role; update rocket_subscriptions set pro_until = now() - interval '1 day'");
    expect(await meter(user, 0)).toMatchObject({ plan: 'free', blocked: 'account', used: 4 });
  } finally { await db.close(); }
}, 60000);
