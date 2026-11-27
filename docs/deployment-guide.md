# Complete Production Deployment & Environment Variable Guide

This guide covers everything needed to deploy the **Centralised Multi-Event Abstract Submission, Screening & Judging Platform** (`KRITI Central`) from scratch: prerequisites, every frontend & backend environment variable (including exact UI locations), ordered SQL migrations, Google OAuth setup, dedicated Gmail Google Drive storage nodes, Edge Function deployment, and frontend hosting.

---

## 1. Prerequisites

- **Node.js `20.x+`** & `npm`
- **Supabase CLI** (`npm install -g supabase` or `npx supabase`) & a Supabase account
- **Google Cloud Console** account (for Google OAuth login & Google Drive API v3)
- **Dedicated Gmail accounts** (`@gmail.com`) for storage nodes (e.g., Node A + optional standby Node B). Standard GCP Service Accounts have **0 GB** Drive quota on personal Gmail accounts, so the platform uses OAuth 2.0 Refresh Tokens tied to dedicated storage Gmail accounts.
- **Frontend host** (Vercel, Cloudflare Pages, or Netlify)

---

## 2. Complete Environment Variables & Secrets Inventory

> **Security Rule:** Variables starting with `VITE_` are compiled into the browser bundle. **NEVER** prefix `SUPABASE_SERVICE_ROLE_KEY`, `GOOGLE_OAUTH_CLIENT_SECRET`, or `STORAGE_*_DRIVE_REFRESH_TOKEN` with `VITE_`.

### 2.1 Frontend Public Variables (`.env.local` / Hosting Dashboard)

| Variable | Required | Purpose | Where to Find It |
| :--- | :--- | :--- | :--- |
| `VITE_SUPABASE_URL` | **Yes** | Primary Supabase API endpoint (`https://<project-ref>.supabase.co`) | **Supabase Dashboard → Project Settings → Data API** (Project URL) or **Home → Connect** |
| `VITE_SUPABASE_ANON_KEY` | **Yes** | Public anonymous/publishable key (`anon` / `sb_publishable_...`) | **Supabase Dashboard → Project Settings → API Keys** (`anon` / `public` key) |
| `VITE_LOCAL_TEST_BYPASS` | No (`false` in prod) | Enables local UI persona switcher in dev mode only (`import.meta.env.DEV` enforced) | Always set `false` (or omit) in production builds |

### 2.2 Supabase Auto-Injected Backend Variables (No Manual Setup Needed)

Supabase automatically provides these inside every deployed Edge Function runtime:
- `SUPABASE_URL` — Primary project URL
- `SUPABASE_SERVICE_ROLE_KEY` — Privileged service key used by Edge Functions (`verify-access`, `submit-abstract`, `update-finalists`, `import-participants`, `sync-external-delegates`, `storage-admin`, `reopen-submission`, `submit-debate-video`, `extract-chronicles`)

### 2.3 Backend Edge Function Secrets (`supabase secrets set`)

