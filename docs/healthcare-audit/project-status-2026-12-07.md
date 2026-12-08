# Project Status: Completed Modules and What Comes Next

Date: 2026-12-07. Prepared from the `rbac-phase-a` and `in-patient-notes` branches plus `docs/healthcare-audit/progress-log.md`, `module-inventory.md`, `next-module-plan.md` and the per-module completion reports. This file is the one-page answer to "what is done and what are we building next"; the per-module `01-completed-work.md` files remain the detailed record.

## 1. Branches and how they relate

| Branch | Base | What it carries | Last commit |
|---|---|---|---|
| `main` | — | Pre-audit code (ICD-10 problem list, CDS rules, platform admin, CPOE, bed management, registration, eligibility) | `ae3173f` |
| `phase1-audit-remediation` | `main` | Phase 0 + Phase 1 audit remediation: security, audit logging, RBAC v1, clinical modules (progress-log entries 0 to 21) | `5662fcb` |
| `rbac-phase-a` (current) | `phase1-audit-remediation` | RBAC Phase A: 13 department roles, permission registry, all 127 gates converted, Users & Roles screen, role-filtered UI (`rbac/03-phase-a-completed.md`) | `2ef1d9c`, 2026-12-04 |
| `in-patient-notes` (remote only) | `phase1-audit-remediation` | Patient chart notes module: free-text and structured (CPT-coded) notes on the facesheet, 8 endpoints, 2 migrations, 25 form/compose files | `4e8a439`, 2026-12-02 |

The two feature branches do not contain each other. `in-patient-notes` was cut **before** Phase A, so:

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

### Clinical documentation (on `in-patient-notes` only, not yet merged)

- **Patient chart notes.** New `patient_chart_notes` table (draft → completed → marked-in-error lifecycle, assigned provider, signature fields) plus a `structured_payload` column. Eight endpoints: create, list by patient, get, update, mark in error, restore, delete, sign. Ten note types: free-text office/TCM/CCM notes, Follow-Up Progress Note (99212-99215), Neurology H&P, H&P High Complexity (99205/99345), TCM Initial Visit, CCM Follow-Up Staff Time, CCM Initial MD Visit (99487), G-Codes preventive services. Each structured type has a typed form and a compose function that renders the narrative. New `CreateProgressNotePage`. No completion report or tests were written for this branch; add both when merging.

### Earlier, pre-audit modules (on `main`, verified by the audit)

Tenant and hospital setup, patient search and list, allergies, bed management and EVS, medication reconciliation, code events, eligibility verification (Stedi 270/271), appointments, visitors and family contacts, FHIR Patient Access API (8 resources), ICD-10-CM problem list, CDS drug-interaction and allergy engine.

## 3. In progress or proposed, not started

| Module | State | Where |
|---|---|---|
| RBAC Phase B: department portals | Designed, not started. Provider, nursing, lab, imaging, HIM, front-desk, pharmacy worklists on one shared `DepartmentWorklist` component; roles currently land on the permission-aware dashboard | `rbac/02-role-based-ui-plan.md` §6 Phase B, §10.3 |
| RBAC Phase C: request → fulfil → review | Designed, not started. Lab report upload and verify step, results inbox, imaging report upload, medical-records request queue, notification producer | `rbac/02-role-based-ui-plan.md` §4, §6 Phase C |
| RBAC Phase D: hardening | Designed, not started. Per-tenant permission overrides screen, nurse unit scoping, audit event on every 403, critical-result escalation to charge nurse then attending | `rbac/02-role-based-ui-plan.md` §6 Phase D |
| Medication safety / electronic MAR | Proposal written 2026-11-13, awaiting approval. Deferred to the end of Phase 1 per your direction. Closes SAF-02/03/04/16/17/18/23, BUG-15 | `medication-safety/00-proposal.md` |
| Nursing documentation | Proposal written 2026-11-13, awaiting approval. Deferred to the end of Phase 1 per your direction. Shift notes, SBAR handoff, risk assessments persisted, server-side flowsheet signatures. Closes SAF-05/09, BUG-03/11, SEC-09 | `nursing-documentation/00-proposal.md` |
| Dead code and pages | Listed as pending module 14, not started: PreventiveScreening, DailyLog, HealthAlerts, HealthSummary, PatientRiskList, triage, the legacy `api/` folder, Stripe patient checkout | `progress-log.md` pending table |
| Patient chart notes merge | Branch complete but unmerged; needs permission keys, migration renumbering, tests, completion report | this file §1 |

## 4. Not started (Phase 2 and 3 from the roadmap)

Pharmacy verification queue, BCMA, pharmacy inventory and formulary; procedures and ICD-10-PCS; physician and nursing dashboards (covered by RBAC Phase B); charge capture and chargemaster; coding (CPT/HCPCS/DRG); claims 837I and remittance 835; patient statements and payments; Stripe tenant billing; quality-measures backend (eCQM/NHSN); reporting (census, LOS, readmissions, occupancy); C-CDA transitions of care; Direct messaging; LIS and PACS interfaces; FHIR US Core conformance and `$export`; duplicate-patient merge; allied-health notes and dietary backends.

## 5. Recommended order for what comes next

1. **Merge `in-patient-notes` into `rbac-phase-a`.** Convert the notes router to `requirePermission`, add the four `chartnotes.*` keys to `permissions.js` (physician write and sign; nurse write; HIM view signed; admin view), regenerate `permissions.ts`, renumber the two migrations, resolve the facesheet page conflicts in favour of the permission-gated versions, write `tests/patientChartNotes.test.js` and `docs/healthcare-audit/chart-notes/01-completed-work.md`. About 2 days.
2. **RBAC Phase B: department portals.** The customer-facing design is agreed; this is the visible payoff of Phase A. About 2 weeks.
3. **RBAC Phase C: request → fulfil → review.** Lab upload, verify, results inbox, HIM queue, notifications. This also delivers the missing document upload UI. About 2 weeks.
4. **Dead code and pages cleanup.** Small, reduces surface before the two clinical modules. About 2 days.
5. **Medication safety / MAR.** Approve the proposal first. About 2 weeks.
6. **Nursing documentation.** Approve the proposal first. About 1.5 weeks.
7. **RBAC Phase D: hardening.** About 1 week.
8. Then Phase 2 items, starting with pharmacy verification (reuses the Phase B worklist) and reporting.

## 6. Your open actions

- Merge or cut a PR for `rbac-phase-a` once step 1 above is done; `main` is 2 commits behind `phase1-audit-remediation` and 3 behind `rbac-phase-a`.
- New Gemini API key in `backend/.env`; BAA decision for the AI assistant.
- Enable GitHub Actions on the repository so `ci.yml` runs.
- Review and approve the medication-safety and nursing-documentation proposals when their turn comes.
- Confirm the critical-result escalation window (30 minutes) and shift boundaries (07:00 / 15:00 / 23:00), or set `CRITICAL_RESULT_ESCALATION_MINUTES`.
- Decide on antivirus scanning and object storage for document uploads before Phase C makes uploads a daily workflow.
