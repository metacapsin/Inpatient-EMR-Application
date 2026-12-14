# RBAC Phase 2: Department Portals and Role-Based UI

Date: 2026-11-17 (handoff section added 2026-11-19). Status: **Phase A implemented 2026-11-19** — see `03-phase-a-completed.md`; Phases B–D not started. Builds on `01-completed-work.md` (read/action gating done 2026-11-13).

## 1. Where the app stands today

| Layer | Current state | Evidence |
|---|---|---|
| Roles | 6 fixed roles: `admin`, `physician`, `nurse`, `pharmacist`, `billing`, `staff` | `001_init.sql:17` CHECK constraint, `OnboardingWizardPage.tsx:11` |
| Backend gating | `requireRole(...)` per route, admin bypasses everything except 7 clinical attestations (`requireClinicalRole`) | `middleware/auth.js`; 75 gates across `routes/*.js` |
| Frontend gating | `RoleGuard` on 1 route (CDI), `roles` field on 2 nav links; everything else is visible to every role | `RoleGuard.tsx`, `mainNavConfig.ts`, `settingsNav.config.ts` |
| Navigation | 4 fixed dropdowns (Patients, Clinical, Operations, Billing) + Dashboard + Settings, identical for every role | `mainNavConfig.ts` |
| Dashboard | One shared IPD dashboard; only the "acknowledge critical" button is role-aware | `Dashboard.tsx:63-65` |
| Department scoping | None. No `departments` table, `users` has no department/unit column | `001_init.sql` |
| Lab flow | CPOE places order → collect → enter result → flag critical → acknowledge. No file attachment, no lab-tech role, no notification to the orderer | `labs.js:163-310`, `module-inventory.md` #39, #41 |
| Imaging flow | Order → acknowledge → result → amend → critical flag. Same gaps as labs | `module-inventory.md` #40 |
| Documents | Upload/list/download/delete API exists, **no upload UI**, no request queue | `records.js:67`, `module-inventory.md` #10 |
| Notifications | `notifications` table + bell + mark-read exist, but nothing produces them on result events | `002_notifications.sql`, `dashboard.js:96` |
| Legacy drift | `clinicalRole.ts` normalises roles to the dead Mongo backend's names (`provider`, `clinical-staff`) | `features/clinical-workflows/clinicalRole.ts` |

Conclusion: the backend boundary is mostly real, but the UI shows every role every screen. The ask is to turn this into **department portals**: each person logs in and sees only the screens, nav groups, dashboard, and facesheet tabs for their job, plus a request → fulfil → review loop between departments (the lab example).

## 2. Hospital sectors and roles

A real inpatient hospital breaks into these sectors. The right-hand column is what we map each to in the app. Thirteen roles across ten departments in this phase; allied health is deferred. The six roles that exist are kept so no data migration is needed.

