# Next Implementation Plan: Notes Merge + RBAC Phase B (Department Portals)

Date: 2026-12-08. Status: **plan, not started**. Follows `03-phase-a-completed.md` (Phase A done 2026-11-19, gap passes to 2026-12-04) and `../project-status-2026-12-07.md`. Written so a fresh session can start without re-reading the codebase; verify anything marked *(verify)*.

## 0. Scope and order

Two pieces of work, done in this order on branch `rbac-phase-a` (or a new branch cut from it):

| Step | What | Why first | Effort |
|---|---|---|---|
| **M** | Merge `origin/in-patient-notes` (patient chart notes) into the Phase A codebase | It is finished but cannot run on Phase A code; every week it waits the conflict set grows | 2 days |
| **B** | RBAC Phase B: department landing pages (worklists) for the 8 roles that still land on the generic dashboard | The customer-approved design's visible payoff; every later module (pharmacy verification, results inbox, HIM queue) reuses its worklist component | 2 weeks |

Phase C (lab upload, verify, results inbox, HIM request queue, notifications) follows and is outlined in §5 so Phase B leaves the right hooks.

## 1. Ground truth on `rbac-phase-a`

| Need | Where |
|---|---|
| Permission registry | `backend/src/lib/permissions.js`: `ROLES`, `ROLE_LABELS`, `ROLE_DEPARTMENTS`, `PERMISSIONS` (106 keys), `ADMIN_EXCLUDED_CLINICAL_KEYS`, `ROLE_PERMISSIONS`, `ROLE_HOME` (lines 290-304, Phase B routes are in comments), `roleHas`, `permissionsForRole`, `landingRouteForRole`, `orderTypeScopeForRole`, `documentScopeForRole` |
| Generated frontend copy | `frontend/src/auth/permissions.ts` via `node scripts/sync-permissions.mjs` (`npm run sync:permissions`, `--check` in CI). Never hand-edit |
| Frontend gates | `frontend/src/auth/usePermissions.ts` (`can`, `canAny`, `canAll`), `components/auth/Can.tsx`, `PermissionGuard.tsx`, `RoleLandingRedirect` |
| Dashboard today | `frontend/src/pages/Dashboard.tsx` renders the IPD board for roles with `adt.view`, else `components/dashboard/RoleQuickAccess.tsx` (list of allowed screens). Backend `GET /dashboard/ipd` (`routes/dashboard.js:12`, `adt.view`) |
| Routes | `frontend/src/router/routes.tsx`; every `/app/*` wrapped in `PermissionGuard`. No `/app/worklist/*`, `/app/lab/*`, `/app/imaging/*`, `/app/him/*`, `/app/pharmacy/*`, `/app/front-desk` yet |
| Nav | `components/Layouts/mainNavConfig.ts` (`permission` on every link; groups Patients, Clinical, Operations, Billing + Dashboard, Settings) |
| Existing queue-style endpoints to reuse | `GET /api/evs/queue` (evs.js:76), `GET /lab-results/critical` (labs.js:254), `GET /api/CDI/worklist/:tenantId`, `GET /api/CDI/query/inbox/:physicianId`, `GET /api/Denial/worklist/:tenantId` (revenue.js), `GET /api/inpatient/orders` (orders.js:699, already scoped by `orderTypeScopeForRole`) |
| Data for worklists | `encounters.attending_physician_id` (001_init.sql:111); `staffing_assignments` + `staffing_nurse_assignments.assigned_bed_ids` (003:212-231) for nurse → beds; `clinical_notes.status draft/signed`, `cosigned_at`; `lab_orders.order_status`, `priority`, `lab_tests` JSONB, `specimens` JSONB; `lab_results.status preliminary/final/corrected`, `is_critical`, `acknowledged_at`; `radiology_orders` (003:234); `orders` + ledger (030_cpoe_full.sql); `medications` / `mar_entries`; `appointments`; `patient_documents` (003:67, BYTEA content); `notifications` (002) |
| Notification targets helper | `backend/src/lib/criticalNotify.js`: `resolveCriticalNotifyTargets`, `resolveChargeNurse` (reuse for Phase C producers) |
| Tests | `backend/tests/*.test.js`, explicit file list in `backend/package.json:18` (add new files there); current baseline **152/152** |
| Seed users per role | `backend/src/db/seedOps.js` `ROLE_DEMO_USERS` (`charge@`, `lab@`, `radiology@`, `him@`, `registration@`, `beds@`, `evs@`, `quality@` plus the original admin/physician/nurse/pharmacist/billing); password convention in the file |

