import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { expect, it } from 'vitest';

it('enforces workspace ownership and rejects stale revisions in Postgres', async () => {
  const db = new PGlite();
  const a = '11111111-1111-4111-8111-111111111111';
  const b = '22222222-2222-4222-8222-222222222222';
  const data = { resumes: [], documents: [], sessions: [] };
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create schema auth;
      create table auth.users (id uuid primary key);
      insert into auth.users values ('${a}'), ('${b}');
      create function auth.uid() returns uuid language sql stable as
        $$ select current_setting('request.jwt.claim.sub', true)::uuid $$;
      grant usage on schema auth to authenticated;
    `);
    await db.exec(readFileSync('supabase/migrations/202612170001_workspaces.sql', 'utf8'));
    await db.exec('set role anon');
    await expect(db.query('select * from rocket_workspaces')).rejects.toThrow(/permission denied/);
    await db.exec(`reset role; set role authenticated; set request.jwt.claim.sub = '${a}'`);
    const insert = 'insert into rocket_workspaces (user_id, data) values ($1, $2) returning revision';
    await expect(db.query(insert, [b, data])).rejects.toThrow(/row-level security/);
    await expect(db.query(insert, [a, { ...data, byokKey: 'excluded' }])).rejects.toThrow(/constraint/);
    const row = await db.query<{ revision: string }>(insert, [a, data]);
    const update = 'update rocket_workspaces set revision = gen_random_uuid() where revision = $1 returning revision';
    expect((await db.query(update, [row.rows[0].revision])).rows).toHaveLength(1);
    expect((await db.query(update, [row.rows[0].revision])).rows).toHaveLength(0);
    await db.exec(`set request.jwt.claim.sub = '${b}'`);
    expect((await db.query('select * from rocket_workspaces')).rows).toHaveLength(0);
    expect((await db.query('update rocket_workspaces set revision = gen_random_uuid() returning revision')).rows).toHaveLength(0);
    await db.query(insert, [b, data]);
    expect((await db.query('select user_id from rocket_workspaces')).rows).toEqual([{ user_id: b }]);
  } finally {
    await db.close();
  }
}, 30000);
