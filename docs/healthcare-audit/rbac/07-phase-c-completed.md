# RBAC Phase C: Completed Work (request → fulfil → review)

Date: 2026-12-11. Implements `06-phase-c-plan.md` C0 through C6 on branch `feature/chart-notes-rbac-phase-b`, directly after Phase B (`05-phase-b-completed.md`, 2026-12-08). One commit per task: C0 `25c1fbf`, C1 `269f626`, C2 `009ef7f`, C3 `87f8929`, C4 `4f5aff3`, C5 `2a9d697`, C6 `4852f0b`. Followed by a hardening pass (`adffe6b`, same date) — see §Hardening pass below.

## Hardening pass (2026-12-11, after C6)

A full gap-finding review of the Phase C diff (7 independent angles: line-by-line scan, removed-behavior audit, cross-file trace, reuse, simplification, efficiency, altitude) surfaced real bugs, all fixed in commit `adffe6b` before this report's date:

- **Critical alerts could silently reach nobody.** `notify()`'s `is_active` guard (added during the notifications consolidation, C5) combined with a pre-existing gap in `lib/criticalNotify.js` — `resolveCriticalNotifyTargets()`/`resolveChargeNurse()` never checked whether a staffing-resolved nurse or charge nurse was still active. A deactivated-but-still-assigned user would be the sole resolved target, `notify()` would silently drop the insert, and the caller's broadcast fallback never fired because the target list wasn't empty. Fixed by joining `users`/`is_active` into both resolution queries, so an inactive-only resolution now correctly returns null and the existing broadcast fallback takes over. This is the most severe finding — a SAF-06 life-safety path that could go quiet with no error logged. New regression test in `criticalResults.test.js`.
- **A lab correction could leave an order stuck forever.** `PUT /lab-orders/:id/results/:rid` set `status='corrected'` without calling `recomputeOrderStatus()` — the same fix C1 added for `/results` and `/verify`, just not wired into this third write path. Now it is.
- **A pharmacist could clear a lab result from the results inbox.** `REVIEW_ROLES` included `'pharmacist'`, contradicting the documented "pharmacist is read-only here" design in `worklists.js`. Removed; added a 403 test.
- **The Results Inbox's "Mark reviewed" always failed on imaging rows.** Found independently by two review angles. Imaging has no `/review` endpoint in this phase; the button is now hidden for `type: 'imaging'` rows, and the chart link for those rows now points at Radiology instead of Lab Orders.
- **The order dashboard never showed pharmacy verification status.** `toDashboardRow()` was the one order-row-shaper C4 missed; it now exposes `verificationStatus`/`rejectionReason` like every other order endpoint.
- **A tenant-isolation gap (hardening, not exploitable today):** the verify endpoint's parent-order lookup had no `tenant_id` filter, unlike every other lookup in the file.
- **Two UI races from a missing `await`:** the radiology finalize and report-upload busy flags cleared before their requests actually completed, letting a double-click send two requests.
- **Cleanup:** the three attachment-download routes (lab, imaging, and the original generic one) had copy-pasted header/stream/404 logic, now a shared `sendPatientDocument()` in `lib/documentUpload.js`; `notify()`'s targeted path batched its per-recipient INSERTs into one `INSERT...SELECT unnest()`.

Not fixed (judged lower-value for the time available): hand-duplicated reason/type label enums between backend and frontend (pharmacy reject reasons, record-request types) have no CI drift check the way permission keys do via `sync-permissions.mjs` — a future pass could extend that generator pattern to cover them.

Backend 202/202 after the hardening pass (was 201/201), both lints clean, frontend `tsc`/`vitest`/`vite build` clean.

## Summary for stakeholders

The five hand-offs between departments the customer design promised are now real. A lab technician's result lands as preliminary until a physician verifies it; a radiology technologist's uploaded report is finalised by a radiologist before it counts; a nurse can ask Medical Records for an outside hospital's chart and get a notification back when it's filed; a pharmacist can verify or reject a medication order with a reason the prescriber is told about; and every one of those hand-offs, plus the critical-value alerts that already existed, now goes through a single notification path instead of five separate ones. Nothing here changes who could already see a chart — Phase A and B's permission map is unchanged except for the new actions this phase adds (verify, upload, finalize, request, reject), each gated the same way every other write in the system is. An administrator still cannot perform any of these clinical acts, per SEC-17.