## 2. Step M: merge the patient chart notes branch

### What the branch contains (`origin/in-patient-notes`, 7 commits, last 2026-12-02, cut from `5662fcb` = pre-Phase-A)

- `backend/src/db/migrations/032_patient_chart_notes.sql` (table `patient_chart_notes`), `033_patient_chart_notes_structured.sql` (`structured_payload JSONB`).
- `backend/src/routes/patientChartNotes.js`, mounted in `app.js`. Endpoints: `POST /Patient/createPatientNote`, `GET /Patient/getPatientWiseNotesList`, `GET /Patient/getPatientNoteById/:id`, `PUT /Patient/updatePatientNote`, `POST /Patient/markNoteInError/:noteId`, `POST /Patient/restoreNote/:id`, `DELETE /Patient/deletePatientNote/:id`, `POST /Patient/signPatientNote/:id`. Gates: `authors = requireRole('physician','nurse','staff')`, `readers` same, `signers = requireRole('physician','nurse')` (lines 33-35). `requireRole` no longer exists on Phase A.
- `frontend/src/features/chart-notes/*` (25 files: typed forms + `compose*` narrative builders for Follow-Up Progress, H&P High Complexity, Neurology H&P, TCM Initial Visit, CCM Follow-Up Staff Time, CCM Initial MD Visit 99487, G-Codes; `structuredFieldKit.tsx`, `notesUi.tsx`, `notesModule.css`), `services/patientChartNotes.service.ts`, `pages/patient/CreateProgressNotePage.tsx`, changes to `pages/patient/Notes.tsx`.
- Unrelated drift that will conflict: 20 `pages/patient/*.tsx` switched `react-hot-toast` → `@/lib/toast` and **lack** the `usePermissions()` write-control gating Phase A added; `authSlice.tsx`, `services/api.ts`, `Dashboard.tsx`, `router/routes.tsx`, `facesheet/facesheetModules.ts` (branch version has no `permission` field), `main.tsx`, `hooks/useIdleTimeout.ts`.

### Tasks

**M1. Merge mechanics**
```bash
git checkout rbac-phase-a && git pull
git checkout -b notes-merge
git merge origin/in-patient-notes
```
Resolve with these rules: for `facesheetModules.ts`, `routes.tsx`, `authSlice.tsx`, `api.ts`, `Dashboard.tsx`, `main.tsx` and every `pages/patient/*.tsx` **keep the Phase A side** and re-apply only the notes-specific additions (new routes, the Notes tab changes, the toast import swap if the team wants it). Accept the branch side for `features/chart-notes/*`, `patientChartNotes.service.ts`, `CreateProgressNotePage.tsx`, the two migrations and the router.

**M2. Migrations**: rename to `034_patient_chart_notes.sql` and `035_patient_chart_notes_structured.sql` (Phase A owns `032`; `033` *(verify)* may exist from the gap passes). Run `npm run migrate` *(verify script)*.

**M3. Permissions**: add keys to `permissions.js` → `PERMISSIONS`: `chartnotes.view`, `chartnotes.write`, `chartnotes.sign`, `chartnotes.error` (mark in error / restore / delete). Role map: physician all four; nurse `view, write, sign` (nursing-authored note types only — enforce by note type list in the router); `staff` (registration) `view, write` for the free-text office/phone note types only; `him` `view`; `quality` `view`; `admin` `view` + `error` (not `write`/`sign`, consistent with "admin is view-only on clinical content"). Add `chartnotes.sign` to `ADMIN_EXCLUDED_CLINICAL_KEYS`. Regenerate `permissions.ts`.

**M4. Router conversion**: replace the three `requireRole` constants with `requirePermission('chartnotes.view' | 'chartnotes.write' | 'chartnotes.sign' | 'chartnotes.error')`; signer must come from `req.user` (never from body) — check `signPatientNote` and the `provider_signed/signed_date/signed_time` columns; set them server-side. Add the note type → allowed-role check described in M3.

**M5. Facesheet tab**: `facesheetModules.ts` Notes entry gets `permission: 'chartnotes.view'` (or `['notes.view','chartnotes.view']` if the tab shows both stores). `CreateProgressNotePage` route wrapped in `PermissionGuard` with `chartnotes.write`; "New note", "Sign", "Mark in error" buttons wrapped in `<Can>`.

**M6. Tests and docs**: `backend/tests/patientChartNotes.test.js` (create → list → update → sign → mark in error → restore; physician allowed, lab_tech 403 on read, admin 403 on sign, tenant isolation); add to `package.json` test list. Write `docs/healthcare-audit/chart-notes/01-completed-work.md` and a progress-log entry.

