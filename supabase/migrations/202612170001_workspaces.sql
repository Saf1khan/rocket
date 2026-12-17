begin;

create table public.rocket_workspaces (
  user_id uuid primary key references auth.users(id) on delete cascade,
  revision uuid not null default gen_random_uuid(),
  data jsonb not null check (
    jsonb_typeof(data) = 'object'
    and data ?& array['resumes', 'documents', 'sessions']
    and data - array['resumes', 'documents', 'sessions'] = '{}'::jsonb
    and jsonb_typeof(data->'resumes') = 'array'
    and jsonb_typeof(data->'documents') = 'array'
    and jsonb_typeof(data->'sessions') = 'array'
  )
);

alter table public.rocket_workspaces enable row level security;
revoke all on table public.rocket_workspaces from public, anon, authenticated;
grant select, insert on public.rocket_workspaces to authenticated;
grant update (data, revision) on public.rocket_workspaces to authenticated;

create policy own_workspace on public.rocket_workspaces
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

commit;