| Secret Name | Required | Purpose | Where to Find / Generate It |
| :--- | :--- | :--- | :--- |
| `INITIAL_ADMIN_EMAILS` | **Yes** | Comma-separated lowercase bootstrap admin emails (`a@b.com,c@d.com`) that auto-provision `is_platform_admin = true` on first Google login | Your organizer/admin Google email(s) |
| `ALLOWED_ORIGINS` | Recommended | Comma-separated production browser origins (`https://abstracts.kriti.org,http://localhost:5173`) to restrict Edge Function CORS (`*` if omitted) | Your deployed frontend URL(s) |
| `GOOGLE_OAUTH_CLIENT_ID` | **Yes** (for Drive upload/extract) | OAuth 2.0 Client ID used to mint short-lived Drive access tokens from refresh tokens | **Google Cloud Console → APIs & Services → Credentials → OAuth 2.0 Client IDs → Client ID** |
| `GOOGLE_OAUTH_CLIENT_SECRET` | **Yes** (for Drive upload/extract) | Paired OAuth 2.0 Client Secret | **Google Cloud Console → APIs & Services → Credentials → OAuth 2.0 Client IDs → Client secret** |
| `STORAGE_NODE_A_DRIVE_REFRESH_TOKEN` | **Yes** (for Document uploads) | Long-lived OAuth 2.0 refresh token authorized by the Node A Gmail account | **Google OAuth Playground** (`https://developers.google.com/oauthplayground`) — see Step 6 |
| `STORAGE_NODE_A_DRIVE_FOLDER_ID` | Recommended | Fallback root Google Drive folder ID for Node A (also editable in **Admin → Storage Nodes**) | Open destination Drive folder in browser → copy ID after `/folders/` in URL |
| `STORAGE_NODE_B_DRIVE_REFRESH_TOKEN` | Optional | Standby Node B OAuth refresh token when scaling beyond 15 GB | Repeat Step 6 signed in as Node B Gmail |
| `STORAGE_NODE_B_DRIVE_FOLDER_ID` | Optional | Standby Node B Drive folder ID | Copy folder ID after `/folders/` in Node B Drive URL |
| `GOOGLE_DRIVE_API_KEY` | Optional | Read-only fallback key for checking public Debate Video metadata if Node A OAuth client is absent | **Google Cloud Console → APIs & Services → Credentials → Create Credentials → API Key** (restrict to Google Drive API) |
| `STORAGE_<NODE_KEY>_URL` & `STORAGE_<NODE_KEY>_SERVICE_ROLE_KEY` | Only if using a Supabase Storage node (`provider_type = 'supabase'`) | External/secondary Supabase Storage project URL & service role key | Target Supabase Storage project's **Project Settings → API Keys** |
| `EXTERNAL_DELEGATES_SUPABASE_SERVICE_KEY` *(or custom `secret_env_key`)* | Optional (if connecting external delegate DB) | Service role key of an external Supabase project storing existing delegate registrations | External Supabase project's **Project Settings → API Keys** |

---

## 3. Step 1 — Create Primary Supabase Project & Run Migrations (0001–0010)