## What was built

### C0 — keys and migration

Confirmed before writing any code: `labs.result.upload`, `labs.result.verify`, `imaging.result.upload`, `imaging.result.finalize` and `documents.request` already existed in the registry and were already granted to the right roles from Phase A/B. The only real gap was `meds.reject` (pharmacist), now added, and three keys (`imaging.result.finalize`, `meds.verify`, `meds.reject`) joined `ADMIN_EXCLUDED_CLINICAL_KEYS` (now 14) alongside `labs.result.verify`, which was already there.

Migration `039_phase_c_workflows.sql`: `lab_results.verified_by/verified_at/reviewed_by/reviewed_at`; `lab_result_attachments`; `radiology_orders.report_document_id/finalized_by/finalized_at`; `record_requests`; `orders.verification_status/rejection_reason` (backfilled from migration 036's `verified_at` so pre-existing verified orders stay consistent).

### C1 — Laboratory

- **Status rule (plan §2):** a caller holding `labs.result.enter` but not `labs.result.verify` (a lab technician) can never post a result as `final` — `POST /lab-orders/:id/results` now forces `preliminary` regardless of what the request body asks for. A caller holding `labs.result.verify` (physician) may still post directly to `final`.
- **A real gap found and closed:** since a technician can only ever produce `preliminary` results, a lab order with no physician involvement could never reach `Resulted` — nothing recomputed its status on verify. `recomputeOrderStatus()` is now shared by result entry and by `POST /lab-results/:rid/verify`, so verifying the last preliminary result on an order is what actually finishes it.
- `POST /lab-results/:rid/verify`: preliminary → final, `verified_by/at` from `req.user`, notifies the ordering clinician + attending (not the full critical fan-out).
- `POST /lab-results/:rid/review`: clears a non-critical final from the inbox; criticals are excluded (409) — they're cleared by `/acknowledge`'s read-back confirmation instead.
- `POST`/`GET /lab-orders/:id/attachments` (a `patient_documents` row + a join row, reusing the upload validation extracted from `records.js` into `lib/documentUpload.js`) and a dedicated `GET .../attachments/:id/download` gated by `labs.result.view` rather than `documents.view` — a lab technician doesn't hold the general document permission, so the generic document endpoint the plan originally pointed at wouldn't have worked for them. Documented as a deviation; the same pattern repeats in C2.
- Reader filter: `GET /lab-results/by-patient/:patientId` (the chart Labs tab) now excludes `preliminary` results for a caller without `labs.result.enter`/`verify` — a nurse doesn't see a technician's unverified work; a physician (who can verify) does.
- `GET /api/worklists/results?tab=critical|final|reviewed` — the results inbox, scoped like the nursing/provider worklists (physician: mine; nurse/charge nurse: the nursing scope chain; pharmacist and others: all, read-only).
- Lab worklist's `critical_open` tile/tab is replaced by `awaiting_verify` per the plan's Phase B hook (criticals are now visible through the results inbox instead).
- Frontend: Verify + Attach-report actions and a status pill on the chart Lab Orders tab; a status pill + report chips on the read-only Labs tab; a new Results Inbox page (`/app/worklist/results`) linked from the Clinical nav group.

### C2 — Imaging

- `PUT /api/Radiology/order/:orderId/report` (`imaging.result.upload`, radiology tech): attaches a report file, moves an open order to `Preliminary`.
- `PUT .../finalize` (`imaging.result.finalize`, physician): requires a report already attached (409 otherwise), sets `finalized_by/at`, status `Final`, notifies the ordering clinician. Left the pre-existing `PUT .../result` route (typed impression/findings) untouched — finalize is for when the attached file *is* the result, not a replacement for direct text entry.
- `GET .../report/download`, same `imaging.result.view`-not-`documents.view` pattern as C1's lab attachment.
- Results inbox `final` tab unions imaging finals (with a report attached) alongside lab finals, same scope rules. Imaging has no separate "reviewed" step in this phase and its criticals stay on the existing chart-side "Communicate critical" flow, not this inbox's critical tab.
- Frontend: an "Attach report" file action on every order in the Imaging Orders tab (not just resulted ones); a report chip + Finalize button on Results & Reports once a file is attached; the imaging worklist's "awaiting read" tab (already real since Phase B) gains Attach/Finalize row actions.

### C3 — Medical records requests

- New `routes/recordRequests.js`: `POST /api/record-requests` (`documents.request`), `GET` (the whole queue for `documents.upload` holders; your own requests otherwise), `POST .../assign`, `.../fulfil` (uploads via the same shared document helper, links `fulfilled_document_id`, `notify()`s the requester), `.../reject` (fixed reason codes).
- HIM worklist's `requests` tile/tab — hard-coded `0` since Phase B — is now real.
- Frontend: HIM queue gets a Requests tab with Assign/Fulfil/Reject actions (small modals, since there's no pre-existing screen for this flow to link to). `Documents.tsx` gains the general-purpose **document upload UI** that `module-inventory.md` #10 flagged as missing (an "Upload document" button for `documents.upload` holders) plus a "Request records" button and a strip of the patient's own open requests and their status.

### C4 — Pharmacy verification

- `POST /api/orders/:id/verify` / `.../reject` (`meds.verify`/`meds.reject`, pharmacist-only): medication/PRN-STAT orders only, writes `orders.verification_status`/`verified_by/at`/`rejection_reason`. Reject takes a fixed reason code (dose, interaction, allergy, duplicate, formulary, clarification, other) + free text and notifies the ordering clinician; the order stays active — discontinuing a rejected order is the prescriber's call.
- Pharmacy queue's "to verify" now reads `verification_status` (not just `verified_at`, which predates the reject path and would also match a rejected order) and gains a `rejected` tab.
- The MAR's medication list (`GET /api/patients/:patientId/medications`) now joins the orders ledger for the same badge. Frontend: Pending/Verified/Rejected badge on both the medications list and the MAR; the Give control is disabled with the reason shown when rejected; pending stays giveable (blocking on pending is a Medication Safety decision, out of scope here, per plan §6).

### C5 — Notifications consolidation and bell

- The four pre-existing inline `INSERT INTO notifications` sites (labs.js's critical-value notifier, clinicalOps.js's imaging-critical notifier, adt.js's bed-flow broadcast, the critical-result escalation job) now go through `lib/notifications.js`'s `notify()` exclusively. `notify()` gained `broadcastAll` + `excludeUserId` for ADT's "every other active user" case and `roles` for the other three's role-filtered broadcast fallback — each site's existing role list is preserved exactly (labs: physician/nurse; imaging and escalation: + charge_nurse).
- Three of those four messages embedded the patient's name and/or MRN directly (`for <name> (<mrn>)`); migrating them was the point to stop — they're now generic, with the patient id staying in `metadata`/`link`. `notify()` also gained a `patientName`/`mrn` backstop that strips an identifier out of `message` if a caller passes one anyway (a defense, not the primary mechanism).
- `GET /notifications?unread=1` for the bell. Header.tsx: notification rows show relative time, a type badge covering the new producer types (lab, radiology, pharmacy, records) alongside the existing ones, and clicking a row now navigates to `metadata.link` when the producer set one, in addition to marking it read.

### C6 — Finishing

- `seedOps.js` gained one row per new flow on the demo tenant's first patient: a preliminary Troponin result awaiting verify, a CT Head study with a report attached awaiting a radiologist's read, an open "outside records" request, and a rejected Ketorolac order (allergy) — so every portal and the results inbox show something on first login. Verified by exercising the exact insert block against a throwaway tenant (not the shared dev database) before merging; the pre-existing `seedOpsDemo` function itself has hardcoded, tenant-unscoped demo usernames (`nurse.lee`, `nurse.float`) that only tolerate running once against the real dev tenant, which is why this had to be checked in isolation rather than end-to-end against `npm run db:seed`.
- This report, a `progress-log.md` entry, and refreshed `project-status-2026-12-07.md` §3/§5 and the executive summary's scorecard.
- `role-based-ui-design.html` and `role-access-test-matrix.xlsx` were not updated in this pass — see Open items.

## Verification

**Backend suite:** 171/171 before this phase → **201/201** after (30 new tests: `labWorkflow.test.js` ×9, `imagingWorkflow.test.js` ×6, `recordRequests.test.js` ×5, `pharmacyVerification.test.js` ×4, `notifications.unit.test.js` ×6; plus updates to `worklists.test.js`, `api.test.js`, `criticalResults.test.js`, `vitalsLabsImaging.test.js` whose fixtures assumed a lab tech's result could reach `final`/`Resulted` directly — they now verify before asserting that, which is itself a demonstration of the new rule). Both lints clean throughout (backend 0 errors at every commit; frontend 0 errors, 343→344 warnings — one new pre-existing-style `any` matching its file's surrounding code, not a new category). Frontend `tsc` clean, `vitest` 30/30, `vite build` clean after every commit. `node scripts/sync-permissions.mjs --check` clean.

**Acceptance list (plan §5):**

1. **All five flows work end-to-end**, each verified by its own test file's integration test (not just unit assertions): lab tech enters → physician verifies → bell notification with a link; radiology tech uploads → physician finalizes → bell notification; nurse requests records → HIM fulfils → bell notification + document on the chart; pharmacist verifies/rejects → bell notification on reject; MAR badge reflects it.
2. **No new list outside `worklists.js` + `DepartmentWorklist`; no notification outside `notify()`** — the results inbox and the HIM/pharmacy new tabs are `worklists.js` endpoints + the existing shared component; grepped for `INSERT INTO notifications` outside `lib/notifications.js` after C5 — zero hits.
3. **Every new write endpoint has allow/deny/admin-excluded-where-clinical/tenant-isolation tests** — see the four new backend test files; each includes an explicit tenant-isolation case and, where the action is a clinical attestation (verify, finalize, verify/reject), an explicit admin-403 case.
4. **Preliminary results are invisible to reviewers until verified; criticals still notify immediately** — `labWorkflow.test.js`'s hidden-until-final test and the unchanged `notifyCritical`/critical-flagging path (criticality is independent of `status`).
5. **Housekeeping and billing never receive clinical notifications and cannot reach any new endpoint** — every new test file includes a 403 case for a non-clinical role (billing in `labWorkflow`/`imagingWorkflow`/`recordRequests`); no new endpoint grants a key housekeeping or billing hold.
6. **Completion report, progress log, project status and executive summary updated** — this file, `../progress-log.md`, `../project-status-2026-12-07.md` §3/§5, `../executive-summary.md`'s scorecard.

## Decisions and deviations

- **Attachment downloads are gated by the domain's `*.result.view` key, not `documents.view`.** The plan said "download via the existing document endpoint" for both lab and imaging attachments, but `lab_tech` and `radiology_tech` don't hold `documents.view` — the generic endpoint would 403 them on their own upload. Each domain got its own small download route instead, scoped the same way the rest of that domain already is.
- **Verify recomputes the lab order's status.** Not asked for explicitly, but without it a technician-only order could never leave `In Progress` — see C1 above. `recomputeOrderStatus()` is shared, not duplicated.
- **`meds.reject` joins `ADMIN_EXCLUDED_CLINICAL_KEYS` alongside `meds.verify`.** The plan only named `labs.result.verify`, `imaging.result.finalize`, `meds.verify` for that list; rejecting an order on clinical grounds is the same kind of attestation as verifying one, so it was added too.
- **Imaging's `finalize` requires a report attached (409 otherwise)**, not mentioned explicitly in the plan but implied by the flow ("the radiologist's finalise" follows "the tech's report upload").
- **No mock-data parity for the two new radiology actions.** `USE_RADIOLOGY_MOCK` is a pre-existing local-dev convenience that predates this feature and isn't exercised by the test suite; `uploadRadiologyReport`/`finalizeRadiologyOrder`/`downloadRadiologyReport` always call the real API regardless of that flag.
- **The HIM queue's Fulfil/Reject actions open small modals rather than linking to another screen** — every other worklist row action in this codebase opens an existing screen; there was no existing screen for this, so Phase C adds the one small piece of UI the flow actually needs instead of inventing a detour through one.

## Open items

- **`role-based-ui-design.html` and `role-access-test-matrix.xlsx` were not updated.** The plan's C6 asked for the lab flow's steps 4–7 to be marked existing in the design doc and new action rows in the test matrix; both are customer-facing design artefacts rather than application code and were deprioritized against the working software and its tests in the time available. Recommend a short follow-up pass before the next customer walkthrough.
- **No headless role-walk screenshots for Phase C's new screens** (results inbox, HIM requests tab, pharmacy rejected tab, Documents.tsx's new buttons). The Phase B role-walk tooling lived in a prior session's scratchpad and did not survive into this one; recommend re-capturing manually or rebuilding the script before a demo.
- **Seed data's rejected order and preliminary result are both on the same first patient** as everything else `seedOpsDemo` already seeds there — fine for a single-patient demo walkthrough, but if the demo script visits a specific "pharmacy" or "lab" patient expecting isolation, it'll need adjusting.
- Everything Phase B already flagged as open (nurse unit scoping, per-tenant permission overrides, audit event on 403, object storage/antivirus for uploads) remains open; Phase C didn't touch it.

## Files

Backend new: `src/lib/notifications.js`, `src/lib/documentUpload.js`, `src/routes/recordRequests.js`, `src/db/migrations/039_phase_c_workflows.sql`, `tests/labWorkflow.test.js`, `tests/imagingWorkflow.test.js`, `tests/recordRequests.test.js`, `tests/pharmacyVerification.test.js`, `tests/notifications.unit.test.js`. Changed: `src/lib/permissions.js`, `src/routes/labs.js`, `src/routes/clinicalOps.js`, `src/routes/records.js`, `src/routes/worklists.js`, `src/routes/orders.js`, `src/routes/medication.js`, `src/routes/adt.js`, `src/routes/dashboard.js`, `src/jobs/criticalResultEscalation.js`, `src/app.js`, `src/db/seedOps.js`, `package.json`. Tests updated: `tests/permissions.unit.test.js`, `tests/worklists.test.js`, `tests/api.test.js`, `tests/criticalResults.test.js`, `tests/vitalsLabsImaging.test.js`.

Frontend new: `src/lib/fileToBase64.ts`, `src/pages/worklist/ResultsInboxPage.tsx`, `src/services/recordRequests.service.ts`. Changed: `src/auth/permissions.ts` (generated), `src/lib/fa-icons.ts`, `src/types/worklists.ts`, `src/types/cpoeOrders.ts`, `src/types/medicationManagement.ts`, `src/services/worklists.service.ts`, `src/services/labs.service.ts`, `src/services/cpoeOrders.service.ts`, `src/services/api.ts`, `src/router/routes.tsx`, `src/components/Layouts/mainNavConfig.ts`, `src/components/Layouts/Header.tsx`, `src/components/labs/LabOrderResultsPanel.tsx`, `src/pages/lab/LabWorklistPage.tsx`, `src/pages/patient/LabOrders.tsx`, `src/pages/patient/Labs.tsx`, `src/pages/patient/Documents.tsx`, `src/pages/pharmacy/PharmacyQueuePage.tsx`, `src/pages/him/HimQueuePage.tsx`, `src/pages/imaging/ImagingWorklistPage.tsx`, `src/pages/inpatient/medication-management/MarTab.tsx`, `src/features/radiology/api/radiologyOrderApi.ts`, `src/features/radiology/api/radiologyOrderWithFallback.ts`, `src/features/radiology/hooks/useRadiologyData.ts`, `src/features/radiology/types/radiologyOrder.types.ts`, `src/features/radiology/components/RadiologyModule.tsx`, `ImagingOrdersTab.tsx`, `ImagingOrdersTable.tsx`, `ResultsReportsTab.tsx`.

Docs: this file, `../progress-log.md`, `../project-status-2026-12-07.md`, `../executive-summary.md`.
