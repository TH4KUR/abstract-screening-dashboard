# Supabase SQL Editor Data Population & AI Prompt Guide

Yes — you can populate **Admins, Kakatiya Chronicles Team, Team Heads, Judges, Events, and Participant Registrations** directly from the **Supabase Dashboard → SQL Editor** instead of entering them one by one in the Admin UI.

---

## 1. How SQL Editor Population Works With Google OAuth

You do **not** need to pre-create rows in `auth.users`:

1. When a user clicks **Sign in with Google**, Supabase Auth verifies their Google account and calls the `verify-access` Edge Function (`supabase/functions/_shared/auth.ts`).
2. `verify-access` looks up `public.profiles` by **lowercase `email`**.
3. If the profile exists, `is_active = true`, and the user has at least one active privilege (`is_platform_admin = true`, `is_chronicles_team = true`, an active `event_roles` row, or an active `event_registrations` row):
   - Their `auth_user_id` column is automatically bound on first sign-in.
   - If their `auth_user_id` was already bound earlier, identity verification still passes cleanly.

### Important Schema Rules & Constraints
- **`profiles.email`**: Enforces `chk_email_lowercase` (`email::text = lower(email::text)`). Always wrap emails in `lower(trim('...'))`.
- **`profiles.department`**: Use `public.normalize_medical_department('...')` (from `0006_canonical_departments.sql`) or canonical names from `public.departments` so departments match judge filters cleanly.
- **`event_registrations`**: Unique on `(event_id, profile_id)`. `registration_source` accepts `'import'` or `'manual'`; `status` accepts `'active'` or `'removed'`. Optional team columns (`0012_teams_and_extraction_version.sql`): `team_id` (`text`), `team_name` (`text`), `team_role` (`text`), `team_members` (`jsonb`).
- **`event_roles`**: Unique on `(event_id, profile_id, role)`. `role` accepts `'judge'` or `'team_head'`. Global roles live on `profiles` (`is_platform_admin`, `is_chronicles_team`).
- **Safe Repeat Runs**: All templates below use `INSERT ... ON CONFLICT ... DO UPDATE`, so re-running them will not fail or duplicate users.

---

## 2. Copy-Paste AI Prompt Template (Generate Bulk SQL From Your Sheet/List)

Copy everything inside the prompt box below, replace the `[PASTE YOUR DATA HERE]` section with rows copied from Google Sheets / Excel / CSV, and paste it into any AI assistant. Then paste the generated SQL directly into **Supabase Dashboard → SQL Editor → Run**.

````markdown
You are generating idempotent PostgreSQL SQL for Supabase SQL Editor for the "KRITI Central Abstract & Judging Platform".

Target tables and exact columns:
1. `public.profiles` (`id`, `email`, `full_name`, `phone`, `college`, `department`, `is_platform_admin`, `is_chronicles_team`, `is_active`)
   - CRITICAL CONSTRAINT: `email` MUST be lowercase (`lower(trim(...))`).
   - `UNIQUE(email)` exists. Use `ON CONFLICT (email) DO UPDATE SET full_name = EXCLUDED.full_name, phone = COALESCE(EXCLUDED.phone, profiles.phone), college = COALESCE(EXCLUDED.college, profiles.college), department = COALESCE(EXCLUDED.department, profiles.department), is_platform_admin = profiles.is_platform_admin OR EXCLUDED.is_platform_admin, is_chronicles_team = profiles.is_chronicles_team OR EXCLUDED.is_chronicles_team, is_active = true`.
   - For `department`, wrap non-empty strings with `COALESCE(public.normalize_medical_department('...'), '...')` or `NULL`.
   - NOTE: Do NOT insert into `auth.users`. `auth_user_id` binds automatically on first Google sign-in.
2. `public.events` (`slug`, `name`, `description`, `round_mode`, `submission_type`, `preview_mode`, `expose_in_chronicles`, `requires_abstract_title`, `requires_department`, `submission_deadline`, `status`, `allow_reevaluation`, `allow_cross_judge_scores`, optional `accepted_extensions`, `finals_accepted_extensions`, `extra_upload_enabled`, `extra_upload_required`, `extra_upload_heading`, `extra_upload_description`, `extra_upload_accepted_extensions`, `extra_upload_max_file_size_bytes`)
   - `round_mode`: `'single_round'` or `'prelims_and_finals'`
   - `submission_type`: `'document'` or `'video_link'`
   - `preview_mode`: `'drive_preview'` or `'structured_copy'`
   - `accepted_extensions`: PostgreSQL `text[]` subset of `.doc`, `.docx`, `.ppt`, `.pptx`, `.pdf`, `.jpg`, `.jpeg`, `.png`, `.webp`
   - `status`: `'draft'`, `'active'`, `'closed'`, `'archived'`
   - Wait for existing event slugs if provided; otherwise `ON CONFLICT (slug) DO NOTHING`.
