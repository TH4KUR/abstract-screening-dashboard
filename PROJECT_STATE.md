# Project State

## Project Identity
- **Project name:** Centralised Multi-Event Abstract Submission, Screening & Judging Platform (initial deployment: KRITI 2027)
- **Purpose:** Production-ready, reusable multi-event platform for academic abstract & debate video submission, blinded judging, configurable rubrics, Prelims-to-Finals ranking & shortlisting, Kakatiya Chronicles structured copy-paste extraction, and analytics.
- **Current phase:** Phase 5 — Final UI/UX, Accessibility, Security & Production Readiness Hardening
- **Location:** `.` (Workspace root)
- **Technology stack:** React, Vite, TypeScript, Progressive Web App (`vite-plugin-pwa`), Supabase (PostgreSQL, Auth with Google OAuth, RLS, Edge Functions), Google Drive API v3 (OAuth Refresh Token Storage Nodes), Recharts, QRCode (`qrcode`), Vitest.

## Project Goal
Deliver a strongly typed, database-secured, multi-event submission, screening, and judging platform preserving the visual language and interaction patterns of `deekshithvodela/assignment-screening-appscript-webapp` while replacing Google Sheets / Apps Script with Supabase PostgreSQL + RLS + Edge Functions + modular Google Drive Storage Nodes.

## Current State
- Implementation plan covers Sections 1–32 (`implementation_plan.md`).
- Schema migrations `0001`–`0012`, 9 Deno Edge Functions, persistent Two-Tier Workspace Header & Option Bars across viewports, floating `Explore Participants` slide-over drawer (`<= 1080px`), refcounted modal scroll-isolation, WCAG 2.2 AA accessibility updates, lazy route/chart splitting, ErrorBoundary protection, complete per-event RBAC enforcement, publishable shortlisted-only `evaluation_completed` workflow, Prelims/Finals -> Event Drive folder hierarchy with abstract-title file naming, Same-DB/External Supabase delegate & team formation connector, grouped Canva rich-HTML list extraction with v2 auto-upgrade + metadata copy blocks, combined zero-PII participant declaration, event-round-scoped Team Head Google Drive folder links, grouped unique Registered Delegates import roster, staff-only Multi-Role & Platform Admin dropdown manager, and local test sandbox (`VITE_LOCAL_TEST_BYPASS=true`, dev-only) are implemented cleanly in `.`.

## Architecture
- **Single Primary Supabase Project:** Holds all PostgreSQL tables, RLS policies, `SECURITY DEFINER` Judge-blinded RPCs, Auth, and Deno Edge Functions.
- **Modular Storage Abstraction (`StorageService`):** Routes uploads across dedicated Gmail-backed Google Drive Storage Nodes (`Node A` active, `Node B` standby) via server-side OAuth 2.0 Refresh Tokens (`provider_type: 'google_drive'`), with `SupabaseStorageProvider` supported behind the same interface.
- **Document Preview & Kakatiya Chronicles:**
  - Standard abstract events use blind-named (`<blind_code>_<uuid>.<ext>`), view-only (`anyone` + `reader`) Google Drive `/preview` embeds.
  - Kakatiya Chronicles (`preview_mode = 'structured_copy'`) renders clean plain-text paragraph cards with per-paragraph Copy + extracted image Copy/Download buttons in a zero-overlap/zero-layout-shift layout, plus an `"Open Original Preview ↗"` header link.
- **Prelims & Finals:** Events support `'single_round'` or `'prelims_and_finals'`, round-scoped rubrics, Ranking Dashboard (`RANK()`), Rank X–Y group shortlisting + individual finalist toggles, and gated Finals submission.

## Core Decisions
| Decision | Reason | Status | Affected Area |
| :--- | :--- | :--- | :--- |
| Primary DB + Auth on single Supabase project | Single source of truth, normalized schema, strict RLS | Active | `supabase/migrations`, `src/services` |
| Google Drive Storage Nodes via dedicated Gmail OAuth Refresh Tokens | User has no Workspace Shared Drive; abstracts are view-only blind-named; avoids external Gotenberg/CloudConvert server | Active | `supabase/functions/_shared/storage` |
| Strict DB-enforced Judge Blinding via `SECURITY DEFINER` RPCs | Prevents PII leakage even on direct PostgREST queries; Judges see only Blind ID, Title, and Canonical Department | Active | `supabase/migrations`, `src/services` |
| Kakatiya Chronicles `structured_copy` clean reader + original preview link + QR code | Dedicated `is_chronicles_team` workspace showing shortlisted participants across Prelims/Finals with Canva copy & Drive preview QR | Active | `docxExtractor.ts`, `StructuredCopyReader.tsx`, `KakatiyaChroniclesPage.tsx` |
| Prelims → Finals with Group Range + Individual Shortlisting & Manual Publish/Revoke | Supports multi-stage events with cutoff shortlisting (e.g. Rank 1–25), manual delegate notification push/revoke | Active | `RankingDashboard.tsx`, `update-finalists` |
| Canonical Medical Department Normalization | `departments` table + `normalize_medical_department()` DB trigger + Edge/frontend canonical registry ensures one normalized value per specialty | Active | `0006_canonical_departments.sql`, `departments.ts`, `FinalSubmissionWizard.tsx` |

