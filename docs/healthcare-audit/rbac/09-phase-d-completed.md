# RBAC Phase D + Dead-Code Cleanup: Completed Work

Date: 2026-12-14. Implements `08-phase-d-and-cleanup-plan.md` Step D (D1–D5) and Step K (K1–K4) on branch `feature/rbac-phase-d`, cut from `main` at `1272c4b`. One commit per task: plan `00b5f46`, D1 `83be078`, D2 `f55e895`, D3 `cb5f10c`, D4 `9ef0591`, D5 `47938c7`, K1 `9737bb6`, K2 `796fee1`, K3 `ec3b70d`, K4 `18fbca9`, docs `bc2471a`, then a hardening pass (see below; migration 044). The branch was not merged or opened as a PR — that is the next step for you (see §Next).

Baseline before any change (reported at kickoff): backend 202/203 (the one failure is the pre-existing environment-only "Patient Access #64" flake, which needs the frontend dev server reachable), backend lint 0 errors, frontend lint 0 errors / 344 warnings.

## Hardening pass (2026-12-14, after K4)

A four-angle gap-finding review of the whole branch (overrides/audit security, unit scoping and escalation, cleanup and the K4 migration, frontend state) found real defects, all fixed in the hardening commit with tests:

- **A hospital could lock every administrator out of access management.** `settings.roles` and `settings.users` were overridable for `admin`; revoking either left no in-app recovery. They are now `ADMIN_LOCKED_KEYS`: locked in the screen, refused with a 400 by the API, ignored if a row exists.
- **The override cache could re-cache pre-commit rows.** A read in flight during an admin's write stored the old rows after `invalidate()` ran, giving up to 60 s of stale permissions in that process. The loader now snapshots the cache generation and does not cache a result that a write overtook.
- **An empty effective set fell back to the registry on the frontend**, so a role whose every key was revoked still saw its full default UI. A server-issued array is now authoritative even when empty.
- **Two patient lists bypassed the nurse scope chain:** `GET /lab-results/critical?unitId=` (any ward, caller-chosen) and the dashboard's critical strip. Both now run the same `nursingScope` (moved to `lib/worklists/nursingScope.js`) for nurse roles; a `unitId` outside the department is a 403 like the worklist.
- **A deleted ward stayed in `departments.ward_ids`** and scoped a department's nurses to nothing with no way out. Ward delete now removes the id, and the scope ignores ids that no longer exist.
- **The night shift was lost after midnight.** Staffing lookups used `CURRENT_DATE`, but the 23:00–07:00 assignment is dated on the day it starts; between 00:00 and 07:00 the on-duty nurse was not found (worklist fell to department/all, the escalation re-broadcast). Every lookup now uses `CURRENT_DATE - assignmentDateOffset()`. Pre-existing from Phase B/SAF-06, inherited here.
- **A charge nurse listed only as `charge_nurse_id`** (no beds of her own) got "no bed assignment for you today" while the unit overview said it was her unit. A `charge` scope step (her charged ward) now sits between assigned beds and the department, and the unit overview's default ward falls back to the department's first ward so the two views agree.
- **A critical corrected to a normal value kept its "Escalated" pill** (markers were cleared only when a new acknowledgement was needed), and **any correction restarted the escalation clock** (`resulted_at = now()` even for a comment edit, delaying the attending step by another hour). Markers now clear whenever the row is no longer critical; only a changed value moves `resulted_at`.
- **The sweep claimed rows after notifying.** Two processes, or an acknowledgement landing between SELECT and notify, could double- or stale-notify. Each step now claims with an atomic `UPDATE … WHERE acknowledged_at IS NULL AND <marker> IS NULL RETURNING` before notifying.
- **Attending minutes ≤ charge minutes** would fire the attending first and hide the charge step; config now clamps with a warning. **Escalation and critical-result notification links** pointed at `/lab-results/critical`, a route that does not exist in the SPA; they now open `/app/worklist/results?tab=critical`.
- **Uncoded (migrated) problems produced an invalid FHIR Condition** (`coding.code: ""`); they now emit `code.text` only. **History notes were dropped by the migration** — folded into the description now (migration 044 repairs rows already moved). **Two uncoded rows with the same description could both be active** (the unique index is on the code) — a second partial index covers uncoded rows. **A migrated history row could be deleted** (orphaning the problem's audit link) — now 409. **An uncoded row could be made the principal diagnosis** — now 400.
- Frontend: the Audit Trail card gated on `role === 'admin'` while the nav and API gate on `settings.audit` (HIM and quality were sent to a dead end) — now the permission; the 403-driven profile re-sync had no in-flight dedupe (N refused requests → N profile reads) — one at a time, at most one per 3 s; the nursing page kept a stale `unit` after the ward was removed from the department (every poll 403) and said "no bed assignment" for a chosen unit; the results inbox showed "whole facility" before data arrived; the Roles & Permissions card let a reason be "saved" with no overrides (silently dropped) and switched roles without confirming unsaved edits; the ward picker rendered with an empty list when wards failed to load; the denied summary was refetched on every keystroke.
- Cleanup leftovers: Stripe variables still documented in `frontend/.env.example`, a dead `patientApi` axios instance and `forgotPassword` client, a stale `premiumSubscription` localStorage removal, and `issues-and-fixes.md` / module docs still listing the deleted pages — all corrected (BUG-04, BUG-17, BUG-18, UI-06 marked fixed).
- Also fixed in passing: the platform audit route accepted but ignored `status`/`denied`/`patientId`/`resource`; the CSV export had no `permission` column; `requirePermission` told an admin refused a revoked non-clinical key that it "requires a clinical role"; the seed pulled one more nurse into the department on every re-run.

Not changed, by design: a few pre-existing hard-coded role checks (`assertReviewerRole` in labs, clinical-notes co-sign, discharge confirm, the EVS housekeeper list) are not widened by overrides — they fail closed, so an override can only ever narrow those paths. The Roles & Permissions screen should not promise more than that; noted here rather than reworked.

Backend suite after the pass: 216/217 (the known flake only); both lints 0 errors; tsc, vitest and build clean.

## Summary for stakeholders

The RBAC programme is closed. A hospital administrator can now change what a role may do in Settings → Roles & Permissions, and the change takes effect on each user's next request without a re-login — while the one thing an administrator must never be able to do, perform a clinical attestation, is locked in the screen and refused by the server. A nurse sees her assigned beds first and otherwise the wards her nursing department covers; a charge nurse can look across wards. An unacknowledged critical lab result reaches the charge nurse at 30 minutes and the attending physician at 60, each exactly once. Every refused request is visible in the Audit Trail with the permission that refused it. The customer design page, test workbook and screenshots match the shipped product, and the headless role walk that produces the screenshots is in the repository this time.

Alongside, the codebase lost roughly 9,000 lines of dead code: seven pages that called endpoints the server never had, the 76 KB legacy Mongo `api/` tree, six report stubs, four unrouted pages, the Stripe patient checkout with its client-side "subscription active" bypass, and the duplicate "History" store for medical conditions, which now live only on the problem list.

## Step D

### D1 — Per-tenant permission overrides (`83be078`)

- Migration `040_role_permission_overrides.sql`: one row per (tenant, role, permission) with `effect` grant/revoke, `reason`, `created_by`.
- `lib/permissions.js`: `effectivePermissions(role, overrides)` = registry ∪ grants − revocations (pure); `isOverridable(role, key)` is false for unknown keys and for `admin` on any `ADMIN_EXCLUDED_CLINICAL_KEYS` entry (SEC-17) — and `effectivePermissions` ignores such rows too, so even a hand-edited row cannot widen admin. `userHas(user, key)` reads the per-request effective set.
- `lib/permissionOverrides.js`: per-tenant in-memory cache, invalidated on every write, with a 60 s TTL as a backstop for multi-process deployments.
- `requireAuth` computes `req.user.permissions` from the effective set; `requirePermission` reads it (no admin bypass, as before) and carries the denied key on the error. Every route-level `roleHas(req.user.role, …)` (19 sites) now reads the effective set; the order-type / document / chart-note scope helpers accept the permission array; EVS's housekeeper list and chart-notes' assignee check are override-aware.
- `routes/permissionOverrides.js` (`settings.roles`): `GET /api/settings/role-permissions` (defaults, grants, revokes, effective, locked per role), `PUT …/:role` (full desired delta, validated with `isOverridable`, no-op grants/revokes dropped), `DELETE …/:role`. Each write is audited and invalidates the cache. Login, profile and user-admin payloads return the effective set.
- Frontend: Settings → **Roles & Permissions** card (grouped checklist with Default / Granted / Revoked states, locked SEC-17 rows with the reason, reason field, change summary, reset). The Users & Roles role reference reads the effective set. The app shell re-reads the profile on window focus (throttled to 30 s) and after any `403 PERMISSION_DENIED`, so a revoked control disappears — and a reset restores it — without a re-login.
- Tests: `tests/permissionOverrides.test.js` (4) + 3 registry unit tests.
- Verified in the browser on the isolated preview: revoked `orders.place` for nurses as admin → the nurse's existing token got `403 PERMISSION_DENIED` with `details.permission` on the next order, her profile lost the key, and the "Add Medication" button was gone; reset as admin → the button came back on the nurse's next window focus with no re-login.

### D2 — Nurse unit scoping (`f55e895`)

- Migration `041_department_wards.sql`: `departments.ward_ids JSONB`. The plan's "(verify existing)" index: `users(department_id)` is already indexed by migration 032 and the only new lookup is by the user's primary key, so no further index was added.
- `GET/POST/PUT /api/departments` carry `wardIds` (validated against the tenant's wards); `PUT /api/departments/:id` is new (`settings.facility`, audited).
- `worklists.js` `nursingScope`: assigned beds today → **my department's wards** → `?unit=` → all, reported as `scope: 'assigned' | 'department' | 'unit' | 'all'` with `wardIds`, `department`, the selectable `wards` and `canViewAnyWard`. A staff nurse asking for a unit outside her department gets `403 UNIT_OUT_OF_SCOPE`; a `beds.manage` holder (charge nurse, bed manager) may look across wards (plan §7 decision 2, read-only). The results inbox and imaging results inherit the chain and report their scope.
- Frontend: the nursing worklist shows "Scope: ICU, Medical-Surgical 3 East (Inpatient Nursing) · no bed assignment for you today" and a unit selector limited to the department's wards for staff nurses; the results inbox states its scope; Users & Roles gains a Departments section with a ward picker for nursing departments.
- Seed: `seedNursingDepartment()` — "Inpatient Nursing" covering ICU + 3E, `nurse@` and `charge@` assigned, today's ICU staffing assignment giving `nurse@` patient 1's bed; idempotent and re-dated daily; called on fresh seeds and re-runs.
- Tests: `worklists.test.js` gains the department-scope case (nurse, charge nurse, float nurse without wards, department widening, 403s, results inbox).
- Verified in the browser as `nurse@` (scope label and department-limited selector) and via the API as `charge@` (switch to ward 2W, all three wards offered).

### D3 — Escalation to the attending (`cb5f10c`)

- Migration `042_escalation_steps.sql`: `lab_results.escalated_attending_at` + partial index. The plan's "(verify column name)": the existing once-guard is `escalated_at` (migration 026), read by `routes/labs.js` and the frontend as `escalatedAt`, so it was kept as the charge-nurse marker rather than renamed.
- `config.criticalResultEscalationAttendingMinutes` (`CRITICAL_RESULT_ESCALATION_ATTENDING_MINUTES`, default 60); both windows are now documented in `backend/.env.example`.
- `sweepUnacknowledgedCriticals()`: step 1 (charge nurse at T+30) unchanged; step 2 at T+60 notifies the encounter's attending (fallback: the ordering physician if active, then every physician) with action `critical_result_escalated_attending`. Each step selects only rows whose own marker is null, so repeated sweeps never duplicate and an acknowledgement before T+60 means no attending step. A correction that clears the acknowledgement clears both markers.
- Results inbox and provider worklist rows carry `escalation: 'charge' | 'attending' | null` and show an "Escalated" pill.
- Imaging: the plan's "(verify)" — `radiology_orders.critical_value` is flagged and communicated in one physician act; there is no unacknowledged state to escalate, so escalation stays lab-only, as the plan allowed.
- Seed: the demo Troponin is critical and 70 minutes old, so the first sweep after seeding fires both steps and shows the pill.
- Tests: `criticalResults.test.js` +2 (T+31 / T+61 / T+120 / acknowledged-before-T+60 / fallback targets / pill cleared on acknowledge).

### D4 — Denied-access visibility (`9ef0591`)

- The plan's "(verify `details`)": the 403 rows carried no permission key. `requirePermission` now parks the denied key on `res.locals`; the request audit middleware records it in `details.permission` on the 403 row. Still a reader feature: no new writer, no new table.
- `GET /api/audit-events?denied=1` (and `status=`), `GET /api/audit-events/denied/summary` (24-hour count, most-refused keys, roles).
- Audit Trail card: a "Denied access · 24 h" tile that doubles as the quick filter, most-refused-key chips, a Permission column, 403 rows highlighted; the CSV export honours the filter.
- Test: `audit.test.js` — a nurse's refused request is stored with status 403 and `settings.roles`, found by the filter and the summary; a nurse cannot read the audit list and that refusal is itself recorded with `settings.audit`.
- Verified in the browser as admin after three refused nurse requests.

### D5 — Customer artefacts and demo data (`47938c7`)

- `role-based-ui-design.html`: Pharmacy queue and Roles & Permissions matrix rows (29 screens), admin card gains Roles & Permissions and the denied-access filter, nurse card is unit-scoped and the charge nurse looks across wards, the Phase D rollout block is marked shipped, footer refreshed. The lab-flow steps 4–7 were already marked existing (Phase C6 commit `4852f0b`), contrary to the Phase C report's open item — nothing to do there.
- `role-access-test-matrix.xlsx`: 14 Phase C/D action rows in *Action visibility* (Visible/Hidden computed from the registry) and per role in *Test checklist*; Phase D notes on *Role credentials*.
- `scripts/role-walk.mjs` (committed; `puppeteer-core` added as a root devDependency, driving the installed Chrome): logs in every seed user through the real login page, captures the landing page and the Phase C/D screens, fails on a wrong landing route, a missing `<h1>` or a 403 from a landing page. Run: `BASE_URL=http://localhost:5273 node scripts/role-walk.mjs`. Output: 13 landing pages recaptured + 8 new screens in `screenshots/`. The nurse "Documents" capture is skipped when the patient list exposes no chart link (it uses row click handlers), noted in the script.
- Seed: the CT study and rejected Ketorolac order move to the second admitted patient; the preliminary/critical Troponin and the record request stay on patient 1. The whole `seedOpsDemo` + `seedNursingDepartment` path was exercised on a throwaway tenant inside a rolled-back transaction (the hardcoded global demo usernames still prevent an end-to-end re-seed of the dev tenant, as Phase C noted).

## Step K

### K1 — Pages calling non-existent endpoints (`9737bb6`)

Deleted with routes, nav/facesheet entries, service clients and types: PreventiveScreening, DailyLog, HealthAlerts, HealthSummary (served as `/app/health-monitoring`), PatientAssessment + `components/Triage` + `useTriage` + `triageService`, PatientRiskList (already unrouted), `types/healthMonitoring.ts`, the Preventive facesheet tab, the `/app/health-summary` redirect to the deleted route, DefaultLayout's symptom-assessment case. **Kept:** `HealthTrends` — the plan's verify note applied: it calls `/api/health/metrics/trend`, which is real; `healthMonitoringService.ts` keeps only `healthMetricsAPI` (Vitals and HealthTrends use it). Acceptance: a physician walking all 21 chart tabs on the preview produced no 404/500 and no toasts.

### K2 — Dead files (`796fee1`)

`api/` (nothing imports it), six `pages/reports/*` stubs (QualityMeasuresPage stays), PatientSteps, SignupPage, and two further unrouted portal pages found in passing (AuthPage, ResetPasswordPage, both on the dead `/Patient-Portal/*` endpoints). `RiskAssessments.tsx` is **kept but unmounted** from the Nursing Flowsheet hub, with a header saying why (the nursing-documentation proposal rebuilds it on real endpoints). `vitalsAPI` and the `/Patient-Portal/*` members of `patientAPI` removed. `NextVisitPrepCard` / `LabAIHighlightsSidebar` were already gone. The README has no structure section mentioning `api/`, so nothing to update.

### K3 — Stripe patient checkout (`ec3b70d`)

`/app/subscription*` routes, both pages, `StripeEmbeddedCheckout`, `RequireSubscription` (the component that granted access whenever `VITE_BYPASS_STRIPE_SUBSCRIPTION` was unset), `config/subscription.ts`, `config/stripe.ts`, `types/premium.ts`, three api clients, the `premiumSubscription` store state and its localStorage mirror, the `VITE_STRIPE_*` declarations; `@stripe/stripe-js` uninstalled; FamilyMembers no longer reads the dead subscription endpoint. No code path grants entitlement client-side. Tenant billing stays a Phase 3 item.

### K4 — Diagnoses vs History (`18fbca9`, plan §7 default "migrate")

Migration `043`: `problems.source`, `icd10_code` nullable **only** for `source='history'` (CHECK), `patient_history.migrated_problem_id`; a `migrate_history_conditions(tenant)` SQL function moves every History "Medical" row into the problem list as an inactive, uncoded, source='history' problem and links (does not delete) the original; the migration runs it for all tenants. The History reader skips migrated rows; creating a Medical history row returns 400 pointing at the problem list. Diagnoses shows an "Uncoded · from History" chip and explains how to code such a row; History carries a banner. Tests: `historyMigration.test.js` (migration path on a throwaway tenant, idempotence, reader filter, refusal, uncoded edit, schema guard); the records test in `api.test.js` updated for the new contract. Verified in the browser on the dev tenant (two migrated rows on Diagnoses, History shows the surgical row only).

## Verification

- Backend suite: 202/203 at baseline → 214/215 after K4 → **216/217 after the hardening pass** (two more tests: FHIR uncoded condition, escalation correction semantics; the department-scope, overrides and migration tests grew) (13 new tests across `permissionOverrides`, `permissions.unit`, `worklists`, `criticalResults`, `audit`, `historyMigration`); the one failure is the pre-existing "Patient Access #64" environment flake every time. Note: running the suite while the isolated preview backend is also attached to the dev database makes the ADT-notifications test flaky (its pg-boss worker delivers the queued webhook before the test asserts "queued"); re-run with no other backend process and it passes — recorded here so the next session does not chase it.
- Both lints 0 errors at every commit (frontend warnings 344 → 294 from the deletions); frontend `tsc`, `vitest` 30/30 and `vite build` clean at every commit; `sync-permissions --check` clean.
- Browser acceptance walks on the isolated preview (backend 4100 / frontend 5273) for D1, D2, D4, K1 and K4 as described above; D3 is test-driven plus the seed.

## Definition of done (plan §6)

1. Administrator changes a role's permissions, effective on the next request, admin cannot acquire attestation keys — done, tested, browser-verified.
2. Nurse scoped to department wards unless assigned or asking within her rights, scope visible — done, tested, browser-verified.
3. Two-step escalation, exactly once each — done, tested (lab only; imaging has no unacknowledged state).
4. Denied access filterable with the key — done, tested, browser-verified.
5. Design page, workbook, screenshots and seed match; `scripts/role-walk.mjs` in the repo — done.
6. No page calls a non-existent endpoint; `api/`, Stripe checkout and dead files gone; builds and lints clean; suite ≥ 202 + new tests — done (214/215 incl. the known flake).
7. This report, progress log, project status and client summaries — done.

## Decisions and deviations

- **Override edit semantics are full-state per role** (PUT replaces the role's delta) rather than a patch — the screen edits one checklist and saves, and a full state cannot leave a stale row behind.
- **Profile re-sync on focus and on `PERMISSION_DENIED`** was added so the "without re-login" acceptance holds for the UI too, not only the API; it is throttled to one profile read per 30 s per tab.
- **`?unit=` outside the department is a 403, not a silent fallback** — a nurse should learn she needs a charge nurse, not see an empty list.
- **Imaging escalation not implemented** (see D3) — the plan allowed "lab only and say so".
- **Attending escalation fallback order:** attending → active ordering physician → every physician; the charge-nurse step keeps its broader physician/nurse/charge_nurse broadcast.
- **K2 kept `riskAssessmentAPI` in `api.ts`** because the kept-but-unmounted `RiskAssessments.tsx` imports it; it goes when that screen is rebuilt.
- **K4 chose "link, don't delete"** for migrated history rows so the move is reversible and the original record survives for audit.
- **Client summaries:** the plan named `client-status-summary-2026-12-07.txt` / `.html`, which did not exist anywhere in the repository or its history (Phase C refreshed `executive-summary.md`'s scorecard instead). Both files were created in this pass as customer-facing one-pagers derived from `project-status-2026-12-07.md`, and the executive summary's RBAC scorecard row was refreshed.

## Open items

- Merge: open the PR `feature/rbac-phase-d` → `main`; run `npm run db:migrate` on deploy (040–044). Migration 043 moves existing History "Medical" rows on every tenant — tell customers before deploying.
- `role-walk.mjs` skips the nurse Documents capture (no chart links on the patient list); give the patient list real anchor links or point the script at a known patient id.
- The two seed demo usernames `nurse.lee` / `nurse.float` are still global (unchanged from Phase C) — a fresh tenant seed on a database that already has them fails; the rolled-back check parks them for the transaction.
- `HealthTrends` (`/app/health-trends`) works against a real route but has no nav entry; decide whether to link it from Vitals or remove it.
- Everything the medication-safety and nursing-documentation proposals cover remains open; they are next.

## Files

Backend new: `src/db/migrations/040–043`, `src/lib/permissionOverrides.js`, `src/routes/permissionOverrides.js`, `tests/permissionOverrides.test.js`, `tests/historyMigration.test.js`. Changed: `src/lib/permissions.js`, `src/middleware/auth.js`, `src/middleware/audit.js`, `src/routes/{auth,worklists,auditEvents,labs,records,orders,evs,facility,clinicalNotes,patientChartNotes,recordRequests}.js`, `src/lib/worklists/common.js`, `src/jobs/criticalResultEscalation.js`, `src/config.js`, `.env.example`, `src/db/{seed,seedOps}.js`, `src/app.js`, `package.json`, tests `permissions.unit`, `worklists`, `criticalResults`, `audit`, `api`.

Frontend new: `modules/settings/components/RolesPermissionsCard.tsx`, `services/rolePermissions.service.ts`, `components/worklist/WorklistScopeSelect.tsx`. Changed: `App.tsx`, `services/{api,users.service,worklists.service,auditEvents.service,labs.service,problemsApi}.ts`, `types/{worklists,auditEvents}.ts`, `modules/settings/{config/settingsNav.config.ts,components/UsersRolesCard.tsx,components/AuditTrailCard.tsx}`, `pages/Settings.tsx`, `pages/worklist/{NursingWorklistPage,ResultsInboxPage,ProviderWorklistPage}.tsx`, `pages/patient/{Diagnoses,History,problemListHelpers,RiskAssessments}.tsx`, `pages/facesheet/{FacesheetPage,NursingFlowsheetPage}.tsx`, `facesheet/facesheetModules.ts`, `router/routes.tsx`, `components/Layouts/DefaultLayout.tsx`, `features/radiology/components/RadiologyModule.tsx`, `pages/family/FamilyMembers.tsx`, `store/authSlice.tsx`, `vite-env.d.ts`, `package.json`. Deleted: see K1–K3.

Repo: `scripts/role-walk.mjs`, `package.json` (puppeteer-core), `api/` removed. Docs: this file, `../progress-log.md`, `../project-status-2026-12-07.md`, `../executive-summary.md`, `../client-status-summary-2026-12-07.txt`, `../client-status-summary-2026-12-07.html`, `role-based-ui-design.html`, `role-access-test-matrix.xlsx`, `screenshots/`.
