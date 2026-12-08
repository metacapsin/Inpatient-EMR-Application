# RBAC Phase B: Completed Work (department portals)

Date: 2026-12-08. Step B of `04-next-implementation-plan.md` (B1 foundation, portals 1 to 8, B3 finishing), done on branch `notes-merge` directly after Step M (`../chart-notes/01-completed-work.md`). One commit per portal, `ROLE_HOME` flipped in the same commit as each portal shipped: B1 `0becda8`, lab `96c7b5f`, imaging `be16b40`, provider `b4b412a`, nursing `97738cb`, unit view `7bf79d7`, pharmacy `b533bb4`, HIM `41b3933`, front desk `25c8c55`, B3 (this report, workbook, design page, screenshots) follows.

## Summary for stakeholders

Every department now signs in to its own work. Where Phase A gave each of the thirteen roles the right menu and the right screens, Phase B gives eight of them a landing page that answers "what needs doing now": a lab technician lands on the specimens to collect, a radiology technologist on the studies ordered, a physician on their own inpatients, unsigned notes, critical results and co-signatures, a nurse on the beds assigned to them this shift with medications due, vitals overdue and criticals to acknowledge, a charge nurse additionally on the unit's census, transfers, dirty beds and staffing, a pharmacist on orders awaiting verification and overridden interaction alerts, a medical-records clerk on signatures outstanding past 48 hours and consent gaps, and a registration clerk on today's admissions, appointments, coverage still to verify and consents still to capture. The administrator keeps the hospital dashboard; the bed manager, billing officer, housekeeper and quality analyst keep the pages they already had. Every portal is read-only: each count and row is a live view over data the hospital already records, and every button opens the existing screen where the action is performed, so nothing can be done from a portal that could not be done before. The server enforces the same permission on each portal's data as on its page, housekeeping is kept away from patient identity as before, and the "Home" link and logo now take each person to their own portal.

## What was built

### B1 foundation

| Item | Where |
|---|---|
| One shared component renders every portal: count tiles, status tabs, rows with existing-screen actions, empty and error states; chart links only for roles with `patients.view`; actions filtered by permission key | `frontend/src/components/worklist/DepartmentWorklist.tsx`, `WorklistTiles.tsx`, `WorklistStatusTabs.tsx` |
| One API client + React Query hook with 30 s refetch | `frontend/src/services/worklists.service.ts`, `types/worklists.ts` |
| One backend router, one endpoint per portal returning `{ tiles, rows }`, each gated by the portal's permission; `GET /api/worklists` lists the portals the caller may open | `backend/src/routes/worklists.js` (mounted in `app.js`; path is not module-gated) |
| Shared helpers: age of request, bed label join, patient identity respecting `patients.view` (status-only rows otherwise, as on the bed board / EVS queue), active-encounter location joins, priority sort | `backend/src/lib/worklists/common.js` |
| Nav: the first item is the role's landing route ("Home"; "Dashboard" when that *is* the landing page); roles landing elsewhere keep a Dashboard item when they hold `adt.view`; logo and sidebar logos go to the landing route. The four nav groups are unchanged, no Worklists group | `MainNavMenu.tsx`, `HeaderTopBar.tsx`, `Sidebar.tsx`, `FacesheetSidebar.tsx` |
| Test scaffold with a shared fixture: a tenant, one user per role, a patient admitted to a bed with an attending, lab / imaging / medication / verbal orders, a draft note, a critical result, an appointment today | `backend/tests/worklists.test.js` (11 tests, added to the suite list) |

### Portals