| # | Department (sector) | Real-world staff | App role | Status |
|---|---|---|---|---|
| 1 | Administration & IT | Hospital admin, IT, compliance officer | `admin` | exists |
| 2 | Patient Access / Front Office | Registration clerk, admissions coordinator, appointment desk, bed coordinator | `registration` (rename of today's `staff`), `bed_manager` | `staff` exists; `bed_manager` new |
| 3 | Medical Staff | Attending, hospitalist, consultant, resident, radiologist (reads) | `physician` | exists |
| 4 | Nursing | Staff RN/LVN, charge nurse, CNA | `nurse`, `charge_nurse` | `nurse` exists; `charge_nurse` new |
| 5 | Pharmacy | Clinical pharmacist, pharmacy tech | `pharmacist` | exists |
| 6 | Diagnostics | Lab technician / phlebotomist, radiology technologist | `lab_tech`, `radiology_tech` | new |
| 7 | Health Information Management (Medical Records) | HIM clerk, scanning/release-of-information staff, coder | `him` | new |
| 8 | Revenue Cycle | Billing, coding, denials, CDI specialist | `billing` | exists |
| 9 | Support Services | Environmental services (housekeeping), transport | `evs` | new |
| 10 | Quality & Infection Control | Quality analyst, infection preventionist | `quality` | new |
| 11 | Allied Health (Phase 3) | PT/OT/RT, dietitian, social work | `allied_health` | new, deferred |

Recommendation: ship departments 1-10 in this phase (new roles: `lab_tech`, `radiology_tech`, `him`, `bed_manager`, `charge_nurse`, `evs`, `quality`; `staff` kept as the stored value but labelled "Registration clerk" in the UI). `evs` and `quality` get thin portals over the existing EVS queue and quality pages; `allied_health` waits for Phase 3. Keep `staff` as the DB value for registration to avoid rewriting the existing `requireRole('staff')` gates. The customer-facing design (`role-based-ui-design.html`) is the agreed matrix and takes precedence over any older wording in this file.

## 3. Permission model

Hard-coded role lists in 128 gate call sites do not scale to 13 roles. Introduce a **permission registry** and derive both backend and frontend gating from it.

### 3.1 Permission keys

Dot-namespaced, `module.resource.action`. Initial set (about 60 keys), grouped:

```
patients.view  patients.register  patients.edit  patients.merge
adt.admit  adt.transfer  adt.discharge  adt.view
beds.view  beds.manage  beds.reserve  evs.queue.view  evs.queue.work
appointments.view  appointments.manage
notes.view  notes.physician.write  notes.physician.sign  notes.nursing.write  notes.nursing.sign
vitals.view  vitals.record  flowsheet.view  flowsheet.write  careplan.view  careplan.write
orders.view  orders.place  orders.cosign  orders.acknowledge  orders.cancel
labs.worklist  labs.collect  labs.result.enter  labs.result.upload  labs.result.verify  labs.result.view  labs.critical.acknowledge
imaging.worklist  imaging.perform  imaging.result.upload  imaging.result.view  imaging.critical.acknowledge
meds.view  meds.prescribe  meds.sign  meds.verify  meds.dispense  mar.view  mar.administer  medrec.complete
documents.view  documents.upload  documents.request  documents.release  documents.delete
problems.view  problems.write  allergies.view  allergies.write  consents.view  consents.capture
discharge.view  discharge.checklist  discharge.summary.sign  discharge.finalize
billing.denials  billing.cdi  billing.charges  billing.insurance  billing.eligibility  billing.invoices
quality.infection.view  quality.measures.view  reports.view
staffing.view  staffing.manage
settings.facility  settings.users  settings.roles  settings.integrations  settings.audit  settings.security
ai.assistant
```

### 3.2 Role → permission map (summary)

Full matrix is in section 5. Rules:

- `admin` gets every `*.view`, every `settings.*`, user management, and all non-clinical writes. It never gets `*.sign`, `mar.administer`, `meds.dispense`, `labs.result.verify`, `labs.critical.acknowledge`, `medrec.complete`, `discharge.summary.sign` (preserves SEC-17).
- `physician`: all clinical view + `orders.*`, `notes.physician.*`, `meds.prescribe/sign`, `labs.critical.acknowledge`, `discharge.summary.sign`, `billing.cdi`.
- `nurse`: clinical view, `vitals.record`, `flowsheet.*`, `notes.nursing.*`, `careplan.write`, `orders.acknowledge`, `mar.administer`, `labs.collect`, `labs.critical.acknowledge`, `discharge.checklist`, `documents.request`, `evs.queue.view`.
- `charge_nurse`: `nurse` + `beds.manage`, `staffing.view`, `adt.transfer`.
- `pharmacist`: `meds.view/verify/dispense`, `mar.view`, `medrec.complete`, `orders.view`, `allergies.view`, `labs.result.view`, `problems.view`.
- `lab_tech`: `patients.view` (demographics only), `labs.worklist`, `labs.collect`, `labs.result.enter/upload`, `labs.result.view`, `orders.view` (lab only).
- `radiology_tech`: `patients.view`, `imaging.worklist/perform/result.upload/result.view`, `orders.view` (imaging only).
- `him`: `patients.view`, `documents.*`, `consents.view`, `problems.view`, `notes.view` (signed only), `settings.audit` (read).
- `staff` (Registration): `patients.register/edit/view`, `appointments.manage`, `adt.admit`, `beds.view`, `beds.reserve`, `billing.insurance`, `billing.eligibility`, `consents.capture`.
- `bed_manager`: `beds.*`, `adt.transfer`, `adt.view`, `evs.queue.view`, `patients.view`.
- `billing`: `billing.*`, `patients.view` (demographics + insurance), `discharge.view`, `documents.view` (billing category).
- `evs`: `evs.queue.*`, `beds.view` (status only).
- `quality`: `quality.*`, `reports.view`, read-only clinical views.

### 3.3 Storage

Phase 2 (this plan): one static module shared by both sides.

- `backend/src/lib/permissions.js`: `PERMISSIONS` (set of keys) and `ROLE_PERMISSIONS` (role → key[]). Export `roleHas(role, key)`.
- `frontend/src/auth/permissions.ts`: generated copy of the same map (a `node scripts/sync-permissions.mjs` emits the TS file from the JS source; CI fails if they drift).

Phase 3: `role_permissions(tenant_id, role, permission, granted)` table so a hospital can turn individual permissions on or off per role in Settings → Roles & Permissions. `requireAuth` already reloads the user row per request, so adding the effective permission set to `req.user.permissions` there is one query with no caching problem.

### 3.4 Backend enforcement

- New `requirePermission(...keys)` in `middleware/auth.js`: passes if the role has any listed key. No implicit admin bypass; admin's breadth comes from the map, which is where SEC-17 is encoded.
- Migrate gates incrementally: `requireRole('physician','nurse','staff')` on `GET /clinical/notes` becomes `requirePermission('notes.view')`. The 75 call sites convert file by file; `requireRole` stays exported until the last one is gone.
- `GET /auth/me` (or the profile load in `App.tsx:50`) returns `permissions: string[]` and `landingRoute` so the frontend never re-derives the map at runtime.
- Department-restricted data: `lab_tech` listing orders gets `WHERE order_type = 'lab'` applied server-side by the permission (`orders.view` scoped by `labs.worklist`), not by the client filter.

### 3.5 Frontend enforcement

- `usePermissions()` hook reading `state.auth.permissions`; `can(key)`.
- `<Can perm="labs.result.upload">` render helper; `PermissionGuard` route wrapper replaces `RoleGuard` (keep `RoleGuard` as a thin alias until migrated).
- `MainNavLink` gets `permission?: string`; `MainNavMenu` already filters by `roles`, extend to `permission`. Empty groups disappear.
- Facesheet tab registry gets a `permission` per tab so a billing user opening a patient sees Demographics, Insurance, Invoices, Documents (billing) only.
- Role landing route: `ROLE_HOME = { physician: '/app/worklist/provider', nurse: '/app/worklist/nursing', lab_tech: '/app/lab/worklist', ... }`; `/app` redirects there instead of `/app/dashboard`.
- Delete `clinicalRole.ts` aliasing (`provider`, `clinical-staff`); replace `canNursingActions` etc. with `can()` calls. This removes the last dependency on the dead Mongo backend's role names.

## 4. Cross-department workflow: request → fulfil → review

The lab example generalises. Every inter-department hand-off is the same state machine; we implement it once per queue type on top of what already exists.

```
 Requester (ward)            Fulfilling department             Reviewer (ward)
 ─────────────────           ──────────────────────            ───────────────
 physician/nurse places  →   item appears in dept worklist  →  result/report lands in
 order or request            (lab_tech / radiology_tech /      requester's Results Inbox
                             him / pharmacist)                 + facesheet tab
                                   │                                  │
                             accept → in progress →              review → acknowledge
                             enter values / upload file →        (critical: mandatory ack,
                             mark complete (optionally verify)   escalation if unacked)
                                   │
                             notification row created for
                             ordering provider + unit nurses
```

### 4.1 Laboratory (extends existing `labs.js`)

| Step | Who | Exists? | Work |
|---|---|---|---|
| Place lab order | physician (nurse per protocol) | yes, CPOE `POST /api/orders` | none |
| Lab worklist | `lab_tech` | no | `GET /api/lab/worklist?status=` (orders of type lab, grouped ordered / collected / in-progress / resulted); new page `/app/lab/worklist` |
| Collect specimen | `lab_tech`, `nurse` | yes `POST /lab-orders/:id/collect` | gate becomes `labs.collect` |
| Enter result values | `lab_tech` | yes `POST /lab-orders/:id/results` | gate `labs.result.enter`; add `lab_tech` to allowed roles |
| Upload report file (PDF/image) | `lab_tech` | partial: `records.js uploadDocument` exists but is not linked to a lab order | add `lab_result_attachments(result_id, document_id)`; reuse the document upload endpoint; result entry form gets a drop-zone |
| Verify / release | pathologist (`physician`) or senior `lab_tech` | no | `POST /lab-results/:rid/verify` sets `status='final'`; until then result is `preliminary` and hidden from the portal |
| Notify requester | system | table exists, no producer | on final result: insert `notifications` for ordering provider; on critical: also unit nurses and charge nurse |
| Review | physician / nurse | yes (facesheet Labs tab, critical worklist) | new `/app/worklist/results` inbox: unreviewed finals for my patients, with "mark reviewed" (non-critical) and existing acknowledge (critical) |

### 4.2 Imaging / radiology

Same shape on `orders.js` imaging type: `radiology_tech` worklist (`/app/imaging/worklist`), perform → upload report + optional image link, radiologist (`physician`) reads and finalises, provider reviews. Critical finding flag already exists.

### 4.3 Medical records (HIM)

New `record_requests` table: `id, tenant_id, patient_id, encounter_id, requested_by, request_type (outside_records | scanned_consent | prior_imaging | other), notes, status (open | in_progress | fulfilled | rejected), fulfilled_document_id, created_at, fulfilled_at`. Routes: `POST /api/record-requests` (ward), `GET /api/record-requests?status=` (HIM queue), `POST /api/record-requests/:id/fulfil` (uploads document, links it, notifies requester). UI: "Request records" button on facesheet Documents tab for ward roles; `/app/him/queue` for `him`. This also delivers the missing Documents upload UI from inventory #10.

### 4.4 Pharmacy

Pharmacy verification queue (inventory #35) is the same pattern on medication orders: order placed → `pharmacist` worklist → verify / reject → nurse sees it on MAR. Build it on the same worklist component.

### 4.5 Shared pieces built once

- `DepartmentWorklist` component: tabs by status, patient/bed column, age of request, assign-to-me, filters. Used by lab, imaging, HIM, pharmacy, EVS (EVS already has its own; align visually, don't rewrite).
- Notification producer helper `notify(tenantId, userIds, type, message, metadata)` in `lib/notifications.js`, plus `GET /notifications` already powers the bell.
- Results Inbox page for ward roles.

## 5. Screen → role access matrix

F = full (view + act), V = view only, – = hidden. Admin column reflects SEC-17: admin sees everything but cannot perform clinical attestations.

| Screen / module | admin | physician | nurse | charge_nurse | pharmacist | lab_tech | radiology_tech | him | staff (registration) | bed_manager | billing | evs | quality |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Dashboard (role landing) | F | Provider worklist | Nursing worklist | Nursing + unit | Pharmacy queue | Lab worklist | Imaging worklist | HIM queue | Front-desk | Bed board | Revenue | EVS queue | Quality |
| Patient list | F | F | F | F | V | V (demographics) | V (demographics) | V | F | V | V (demo + insurance) | – | V |
| Register / edit patient | F | – | – | – | – | – | – | – | F | – | – | – | – |
| Appointments | F | V | V | V | – | – | – | – | F | – | – | – | – |
| ADT admit / transfer / discharge | F | V | V | transfer | – | – | – | – | admit | transfer | – | – | – |
| Bed board | F | V | V | F | – | – | – | – | V | F | – | V (status) | – |
| EVS queue | F | – | request | request | – | – | – | – | – | V | – | F | – |
| Clinical workspace (notes, vitals) | V | F | F (nursing) | F (nursing) | V | – | – | V (signed) | – | – | – | – | V |
| Orders dashboard | V | F | ack | ack | V (meds) | V (lab) | V (imaging) | – | – | – | – | – | – |
| Lab worklist / result entry / upload | V | – | collect | collect | – | F | – | – | – | – | – | – | – |
| Imaging worklist / report upload | V | read + finalise | – | – | – | – | F | – | – | – | – | – | – |
| Results inbox | V | F | F | F | V | – | – | – | – | – | – | – | – |
| Medication management / MAR | V | prescribe | administer | administer | verify + dispense | – | – | – | – | – | – | – | – |
| Med reconciliation | V | F | F | F | F | – | – | – | – | – | – | – | – |
| Care plan | V | F | F | F | – | – | – | – | – | – | – | – | – |
| Documents (facesheet tab) | F | V + request | V + request | V + request | V | – | – | F (upload, release) | V | – | V (billing docs) | – | V |
| HIM request queue | V | – | – | – | – | – | – | F | – | – | – | – | – |
| Consents | F | V | capture | capture | – | – | – | V | capture | – | – | – | – |
| Discharge readiness | V | summary + finalize | checklist | checklist | meds handoff | – | – | – | – | – | billing tab | – | – |
| Denials / CDI / charges | V | CDI replies | – | – | – | – | – | – | – | – | F | – | – |
| Insurance / eligibility | F | – | – | – | – | – | – | – | F | – | F | – | – |
| Infection analytics | V | V | V | V | – | – | – | – | – | – | – | – | F |
| Quality measures / reports | V | V | – | V | – | – | – | – | – | – | – | – | F |
| Staffing | F | – | V | F | – | – | – | – | – | – | – | – | – |
| Settings: facility, users, roles, integrations, security | F | – | – | – | – | – | – | – | – | – | – | – | – |
| Settings: audit trail | F | – | – | – | – | – | – | V | – | – | – | – | V |
| AI assistant | F | F | F | F | F | – | – | – | – | – | – | – | – |

Facesheet tabs follow the same table: a role sees a tab only if it has the matching `*.view` permission.

## 6. Implementation phases

Effort assumes one developer; multiply by the team.

### Phase A: permission foundation (1 week)

1. Migration `03x_roles_phase2.sql`: widen `users.role` CHECK to the 12 roles; add `departments(id, tenant_id, name, type)` and `users.department_id` (nullable, unused by gates yet).
2. `backend/src/lib/permissions.js` + `requirePermission` middleware + `GET /auth/me` returns `permissions`, `landingRoute`.
3. `scripts/sync-permissions.mjs` → `frontend/src/auth/permissions.ts`; CI drift check.
4. Frontend: `usePermissions`, `<Can>`, `PermissionGuard`, `permission` field on nav + settings nav, `/app` → role landing redirect, role options in onboarding and user management.
5. Convert all 75 `requireRole` gates to `requirePermission`; extend `tests/rbac.test.js` with one allow and one deny test per new role.
6. Remove `clinicalRole.ts` aliasing.

### Phase B: department portals (2 weeks)

1. Nav groups per role (hide empty groups), facesheet tab permission filter.
2. Role landing pages: Provider worklist (my patients, unsigned notes, unacked results, pending cosigns), Nursing worklist (my unit's patients, due meds, due vitals, open tasks), Lab worklist, Imaging worklist, HIM queue, Front-desk (today's admissions, appointments, pending registrations), Revenue (existing denials/CDI tiles), Pharmacy queue (verification). Each reuses `DepartmentWorklist`.
3. Replace the single Dashboard with the per-role landing while keeping `/app/dashboard` for admin.

### Phase C: request → fulfil → review (2 weeks)

1. Labs: `lab_result_attachments`, upload in result entry, verify/finalise, notification producer, Results Inbox.
2. Imaging: tech worklist + report upload + radiologist finalise + notification.
3. HIM: `record_requests` table, routes, request button, HIM queue, fulfil-with-upload.
4. Pharmacy verification queue on medication orders.
5. Tests: one integration test per flow proving a `lab_tech` cannot read notes, a `nurse` cannot enter a result, and a result upload notifies the orderer.

### Phase D: hardening (1 week)

1. `role_permissions` tenant overrides + Settings → Roles & Permissions screen (admin only).
2. Unit scoping: nurse and charge_nurse lists default to their `department_id`; lab and imaging worklists filter by facility.
3. Audit event on every 403 (ties into the audit-logging module).
4. Escalation: critical result unacknowledged for 30 minutes notifies charge nurse, then attending.

## 7. Files touched (Phase A and B)

Backend: `src/middleware/auth.js`, new `src/lib/permissions.js`, new `src/lib/notifications.js`, `src/routes/auth.js` (me endpoint, role options), `src/routes/labs.js`, `src/routes/orders.js`, `src/routes/records.js`, every other `src/routes/*.js` gate, new `src/routes/recordRequests.js`, `src/routes/dashboard.js` (worklist endpoints), `src/db/migrations/03x_*.sql`, `tests/rbac.test.js`.

Frontend: new `src/auth/permissions.ts`, `src/auth/usePermissions.ts`, `src/components/auth/Can.tsx`, `src/components/auth/PermissionGuard.tsx`, `src/components/Layouts/mainNavConfig.ts`, `MainNavMenu.tsx`, `src/modules/settings/config/settingsNav.config.ts`, `src/router/routes.tsx`, `src/pages/facesheet/FacesheetPage.tsx` (tab registry), new `src/pages/worklists/*`, new `src/pages/lab/LabWorklistPage.tsx`, new `src/pages/imaging/ImagingWorklistPage.tsx`, new `src/pages/him/RecordRequestQueuePage.tsx`, `src/pages/onboarding/OnboardingWizardPage.tsx`, `src/store/authSlice.tsx` (permissions), delete `src/features/clinical-workflows/clinicalRole.ts`.

## 8. Open decisions for the customer

1. Does the hospital want **radiologist** as a separate role or as `physician` with a specialty flag? (Plan assumes specialty flag.)
2. Should lab results require a **verify step** before clinicians see them, or release on entry? (Plan assumes verify for `lab_tech` entries, immediate release for interfaced LIS results later.)
3. Is **unit scoping** for nurses wanted at launch, or is seeing all inpatients acceptable in a small facility?
4. Are `evs`, `quality`, `allied_health` logins needed in the first release, or do those teams work from paper and the admin account for now?

## 9. Shareable customer design

An interactive one-page design (department map, role switcher showing each role's portal, access matrix, lab request → upload → review flow, rollout timeline) is published as a Claude artifact; the link is in the session summary. Source is kept in this repo at `docs/healthcare-audit/rbac/role-based-ui-design.html` so it can be regenerated or handed to the customer as a file.

---

## 10. Implementation handoff (start here in a fresh session)

Added 2026-11-19. This section is written so a new session can begin Phase A without re-reading the codebase. Verify any line marked *(verify)* before relying on it.

### 10.1 Ground truth to load first

| Need | Where |
|---|---|
| Role column and allowed values | `backend/src/db/migrations/001_init.sql:17-18` (CHECK on `users.role`) |
| Latest migration | `031_vitals_labs_imaging.sql`; new file is `032_rbac_phase2.sql`. Runner: `backend/src/db/migrate.js` (applies by filename, records in `schema_migrations`) |
| Auth middleware | `backend/src/middleware/auth.js`: `requireAuth` (reloads `u.role`, tenant modules per request), `requireRole` (admin bypass), `requireClinicalRole` (no bypass) |
| Gate call sites | 128 `requireRole`/`requireClinicalRole` occurrences across 29 files in `backend/src/routes/` (`grep -c` list in this doc's git history); largest: `medication.js` 15, `auth.js` 9, `clinicalNotes.js` 7 |
| Profile endpoint | `GET /auth/profile` → `publicUser(u)` at `backend/src/routes/auth.js:534`. Frontend hydrates role from `/Users/getUserProfile` in `frontend/src/store/authSlice.tsx:100` *(verify how that path reaches the backend; it is not defined in `auth.js`)* |
| Admin user update | `PUT /auth/users/:id` at `auth.js:716` (`updateUserBody` schema) |
| Frontend role state | `frontend/src/store/authSlice.tsx` (`role: string | null`, also persisted in `localStorage.role`); `frontend/src/hooks/useAuth.ts` |
| Frontend role gate | `frontend/src/components/auth/RoleGuard.tsx` (`hasRole`, admin always passes) |
| Nav config | `frontend/src/components/Layouts/mainNavConfig.ts` (`MainNavLink.roles?`, `module?`), filtered in `MainNavMenu.tsx:55-57`; settings nav in `frontend/src/modules/settings/config/settingsNav.config.ts` |
| Routes | `frontend/src/router/routes.tsx` (`guard(...)` wrapper; `RoleGuard` only on `/app/billing/cdi`) |
| Facesheet tab registry | `frontend/src/facesheet/facesheetModules.ts` (`FACESHEET_MODULES`, `visibleFacesheetModules()`) |
| Role options in UI | `frontend/src/pages/onboarding/OnboardingWizardPage.tsx:11` (`ROLE_OPTIONS`); user-management screen *(verify location under `frontend/src/modules/settings`)* |
| Legacy role aliasing to delete | `frontend/src/features/clinical-workflows/clinicalRole.ts` (used by `Dashboard.tsx`, `MedicationManagementPage.tsx`, and others; `grep -rn clinicalRole frontend/src`) |
| Tests | `backend/tests/rbac.test.js`; run one file with `npm test -- tests/rbac.test.js` *(verify; `package.json:18` lists files explicitly, so add new test files there too)* |
| Lab flow | `backend/src/routes/labs.js:163-310` (`collect`, `results`, `critical`, `acknowledge`); orders in `backend/src/routes/orders.js:295-764` |
| Document upload | `POST /Patient/uploadDocument` at `backend/src/routes/records.js:67` (base64 body, 2 MB cap) |
| Notifications | table `002_notifications.sql`; `GET /notifications`, `PUT /notifications/:id/read` in `backend/src/routes/dashboard.js:96-104`; no producer helper exists |

Dev environment notes from memory: shared dev servers on 4000 (backend) and 5173 (frontend); re-login after a backend restart; rate limiter is off under `NODE_ENV=test`; `node --watch` can silently stop reloading.

### 10.2 Phase A task list (do in this order)

Each task is one commit. Acceptance criteria are what the session should prove before moving on.

**A1. Migration `032_rbac_phase2.sql`**
- Drop and recreate the `users.role` CHECK with: `admin, physician, nurse, charge_nurse, pharmacist, lab_tech, radiology_tech, him, staff, bed_manager, billing, evs, quality`.
- Create `departments(id TEXT PK default uuid, tenant_id TEXT FK, name TEXT, type TEXT CHECK (...), created_at)`; add `users.department_id TEXT NULL REFERENCES departments(id)`.
- Accept: `npm run migrate` *(verify script name)* applies cleanly on the dev DB; inserting a `lab_tech` user succeeds; inserting `foo` fails.

**A2. Permission registry `backend/src/lib/permissions.js`**
- Export `PERMISSIONS` (array of the keys in section 3.1), `ROLE_PERMISSIONS` (role → Set of keys, per section 3.2 and the matrix in section 5), `roleHas(role, key)`, `permissionsForRole(role)`.
- Encode SEC-17 here: `admin` never receives `notes.physician.sign`, `notes.nursing.sign`, `labs.critical.acknowledge`, `labs.result.verify`, `meds.sign`, `meds.dispense`, `mar.administer`, `medrec.complete`, `discharge.summary.sign`, `imaging.critical.acknowledge`.
- Add a unit test `backend/tests/permissions.unit.test.js`: every key in every role set exists in `PERMISSIONS`; admin lacks the ten clinical keys; every role has at least one key.
- Accept: test passes; `node -e "import('./src/lib/permissions.js').then(m=>console.log(m.permissionsForRole('lab_tech')))"` prints only lab/patient-view keys.

**A3. `requirePermission` middleware** in `middleware/auth.js`
- `requirePermission(...keys)`: 403 unless `keys.some(k => roleHas(req.user.role, k))`. No admin bypass (admin's reach comes from the map). Keep `requireRole` and `requireClinicalRole` exported until A6 finishes.
- In `requireAuth`, after loading the row, set `req.user.permissions = permissionsForRole(row.role)`.
- Accept: a new test in `rbac.test.js` proves `lab_tech` gets 200 on `GET /lab-results/critical` once that route is converted and 403 on `GET` clinical notes.

**A4. Profile response carries permissions**
- `publicUser(u)` (or the `/auth/profile` handler) adds `permissions: [...]` and `landingRoute` from a `ROLE_HOME` map in `permissions.js` (`physician: '/app/worklist/provider'`, `nurse: '/app/worklist/nursing'`, `lab_tech: '/app/lab/worklist'`, `radiology_tech: '/app/imaging/worklist'`, `him: '/app/him/queue'`, `staff: '/app/front-desk'`, `bed_manager: '/app/bed-board'`, `pharmacist: '/app/pharmacy/queue'`, `billing: '/app/billing/denials'`, `evs: '/app/operations/evs-queue'`, `quality: '/app/quality/infection-dashboard'`, `charge_nurse: '/app/worklist/nursing'`, `admin: '/app/dashboard'`). Until Phase B pages exist, point unbuilt routes at `/app/dashboard`.
- Accept: `curl` the profile as a nurse and see the arrays.

**A5. Frontend permission plumbing**
- `frontend/src/auth/permissions.ts`: generated by `scripts/sync-permissions.mjs` (reads the backend module, emits `export const ROLE_PERMISSIONS = {...} as const`). Add `npm run sync:permissions` in the root `package.json` and a CI step that fails on a diff.
- `authSlice.tsx`: store `permissions: string[]` from the profile payload (fall back to `ROLE_PERMISSIONS[role]` when the payload lacks it).
- `frontend/src/auth/usePermissions.ts`: `can(key)`, `canAny(...keys)`.
- `frontend/src/components/auth/Can.tsx` and `PermissionGuard.tsx` (same shape as `RoleGuard`, keyed by permission). Leave `RoleGuard` in place as a wrapper that maps its `roles` prop through `ROLE_PERMISSIONS` so nothing breaks mid-migration.
- `mainNavConfig.ts`: add `permission?: string` to `MainNavLink`; set one on every link (section 5 matrix); `MainNavMenu.tsx` filters on it and drops a dropdown group whose items are all filtered. Same for `settingsNav.config.ts` and `SettingsSidebar.tsx`.
- `routes.tsx`: wrap each `/app/*` page in `PermissionGuard`; change the `/app` redirect to the `landingRoute` from the store.
- `facesheetModules.ts`: add `permission` to each `FacesheetModuleDef`; `visibleFacesheetModules()` takes the permission set.
- Replace `ROLE_OPTIONS` in the onboarding wizard and the user-management role dropdown with the 13 roles, each with a display label (`staff` → "Registration clerk").
- Accept: log in as each seeded role and screenshot the top nav; nav matches the matrix; `tsc` and `vite build` clean.

**A6. Convert the 128 gates file by file**
- Order: `labs.js`, `orders.js`, `records.js`, `inpatientDocs.js`, `clinicalNotes.js`, `medication.js`, `medReconciliation.js`, `dischargeReadiness.js`, `patients.js`, `patientData.js`, `problems.js`, `consent.js`, `adt.js`, `bedReservations.js`, `transferRequests.js`, `evs.js`, `appointments.js`, `revenue.js`, `cds.js`, `clinicalOps.js`, `admissionChecklist.js`, `staffing.js`, `adtNotifications.js`, `auditEvents.js`, `facility.js`, `tenantProfile.js`, `patientAccounts.js`, `ai.js`, `auth.js`.
- Rule: `requireRole(...)` → `requirePermission('<module>.<action>')`; `requireClinicalRole(...)` → `requirePermission` of the matching clinical key (admin exclusion is in the map). Empty `requireRole()` (admin only) → `requirePermission('settings.users')` or the specific `settings.*` key.
- After each file, run the full backend suite; `tests/api.test.js` and `tests/rbac.test.js` will need their test users' roles adjusted where the matrix moved a boundary (document each in the commit).
- Accept: `grep -rn "requireRole\|requireClinicalRole" backend/src/routes` returns nothing; remove both exports; suite passes at the prior baseline (79/80 last recorded, one pre-existing patient-access failure).

**A7. Seed users for every role**
- Extend `backend/src/db/seed.js` with one user per new role (`lab@example.com`, `radiology@example.com`, `him@example.com`, `charge@example.com`, `beds@example.com`, `evs@example.com`, `quality@example.com`) using the same password convention as the existing seed users. Record the convention in the seed file, not in docs.
- Accept: each seeded user can log in and lands on its `landingRoute`.

**A8. Delete legacy role aliasing**
- Remove `frontend/src/features/clinical-workflows/clinicalRole.ts`; replace `canNursingActions`, `canSignPhysicianNote`, `canCreateOrders`, `canReconcile` call sites with `can('mar.administer')`, `can('notes.physician.sign')`, `can('orders.place')`, `can('medrec.complete')`.
- Accept: `grep -rn "clinical-staff\|provider'" frontend/src` returns no role-logic hits; `tsc` clean.

### 10.3 Phase B and C entry points

- Shared worklist: `frontend/src/components/worklist/DepartmentWorklist.tsx` (props: columns, rows, status tabs, `onAssignToMe`). Pages: `frontend/src/pages/worklists/{ProviderWorklistPage,NursingWorklistPage,FrontDeskPage}.tsx`, `pages/lab/LabWorklistPage.tsx`, `pages/imaging/ImagingWorklistPage.tsx`, `pages/him/RecordRequestQueuePage.tsx`, `pages/pharmacy/VerificationQueuePage.tsx`.
- Backend worklist endpoints live in a new `backend/src/routes/worklists.js` (`GET /api/worklists/provider|nursing|lab|imaging|pharmacy|front-desk`), each a filtered query over existing tables.
- Phase C tables: `lab_result_attachments(result_id, document_id)`, `record_requests(...)` (section 4.3), and `lib/notifications.js` with `notify(tenantId, userIds, type, message, metadata)`.

### 10.4 Definition of done for Phase A

1. Migration applied; 13 roles accepted by the DB and the user-management UI.
2. `permissions.js` is the single source of truth; the frontend copy is generated and CI-checked.
3. Zero `requireRole`/`requireClinicalRole` left; every route uses `requirePermission`.
4. Logging in as each of the 13 seeded users shows only the nav groups, routes, and facesheet tabs in the section 5 matrix, and lands on the role's home route.
5. Backend suite at or above the previous baseline; `rbac.test.js` has an allow and a deny case per new role; `permissions.unit.test.js` guards the admin clinical exclusions.
6. `docs/healthcare-audit/rbac/03-phase-a-completed.md` written in the same format as `01-completed-work.md`, and `progress-log.md` updated.
