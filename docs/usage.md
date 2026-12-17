# AI usage controls

The dashboard **Usage** dialog shows monthly credits, provider attempts per feature, and the reset date. Credits are a request budget. They do not represent currency, input or output tokens, or a guaranteed ceiling on provider charges. Check actual spend and configure provider-side limits separately.

## Deployment

1. Set up [cloud workspaces](cloud-workspaces.md) and run [the metering migration](../supabase/migrations/202612170002_usage.sql) in the same project's SQL editor.
2. Configure `SUPABASE_SECRET_KEY` on the server only, using the project's secret API key. Never expose this value through a public environment variable, browser or source control. The server verifies signed-in user tokens and calls the metering function. Anonymous and authenticated clients have no direct access to the metering tables or function.
3. Set `ROCKET_REQUIRE_CLOUD_METER=true` in shared deployments so missing configuration cannot silently enable standalone mode. Restart the server after changing environment variables.
4. Check Usage from a guest session and a signed-in session. Confirm their counters are separate. A metering failure blocks server-funded generation. A supplied personal Gemini key takes priority and uses the owner's provider quota instead.

Without Supabase and with cloud enforcement off, all visitors share a single in-memory guest counter per server process. It resets on restart. This mode is for local development and does not enforce a durable limit across multiple instances.

## Monthly limits

| Server environment variable | Default credits | Scope |
| --- | ---: | --- |
| ROCKET_GUEST_CREDITS | 100 | All guests combined |
| ROCKET_FREE_CREDITS | 300 | Each signed-in Free account |
| ROCKET_PRO_CREDITS | 3000 | Each active Pro account |
| ROCKET_SHARED_CREDITS | 10000 | All server-funded traffic combined |

Use nonnegative whole numbers. Zero disables that allowance. Resets occur on the first of each month at 00:00 UTC. Upgrades and expirations preserve the current month's usage.

Each provider attempt reserves credits in advance, including retries, unsuccessful attempts, readiness checks and skipped answers. A request denied by the meter costs nothing. Text file extraction stays free. Each live audio channel, reconnect or refresh mints a separate token. The browser streams audio directly to the provider. The server cannot meter audio duration. See [credit weights](../lib/usage.ts).

## Pro access

No payment processor, prices, automatic renewals or customer charges are enabled. To grant time-limited Pro access, an administrator can run the following in the SQL editor after substituting the actual Supabase user UUID.

```sql
insert into public.rocket_subscriptions (user_id, pro_until)
values ('REPLACE_WITH_USER_UUID', now() + interval '30 days')
on conflict (user_id) do update set pro_until = excluded.pro_until;
```

To end the grant early, set that user's `pro_until` to `now()`. The next metered request checks the current expiry.
