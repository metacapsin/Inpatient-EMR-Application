# Project Status: Completed Modules and What Comes Next

Date: 2026-12-07, refreshed 2026-12-08 after the chart-notes merge and RBAC Phase B, 2026-12-11 after RBAC Phase C, and 2026-12-14 after RBAC Phase D and the dead-code cleanup. Prepared from the `rbac-phase-a` and `in-patient-notes` branches plus `docs/healthcare-audit/progress-log.md`, `module-inventory.md`, `next-module-plan.md` and the per-module completion reports. This file is the one-page answer to "what is done and what are we building next"; the per-module `01-completed-work.md` files remain the detailed record.

## 1. Branches and how they relate

| Branch | Base | What it carries | Last commit |
|---|---|---|---|
| `main` | — | Everything through RBAC Phase C (merge `1272c4b` of `feature/chart-notes-rbac-phase-b`) | `1272c4b` |
| `feature/rbac-phase-d` (current) | `main` | RBAC Phase D hardening + dead-code cleanup (`rbac/09-phase-d-completed.md`), not yet merged | `18fbca9`, 2026-12-14 |
| `phase1-audit-remediation` | `main` | Phase 0 + Phase 1 audit remediation: security, audit logging, RBAC v1, clinical modules (progress-log entries 0 to 21) | `5662fcb` |
| `rbac-phase-a` | `phase1-audit-remediation` | RBAC Phase A: 13 department roles, permission registry, all 127 gates converted, Users & Roles screen, role-filtered UI (`rbac/03-phase-a-completed.md`) | `2ef1d9c`, 2026-12-04 |
| `notes-merge` | `rbac-phase-a` | `in-patient-notes` merged and converted to the registry (`chart-notes/01-completed-work.md`), then RBAC Phase B department portals (`rbac/05-phase-b-completed.md`) | 2026-12-08 |
| `in-patient-notes` (remote only) | `phase1-audit-remediation` | Patient chart notes module: free-text and structured (CPT-coded) notes on the facesheet, 8 endpoints, 2 migrations, 25 form/compose files | `4e8a439`, 2026-12-02 |

**Resolved 2026-12-08:** `in-patient-notes` is merged into `notes-merge` (cut from `rbac-phase-a`); the points below describe why the merge was needed and are kept for the record. Recommended next step: PR `notes-merge` → `main`.

The two feature branches did not contain each other. `in-patient-notes` was cut **before** Phase A, so:

- Its new router `backend/src/routes/patientChartNotes.js` uses `requireRole(...)`, which Phase A deleted. It will not start on top of `rbac-phase-a` until converted to `requirePermission(...)` with new keys (`chartnotes.view`, `chartnotes.write`, `chartnotes.sign`, `chartnotes.error`).
- Both branches add a migration numbered `032` (`032_rbac_phase2.sql` vs `032_patient_chart_notes.sql`) and the notes branch adds `033_patient_chart_notes_structured.sql`. The runner applies by filename so both run, but the notes migrations should be renumbered `034`/`035` on merge to keep ordering honest.
- The notes branch also touches 20 facesheet pages and swaps `react-hot-toast` for `@/lib/toast`; those pages were given `usePermissions()` write-control gating on `rbac-phase-a` (enhancement 2026-12-04), so expect merge conflicts in `pages/patient/*.tsx`, `authSlice.tsx`, `api.ts` and `Dashboard.tsx`.

Recommended merge direction: `in-patient-notes` → `rbac-phase-a`, then `rbac-phase-a` → `main`.

## 2. Completed modules

"Completed" means a completion report exists under `docs/healthcare-audit/<module>/01-completed-work.md` (or `03-phase-a-completed.md`) with tests passing. Scores are the audit's verified-functionality estimate at completion, not a claim of feature-complete.

### Platform and security (on `rbac-phase-a`)

