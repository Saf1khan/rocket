# Rocket cloud workspaces

Guest mode works without configuration. Email sign-in and workspace sync require a Supabase project.

1. Apply [the migration](../supabase/migrations/202612170001_workspaces.sql) once in the Supabase SQL editor. It creates a private row per user in `public.rocket_workspaces`. The test suite exercises the policies against embedded PostgreSQL.
2. Enable email authentication with the magic link template. In Auth URL Configuration, set the production Site URL and allow the exact application origins used for sign-in, including `http://localhost:3000` for development. Open the link in the browser that requested it.
3. Set these two variables in `.env.local` and the target deployment environment. Use the project URL and **publishable** key only. Never use a secret or service role key here.

```dotenv
NEXT_PUBLIC_SUPABASE_URL=https://YOUR_PROJECT.supabase.co
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=YOUR_PUBLISHABLE_KEY
```

4. Restart the development server or rebuild the deployment. Sign in from the dashboard. Use the account menu to import guest items only if desired. Check another browser with the same account, then sign in as a different user and verify the first workspace is absent.

## Storage and recovery

Returning to Sessions after activity saves a local review in IndexedDB. Each run starts with text saving off unless explicitly enabled during setup. A review includes the company, role, time and aggregate counts. Optional text includes finalized transcript turns, question text and AI answers, without audio or images. History is separate per browser and account, outside workspace sync, guest import and workspace backups. Signing out does not delete it. Use Session history to export or delete reviews. Closing or refreshing the tab before returning to Sessions loses the current review.

Guest data stays in the existing browser workspace. Signing in opens a separate workspace. Import copies new IDs and keeps the guest originals. Cloud data includes resume text and reviewed profiles, documents and session settings including job descriptions. Voice ID, sensitivity and personal Gemini keys stay in browser storage per account. Signing out leaves these device settings on that browser. Live transcripts and generated answers are excluded from workspace sync. The AI features still send relevant input to the configured model services.

Edits save immediately. The app checks for remote changes on focus, when coming online and every minute while visible. If an update conflicts, download the local JSON backup before choosing to reload cloud data. Unsynced cloud edits live in memory until acknowledged and can be lost on closing the tab. Backups contain private information and are not encrypted by Rocket.

For server-funded AI calls, also configure [usage metering](usage.md). With a Supabase URL configured, the server requires a private Supabase key and the usage migration before it will spend shared credits.