**Accept M**: suite ≥ 152 + new tests green; `tsc` and `vite build` clean; `sync-permissions --check` passes; logged in as physician the Notes tab creates and signs a structured note; as lab technician the Notes tab is absent and the API returns 403.

## 3. Step B: department portals

### B0. Design decisions (fixed, do not re-open)

- One shared component, **`DepartmentWorklist`**, renders every portal. Props: `title`, `tiles` (count cards), `columns`, `rows`, `statusTabs`, `rowActions`, `emptyText`, optional `onAssignToMe`. Rows link to the patient chart (`/app/facesheet/:id/...`) when the role has `patients.view`.
- One backend router, **`routes/worklists.js`**, one endpoint per portal returning `{ tiles: [{key,label,value}], rows: [...] }`. Each endpoint is gated by the same permission that gates the portal route. All queries are tenant-scoped and reuse `orderTypeScopeForRole` / `documentScopeForRole`.
- `ROLE_HOME` flips to the real routes in the same commit as each portal ships. `Dashboard.tsx` stays for admin and remains reachable for everyone via nav.
- Portals read; they do not introduce new write paths. Writes link to the existing screens (place order, sign note, acknowledge result). Phase C adds the new writes.

### B1. Foundation (2 days)

- `frontend/src/components/worklist/DepartmentWorklist.tsx` + `WorklistTiles.tsx` + `WorklistStatusTabs.tsx`; `services/worklists.service.ts`; React Query hooks with 30 s refetch.
- `backend/src/routes/worklists.js` skeleton mounted in `app.js`; helper `lib/worklists/common.js` (age-of-request, bed label join, patient display name respecting `patients.view`).
- Nav: new group **Worklists** is not added; instead the role's landing page is the `Dashboard` link's target (`DASHBOARD_LINK.to` becomes `landingRoute` from the store) so the top nav stays the four groups.
- Test scaffold `backend/tests/worklists.test.js` with a shared fixture: one tenant, one patient admitted to a bed, one of each order type, one draft note, one critical result, one appointment today.

### B2. Portals, in delivery order

| # | Portal | Route / permission | Endpoint | Tiles | Rows (source) | Row actions (existing screens) |
|---|---|---|---|---|---|---|
| 1 | **Lab worklist** | `/app/lab/worklist` · `labs.worklist` | `GET /api/worklists/lab?status=` | to collect, in progress, resulted today, critical unacknowledged | `lab_orders` where `order_status` in Ordered/Collected/In Progress, joined to patient (name, MRN, bed), `priority`, `lab_tests` names, age; status tabs map to `order_status` | Collect → existing collect call; Enter results → existing results form (`LabOrders.tsx`); Flag critical → existing |
| 2 | **Imaging worklist** | `/app/imaging/worklist` · `imaging.worklist` | `GET /api/worklists/imaging` | ordered, in progress, awaiting read, critical open | `radiology_orders` by status; safety fields (pregnancy, contrast allergy) surfaced as badges | Acknowledge / result → existing `Radiology.tsx` actions |
| 3 | **Provider worklist** | `/app/worklist/provider` · `orders.place` *(physician)* | `GET /api/worklists/provider` | my patients, unsigned notes, results to review, co-signs pending | union of: encounters where `attending_physician_id = me` (active); `clinical_notes` draft by me; `lab_results` final + `is_critical` unacknowledged for my patients; `orders` awaiting cosign where `ordering_provider = me` *(verify column)* | Open chart; Sign note → clinical workspace; Acknowledge → existing; Co-sign → orders dashboard |
| 4 | **Nursing worklist** | `/app/worklist/nursing` · `mar.administer` *(nurse, charge_nurse)* | `GET /api/worklists/nursing?unit=` | assigned patients, meds due this hour, vitals overdue (> 4 h), critical to ack | beds from today's `staffing_nurse_assignments.assigned_bed_ids` for me (fallback: all beds in my `department_id`'s ward, else all active encounters); due meds from `mar_entries` status due within ±60 min; last `health_metrics` timestamp; unacked criticals | MAR → medication management; Vitals → chart; Acknowledge → existing |
| 5 | **Charge nurse unit view** | same route, extra section when `beds.manage` | `GET /api/worklists/unit` | census, open transfer requests, beds awaiting clean, staff on shift | `beds` by ward + `transfer_requests` open + EVS queue + `staffing_nurse_assignments` today | Bed board; Transfer queue; EVS queue |
| 6 | **Pharmacy queue** | `/app/pharmacy/queue` · `meds.verify` | `GET /api/worklists/pharmacy` | orders to verify, interaction alerts open, med recs pending, discharge lists | medication `orders` with status active and no `verified_at` *(column added here: `orders.verified_at`, `verified_by`; the verify action itself is Phase C unless trivial)*, `cds_alerts` overridden last 24 h, `med_reconciliations` incomplete | Open chart meds tab; Med rec |
| 7 | **Medical records queue** | `/app/him/queue` · `documents.upload` | `GET /api/worklists/him` | unsigned notes > 48 h, documents uploaded today, consents missing, (Phase C: open requests) | `clinical_notes` draft older than 48 h; `patient_documents` today; active encounters without a consent row | Open chart Documents tab |
| 8 | **Front-desk board** | `/app/front-desk` · `patients.register` | `GET /api/worklists/front-desk` | admissions today, appointments today, eligibility pending, consents missing | `encounters` admitted today; `appointments` today; patients with coverage but no eligibility check in 30 days *(verify eligibility history table)*; missing consents | Register; Admit; Book; Run eligibility |