| # | Portal | Route · permission | Endpoint | Tiles | Rows | Actions (existing screens) |
|---|---|---|---|---|---|---|
| 1 | Lab worklist | `/app/lab/worklist` · `labs.worklist` | `GET /api/worklists/lab?status=` | to collect, in progress, resulted today, critical unacknowledged | open `lab_orders` (STAT first): patient, bed, tests, accession, waiting, open criticals; tabs = `order_status` | chart Lab Orders tab: Collect, Enter results |
| 2 | Imaging worklist | `/app/imaging/worklist` · `imaging.worklist` | `GET /api/worklists/imaging?status=` | ordered, in progress, awaiting read, critical open | open `radiology_orders` with modality / region / indication, scheduled time, and the order-entry safety fields (pregnancy status, contrast allergy) as badges | chart Radiology tab: Acknowledge, Open, Communicate critical |
| 3 | Provider worklist | `/app/worklist/provider` · `orders.cosign` (see deviations) | `GET /api/worklists/provider?tab=` | my patients, unsigned notes, results to review, co-signs pending | tab-dependent: my encounters (attending = me) with open-item badges; my draft `clinical_notes`; unacknowledged critical `lab_results` on my patients or my orders; verbal CPOE orders and nurse notes on my patients awaiting co-sign | clinical workspace (sign / co-sign note), chart Lab Orders (acknowledge), orders dashboard (co-sign), chart |
| 4 | Nursing worklist | `/app/worklist/nursing` · `mar.administer` | `GET /api/worklists/nursing?unit=` | assigned patients, meds due this hour, vitals overdue, critical to acknowledge | scope chain from the plan: beds on my `staffing_nurse_assignments` today (current shift first) → `?unit=` → all active encounters, with the applied scope reported; per patient: diagnosis, isolation, attending, last vitals (> 4 h = overdue), meds due (±60 min from `medications.next_scheduled_time` plus undocumented `due` MAR rows), criticals, orders to acknowledge | Medication Management (MAR), chart Vitals, chart Lab Orders (acknowledge), staffing |
| 5 | Charge nurse unit view | section on `/app/worklist/nursing` when `beds.manage` | `GET /api/worklists/unit?wardId=` | census, open transfer requests, beds awaiting clean, staff on shift | one row per bed on the ward (ward from `?wardId` → my assignment today → first ward; selector when several): status, patient, assigned nurse, attending, isolation, transfer and critical flags | bed board, transfer queue, EVS queue |
| 6 | Pharmacy queue | `/app/pharmacy/queue` · `meds.verify` | `GET /api/worklists/pharmacy?tab=` | orders to verify, interaction alerts overridden (24 h), med recs pending, discharge med lists | active medication / PRN-STAT CPOE orders with no `orders.verified_at` (**migration 036** adds `verified_at`, `verified_by`; the verify write is Phase C); `cds_alerts` overridden with reason and who; encounters with a draft reconciliation or no admission reconciliation; `discharge_medications` on open encounters with review state | Medication Management (pharmacy / reconciliation / discharge tabs), chart Medications |
| 7 | Medical records queue | `/app/him/queue` · `documents.upload` | `GET /api/worklists/him?tab=` | unsigned > 48 h, documents uploaded today, consents missing, open record requests (Phase C placeholder, 0) | unsigned `clinical_notes` drafts **and** facesheet chart notes still In Draft, showing who owes the signature (no note content crosses the endpoint); `patient_documents` filed today; open encounters missing a required consent (`REQUIRED_DISCHARGE_CONSENTS`, now exported from `routes/consent.js`) | chart Documents / Consents / Notes tabs |
| 8 | Front-desk board | `/app/front-desk` · `patients.register` | `GET /api/worklists/front-desk?tab=` | admissions today, appointments today, eligibility pending, consents missing | encounters admitted today with consent completeness; today's `appointments` with provider, reason, status and lateness; patients with active `patient_insurance` on an open encounter or today's appointment and no `eligibility_checks` row in 30 days (member id only for `billing.insurance` holders); consent gaps | chart ADT / Demographics (run eligibility) / Consents (capture), appointment list, Register, Book |

`ROLE_HOME` now: admin `/app/dashboard`; physician `/app/worklist/provider`; nurse and charge nurse `/app/worklist/nursing`; pharmacist `/app/pharmacy/queue`; lab tech `/app/lab/worklist`; radiology tech `/app/imaging/worklist`; HIM `/app/him/queue`; registration `/app/front-desk`; bed manager, billing, housekeeping, quality unchanged. `frontend/src/auth/permissions.ts` regenerated after each flip.

### B3 finishing

- `RoleQuickAccess` remains the dashboard body for roles without `adt.view` (now only reachable by typing `/app/dashboard`; every such role has a portal). Portal paths are not tenant-module gated, so there is no disabled-module fallback to handle.
- Header "Home" / logo → landing route (done in B1).
- `role-based-ui-design.html` landing labels aligned with what shipped (pharmacy queue, medical records queue, nursing worklist + unit overview); `role-access-test-matrix.xlsx` "Role credentials" sheet: landing route and landing page columns updated for the eight roles, Phase B note replaced.
- `tests/rbac.test.js` A3 assertion updated (lab tech lands on `/app/lab/worklist`).
- Screenshots of every role's landing page: `screenshots/<role>.png` (13 files, captured headlessly through the real login page; see verification).

## Verification (acceptance list from the plan)

