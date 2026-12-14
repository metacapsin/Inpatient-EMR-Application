# Next Implementation Plan: RBAC Phase D (hardening) + Dead-Code Cleanup

Date: 2026-12-14. Status: **plan, not started**. Follows `07-phase-c-completed.md` (Phase C shipped 2026-12-11 with a hardening pass; branch `feature/chart-notes-rbac-phase-b` merged into `main` at `1272c4b`; backend suite 202/202, both lints at 0 errors). Written so a fresh session can start without re-reading the codebase; verify anything marked *(verify)*.

## 0. Why this, why now

The RBAC programme is three phases in: roles and permissions (A), department portals (B), request → fulfil → review between departments (C). Two things remain before the two deferred clinical modules (medication safety, nursing documentation) start:

| Step | What | Why now | Effort |
|---|---|---|---|
| **D** | RBAC Phase D: the hardening items the design promised and every phase has pushed forward: per-hospital permission overrides, nurse unit scoping, escalation to the attending, plus the Phase C loose ends (design doc, test matrix, screenshots) | Closes the RBAC programme so the customer walkthrough matches the shipped product; unit scoping is the last gap between "a nurse sees her unit" in the design and "a nurse sees everyone" in the app | 6 days |
| **K** | Dead-code and dead-page cleanup (pending module 14: BUG-04 remainder, BUG-17, BUG-18, UI-06 decision) | Small, reduces the surface the medication-safety and nursing-documentation work has to reason about; removes pages that still call endpoints that do not exist | 3 days |

Medication safety / MAR (`../medication-safety/00-proposal.md`) follows as its own approval-gated module, then nursing documentation. Neither is part of this plan.

## 1. Ground truth on `main`