## Constraints
- Never expose `service_role` keys or Google OAuth secrets in frontend code or `PROJECT_STATE.md`.
- Judges must NEVER receive participant PII (`participant_id`, name, email, phone, college, registration IDs).
- One final submission per participant per event round (`submission_round`), permanently read-only unless explicitly reopened by an administrator with audit logging.
- Default max file size 5 MB (`.doc`, `.docx`), configurable per event/round.
- PWA service worker must NEVER cache API responses, signed URLs, documents, PII, or scores (`NetworkOnly`).
- Never execute mutating git commands without explicit per-prompt user authorization.

## Preserve / Do Not Touch
- Reference screening design tokens (`#1f7e8c` teal palette, 2-panel desktop grid / mobile stack, Previous/Next navigation, dynamic rubric grid, re-evaluation workflow).

## Completed
- Phase 1: Workspace & GitHub reference repo audit.
- Phase 2: Approved architecture & implementation plan.
- Phase 3: Full PostgreSQL migrations + RLS + blinded/ranking/analytics RPCs, Deno Edge Functions, Google Drive Storage Node abstraction, Kakatiya Chronicles `StructuredCopyReader`, Prelims/Finals submission & ranking/shortlisting workflow, React/Vite/TS PWA UI, and unit/component tests.
- Iteration 2–9 Refinements: Cross-event Kakatiya Chronicles (`is_chronicles_team`, shortlisted-only, Prelims/Finals toggle, Drive QR + Copy Image), Judge View Scores Re-evaluate column & title click-to-screen links, Admin Judge filter dropdown, Admin Edit Scores tab, manual Publish/Revoke shortlist notifications, Import missing-name fix & inline quick-create event, deactivated-only Storage Node editing + env readiness checklist, canonical medical college & hospital Department dropdown + DB normalization + Judge visibility, Judge scoring coverage stats & ranking inclusion/exclusion (`ranking_judge_exclusions`), Judge auto-resume / quick-jump controls, Mobile & Responsive UI + Fullscreen portal fixes, RBAC hardening (`verify-access` whitelist closure + `finalist_published` + event-scoped UI/sandbox guards), refcounted `useBodyScrollLock` modal scroll isolation, `.score-btn` active hover/tap contrast fix, publishable shortlisted-only `evaluation_completed` status (`0008_publishable_evaluation_status.sql` + `update-finalists` + participant UI guard), SQL Editor bulk population prompt guide (`docs/sql-population-guide.md`), and full deployment & env var guide (`docs/deployment-guide.md`).

## In Progress
- Deployment provisioning (Supabase project setup, Google OAuth, Gmail Storage Node refresh tokens).

## Open Issues
- None yet.

## Known Findings
- Standard GCP Service Accounts have 0 GB Drive quota on `@gmail.com`; dedicated Gmail accounts with OAuth Refresh Tokens (and GCP OAuth Consent Screen set to "In Production") avoid 7-day token expiry and quota errors.

## Important Files / Components
- `supabase/migrations/` — PostgreSQL schema, constraints, RLS, blinded RPCs, ranking RPCs.
- `supabase/functions/` — Deno Edge Functions for auth whitelist, import, atomic submission, Drive storage routing, DOCX extraction, finalists, reopening, storage admin.
- `src/` — React + TypeScript PWA organized into `styles/`, `types/`, `config/`, `services/`, `hooks/`, `utils/`, `components/`, `pages/`.

## Dependencies / External Systems
- Primary Supabase Project (PostgreSQL, Auth Google OAuth, Edge Functions).
- Google Cloud Console Project (OAuth Client ID/Secret in Production mode, Drive API v3).
- Dedicated Gmail Drive Node A & Node B accounts.

## Verification Status
- TypeScript (`npm run typecheck`): PASS
- Unit & Component Tests (`npm run test`): PASS (15 test files, 44 tests passing)
- Production Build + PWA (`npm run build`): PASS
- Live Supabase RLS / OAuth / Drive E2E: NOT RUN (requires live Supabase & Google OAuth environment credentials)

## Next Direction
- Provision Primary Supabase project, apply `supabase/migrations/*.sql` (`0001`–`0012`), deploy all 9 Edge Functions, set secrets, optionally pre-populate users via SQL Editor (`docs/deployment-guide.md` & `docs/sql-population-guide.md`), and run live integration verification.