1. In [Supabase Dashboard](https://supabase.com/dashboard), click **New Project** and choose a region close to your users.
2. Link your local workspace via CLI:
   ```bash
   npx supabase login
   npx supabase link --project-ref <YOUR_PROJECT_REF>
   ```
   *(Where is `<YOUR_PROJECT_REF>`? It is the 20-character ID in `https://supabase.com/dashboard/project/<YOUR_PROJECT_REF>`, also shown in **Project Settings → General → Reference ID**.)*
3. Apply all **10 SQL migrations** in exact numeric order (`supabase db push` does this automatically, or paste each file in order in **SQL Editor**):
   1. `supabase/migrations/0001_initial_schema.sql`
   2. `supabase/migrations/0002_rls_and_security_functions.sql`
   3. `supabase/migrations/0003_analytics_and_team_head_rpcs.sql`
   4. `supabase/migrations/0004_iteration2_refinements.sql`
   5. `supabase/migrations/0005_iteration3_chronicles_and_storage.sql`
   6. `supabase/migrations/0006_canonical_departments.sql`
   7. `supabase/migrations/0007_ranking_judge_exclusions.sql`
   8. `supabase/migrations/0008_publishable_evaluation_status.sql`
   9. `supabase/migrations/0009_security_and_performance_hardening.sql`
   10. `supabase/migrations/0010_external_delegate_sources.sql`
4. Run optional baseline storage node seed rows (`node_a` & `node_b` placeholders) in **SQL Editor**:
   - Paste and execute `supabase/seed.sql`.

---

## 4. Step 2 — Google Cloud Project & OAuth Setup

1. Go to [Google Cloud Console](https://console.cloud.google.com/) and create/select a project.
2. Enable **Google Drive API**:
   - **APIs & Services → Library → search "Google Drive API" → Enable**.
3. Configure **OAuth Consent Screen** (**Google Auth Platform → Branding / Audience**):
   - User Type: **External**.
   - App name, user support email, developer contact email -> Save.
   - **CRITICAL:** Publish the app status to **In Production** (**Audience → Publish App**). In **Testing** mode, OAuth refresh tokens expire every **7 days**, which would break Storage Node Drive uploads mid-event. You do **not** need Google verification just to authorize your own storage Gmail accounts (`node_a`/`node_b`).
4. Create **OAuth 2.0 Client ID** (**Google Auth Platform → Clients / Credentials → Create OAuth client ID → Web application**):
   - Add the following **Authorised redirect URIs**:
     - `https://<YOUR_PROJECT_REF>.supabase.co/auth/v1/callback` *(for Supabase Google Sign-In)*
     - `https://developers.google.com/oauthplayground` *(temporarily, to mint Node A/B refresh tokens)*
   - Copy **Client ID** and **Client Secret** — you will use them in both Supabase Auth and `GOOGLE_OAUTH_CLIENT_ID` / `GOOGLE_OAUTH_CLIENT_SECRET`.
5. *(Optional)* Create an API key for `GOOGLE_DRIVE_API_KEY`:
   - **Credentials → Create Credentials → API Key** → Edit Key → **API restrictions → Restrict key → Google Drive API**.

---

## 5. Step 3 — Enable Google Auth in Supabase

1. In **Supabase Dashboard → Authentication → Sign In / Providers → Google**:
   - Toggle **Enable Sign in with Google** ON.
   - Paste your **Google Client ID** and **Google Client Secret**.
   - Copy the **Callback URL** shown there to double-check it matches Step 4 (`https://<YOUR_PROJECT_REF>.supabase.co/auth/v1/callback`).
2. In **Supabase Dashboard → Authentication → URL Configuration**:
   - **Site URL:** Your production frontend URL (e.g., `https://kriti.yourcollege.org`).
   - **Additional Redirect URLs:** Add:
     - `https://kriti.yourcollege.org/**`
     - `http://localhost:5173/**` *(for local development)*

---

## 6. Step 4 — Provision Dedicated Gmail Drive Storage Nodes (Node A & Node B)

For **Node A** (and optionally **Node B**):
1. Sign into Google Drive with your dedicated storage Gmail account (e.g., `kriti.storage.nodea@gmail.com`).
2. Create a folder (e.g., `KRITI_Platform_Storage_NodeA`) and open it. Copy the Folder ID from the URL (`https://drive.google.com/drive/folders/<FOLDER_ID>`).
3. Open [Google OAuth 2.0 Playground](https://developers.google.com/oauthplayground):
   - Click the **Settings gear icon** (top-right) → check **Use your own OAuth credentials**.
   - Enter your `GOOGLE_OAUTH_CLIENT_ID` and `GOOGLE_OAUTH_CLIENT_SECRET`.
4. In Step 1 (left panel), enter scope:
   - `https://www.googleapis.com/auth/drive` *(allows upload, `anyone` view-only permissions, and Drive quota checks via `about.get`)*
   - Click **Authorize APIs** and sign in with your **Storage Node A Gmail** (`kriti.storage.nodea@gmail.com`). If a "Google hasn't verified this app" screen appears, click **Advanced → Go to <App> (unsafe)** (safe because you own the GCP app).
5. In Step 2, click **Exchange authorization code for tokens** and copy the **Refresh token** (`STORAGE_NODE_A_DRIVE_REFRESH_TOKEN`).
6. *(Recommended after generating tokens)* Remove `https://developers.google.com/oauthplayground` from your GCP OAuth Client's Authorised redirect URIs.

---

## 7. Step 5 — Set Edge Function Secrets & Deploy All 9 Functions

1. Set secrets via Supabase CLI (replace placeholder values):
   ```bash
   npx supabase secrets set \
     INITIAL_ADMIN_EMAILS="admin1@gmail.com,admin2@college.edu" \
     GOOGLE_OAUTH_CLIENT_ID="your-client-id.apps.googleusercontent.com" \
     GOOGLE_OAUTH_CLIENT_SECRET="your-client-secret" \
     GOOGLE_DRIVE_API_KEY="your-optional-api-key" \
     STORAGE_NODE_A_DRIVE_REFRESH_TOKEN="1//0g..." \
     STORAGE_NODE_A_DRIVE_FOLDER_ID="1AbCdEf..."
   ```
   *(If provisioning Node B as standby, also set `STORAGE_NODE_B_DRIVE_REFRESH_TOKEN` and `STORAGE_NODE_B_DRIVE_FOLDER_ID`.)*

2. Deploy all **9 Edge Functions** defined in `supabase/functions/` (`supabase/config.toml` sets `verify_jwt = true` for all of them):
   ```bash
   npx supabase functions deploy verify-access
   npx supabase functions deploy import-participants
   npx supabase functions deploy sync-external-delegates
   npx supabase functions deploy submit-abstract
   npx supabase functions deploy submit-debate-video
   npx supabase functions deploy update-finalists
   npx supabase functions deploy reopen-submission
   npx supabase functions deploy storage-admin
   npx supabase functions deploy extract-chronicles
   ```
   *(Or deploy all at once with `npx supabase functions deploy`.)*

---

## 8. Step 6 — Frontend Build, Hosting & Custom Domain / DNS

### Build Configuration (Vercel / Cloudflare Pages / Netlify)
- **Build Command:** `npm run build` (`tsc -b && vite build`)
- **Output Directory:** `dist`
- **Node Version:** `20.x`
- **Environment Variables:**
  - `VITE_SUPABASE_URL`
  - `VITE_SUPABASE_ANON_KEY`
  - `VITE_LOCAL_TEST_BYPASS=false`

### SPA Routing Rewrites (Required for React Router + PWA)
Ensure all unknown paths rewrite to `/index.html`:
- **Vercel:** Create `vercel.json` with `{ "rewrites": [{ "source": "/(.*)", "destination": "/index.html" }] }`
- **Netlify / Cloudflare Pages:** Create `public/_redirects` with `/* /index.html 200` (Cloudflare Pages also auto-serves `index.html` when no `404.html` exists)

*(Note: PWA service worker rules in `vite.config.ts` already enforce `NetworkOnly` for Supabase API/Auth/Functions and Google Drive URLs so private documents and scores are never cached offline.)*

### Custom Domain & DNS
1. Add your custom domain (e.g., `abstracts.kriti.org`) in your frontend host dashboard and add the `CNAME` / `A` DNS record at your DNS provider.
2. Update **Supabase Dashboard → Authentication → URL Configuration → Site URL** and **Additional Redirect URLs** to include `https://abstracts.kriti.org/**`.

---

## 9. Step 7 — Post-Deployment Checklist & Verification

1. **First Admin Sign-In:** Sign in with an email listed in `INITIAL_ADMIN_EMAILS`. Confirm you land on **Admin** (`is_platform_admin = true` auto-created).
2. **Activate Storage Node A:** Go to **Admin → Storage Nodes**, verify secret readiness indicators are all green (`OAuth Client`, `Refresh Token`, `Folder ID`), paste Node A's real Folder ID if using `seed.sql`, and click **Activate** (verifies Drive connection and free quota live).
3. **Populate Events & Users:** Either create events in **Admin → Events** + upload Excel/CSV in **Admin → Import**, OR bulk-insert via SQL Editor using [docs/sql-population-guide.md](./sql-population-guide.md).
4. **End-to-End Smoke Test:**
   - Upload a test `.docx` abstract as a registered delegate → verify Drive `/preview` renders cleanly and submission locks as `Final submission received`.
   - Score it as a Judge → confirm Judge View Scores & Admin Rankings work, while Delegate Dashboard still displays `Final submission received` until Admin clicks **Push Shortlist & Evaluation Status**.
   - Publish shortlist → verify ONLY shortlisted finalists update to `Evaluation completed` + `Shortlisted Finalist`.

---

## 10. Common Troubleshooting

| Symptom | Cause | Fix |
| :--- | :--- | :--- |
| `403 NOT_WHITELISTED` on login | User email not in `profiles` and not in `INITIAL_ADMIN_EMAILS` | Add user via Admin Import or `docs/sql-population-guide.md`, matching Google email in lowercase |
| `403 NOT_AUTHORISED` on login | Profile exists (`is_active = true`), but no active registration, event role, admin, or chronicles flag | Assign an active `event_registrations` or `event_roles` row |
| Google Drive upload fails after 7 days (`invalid_grant`) | GCP OAuth Consent Screen left in **Testing** | Publish Consent Screen to **In Production** in GCP and generate a fresh refresh token |
| Storage node shows 0 B or fails quota check | Playground scope used `drive.file` without full quota permission, or wrong Folder ID | Re-authorize Playground with `https://www.googleapis.com/auth/drive` and verify folder belongs to that Gmail account |
| Edge Function returns `401 Invalid JWT` | User session stale or `VITE_SUPABASE_ANON_KEY` belongs to wrong Supabase project | Verify `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` match the linked project |