| Need | Where |
|---|---|
| Latest migration | `039_phase_c_workflows.sql`; Phase D starts at `040` |
| Permission registry | `backend/src/lib/permissions.js`: `ROLES`, `PERMISSIONS`, `ROLE_PERMISSIONS`, `ADMIN_EXCLUDED_CLINICAL_KEYS`, `ROLE_HOME`, `roleHas`, `permissionsForRole`, `orderTypeScopeForRole`, `documentScopeForRole`, `chartNoteTypesForRole`. `requireAuth` (`middleware/auth.js`) sets `req.user.permissions = permissionsForRole(row.role)` per request; `requirePermission` (line ~60-70) returns `403 PERMISSION_DENIED`. Generated copy `frontend/src/auth/permissions.ts` (`npm run sync:permissions`, `--check` in CI) |
| Where the frontend reads permissions | `authSlice` stores `permissions[]` and `landingRoute` from `/login`, `/auth/profile`, `/auth/me`; `usePermissions()` falls back to `ROLE_PERMISSIONS[role]` when the payload lacks them |
| Departments | `032_rbac_phase2.sql`: `departments(id, tenant_id, name, type CHECK IN (medical_staff, nursing, pharmacy, laboratory, …), created_at)`, `users.department_id` nullable. **No link from a department to a ward.** `wards(id, tenant_id, name, code)` (001_init.sql:41); beds → rooms → wards |
| Nursing scope chain | `backend/src/routes/worklists.js` `nursingScope(req, unitId)`: assigned beds from today's `staffing_nurse_assignments` → `?unit=` → all; reused by `resultsInboxScope` (line ~130) and `imagingResultsScope` (~152). The applied scope is reported in the payload and shown on the page |
| Audit | `middleware/audit.js` writes one `audit_events` row per request on `res.finish` with the final status, so a `403` from `requirePermission` is **already recorded** (`status: res.statusCode`, line ~78). Explicit `recordAuditEvent()` in `lib/audit.js` for named actions. No reader filter for "denied access" yet *(verify the Audit Trail card's filters)* |
| Critical escalation | `jobs/criticalResultEscalation.js` `sweepUnacknowledgedCriticals()` every 5 min: after `config.criticalResultEscalationMinutes` (30) notifies the charge nurse via `resolveChargeNurse`, else re-broadcasts to physician/nurse/charge_nurse. One escalation per result *(verify the "once" guard column)*. No second step to the attending |
| Notifications | `lib/notifications.js` `notify({tenantId, userIds | roles, type, action, message, metadata, createdBy})`; bell in `Header.tsx` |
| Settings screens | `frontend/src/modules/settings/components/`: `UsersRolesCard.tsx` (user CRUD, department assignment, role reference generated from `ROLE_PERMISSIONS`), `AuditTrailCard.tsx`, `FacilityManagementCard.tsx` (wards/rooms/beds *(verify)*), `settingsNav.config.ts` with `permission` per section |
| Tests | 24 files in `backend/package.json`; shared fixtures in `tests/worklists.test.js` (one user per role, admitted patient, orders, criticals) and `tests/rbac.test.js` (27 allow/deny cases); `tests/permissions.unit.test.js` guards admin exclusions |
| Dead-page inventory | `issues-and-fixes.md` BUG-04 (pages calling missing endpoints: PreventiveScreening, DailyLog, HealthAlerts, HealthSummary, PatientRiskList, triage/SymptomAssessment; `api.ts:753,817-859,895-904`, `healthMonitoringService.ts:19-49`), BUG-17 (dead files: `api/` tree (76 KB legacy Mongo), `RiskAssessments.tsx`, `PatientSteps.tsx`, `SignupPage.tsx`, six `pages/reports/*` stubs, `NextVisitPrepCard.tsx`, legacy `vitalsAPI`/`patientAPI` paths), BUG-18 (Stripe patient checkout with client-side entitlement bypass: `api.ts:789-801`, `config/subscription.ts:7`, `SubscriptionPage.tsx:122`), UI-06 (Diagnoses vs History unlinked stores, product decision). Routes still mounted for PreventiveScreening, DailyLog, HealthAlerts, HealthSummary, HealthTrends, SymptomAssessment, HealthMonitoring (`router/routes.tsx`) |
| Phase C loose ends | `07-phase-c-completed.md` §Open items: `role-based-ui-design.html` lab-flow steps 4-7 still marked "new"; `role-access-test-matrix.xlsx` lacks Phase C action rows; no screenshots of results inbox, HIM requests tab, pharmacy rejected tab, Documents upload/request buttons; seed demo data all on one patient |

## 2. Design decisions (fixed)

- **Overrides subtract or add single keys per role per tenant; they never touch `ADMIN_EXCLUDED_CLINICAL_KEYS`.** A hospital can stop nurses placing verbal orders or let registration view vitals; it cannot let an administrator sign a note. The registry stays the default; the override table is a delta.
- **Effective permissions are computed once per request in `requireAuth`** (registry ∪ grants − revocations) and cached per tenant in memory with a version counter bumped on every override write, so the per-request cost is one small cached lookup, not a query. The profile payload already carries `permissions[]`; the frontend keeps reading it and the fallback to the static map remains for the un-overridden case.
- **Unit scoping is by department → wards.** `departments.ward_ids JSONB` (a nursing department may cover several wards). The nursing scope chain becomes: assigned beds today → **my department's wards** → `?unit=` → all. Scope is still reported in the payload so the page can say which applied. Physicians are never unit-scoped (attending relationship instead). Lab, imaging, pharmacy, HIM, billing are facility-wide.
- **Escalation is two-step and idempotent:** charge nurse at T+30 min (exists), attending at T+60 min *(configurable: `CRITICAL_RESULT_ESCALATION_ATTENDING_MINUTES`)*, each recorded on the result row so the sweep never repeats a step.
- **Denied-access visibility is a reader feature, not a new writer.** The audit middleware already stores 403s; Phase D adds the filter and a count tile. No new table.
- **Dead pages are deleted, not hidden.** A page with no backend is removed with its route, nav entry, service functions and types; a page the customer may want later is noted in the completion report, not kept as dead code.

## 3. Step D tasks

One commit per task; backend suite and both lints before each commit.

### D1. Per-tenant permission overrides (2 days)

- Migration `040_role_permission_overrides.sql`: `role_permission_overrides(id, tenant_id, role CHECK IN (13 roles), permission TEXT, effect CHECK IN ('grant','revoke'), reason TEXT, created_by, created_at, UNIQUE (tenant_id, role, permission))`.
- `lib/permissions.js`: `effectivePermissions(role, overrides)` (pure), `isOverridable(role, key)` (false for admin on `ADMIN_EXCLUDED_CLINICAL_KEYS`, false for keys not in `PERMISSIONS`). `lib/permissionOverrides.js`: `loadOverrides(tenantId)` with the in-memory cache + `invalidate(tenantId)`.
- `middleware/auth.js`: `req.user.permissions = effectivePermissions(row.role, await loadOverrides(tenantId))`; `requirePermission` unchanged (reads `req.user.permissions`). `publicUser()` / `/auth/profile` / `/auth/me` return the effective set; `/login` too.
- Routes `routes/permissionOverrides.js` (`settings.roles`, admin): `GET /api/settings/role-permissions` (registry defaults + overrides per role), `PUT /api/settings/role-permissions/:role` (body `{ grants: [], revokes: [], reason }`, validated with `isOverridable`), `DELETE .../:role` (reset to defaults). Each write → `recordAuditEvent` + `invalidate`.
- Frontend: Settings → **Roles & Permissions** card (`modules/settings/components/RolesPermissionsCard.tsx`, nav entry with `permission: 'settings.roles'`): role selector, grouped permission checklist with Default / Granted / Revoked states, locked rows for non-overridable keys with the reason, "Reset to defaults", change summary before save. The Users & Roles card's role reference reads the effective set from the new endpoint instead of the static map.
- Tests `tests/permissionOverrides.test.js`: revoke `orders.place` from nurse → nurse 403 on `POST /api/orders` on the next request, physician unaffected, other tenant unaffected; grant `vitals.view` to staff → 200; attempt to grant `notes.physician.sign` to admin → 400; reset restores; override write appears in `audit_events`; profile returns the effective set.
- **Accept:** as admin, revoke a nurse key in the UI, log in as `nurse@` in another window: the control disappears and the API refuses; reset restores it without re-login.

### D2. Nurse unit scoping (1.5 days)

- Migration `041_department_wards.sql`: `departments.ward_ids JSONB NOT NULL DEFAULT '[]'`; index on `users(tenant_id, department_id)` *(verify existing)*.
- `GET/POST/PUT /api/departments`: accept and return `wardIds`; validate wards belong to the tenant.
- `worklists.js` `nursingScope`: insert the department-wards step; carry the step name in `scope.applied` (`assigned`, `department`, `unit`, `all`). Results inbox and imaging scope inherit automatically. Nursing worklist page shows "Scope: Ward 4B (your department)" and offers the unit selector only within the department's wards unless the caller holds `beds.manage` (charge nurse may look across wards).
- Users & Roles card: department picker already exists; add ward multi-select when editing a nursing-type department (Facility Management or Users & Roles, whichever owns departments *(verify)*).
- Seed: give the nursing department the ICU and medical wards; assign `nurse@` and `charge@` to it; add a `staffing_nurse_assignments` row for today so the assigned-beds step is exercised in the demo.
- Tests (extend `worklists.test.js`): nurse in department with ward A sees only ward A patients when no assignment exists; with an assignment sees assigned beds first; nurse with no department falls back to all; charge nurse can request another ward; results inbox follows the same scope.
- **Accept:** `nurse@` lands on a worklist scoped to her department's wards with the scope label visible; `charge@` can switch wards.

### D3. Escalation to the attending (half day)

- Migration `042_escalation_steps.sql`: `lab_results.escalated_charge_at`, `escalated_attending_at` (replace or alias the existing once-guard *(verify column name)*); `config.criticalResultEscalationAttendingMinutes` (env `CRITICAL_RESULT_ESCALATION_ATTENDING_MINUTES`, default 60).
- `sweepUnacknowledgedCriticals`: step 1 unchanged, sets `escalated_charge_at`; step 2 at T+attending: notify `encounters.attending_physician_id` (fallback: ordering physician, then broadcast to physicians) with `action='critical_result_escalated_attending'`, sets `escalated_attending_at`. Imaging criticals: same two steps if `radiology_orders` carries a critical flag and ack *(verify; if not, lab only and say so)*.
- Provider worklist "results to review" tile marks escalated rows; results inbox shows an "Escalated" pill.
- Tests (extend `criticalResults.test.js`): simulate T+31 → charge nurse row; T+61 → attending row; T+120 → no duplicates; acknowledged before T+60 → no attending row.
- **Accept:** test-driven; the seed's preliminary/critical result demonstrates the pill after the sweep.

### D4. Denied-access visibility (half day)

- `GET /api/audit-events`: add `status=403` filter and `?denied=1` shortcut; Audit Trail card gets a "Denied access" quick filter and a 24-hour count tile; row shows the permission key from the error payload if the middleware stores it *(verify `details` jsonb content; add `permission` to it in `requirePermission`'s error if absent)*.
- Tests: a 403 from `requirePermission` yields an `audit_events` row with `status=403` and `details.permission`; the filter returns it; a non-admin cannot read the audit list.
- **Accept:** after a nurse hits a locked endpoint, the admin sees it in the Denied filter with the key.

### D5. Customer artefacts and demo data (1 day)

- `role-based-ui-design.html`: lab flow steps 4-7 marked existing; add the Roles & Permissions screen to the admin role card and "unit-scoped" wording to the nurse card; matrix rows for results inbox, HIM request queue, pharmacy verify/reject, Roles & Permissions.
- `role-access-test-matrix.xlsx`: Phase C and D action rows per role.
- Screenshots: rebuild a small headless role walk (`scripts/role-walk.mjs`, puppeteer-core against the installed Chrome, committed this time) that logs in each seed user and captures the landing page plus the Phase C/D screens into `screenshots/`.
- Seed: spread demo data across two patients (lab/preliminary result and record request on patient 1, rejected order and imaging report on patient 2) so each department's demo has its own row.
- Docs: `09-phase-d-completed.md`, progress-log entry, `../project-status-2026-12-07.md` refresh, `../client-status-summary-2026-12-07.txt` and `.html` refresh.

## 4. Step K tasks: dead-code and dead-page cleanup

### K1. Pages calling endpoints that do not exist (1 day)

- Remove `PreventiveScreening`, `DailyLog`, `HealthAlerts`, `HealthSummary`, `HealthTrends`, `HealthMonitoring`, `SymptomAssessment`/triage, `PatientRiskList` *(verify each still has no backend; `HealthMonitoring` may be the live vitals wrapper: keep anything that calls a real route)*: delete page, route, nav/facesheet entries, service functions in `api.ts` and `healthMonitoringService.ts`, their types and the `Triage/*` component folder. Remove the matching `facesheetModules.ts` entries (the "Preventive" tab).
- **Accept:** `grep` for each name returns nothing; `tsc`, lint, `vite build` clean; no 404 toasts when walking the chart tabs as physician.

### K2. Dead files (half day)

- Delete `api/` (legacy Mongo tree; nothing imports it *(verify with a grep for `../api` and `api/` in both package.json files and CI)*), `RiskAssessments.tsx` **only if** the nursing-documentation proposal will rebuild it on real endpoints (it will: keep the file but unmount the route, and say so), `PatientSteps.tsx`, `SignupPage.tsx`, the six `pages/reports/*` stubs except `QualityMeasuresPage.tsx` and `Reports.tsx` if routed *(verify)*, `NextVisitPrepCard.tsx`, legacy `vitalsAPI` / `patientAPI` paths in `api.ts`.
- **Accept:** repo size and import graph shrink; builds clean; README's structure section updated.

### K3. Stripe patient checkout (half day)

- Remove `/app/subscription` and `/app/subscription/success` routes, `SubscriptionPage.tsx`, `config/subscription.ts`, and the `api.ts` client calls; delete the client-side "active" bypass. Tenant subscription billing stays a Phase 3 item on the roadmap.
- **Accept:** no code path grants entitlement client-side; routes removed; build clean.

### K4. Diagnoses vs History (product decision, 1 day if "migrate")

- Put the decision to the customer with the default **migrate**: History's conditions become inactive/resolved problem-list rows with a `source='history'` marker, the History tab shows social/family/surgical history only, and the Diagnoses tab is the single store. If the customer says "label", the alternative is a one-line banner on each tab and no data change.
- **Accept:** one store for conditions or a clear label, per the decision; tests for the migration path.

## 5. Schedule

| Days | Work |
|---|---|
| 1-2 | D1 permission overrides |
| 3-4 | D2 unit scoping (D3 escalation in parallel if two developers) |
| 5 | D3 escalation + D4 denied-access filter |
| 6 | D5 artefacts, role walk, seed, docs |
| 7 | K1 dead pages |
| 8 | K2 dead files + K3 Stripe checkout |
| 9 | K4 Diagnoses/History (after the customer answers) |

## 6. Definition of done

1. A hospital administrator can change a role's permissions in Settings, the change takes effect on the next request without re-login, and administrators still cannot acquire clinical attestation keys (tested).
2. A nurse's worklist and results inbox are scoped to her department's wards unless she has an assignment or asks for another unit within her rights; the applied scope is visible.
3. Unacknowledged criticals escalate to the charge nurse at 30 minutes and the attending at 60, exactly once each (tested).
4. Denied access is filterable in the Audit Trail with the permission key.
5. Design page, test matrix, screenshots and seed data match the shipped product; `scripts/role-walk.mjs` is in the repo.
6. No page calls a non-existent endpoint; `api/`, Stripe checkout and the listed dead files are gone; builds and lints clean; suite ≥ 202 + new tests.
7. `09-phase-d-completed.md`, progress log, project status and client summaries updated.

## 7. Customer decisions (defaults in brackets)

1. Attending escalation delay. [60 minutes after result]
2. May a charge nurse view wards outside her department? [yes, read-only selector]
3. Diagnoses vs History. [migrate history conditions into the problem list]
4. Which hospital-level overrides to pre-configure at go-live, if any. [none; defaults from the registry]

## 8. Kickoff prompt for a fresh session

```
Implement docs/healthcare-audit/rbac/08-phase-d-and-cleanup-plan.md.

Read that file in full, then docs/healthcare-audit/rbac/07-phase-c-completed.md and docs/healthcare-audit/project-status-2026-12-07.md. Cut a branch feature/rbac-phase-d from main. Do Step D tasks D1 to D5 in order, then Step K tasks K1 to K4, one commit per task, using the defaults in section 7 unless told otherwise. Follow the fixed decisions in section 2: overrides are a per-tenant delta over the registry that can never grant an admin a clinical attestation key, effective permissions are computed in requireAuth with a cached per-tenant load, unit scoping goes department → wards, escalation is two-step and idempotent, denied access is a reader feature over the existing audit rows, dead pages are deleted not hidden. Verify each "(verify)" item before relying on it. Run the backend suite and npm run lint on both sides before every commit and report the baseline before you start. When the definition of done in section 6 is met, write docs/healthcare-audit/rbac/09-phase-d-completed.md, add a progress-log entry, refresh project-status-2026-12-07.md and both client summaries, and open a PR from feature/rbac-phase-d to main.
```