3. `public.event_registrations` (`event_id`, `profile_id`, `registration_source`, `status`, optional `team_id`, `team_name`, `team_role`, `team_members`)
   - Joins `public.events` by `slug` and `public.profiles` by `lower(email)`.
   - `registration_source`: `'manual'` (or `'import'`). `status`: `'active'`.
   - Use `ON CONFLICT (event_id, profile_id) DO UPDATE SET status = 'active'`.
4. `public.event_roles` (`event_id`, `profile_id`, `role`, `is_active`, `revoked_at`)
   - `role` MUST ONLY be `'judge'` or `'team_head'`. (Admins use `profiles.is_platform_admin = true`; Chronicles editorial users use `profiles.is_chronicles_team = true`.)
   - Use `ON CONFLICT (event_id, profile_id, role) DO UPDATE SET is_active = true, revoked_at = NULL`.

Requirements:
- Output ONE single PostgreSQL script wrapped in `BEGIN;` ... `COMMIT;`.
- Deduplicate any repeated emails inside the `profiles` VALUES list so PostgreSQL does not throw "ON CONFLICT DO UPDATE command cannot affect row a second time".
- At the end of the transaction, run a verification `SELECT` summary showing counts of profiles, registrations, and active roles per event.

Here is my event configuration and user list:
[PASTE YOUR EVENT SLUG(S), PARTICIPANTS, JUDGES, TEAM HEADS, CHRONICLES TEAM, AND ADMINS HERE]
````

---

## 3. Ready-to-Use Standalone SQL Templates

### A. Upsert Global Admins & Kakatiya Chronicles Team
```sql
BEGIN;

INSERT INTO public.profiles (
  email,
  full_name,
  phone,
  college,
  department,
  is_platform_admin,
  is_chronicles_team,
  is_active
)
VALUES
  (lower(trim('admin.coord@college.edu')), 'Dr. Admin Coordinator', '+919876543210', 'Kakatiya Medical College', 'Community Medicine', true, false, true),
  (lower(trim('editor@chronicles.org')),   'Kakatiya Chronicles Editor', NULL, 'Kakatiya Medical College', NULL, false, true, true)
ON CONFLICT (email) DO UPDATE
SET
  full_name = EXCLUDED.full_name,
  phone = COALESCE(EXCLUDED.phone, public.profiles.phone),
  college = COALESCE(EXCLUDED.college, public.profiles.college),
  department = COALESCE(EXCLUDED.department, public.profiles.department),
  is_platform_admin = public.profiles.is_platform_admin OR EXCLUDED.is_platform_admin,
  is_chronicles_team = public.profiles.is_chronicles_team OR EXCLUDED.is_chronicles_team,
  is_active = true;

COMMIT;
```

### B. Create or Update an Event (Before Assigning Users)
```sql
INSERT INTO public.events (
  slug,
  name,
  description,
  round_mode,
  submission_type,
  preview_mode,
  expose_in_chronicles,
  requires_abstract_title,
  requires_department,
  submission_deadline,
  status,
  allow_reevaluation,
  allow_cross_judge_scores
)
VALUES (
  'kriti-2027',
  'KRITI 2027',
  'Annual Undergraduate Medical Research Abstract Competition (Prelims & Finals)',
  'prelims_and_finals',
  'document',
  'drive_preview',
  true,
  true,
  true,
  '2027-02-15 23:59:59+05:30',
  'active',
  true,
  false
)
ON CONFLICT (slug) DO UPDATE
SET
  name = EXCLUDED.name,
  description = EXCLUDED.description,
  submission_deadline = EXCLUDED.submission_deadline,
  status = EXCLUDED.status;
```

