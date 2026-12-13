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

## Set or change the PIN in ValueOn

Run `supabase/valueon_household_pin_settings.sql` once after
`supabase/valueon_household_admin.sql`. For an existing project, apply only the
new PIN settings script. Existing PINs are kept.

Open **설정 → 보안 및 시스템 → PIN 설정·변경**. If a PIN exists, enter
the current PIN and the new four-digit PIN twice. Changing the PIN revokes the
previous admin session.

For a first-time setup, the database owner issues a one-time code with
`select valueon_admin.issue_household_setup_code('default');`. Use the configured
project ID in place of `default` if needed. Enter the returned code and the new PIN
in ValueOn. The code expires after 15 minutes and is consumed on first use. For a
forgotten PIN, the database owner can still use `valueon_admin.set_household_pin`.
