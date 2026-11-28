# Centralised Multi-Event Abstract Submission, Screening & Judging Platform

Production-ready React + Vite + TypeScript PWA backed by Supabase (PostgreSQL, Auth, RLS, Edge Functions) and modular Google Drive storage nodes.

## Features
- **Multi-Event Architecture:** Dynamically configure events, rounds (`single_round` or `prelims_and_finals`), deadlines, accepted formats (`.doc`, `.docx`, `.ppt`, `.pptx`, `.pdf`, `.jpg`, `.jpeg`, `.png`, `.webp`), file-size limits, optional second upload slots, rubrics, and preview modes (`drive_preview` or `structured_copy`).
- **Role-Based Access Control:** Administrator, Participant / Delegate, Team Head, and Blinded Judge enforced by PostgreSQL RLS and `SECURITY DEFINER` RPCs.
- **Final Submission – Read Only:** Mandatory Abstract Title, magic-byte & container validation across Word/PPT/PDF/Images, atomic upload lock, CSPRNG 5-char blind code (`A7K2P`), optional per-event Additional File Upload (custom Heading, Description, Required/Optional availability stored inside `<Prelims|Finals>/<Event Name>/<Heading>/`), permanent delegate read-only lock, and audited admin reopening.
- **Kakatiya Chronicles Structured Copy-Paste Reader:** Auto-extracted v2 copy blocks (Title, Authors, College, Department, numbered Canva rich-HTML lists, clean paragraphs) + extracted image `Copy Image` / `Download` buttons (zero overlap, zero layout shift) + `"Open Original Preview ↗"` link.
- **Prelims → Finals Ranking & Shortlisting:** Live SQL ranking (`RANK()`), tie-boundary indicators, batch rank range shortlisting (e.g., Rank 1–25), manual shortlist publish/revoke notifications, and preserved individual finalist toggles.
- **Same-DB & External Delegate / Team Sync:** Built-in Supabase table connector (`sync-external-delegates`) supporting optional team columns (`team_id`, `team_name`, `team_role`, `team_members`) or companion team tables (surfaced to Team Heads, Ranking, Registered Delegates, and Chronicles while keeping Judges strictly blinded).
- **Multi-Node Storage Routing & Folder Governance:** Modular `StorageService` routing across Node A (active) and Node B (standby) with configurable 70% / 75% / 85% / 90% alerts, plus automatic view-only Google Drive folder access for Admins (Root Folder) and Team Heads (Event Round folders).
- **Debate Video Verification & Mobile Player:** Server-side Drive API v3 validation with automatic Node A/B OAuth fallback (`video/*` + `Anyone with the link – Viewer`), tab-switch session stability, compact single-row action bar & mobile `clamp(280px, 48dvh, 380px)` video viewport sizing so Drive player controls never clip, and login-only Privacy Policy & Disclosure modals.

## Local Development
```bash
cp .env.example .env.local
# Fill VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY
npm install
npm run dev
```

## Verification Commands
```bash
npm run typecheck
npm run test
npm run build
```

See [docs/deployment-guide.md](docs/deployment-guide.md), [docs/sql-population-guide.md](docs/sql-population-guide.md), [docs/supabase-setup.md](docs/supabase-setup.md), and [docs/google-drive-node-setup.md](docs/google-drive-node-setup.md) for deployment, credential setup, and SQL bulk population.

## License
Licensed under the [MIT License](LICENSE) — Copyright © 2026 [Deekshith Vodela](https://www.linkedin.com/in/deekshithvodela/).

