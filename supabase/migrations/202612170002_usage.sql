begin;
create table public.rocket_subscriptions (
  user_id uuid primary key references auth.users(id) on delete cascade,
  pro_until timestamptz not null
);
create table public.rocket_usage (
  period date not null,
  subject text not null,
  used bigint not null default 0,
  counts jsonb not null default '{}',
  primary key (period, subject)
);
alter table public.rocket_subscriptions enable row level security;
alter table public.rocket_usage enable row level security;
revoke all on public.rocket_subscriptions, public.rocket_usage from public, anon, authenticated;

-- Called only by the server after verifying identity. No prompt or credential data is stored.
create function public.rocket_meter(
  account_id uuid, feature text, cost integer, limits jsonb
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  month_start date := date_trunc('month', now() at time zone 'UTC')::date;
  owner_key text := coalesce(account_id::text, 'guest');
  tier text := case when account_id is null then 'guest' else 'free' end;
  expires timestamptz;
  allowance integer;
  total bigint;
  usage_row public.rocket_usage%rowtype;
  denied text;
begin
  if cost < 0 or cost is null or (cost > 0 and feature is null) then
    raise exception 'Invalid credit amount';
  end if;
  select pro_until into expires from public.rocket_subscriptions
    where user_id = account_id and pro_until > now();
  if found then tier := 'pro'; end if;
  allowance := (limits->>tier)::integer;
  if allowance is null or limits->>'shared' is null then raise exception 'Missing limits'; end if;
  -- Always acquire the shared row first to serialize concurrent reservations across instances.
  insert into public.rocket_usage(period, subject) values (month_start, 'shared'), (month_start, owner_key)
    on conflict do nothing;
  select used into total from public.rocket_usage
    where period = month_start and subject = 'shared' for update;
  select * into usage_row from public.rocket_usage
    where period = month_start and subject = owner_key for update;
  if usage_row.used + cost > allowance or usage_row.used >= allowance then
    denied := 'account';
  elsif total + cost > (limits->>'shared')::integer or total >= (limits->>'shared')::integer then
    denied := 'shared';
  elsif cost > 0 then
    update public.rocket_usage set used = used + cost
      where period = month_start and subject = 'shared';
    update public.rocket_usage set used = used + cost,
      counts = jsonb_set(counts, array[feature], to_jsonb(coalesce((counts->>feature)::integer, 0) + 1))
      where period = month_start and subject = owner_key returning * into usage_row;
  end if;
  return jsonb_build_object('plan', tier, 'expires', expires, 'used', usage_row.used,
    'counts', usage_row.counts, 'limit', allowance, 'blocked', denied,
    'resets', (month_start + interval '1 month') at time zone 'UTC', 'storage', 'cloud');
end;
$$;
revoke all on function public.rocket_meter(uuid, text, integer, jsonb) from public, anon, authenticated;
grant execute on function public.rocket_meter(uuid, text, integer, jsonb) to service_role;
commit;