1. **Each of the 13 seeded users lands on the portal in the table.** Verified two ways: the acceptance test in `worklists.test.js` (every role's `/auth/profile` `landingRoute`), and a headless Chrome walk through the real login page for all 13 seed users (`screenshots/`): every post-login URL matched, every landing page rendered its `h1`, and no request from any landing page returned 403.

| Role | Lands on | `h1` | Nav (first items) |
|---|---|---|---|
| admin | `/app/dashboard` | In-Patient Dashboard | Dashboard, Patients, Clinical, Operations, Billing, Settings |
| physician | `/app/worklist/provider` | Provider worklist | Home, Dashboard, Appointments, Patients, Clinical, Billing |
| nurse | `/app/worklist/nursing` | Nursing worklist | Home, Dashboard, Appointments, Patients, Clinical, Operations |
| charge_nurse | `/app/worklist/nursing` (+ Unit overview · ICU) | Nursing worklist | Home, Dashboard, … |
| pharmacist | `/app/pharmacy/queue` | Pharmacy queue | Home, Patients, Clinical |
| lab_tech | `/app/lab/worklist` | Lab worklist | Home, Patients, Clinical (Orders dashboard) |
| radiology_tech | `/app/imaging/worklist` | Imaging worklist | Home, Patients, Clinical (Orders dashboard) |
| him | `/app/him/queue` | Medical records queue | Home, Patients, Clinical (workspace) |
| staff | `/app/front-desk` | Front-desk board | Home, Dashboard, Appointments, Patients |
| bed_manager | `/app/bed-board` | Live bed board | Home, Dashboard, Patients, Operations |
| billing | `/app/billing/denials` | Denial Management | Home, Patients, Billing |
| evs | `/app/operations/evs-queue` | EVS / bed turnaround | Home, Bed Board, EVS Queue |
| quality | `/app/quality/infection-dashboard` | Infection quality dashboard | Home, Patients, Clinical |

2. **Every portal endpoint returns 403 to a role without its permission.** Each portal test calls its endpoint with seven to nine other roles and asserts 403; the acceptance test additionally calls all eight endpoints as housekeeping (all 403) and checks `GET /api/worklists` lists nothing for it.
3. **No portal shows patient identity to a role without `patients.view`.** Every row is built through `patientDisplay()`, which nulls name / MRN / patient id for such roles (the EVS pattern); no role without `patients.view` holds a portal permission today, and the acceptance test confirms the bed manager (with `patients.view`) sees names on the unit view while housekeeping cannot reach any portal.
4. **Suite and builds.** Backend: baseline before Step B **156/156** (after Step M) → **166/166** after (10 worklist tests added; the one run that showed 165/166 was the Phase A assertion on the lab tech's old landing route, updated in B3). Frontend `tsc` clean after every portal, `vitest` 30/30, `vite build` clean, `node scripts/sync-permissions.mjs --check` passes.
5. **Screenshots** attached under `screenshots/`.

Live checks against the dev servers (backend 4000, frontend 5173) with the seed data: lab worklist shows the seeded STAT CBC/BMP/Lactate order for Margaret Holloway with Collect; imaging worklist lists three ordered studies; nursing worklist for the seed nurses falls back to "all active inpatients" (no staffing assignment seeded for today) and flags both patients' vitals overdue; the charge nurse's unit overview resolves to ICU with two beds awaiting clean; pharmacy queue lists two unverified medication orders and two pending admission reconciliations; the physician's provider worklist is empty because no seed encounter names `physician@` as attending (correct by the plan's definition of "mine").

## Decisions and deviations

- **Provider worklist gate is `orders.cosign`, not `orders.place`.** The plan's table says `orders.place` "(physician)", but nurses hold `orders.place` for verbal orders (Phase A deviation), so the physician-only co-sign key is what matches the plan's intent. Documented in the router's portal registry.
- **"My patients" = attending.** `encounters.attending_physician_id` only (as the plan says). Results to review additionally include criticals on orders the physician placed. Co-signs pending use "my patients" because `orders.ordered_by` is the nurse who entered the verbal order; no column names the physician expected to co-sign.
- **Pharmacy verify write deferred.** Migration 036 adds the columns the plan asked for; the plan allowed the verify action "unless trivial", and the brief said not to add write paths beyond the table, so the action stays in Phase C. Until then "orders to verify" only shrinks when an order is completed or discontinued.
- **Nursing unit fallback** skips the plan's "all beds in my department's ward" step: `departments` has no ward link yet (Phase D unit scoping), so the chain is assigned beds → `?unit=` → all, with the applied scope shown on the page.
- **Front-desk appointments** fixture is inserted directly in the test (the booking API needs provider calendar hours and slot availability that are irrelevant to the portal).
- **HIM unsigned list** includes both note stores (clinical workspace drafts and facesheet chart notes) and deliberately omits note content.

## Review fixes (2026-12-08, after the initial report)

An independent review of this change set (see `../progress-log.md` entry 25) led to three follow-up commits. Changes that affect what this report describes:

- **Portals:** every payload now carries `truncated` (row limit 500) and the page says so; "today" and the shift are computed in the facility timezone (`FACILITY_TIMEZONE`, default host zone, applied to every Postgres session); CDS alerts order by the engine's real severities; patient-level (registration-time) consents satisfy the HIM / front-desk requirement; med-rec tile counts distinct encounters; errored eligibility checks keep a patient pending; appointment lateness is computed in SQL; imaging pregnancy badges match the stored values; migration 038 adds the indexes the tenant + status scans needed.
- **Shared component:** rows kept as placeholder data are not shown under another tab's columns; first-load vs background-refresh are distinct (`loading` / `refreshing`); status tabs are real WAI-ARIA tabs with keyboard support; tiles are buttons only when they select a tab; tables are labelled; phones get a card layout with every column and action; header actions are no longer hidden on small screens.
- **Chart notes (Step M):** see `../chart-notes/01-completed-work.md` §Review fixes.
- **Tooling:** ESLint flat configs for frontend and backend, `npm run lint` / `lint:changed`, both gated in CI; backend fully clean, frontend legacy debt measured (198 errors / 347 warnings) and left for a dedicated pass.
- **Tests:** tenant isolation across every portal and tab, unauthenticated 401, patient-level consents, lab in-progress and imaging in-progress / awaiting-read / final transitions. Backend suite 171/171; role walk re-run green.

## Hooks left for Phase C (plan §5)

- Lab: "awaiting verify" becomes a real tab once `POST /lab-results/:rid/verify` exists (tile slot: `critical_open` today, `awaiting_verify` then).
- Results inbox for physician / nurse: the provider and nursing endpoints already compute "results to review" / "critical to acknowledge"; the inbox page can reuse `DepartmentWorklist` and the `results` tab query.
- HIM: `requests` tile is wired at 0 awaiting `record_requests`.
- Pharmacy: `POST /api/orders/:id/verify` sets `orders.verified_at/verified_by`; the queue and MAR badge read them already.
- Notification producer: every portal's "critical" count is the query `resolveCriticalNotifyTargets` will be fed from.

## Open items

- Seed data has no staffing assignment for today, no attending set to `physician@`, and no overridden CDS alerts, so several seed-user portals show fallbacks or zeros; the test fixture covers the populated cases. Worth enriching `seedOps.js` before a demo.
- The pre-existing chart-header reads a lab tech cannot make (allergies, I&O, HAI, portal account → 403 toast) noted in the chart-notes report are unchanged.
- Role walk tooling lives in the session scratchpad (puppeteer-core against `/usr/bin/google-chrome`), not in the repo; the screenshots are the durable artefact.

## Files

Backend new: `src/routes/worklists.js`, `src/lib/worklists/common.js`, `src/db/migrations/036_pharmacy_verification.sql`, `tests/worklists.test.js`. Changed: `src/app.js`, `src/lib/permissions.js` (`ROLE_HOME`), `src/lib/criticalNotify.js` (`currentShift` exported), `src/routes/consent.js` (`REQUIRED_DISCHARGE_CONSENTS` exported), `package.json`, `tests/rbac.test.js`.

Frontend new: `src/components/worklist/DepartmentWorklist.tsx`, `WorklistTiles.tsx`, `WorklistStatusTabs.tsx`, `src/services/worklists.service.ts`, `src/types/worklists.ts`, `src/pages/lab/LabWorklistPage.tsx`, `src/pages/imaging/ImagingWorklistPage.tsx`, `src/pages/worklist/ProviderWorklistPage.tsx`, `NursingWorklistPage.tsx`, `UnitOverviewSection.tsx`, `src/pages/pharmacy/PharmacyQueuePage.tsx`, `src/pages/him/HimQueuePage.tsx`, `src/pages/front-desk/FrontDeskBoardPage.tsx`. Changed: `src/router/routes.tsx`, `src/auth/permissions.ts` (generated), `src/components/Layouts/MainNavMenu.tsx`, `HeaderTopBar.tsx`, `Sidebar.tsx`, `FacesheetSidebar.tsx`.

Docs: this file, `screenshots/`, `role-access-test-matrix.xlsx`, `role-based-ui-design.html`, `../progress-log.md`, `../project-status-2026-12-07.md`.
