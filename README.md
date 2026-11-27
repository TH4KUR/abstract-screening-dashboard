# Centralised Multi-Event Abstract Submission, Screening & Judging Platform

Production-ready React + Vite + TypeScript PWA backed by Supabase (PostgreSQL, Auth, RLS, Edge Functions) and modular Google Drive storage nodes.

## Features
- **Multi-Event Architecture:** Dynamically configure events, rounds (`single_round` or `prelims_and_finals`), deadlines, file-size limits, rubrics, and preview modes (`drive_preview` or `structured_copy`).
- **Role-Based Access Control:** Administrator, Participant / Delegate, Team Head, and Blinded Judge enforced by PostgreSQL RLS and `SECURITY DEFINER` RPCs.
- **Final Submission – Read Only:** Mandatory Abstract Title, magic-byte & size validation, atomic upload lock, CSPRNG 5-char blind code (`A7K2P`), permanent delegate read-only lock, and audited admin reopening.
- **Kakatiya Chronicles Structured Copy-Paste Reader:** Clean plain-text paragraph `Copy` buttons + extracted image `Copy Image` / `Download` buttons (zero overlap, zero layout shift) + `"Open Original Preview ↗"` link.
- **Prelims → Finals Ranking & Shortlisting:** Live SQL ranking (`RANK()`), tie-boundary indicators, batch rank range shortlisting (e.g., Rank 1–25), and preserved individual finalist toggles.
- **Multi-Node Storage Routing:** Modular `StorageService` routing across Node A (active) and Node B (standby) with configurable 70% / 75% / 85% / 90% alerts.
- **Debate Video Verification:** Server-side Google Drive API v3 validation ensuring `video/*` MIME type and `Anyone with the link – Viewer` access.

## Local Development
```bash
cp .env.example .env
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