Each portal = one commit containing endpoint + page + `ROLE_HOME` flip + tests (allow for the owning role, 403 for an unrelated role, row shape).

### B3. Finishing (2 days)

- `RoleQuickAccess` stays as the fallback body for `admin` and any role whose portal is behind a disabled tenant module.
- Header "Home" / logo click goes to `landingRoute`.
- Update `role-based-ui-design.html` landing names if any changed; update `role-access-test-matrix.xlsx` landing column.
- `docs/healthcare-audit/rbac/05-phase-b-completed.md`, progress-log entry, `project-status` refresh.

### Accept B

1. Each of the 13 seeded users logs in and lands on the portal in the table (bed manager, billing, housekeeping, quality on their existing pages).
2. Every portal endpoint returns 403 to a role without its permission (tested).
3. No portal shows patient identity to a role without `patients.view` (housekeeping unaffected; verified by the EVS test pattern).
4. Suite green at ≥ baseline + Phase B tests; `tsc`, `vite build`, `sync-permissions --check` clean.
5. Screenshot of each portal attached to the completion report.

## 4. Sequencing and estimate

| Week | Work |
|---|---|
| 1 (days 1-2) | M1-M6 notes merge |
| 1 (days 3-5) | B1 foundation + portal 1 (lab) |
| 2 | Portals 2-5 (imaging, provider, nursing, charge nurse) |
| 3 (days 1-3) | Portals 6-8 (pharmacy, HIM, front desk) |
| 3 (days 4-5) | B3 finishing, docs, demo |

## 5. What Phase C builds on top (so Phase B leaves the hooks)

- `lab_result_attachments(result_id, document_id)` + upload drop-zone on the lab result form; `POST /lab-results/:rid/verify` (`labs.result.verify`) moving `preliminary → final`; portal 1 gains an "awaiting verify" tab (already a tile).
- `lib/notifications.js` `notify()` producer called on final/critical results, reusing `resolveCriticalNotifyTargets`; **Results inbox** `/app/worklist/results` for physician/nurse (`labs.result.view`), surfaced as a tile on portals 3 and 4.
- `record_requests` table + `/api/record-requests` + "Request records" on the chart Documents tab; portal 7 gains an "open requests" tab.
- Pharmacy verify/reject action on portal 6 (`meds.verify`), MAR shows "verified" badge.
- Unit scoping for nurses via `users.department_id` → ward (Phase D), already anticipated by portal 4's fallback chain.

## 6. Kickoff prompt for a fresh session

```
Implement the next plan in docs/healthcare-audit/rbac/04-next-implementation-plan.md.

Read that file in full, then 03-phase-a-completed.md and ../project-status-2026-12-07.md. Start with Step M (merge origin/in-patient-notes into a branch cut from rbac-phase-a) following tasks M1 to M6 exactly: keep the Phase A side of every conflicting facesheet page and re-apply only the notes additions, renumber the two migrations, add the chartnotes.* permission keys, convert the notes router to requirePermission with the signer taken from req.user, add tests and the completion report. Report the test baseline before and after.

Then Step B in the order of the portal table (B1 foundation, portals 1 to 8, B3 finishing), one commit per portal, flipping ROLE_HOME as each ships. Portals are read-only surfaces over existing data; do not add write paths beyond what the table lists. Verify every "(verify)" item before relying on it. When Step B meets the acceptance list, write 05-phase-b-completed.md and update the progress log.
```