- **Audit (entry 0).** Full application audit: 70-module inventory, gap analysis, issue list, roadmap.
- **Patient details / facesheet (entry 1).** 26 tabs routed, 18 on live data; mobile clipping, wrong-patient dietary bug, dead tabs fixed.
- **AI assistant (entry 2).** Browser-side Gemini call removed; server-side proxy with audit, role gate and minimised context. Open on your side: new Gemini key and BAA decision.
- **Authentication Phase 0 (entry 3).** Password logging removed; self-service `/auth/register` behind a flag.
- **Eligibility logging (entry 4).** PHI-free 270/271 log summary.
- **Frontend platform (entry 5).** Mock flags and fallbacks removed from the shipped build.
- **CI and test infrastructure (entry 6).** `ci.yml`, backend and frontend jobs, permission-map drift check (added in Phase A).
- **Discharge workspace (entry 7).** Client gate alignment with the server.
- **Dashboard mock prior-auth strip removed (entry 8).**
- **Audit logging (entry 9).** `audit_events` table, request middleware, admin Audit Trail screen.
- **Authentication and session hardening (entry 10).** MFA (TOTP), lockout, password policy, idle timeout, logout revocation, per-request active/role check.
- **RBAC v1 (entry 13).** Read-side gating on notes, labs, meds, documents; admin separated from clinical attestations (SEC-17); first `RoleGuard`.
- **Patient portal / SMART on FHIR (entry 14).** Invite takeover fix, tenant-scoped login, `.well-known` placement, token storage.
- **Security hardening (entry 15).** DB TLS default, encryption key, secret handling, HL7 transport hardening.
- **RBAC Phase A (2026-11-19, gap passes to 2026-12-04).** 13 department roles, `departments` table, 106-key permission registry shared by server and browser, all 127 route gates converted, nav/routes/settings/chart tabs filtered by permission, role landing redirect, permission-aware dashboard, Settings → Users & Roles screen, order-type and document scoping by role, every write control hidden unless the role holds its key, seed users for every role. Backend suite 152/152. Role-access test workbook: `rbac/role-access-test-matrix.xlsx`.

### Clinical and operational (on `rbac-phase-a`)

- **Results and critical notifications (entry 16).** Targeted routing to ordering provider, attending and assigned nurse; read-back fields; 30-minute escalation job; imaging criticals; re-notify on correction.
- **Admission / discharge / beds (entry 17).** Admission types and sources, admitting physician and care team, visit number, observation status, readmission flag, admission checklist, discharge order with physician approval, disposition codes, AMA and deceased workflows, pending-results gate.
- **Problem list and clinical documentation (entry 18).** Present-on-admission and principal diagnosis, physician note co-sign, retained note versions, overdue-documentation worklist.
- **Patient registration (entry 19).** USCDI demographics (gender identity, sex at birth, coded race/ethnicity, interpreter), next-of-kin and guardian roles, unknown-patient path, registration-time consent.
- **CPOE and order dashboard (entry 20).** Order sets, verbal orders with read-back and co-sign, hold/renew/modify, five new order types, real acknowledge, dashboard role gate.
- **Vitals, labs, imaging (entry 21).** Respiratory rate and height restored, duplicate lab store removed, 20-test lab catalog with per-specimen accession numbers, code-event note persistence, imaging pregnancy and contrast-allergy safety fields.

### Clinical documentation (merged 2026-12-08, `chart-notes/01-completed-work.md`)

- **Patient chart notes.** New `patient_chart_notes` table (draft → completed → marked-in-error lifecycle, assigned provider, signature fields) plus a `structured_payload` column. Eight endpoints: create, list by patient, get, update, mark in error, restore, delete, sign. Ten note types: free-text office/TCM/CCM notes, Follow-Up Progress Note (99212-99215), Neurology H&P, H&P High Complexity (99205/99345), TCM Initial Visit, CCM Follow-Up Staff Time, CCM Initial MD Visit (99487), G-Codes preventive services. Each structured type has a typed form and a compose function that renders the narrative. New `CreateProgressNotePage`. Merged onto the Phase A registry with `chartnotes.view/write/sign/error`, per-role note-type lanes, server-derived signer, `tests/patientChartNotes.test.js`.

- **RBAC Phase B (2026-12-08, `rbac/05-phase-b-completed.md`).** Department portals on one shared `DepartmentWorklist` component and one read-only `routes/worklists.js`: lab, imaging, provider, nursing (+ charge-nurse unit overview), pharmacy, medical records, front desk; `ROLE_HOME` points every role at its portal or existing page; Home/logo go there. Migration 036 (`orders.verified_at/by`, read only). Backend suite 166/166; 13 landing screenshots in `rbac/screenshots/`.

- **RBAC Phase D + dead-code cleanup (2026-12-14, `rbac/09-phase-d-completed.md`).** Per-tenant permission overrides (Settings → Roles & Permissions, effective on the next request, SEC-17 keys locked for admin), nurse unit scoping by department wards with a visible scope and charge-nurse cross-ward view, two-step idempotent critical-result escalation (charge nurse 30 min, attending 60), denied-access filter and tile in the Audit Trail, refreshed design page / workbook / 21 screenshots with the role-walk script committed. Dead code: seven pages on non-existent endpoints, the legacy `api/` tree, report stubs, unrouted pages, the Stripe patient checkout and its client-side bypass removed; History "Medical" conditions migrated into the problem list (migration 043). Migrations 040–044 (044 = hardening pass). Backend suite 216/217.

- **RBAC Phase C (2026-12-11, `rbac/07-phase-c-completed.md`).** The five hand-offs between departments: lab result verification (technician entries forced preliminary, physician verifies), lab/imaging report attachments + a results inbox, imaging report upload + radiologist finalize, medical-records requests (new `record_requests` table and router, plus the general document-upload UI `module-inventory.md` flagged missing), pharmacy order verify/reject with an MAR badge. The five pre-existing inline notification inserts (critical labs, critical imaging, ADT bed-flow, critical-result escalation) plus the four new producers all now go through one `lib/notifications.js` `notify()` helper; the bell shows relative time, type badges and navigates to a link. Migration 039. Backend suite 171/171 → 201/201.

