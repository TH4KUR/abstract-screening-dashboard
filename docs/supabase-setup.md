# Supabase & Deployment Setup Guide

## 1. Primary Supabase Project Setup
1. Create a Supabase project (PostgreSQL + Auth + Edge Functions).
2. Run all SQL migrations in numeric order via Supabase CLI (`supabase db push`) or SQL Editor:
   - `supabase/migrations/0001_initial_schema.sql` through `supabase/migrations/0009_security_and_performance_hardening.sql`
   - Optional baseline node placeholders: `supabase/seed.sql`

## 2. Google OAuth Configuration (Authentication)
1. In **Google Cloud Console > APIs & Services > Credentials**, create an OAuth 2.0 Client ID (Web Application).
2. Add your Supabase callback URL (`https://<project-ref>.supabase.co/auth/v1/callback`) to **Authorised redirect URIs**.
3. Enable **Google** provider in **Supabase Dashboard > Authentication > Providers** with the Client ID and Client Secret.
4. Set Site URL & Redirect URLs in Supabase Auth to your frontend domain (e.g., `https://your-app.vercel.app` and `http://localhost:5173`).

## 3. Edge Function Secrets & Deployment
Configure server-only secrets (never put these in `.env` with `VITE_`):
```bash
supabase secrets set \
  INITIAL_ADMIN_EMAILS="admin@example.com" \
  GOOGLE_OAUTH_CLIENT_ID="your-client-id" \
  GOOGLE_OAUTH_CLIENT_SECRET="your-client-secret" \
  GOOGLE_DRIVE_API_KEY="your-drive-api-key" \
  STORAGE_NODE_A_DRIVE_REFRESH_TOKEN="your-node-a-refresh-token" \
  STORAGE_NODE_A_DRIVE_FOLDER_ID="your-node-a-folder-id"

supabase functions deploy verify-access
supabase functions deploy import-participants
supabase functions deploy submit-abstract
supabase functions deploy submit-debate-video
supabase functions deploy update-finalists
supabase functions deploy reopen-submission
supabase functions deploy storage-admin
supabase functions deploy extract-chronicles
```

## 4. Frontend Deployment (Vercel / Cloudflare Pages / Netlify)
- Build command: `npm run build`
- Output directory: `dist`
- Environment variables:
  - `VITE_SUPABASE_URL`
  - `VITE_SUPABASE_ANON_KEY`

