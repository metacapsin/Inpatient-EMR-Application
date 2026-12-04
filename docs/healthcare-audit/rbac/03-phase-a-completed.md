# RBAC Phase A: Completed Work

Date: 2026-11-19. Phase A of `02-role-based-ui-plan.md` (permission foundation, tasks A1 to A8). Approved scope implemented in full; no external blocker. Branch `rbac-phase-a`, cut from `phase1-audit-remediation`, one commit per task (A1 `29b95ef`, A2 `7deeb99`, A3 `150a413`, A4 `a9168cc`, A5 `f96f127`, A6 `c719d6e`, A7 `0d5aac2`, A8 `f68a7c3`).

## Summary for stakeholders

The application now knows about the hospital's departments. Where it previously had six roles and showed every signed-in user the same navigation, it now has thirteen department roles (administrator, physician, nurse, charge nurse, pharmacist, lab technician, radiology technologist, medical records clerk, registration clerk, bed manager, billing officer, housekeeping, quality analyst) and a single permission registry that both the server and the browser read from. Every one of the 127 server-side access checks was rewritten against that registry, and the screens, navigation groups, settings sections and patient-chart tabs a user sees are filtered by the same permissions, so what a user can see and what the server will let them do are the same list. A lab technician signs in and sees the patient list and the orders dashboard; a housekeeper sees the cleaning queue and a bed board with no patient names; a billing officer lands on denials and never sees a clinical tab. The administrator keeps every read and every configuration function but, as before (SEC-17), cannot sign, administer, dispense or acknowledge clinically, and now also cannot author clinical content. Administrators manage all of this from a new Settings → Users & Roles screen, which creates accounts in any of the thirteen roles, assigns departments, and shows a plain-language reference of what each role can do. Every role has a demo login in the seed data.

The department landing pages themselves (provider worklist, nursing worklist, lab worklist, imaging worklist, HIM queue, front desk, pharmacy queue) are Phase B and were not started, per the brief: those roles land on a permission-aware dashboard that lists the screens available to them; bed manager, billing, housekeeping and quality already land on their existing pages.

## What changed