### Earlier, pre-audit modules (on `main`, verified by the audit)

Tenant and hospital setup, patient search and list, allergies, bed management and EVS, medication reconciliation, code events, eligibility verification (Stedi 270/271), appointments, visitors and family contacts, FHIR Patient Access API (8 resources), ICD-10-CM problem list, CDS drug-interaction and allergy engine.

## 3. In progress or proposed, not started

| Module | State | Where |
|---|---|---|
| Medication safety / electronic MAR | Proposal written 2026-11-13, awaiting approval. Deferred to the end of Phase 1 per your direction. Closes SAF-02/03/04/16/17/18/23, BUG-15 | `medication-safety/00-proposal.md` |
| Nursing documentation | Proposal written 2026-11-13, awaiting approval. Deferred to the end of Phase 1 per your direction. Shift notes, SBAR handoff, risk assessments persisted, server-side flowsheet signatures. Closes SAF-05/09, BUG-03/11, SEC-09 | `nursing-documentation/00-proposal.md` |
| Phase D follow-ups | Small: nav entry or removal for `HealthTrends`; nurse Documents capture in `scripts/role-walk.mjs`; the two global seed usernames (`nurse.lee`, `nurse.float`) | `rbac/09-phase-d-completed.md` §Open items |

## 4. Not started (Phase 2 and 3 from the roadmap)

BCMA, pharmacy inventory and formulary (the verify/reject queue itself is done — RBAC Phase C); procedures and ICD-10-PCS; physician and nursing dashboards (covered by RBAC Phase B); charge capture and chargemaster; coding (CPT/HCPCS/DRG); claims 837I and remittance 835; patient statements and payments; Stripe tenant billing; quality-measures backend (eCQM/NHSN); reporting (census, LOS, readmissions, occupancy); C-CDA transitions of care; Direct messaging; LIS and PACS interfaces; FHIR US Core conformance and `$export`; duplicate-patient merge; allied-health notes and dietary backends.

## 5. Recommended order for what comes next

1. ~~Merge `in-patient-notes`~~ done 2026-12-08 (`notes-merge`).
2. ~~RBAC Phase B: department portals~~ done 2026-12-08 (`rbac/05-phase-b-completed.md`).
3. ~~RBAC Phase C: request → fulfil → review~~ done 2026-12-11 (`rbac/07-phase-c-completed.md`).
4. ~~RBAC Phase D: hardening + design-doc/workbook/screenshot refresh~~ done 2026-12-14 (`rbac/09-phase-d-completed.md`).
5. ~~Dead code and pages cleanup~~ done 2026-12-14 (same report, K1–K4).
6. **Merge `feature/rbac-phase-d` → `main`** (PR), migrate 040–043 on deploy.
7. **Medication safety / MAR.** Approve the proposal first. About 2 weeks.
8. **Nursing documentation.** Approve the proposal first. About 1.5 weeks.
9. Then Phase 2 items — pharmacy verification is done (Phase C), so this starts with reporting and the remaining Phase 2 backlog (§4).

## 6. Your open actions

- Open the PR `feature/rbac-phase-d` → `main`; run `npm run db:migrate` on deploy (migrations 040 through 044). Migration 043 moves every tenant's History "Medical" rows into the problem list (originals kept and linked) — tell customers before deploying.
- Decide the four Phase D customer questions if the defaults are wrong (attending escalation at 60 min; charge nurse may view other wards read-only; History conditions migrated into the problem list; no go-live overrides pre-configured).
- Seed data: today's staffing assignment is now seeded (Phase D2); an attending physician on the seed encounters is still open (`seedOps.js`).
- New Gemini API key in `backend/.env`; BAA decision for the AI assistant.
- Enable GitHub Actions on the repository so `ci.yml` runs.
- Review and approve the medication-safety and nursing-documentation proposals when their turn comes.
- Confirm the critical-result escalation windows (charge nurse 30 minutes, attending 60) and shift boundaries (07:00 / 15:00 / 23:00), or set `CRITICAL_RESULT_ESCALATION_MINUTES` / `CRITICAL_RESULT_ESCALATION_ATTENDING_MINUTES`.
- Decide on antivirus scanning and object storage for document uploads — Phase C made uploads a genuine daily workflow (lab/imaging report attachments, records-request fulfilment, the new general document-upload button), so this decision is now overdue rather than upcoming.
- ~~Update the design page / workbook / screenshots for Phase C~~ done in Phase D5; re-run `BASE_URL=<frontend> node scripts/role-walk.mjs` before each customer walkthrough.
