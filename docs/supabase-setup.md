# Supabase Setup

Run `supabase/valueon_projects.sql` in the Supabase SQL editor. Then run
`supabase/valueon_household_admin.sql` to protect household counts and saved
allocation plans in the shared `valueon_projects` table.

Set these environment variables in local development and Vercel:

```env
NEXT_PUBLIC_SUPABASE_URL=https://your-project-ref.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=your-anon-key
NEXT_PUBLIC_VALUEON_PROJECT_ID=default
NEXT_PUBLIC_SUPABASE_PROJECTS_TABLE=valueon_projects
```

As the database owner, set a four-digit PIN for the value of
`NEXT_PUBLIC_VALUEON_PROJECT_ID` (normally `default`). Call
`valueon_admin.set_household_pin(project_id, pin)` with bound text parameters
from a trusted SQL client. Setting the PIN again revokes the current admin
session. Keep the PIN out of application environment variables, source control,
and shared SQL history.

The app uses a static Next export and connects to Supabase from the browser
with the public key. After the second script runs, direct anonymous writes can
edit other project fields, but the database rejects changes to household counts
and saved allocation plans. The admin PIN grants a 15-minute session for the
configured project. Five wrong attempts within 15 minutes block PIN verification
for 15 minutes. An admin can adjust and initialize the project from the income
management screen after the PIN has been set.

If Supabase is not configured, the app keeps using the browser `localStorage`
fallback for regular screens. Household adjustments require the configured
Supabase project and use `NEXT_PUBLIC_SUPABASE_PROJECTS_TABLE=valueon_projects`.