### C. Bulk-Add Participants (Whitelist + Event Registration by Email & Event Slug)
```sql
BEGIN;

WITH raw_participants (email, full_name, phone, college, department) AS (
  VALUES
    (lower(trim('delegate1@gmail.com')), 'Adithya Delegate', '+919000000001', 'KMC Warangal', 'Psychiatry'),
    (lower(trim('delegate2@gmail.com')), 'Sneha Reddy',      '+919000000002', 'Osmania Medical College', 'Community Medicine'),
    (lower(trim('delegate3@gmail.com')), 'Rahul Sharma',     '+919000000003', 'Gandhi Medical College', 'Pharmacology')
),
upserted_profiles AS (
  INSERT INTO public.profiles (email, full_name, phone, college, department, is_active)
  SELECT
    email,
    full_name,
    phone,
    college,
    COALESCE(public.normalize_medical_department(department), department),
    true
  FROM raw_participants
  ON CONFLICT (email) DO UPDATE
  SET
    full_name = EXCLUDED.full_name,
    phone = COALESCE(EXCLUDED.phone, public.profiles.phone),
    college = COALESCE(EXCLUDED.college, public.profiles.college),
    department = COALESCE(EXCLUDED.department, public.profiles.department),
    is_active = true
  RETURNING id, email
),
target_event AS (
  SELECT id FROM public.events WHERE slug = 'kriti-2027' LIMIT 1
)
INSERT INTO public.event_registrations (event_id, profile_id, registration_source, status)
SELECT te.id, up.id, 'import', 'active'
FROM upserted_profiles up
CROSS JOIN target_event te
ON CONFLICT (event_id, profile_id) DO UPDATE
SET status = 'active';

COMMIT;
```

### D. Bulk-Assign Event Roles (`judge` or `team_head`) by Email & Event Slug
```sql
BEGIN;

WITH raw_staff (event_slug, email, full_name, department, role) AS (
  VALUES
    ('kriti-2027', lower(trim('judge1@kmc.edu')),     'Dr. A. Evaluates',  'General Medicine',  'judge'),
    ('kriti-2027', lower(trim('judge2@kmc.edu')),     'Dr. B. Reviewer',   'General Surgery',   'judge'),
    ('kriti-2027', lower(trim('teamhead1@kmc.edu')),  'Dr. Screening Lead','Community Medicine','team_head')
),
upserted_staff AS (
  INSERT INTO public.profiles (email, full_name, department, is_active)
  SELECT DISTINCT ON (email)
    email,
    full_name,
    COALESCE(public.normalize_medical_department(department), department),
    true
  FROM raw_staff
  ORDER BY email
  ON CONFLICT (email) DO UPDATE
  SET
    full_name = EXCLUDED.full_name,
    department = COALESCE(EXCLUDED.department, public.profiles.department),
    is_active = true
  RETURNING id, email
)
INSERT INTO public.event_roles (event_id, profile_id, role, is_active, revoked_at)
SELECT
  ev.id,
  p.id,
  rs.role,
  true,
  NULL
FROM raw_staff rs
JOIN public.events ev ON ev.slug = rs.event_slug
JOIN public.profiles p ON p.email = rs.email
ON CONFLICT (event_id, profile_id, role) DO UPDATE
SET
  is_active = true,
  revoked_at = NULL;

COMMIT;
```

### E. Safely Revoke / Remove Users Without Breaking Submission History
Never `DELETE` a profile that already has submissions or evaluations (`ON DELETE RESTRICT` prevents accidental data loss). Instead, deactivate their role, registration, or account:
```sql
-- Remove a participant from one event whitelist
UPDATE public.event_registrations er
SET status = 'removed'
FROM public.events ev, public.profiles p
WHERE er.event_id = ev.id
  AND er.profile_id = p.id
  AND ev.slug = 'kriti-2027'
  AND p.email = lower(trim('delegate1@gmail.com'));

-- Revoke a judge or team_head role for one event
UPDATE public.event_roles er
SET is_active = false, revoked_at = now()
FROM public.events ev, public.profiles p
WHERE er.event_id = ev.id
  AND er.profile_id = p.id
  AND ev.slug = 'kriti-2027'
  AND p.email = lower(trim('judge1@kmc.edu'))
  AND er.role = 'judge';

-- Deactivate a user platform-wide
UPDATE public.profiles
SET is_active = false
WHERE email = lower(trim('suspended.user@gmail.com'));
```

### F. Post-Insert Verification Queries
```sql
-- 1. Staff & Admin summary
SELECT
  p.email,
  p.full_name,
  p.is_platform_admin,
  p.is_chronicles_team,
  p.is_active,
  ev.slug AS event_slug,
  er.role,
  er.is_active AS role_active
FROM public.profiles p
LEFT JOIN public.event_roles er ON er.profile_id = p.id
LEFT JOIN public.events ev ON ev.id = er.event_id
ORDER BY p.is_platform_admin DESC, ev.slug NULLS LAST, p.email;

-- 2. Participant registration counts per event
SELECT
  ev.slug,
  ev.name,
  COUNT(*) FILTER (WHERE reg.status = 'active') AS active_participants,
  COUNT(*) FILTER (WHERE reg.is_finalist AND reg.finalist_published) AS published_finalists
FROM public.events ev
LEFT JOIN public.event_registrations reg ON reg.event_id = ev.id
GROUP BY ev.id, ev.slug, ev.name
ORDER BY ev.name;
```