| # | Item | Task | Result |
|---|---|---|---|
| 1 | Thirteen roles in the database | A1 | Migration `032_rbac_phase2.sql` widens the `users.role` CHECK; new `departments(id, tenant_id, name, type, created_at)` table and nullable `users.department_id`. Applied to the dev DB; `lab_tech` inserts, `foo` fails the CHECK |
| 2 | Permission registry | A2 | `backend/src/lib/permissions.js`: 106 dot-namespaced keys, `ROLE_PERMISSIONS` for all 13 roles from the section 5 matrix, `ROLE_LABELS`, `ROLE_DEPARTMENTS`, `ROLE_HOME`, `roleHas()`, `permissionsForRole()`, `landingRouteForRole()`. SEC-17 is encoded in the map: `admin` never receives the ten clinical-attestation keys. `tests/permissions.unit.test.js` guards this (6 tests) |
| 3 | `requirePermission` middleware | A3 | `middleware/auth.js`: any-of permission gate, no admin bypass, `403 PERMISSION_DENIED` (SEC-17 wording when the caller is an admin); `requireAuth` sets `req.user.permissions`. `requireRole` / `requireClinicalRole` kept until A6, then deleted |
| 4 | Profile carries access | A4 | `publicUser()` adds `permissions[]`, `landingRoute`, `roleLabel`, `department`, `departmentId`, `isActive`, `createdAt` to `/login`, `/auth/profile`, `/auth/register` and the user list; user create/update accept `departmentId` (validated per tenant); new `GET/POST /api/departments` |
| 5 | Generated frontend map + CI drift check | A5 | `scripts/sync-permissions.mjs` emits `frontend/src/auth/permissions.ts`; root `npm run sync:permissions` / `sync:permissions:check`; the frontend CI job fails on drift |
| 6 | Frontend plumbing | A5 | `authSlice` stores `permissions` / `landingRoute` from login, MFA verify, refresh bootstrap and profile hydration (the dead `/Users/getUserProfile` path, which this backend never served, is replaced by `/auth/profile`); `usePermissions()` (`can`, `canAny`, `canAll`, fallback to the generated map), `<Can>`, `PermissionGuard` (+ `NoAccessPanel`), `RoleLandingRedirect` |
| 7 | Navigation, routes, settings, chart tabs filtered | A5 | `permission` on every main-nav link (empty groups disappear, Appointments included), on every settings section (Security stays open to all: it is the user's own MFA/sessions page), on every `/app/*` route via `PermissionGuard`, and on every facesheet tab (`FacesheetPage` only mounts allowed tab routes; the chart index is the first allowed tab). `/app` and the login redirect go to the role's `landingRoute`. Header account menu shows the role label |
| 8 | Permission-aware dashboard | A5 | Roles without `adt.view` (pharmacist, lab/radiology techs, HIM, billing, housekeeping, quality) see `RoleQuickAccess` (their allowed screens, grouped) instead of the inpatient operations board; the board fetch is not issued |
| 9 | **New screen: Settings → Users & Roles** | A5 | `UsersRolesCard.tsx` + `services/users.service.ts`: staff table with department-coloured role badges, search / role filter / show-inactive, add user (13 roles grouped by department, department assignment with inline department creation, NPI/DEA for prescribers, one-time temporary-password reveal with copy), edit, deactivate/reactivate (sessions revoked server-side), delete, and a role reference generated from the permission map |
| 10 | Role options | A5 | Onboarding wizard offers the 12 non-admin roles with display labels (`staff` → "Registration clerk") |
| 11 | All gates converted | A6 | 127 `requireRole`/`requireClinicalRole` call sites across 29 route files → `requirePermission(...)`, in the plan's order, full suite run after every file. Both legacy exports deleted; `grep` over `backend/src` and `backend/tests` returns nothing |
| 12 | Registry keys added during conversion | A6 | `adt.transfer.request` (ward staff raise a transfer request; `adt.transfer` fulfils it) and `orders.radiology.place` (imaging orders stay physician-only; replaces two hard-coded role checks in `orders.js`) |
| 13 | Ungated PHI reads now gated | A6 | `GET /dashboard/ipd` (`adt.view`), `GET /api/admissions/active` and the five patient-registry reads (`patients.view`). `GET /Beds/getLiveBedBoard` returns status-only rows (no patient identity) to a role without `patients.view`, which is the matrix's "EVS: bed board, status only" |
| 13b | Housekeeping sees no patient identity | A6 | `GET /api/evs/queue` (and the per-bed/transition responses) omit the vacating patient's name for a caller without `patients.view`; the chart header's Admit / Transfer / Start discharge / Code buttons render only for roles holding `adt.admit` / `adt.transfer` / `adt.discharge` / `codeevent.manage` |
| 13c | Department scoping of shared data (plan §3.2 / §3.4) | gap pass 2026-12-01 | `orderTypeScopeForRole()` in the registry: lab techs see lab orders only, radiology techs imaging only, pharmacists medication only, applied in SQL on the encounter order list, the single-order read and the unit orders dashboard (ordering roles, admin and quality are unrestricted). New `notes.unsigned.view` key: HIM reads signed notes only (list and single read). `documentScopeForRole()`: billing (view-only documents role) sees billing-category documents only (insurance, claim, invoice, eligibility, authorization, …). `GET /auth/me` added as an alias of `/auth/profile`. `rbac.test.js` +2 (27 tests) |
| 13d | Hide, don't announce (enhancement 2026-12-04) | — | Out-of-scope routes, settings sections and chart tabs now redirect silently to the role's home screen / first allowed section or tab (no "no access" panel). Every write control across the app renders only for roles holding its permission key (patient list and row actions, demographics edit / portal invite / eligibility, allergies, problems, vitals, visitors & contacts, consents and patient-rights requests, ADT module and workflow modal, bed holds and transfer requests, EVS queue actions, dashboard transfer / discharge, orders (place, acknowledge, co-sign, cancel, renew, order sets), imaging order / acknowledge / result / critical / cancel, MAR give, PRN/STAT, prescriptions (new / sign / transmit / print / cancel / dispense), reconciliation edit vs complete, discharge med list, care plan editing, nursing flowsheet save / sign / amend and I&O entry, HAI event recording, code-event activation / timeline / team / close, clinical notes draft / sign and vitals in the clinical workspace, appointments create / edit, CDI assign / query, denial appeal / status, staffing charge-nurse selector, care-notification recipients and retry, CDS severity overrides, SMART app registration). The remaining "your role cannot…" notices were removed. Role-access workbook: `role-access-test-matrix.xlsx` (credentials, screen access, action visibility, permission keys, per-role test checklist) |
| 14 | Hard-coded role literals | A6 | `'nurse'` literals now include `charge_nurse` (critical-result broadcast fallbacks in `criticalResultEscalation.js` and `clinicalOps.js`, staffing clinical-role map and nurse-ratio query); the EVS housekeeper list is derived from the registry (roles holding `evs.queue.work`) instead of `role IN ('staff','nurse')` |
| 15 | Seed users | A7 | `seedOps.js` `ROLE_DEMO_USERS` + idempotent `seedRoleUsers()`: `charge@`, `lab@`, `radiology@`, `him@`, `registration@`, `beds@`, `evs@`, `quality@` on the admin's domain; called on both the fresh and the re-run seed path. Password convention recorded in the seed file |
| 16 | Legacy aliasing removed | A8 | `features/clinical-workflows/clinicalRole.ts` (the last dependency on the dead Mongo backend's `provider` / `clinical-staff` names) and the superseded `RoleGuard.tsx` deleted; Dashboard, LabOrders, ClinicalWorkflowsPage, MedicationManagementPage, DischargeReadinessPage, staffScheduleRole and useCanEditPatientLocation use `can()` keys |
| 17 | Tests | A3–A6 | `rbac.test.js` 15 → 25 (lab_tech, nurse-collect-not-result, A4 payloads, one allow + one deny for charge_nurse, radiology_tech, him, bed_manager, evs, quality, the dashboard gate); `permissions.unit.test.js` new (6); frontend `usePermissions.test.ts` new (3). Full backend suite **152/152** |

## Boundary moves the matrix introduced (and how the tests reflect them)

Each of these changed an existing test's actor to the role that now owns the action; every change is commented inline in the test file.

- **Administrator is view-only on clinical content.** Notes, care plans, flowsheets, I&O, HAI events, vitals, allergies / history / immunizations, problems, MAR, PRN/STAT, prescriptions, discharge medication lists, the discharge summary draft and checklist, lab orders, CDI and denials writes now use physician / nurse / lab_tech / billing users in `api.test.js`, `clinicalDocs.test.js`, `admissionDischarge.test.js`, `criticalResults.test.js`, `vitalsLabsImaging.test.js`, `ai.test.js`. Reads stay on the admin token.
- **Lab result entry and correction is lab technician work;** nurses collect specimens only (`labs.result.enter` vs `labs.collect`).
- **Appointments are booked by registration;** physicians and nurses view them.
- **Bed holds and unit staffing assignments are charge-nurse work;** staff nurses view.
- **Housekeeping is its own role** (`evs`) in the EVS turnaround test; registration clerks no longer work the cleaning queue.
- **Registration no longer reads vitals; pharmacists now read the problem list** (for dosing and interaction checks).
- **Tenant-isolation probes** that expect a 404 now use a role that holds the write key in the other tenant, so a 403 from the gate can no longer mask a missing isolation check.

## Deviations from the plan text, with reasons

- **Nurses hold `orders.place`.** Section 3.2 lists only `orders.acknowledge` for nurses, but the CPOE module already supports nurse-entered verbal/telephone orders with mandatory read-back and physician co-sign (`orders.js`), and the suite exercises it. The co-sign gate (`orders.cosign`, physician only) is the real control; imaging orders additionally require `orders.radiology.place` (physician only).
- **Settings → Security is open to every role.** The matrix's "Settings: security" row is tenant security policy; the existing Security card is the user's own two-factor enrolment and session list, which every user must be able to reach.
- **Lab and radiology technicians see the Orders chart tab.** The matrix gives them `orders.view` ("lab only" / "imaging only"); server-side scoping of that list by order type is Phase C, so for now the tab shows all order types.
- **Phase B landing routes point at `/app/dashboard`,** as instructed; the dashboard is permission-aware so those roles see a quick-access surface rather than a 403 or a board with patient names.

## Verification

Baseline before Phase A: **133/134** (`npm test` in `backend/`), the one failure being the pre-existing Patient Access #64 test that needs the frontend dev server reachable. After Phase A: **152/152** (the Patient Access test passes with the frontend dev server up; 18 tests added). The suite was run after each converted route file in A6 and was green at the end of every step. Backend `tsc` clean; frontend `tsc` clean, `vitest` 30/30, `vite build` clean; `node scripts/sync-permissions.mjs --check` passes.

Live checks against the shared dev servers (backend 4000, frontend 5173):

- `curl /auth/profile` as each of the 13 seed users returns the expected `role`, `landingRoute` and permission count (admin 62, physician 57, charge nurse 58, nurse 52, registration 18, pharmacist 13, quality 12, HIM 11, billing 10, bed manager 9, lab tech 7, radiology tech 6, housekeeping 3); `GET /dashboard/ipd` is 403 for `evs` and `lab_tech`, 200 for admin.
- Browser, signed in as each of the 13 seed users (nav items read from the DOM after each login):

| Role | Lands on | Top-nav groups and items |
|---|---|---|
| admin | Dashboard | every group; Settings → Users & Roles lists the tenant's accounts with role badges and departments |
| physician | Dashboard (operations board) | Appointments; Patients (list, bed board); Clinical (all six); Billing (CDI Worklist only) |
| nurse | Dashboard (operations board) | Appointments; Patients (list, bed board); Clinical (workspace, orders, medication, discharge, infection); Operations (staffing, EVS queue) |
| charge_nurse | Dashboard (operations board) | nurse + Quality Measures |
| pharmacist | Dashboard (quick access) | Patients (list); Clinical (orders, medication, discharge) |
| lab_tech | Dashboard (quick access) | Patients (list); Clinical (orders). Chart tabs: Demographics, Orders, Labs, Lab Orders; `/notes` shows the no-access panel |
| radiology_tech | Dashboard (quick access) | Patients (list); Clinical (orders) |
| him | Dashboard (quick access) | Patients (list); Clinical (workspace) |
| staff (registration) | Dashboard (operations board) | Appointments; Patients (list, register, bed board) |
| bed_manager | Live bed board | Patients (list, bed board); Operations (EVS queue) |
| billing | Denials | Patients (list); Clinical (discharge readiness); Billing (denials, CDI); Settings shows only Security; clinical workspace → no-access panel |
| evs | EVS queue | Patients (bed board only); Operations (EVS queue) |
| quality | Infection analytics | Patients (list); Clinical (workspace, orders, infection, quality measures); Settings shows Audit Trail + Security |

## Open items carried into Phase B / C

- Department landing pages (provider, nursing, lab, imaging, HIM, front desk, pharmacy) and the shared `DepartmentWorklist` component (Phase B).
- Per-hospital overrides of the role matrix (`role_permissions` table, Settings → Roles & Permissions) and unit scoping by `users.department_id` (Phase D). The Users & Roles screen already records the department.
- Facility reads (`/Wards/getWardList`, `/Rooms/getRoomList`, `/Beds/getBedList`) stay open to every authenticated role: they carry no PHI and several screens (staffing, infection analytics) need the ward list.

## Files

Backend new: `src/db/migrations/032_rbac_phase2.sql`, `src/lib/permissions.js`, `tests/permissions.unit.test.js`. Backend changed: `src/middleware/auth.js`, every file in `src/routes/` that had a gate (29 files) plus `dashboard.js`, `src/jobs/criticalResultEscalation.js`, `src/db/seed.js`, `src/db/seedOps.js`, `package.json` (test list), `tests/rbac.test.js`, `tests/api.test.js`, `tests/clinicalDocs.test.js`, `tests/admissionDischarge.test.js`, `tests/criticalResults.test.js`, `tests/vitalsLabsImaging.test.js`, `tests/ai.test.js`.

Frontend new: `src/auth/permissions.ts` (generated), `src/auth/usePermissions.ts`, `src/auth/usePermissions.test.ts`, `src/components/auth/Can.tsx`, `src/components/auth/PermissionGuard.tsx`, `src/components/auth/RoleLandingRedirect.tsx`, `src/components/dashboard/RoleQuickAccess.tsx`, `src/modules/settings/components/UsersRolesCard.tsx`, `src/services/users.service.ts`. Frontend changed: `src/store/authSlice.tsx`, `src/components/Layouts/mainNavConfig.ts`, `MainNavMenu.tsx`, `Header.tsx`, `FacesheetChartNavList.tsx`, `src/components/facesheet/FacesheetModuleTabs.tsx`, `src/facesheet/facesheetModules.ts`, `src/modules/settings/config/settingsNav.config.ts`, `src/modules/settings/components/SettingsSidebar.tsx`, `src/pages/Settings.tsx`, `src/router/routes.tsx`, `src/pages/auth/LoginPage.tsx`, `src/pages/Dashboard.tsx`, `src/pages/facesheet/FacesheetPage.tsx`, `src/pages/onboarding/OnboardingWizardPage.tsx`, `src/pages/patient/LabOrders.tsx`, `src/pages/inpatient/ClinicalWorkflowsPage.tsx`, `src/pages/inpatient/DischargeReadinessPage.tsx`, `src/pages/inpatient/medication-management/MedicationManagementPage.tsx`, `src/pages/staff-scheduling/StaffSchedulingPage.tsx`, `src/features/staff-scheduling/staffScheduleRole.ts`, `src/hooks/useCanEditPatientLocation.ts`, `src/features/clinical-workflows/index.ts`. Frontend deleted: `src/features/clinical-workflows/clinicalRole.ts`, `src/components/auth/RoleGuard.tsx`.

Repo: `scripts/sync-permissions.mjs` (new), `package.json` (sync scripts), `.github/workflows/ci.yml` (drift check).
