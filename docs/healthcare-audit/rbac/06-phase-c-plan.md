# RBAC Phase C Plan: Request → Fulfil → Review

Date: 2026-12-11. Status: **plan, not started**. Follows `05-phase-b-completed.md` (portals shipped 2026-12-08, review fixes and lint clean-up to 2026-12-10, branch `feature/chart-notes-rbac-phase-b`, 25 commits ahead of `main`). Written so a fresh session can start without re-reading the codebase; verify anything marked *(verify)*.

## 0. Why this phase and what it delivers

Phases A and B made every department see only its own screens and land on its own worklist. Those worklists are read-only. Phase C adds the hand-offs between departments that the customer design promised (`role-based-ui-design.html` §4): a ward places a request, the fulfilling department completes it and uploads the result, the requester is notified and reviews it. Five flows, one pattern, and the hooks Phase B left are already in place.

| Flow | Requester | Fulfiller | Reviewer | What is new |
|---|---|---|---|---|
| C1 Lab | physician / nurse (CPOE, exists) | lab tech: result entry exists; **attach report file**, **verify / release** new | physician / nurse: **results inbox** new, acknowledge exists | attachments table, verify endpoint, preliminary-by-default for technician entries, inbox page, notification on final |
| C2 Imaging | physician (exists) | radiology tech: result exists; **report upload** new; **radiologist finalise** new | physician: inbox (shared with C1) | report attachment, finalise endpoint, notification on final |
| C3 Medical records | nurse / physician: **"Request records"** new | HIM: **request queue** new, upload exists | requester: notified, document appears in chart | `record_requests` table, routes, chart button, HIM tab |
| C4 Pharmacy | physician (prescribe, exists) | pharmacist: **verify / reject** new | nurse: MAR shows verified badge (badge exists, reads `orders.verified_at`) | verify and reject endpoints, reason codes |
| C5 Notifications | — | — | everyone | one `notify()` helper replacing five inline inserts; producers for final results, fulfilled requests, rejected orders; in-app bell already exists |

Out of scope (Phase D or later): per-tenant permission overrides, nurse unit scoping via department → ward, audit event on 403, escalation to attending (the 30-minute escalation job already exists for criticals), object storage and antivirus for uploads.

## 1. Ground truth on `feature/chart-notes-rbac-phase-b`

| Need | Where |
|---|---|
| Latest migration | `038_worklist_indexes.sql`; Phase C starts at `039` |
| Permission registry | `backend/src/lib/permissions.js` (`PERMISSIONS`, `ROLE_PERMISSIONS`, `ADMIN_EXCLUDED_CLINICAL_KEYS`, `ROLE_HOME`, `orderTypeScopeForRole`, `documentScopeForRole`). Keys that exist but are not yet enforced by a write path: `labs.result.upload`, `labs.result.verify`, `imaging.result.upload`, `documents.request`, `meds.verify` *(verify each is in `PERMISSIONS`)*. Regenerate `frontend/src/auth/permissions.ts` with `npm run sync:permissions` after any change; CI checks drift |
| Lab routes | `backend/src/routes/labs.js`: gates `collectors` (`labs.collect`), `resulters` (`labs.result.enter`), `readers` (`labs.result.view`), `acknowledgers` (`labs.critical.acknowledge`); endpoints `POST /lab-orders/:id/collect` (165), `POST /lab-orders/:id/results` (203), `GET /lab-orders/:id/results` (241), `GET /lab-results/by-patient/:patientId` (248), `GET /lab-results/critical` (254), `PUT /lab-orders/:id/results/:rid` (276), `POST /lab-results/:rid/acknowledge` (312). Critical notification inserts inline at 135-141 |
| Lab results schema | `017_lab_results.sql`: `status` CHECK (`preliminary`,`final`,`corrected`) default `final`; `is_critical`, `resulted_by`, `acknowledged_by/at`. No `verified_by/at`, no attachment link |
| Imaging routes | `backend/src/routes/clinicalOps.js`: `POST /api/Radiology/order` (77), `PUT .../acknowledge` (123), `PUT .../result` (137), `PUT .../cancel` (175), `PUT .../critical` (187). Critical notification inserts inline at 219-225. Table `radiology_orders` (003_scheduling_records_ops.sql:234) *(verify result/report columns and status values)* |
| Documents | `backend/src/routes/records.js`: `POST /Patient/uploadDocument` (86, base64 body ≤ 2 MB, mime allowlist, magic-bytes check, `docUploaders` = `documents.upload`), `GET /Patient/getAllDocument/:patientId`, `getDocumentById/:id`, `downloadDocument/:id`, `DELETE deleteDocumentById/:id`; `docScopeSql()` applies `documentScopeForRole`. Table `patient_documents` (003:67) with `content BYTEA`, `document_type`, `deleted_at` |
| Orders verify columns | `036_pharmacy_verification.sql`: `orders.verified_at`, `verified_by` (read by the pharmacy queue and MAR badge; no write path) |
| Notifications | table `002_notifications.sql` (`user_id`, `type`, `action`, `message`, `metadata`, `is_read`); `GET /notifications`, `PUT /notifications/:id/read` in `routes/dashboard.js`; bell in `components/Layouts/Header.tsx`, client in `services/api.ts:783`. Inline `INSERT INTO notifications` in `labs.js:135,141`, `clinicalOps.js:219,225`, `adt.js:21`, `jobs/criticalResultEscalation.js:28,35` |
| Target resolution | `lib/criticalNotify.js`: `resolveCriticalNotifyTargets({tenantId, patientId, orderingUserId, attendingUserId})`, `resolveChargeNurse`, `currentShift`, `facilityHour` |
| Worklists | `backend/src/routes/worklists.js` portal registry (lines 33-42: key, label, route, permission) + one handler per portal; `lib/worklists/common.js` (`patientDisplay`, age, bed join); `GET /api/worklists/{lab,imaging,provider,nursing,unit,pharmacy,him,front-desk}`. HIM `requests` tile hard-coded 0; lab tile slot `critical_open` to become `awaiting_verify` |
| Shared component | `frontend/src/components/worklist/DepartmentWorklist.tsx` (props: `eyebrow, title, tiles, columns, rows, statusTabs, activeStatus, onStatusChange, rowActions(row) → {key,label,to|onClick,permission,tone}, rowHref, loading, refreshing, truncated, error, onRefresh, headerActions`); `services/worklists.service.ts`, `types/worklists.ts` |
| Portal pages | `pages/lab/LabWorklistPage.tsx`, `pages/imaging/ImagingWorklistPage.tsx`, `pages/worklist/ProviderWorklistPage.tsx`, `NursingWorklistPage.tsx`, `pages/pharmacy/PharmacyQueuePage.tsx`, `pages/him/HimQueuePage.tsx` |
| Chart tabs | `frontend/src/facesheet/facesheetModules.ts` (`permission` per tab); pages `pages/patient/LabOrders.tsx`, `Labs.tsx`, `Radiology.tsx`, `Documents.tsx` |
| Tests | 19 files listed in `backend/package.json` test script (add new ones there); suite **171/171**; shared fixture in `tests/worklists.test.js` (one user per role, admitted patient with attending, lab/imaging/med/verbal orders, draft note, critical result, appointment) |
| Facility time | `FACILITY_TIMEZONE` sets the Postgres session zone (`db/pool.js`); use `CURRENT_DATE` for "today" |
| Lint | `npm run lint` on both sides is CI-gated at 0 errors; run before each commit |

## 2. Design decisions (fixed)

- **Attachments are documents.** A lab or imaging report file is a `patient_documents` row (reuse the upload endpoint's validation and the BYTEA store) linked by a small join table. No second file store.
- **Technician-entered lab results are `preliminary` until verified.** `POST /lab-orders/:id/results` sets `status='preliminary'` when the caller holds `labs.result.enter` but not `labs.result.verify`; a caller with `verify` (pathologist = physician, or a senior tech *(customer decision 2 in `02-role-based-ui-plan.md` §8; default: physician + admin-excluded)*) may post directly as `final`. Critical flagging and the critical notification remain immediate regardless of status (patient safety first).
- **Reviewers see only `final`/`corrected` in the inbox and the chart Labs tab**; the chart Lab Orders tab (technician view) shows preliminaries. Critical worklist keeps its current behaviour.
- **`notify()` is the only way to write a notification.** `lib/notifications.js` exports `notify({tenantId, userIds, type, action, message, metadata, createdBy})` (dedupes user ids, skips inactive users, never includes patient name or MRN in `message`, link in `metadata`). The five inline inserts are migrated to it in C5 without changing their behaviour.
- **Requests are their own table, not orders.** `record_requests` is small and HIM-specific; do not overload `orders`.
- **Every new list is a worklist endpoint + `DepartmentWorklist` page.** No new list pattern.
- **Writes carry the actor from `req.user`** (verified_by, fulfilled_by, uploaded_by); never from the body.

## 3. Tasks

One commit per task; run the backend suite and `npm run lint` before each commit. Acceptance lines are what the session proves before moving on.

### C0. Keys and migration (half day)

- `permissions.js`: confirm or add `labs.result.upload`, `labs.result.verify`, `imaging.result.upload`, `imaging.result.finalize`, `documents.request`, `meds.verify`, `meds.reject` *(verify naming against existing keys; prefer existing)*. Role map: `lab_tech` + `upload`; `physician` + `labs.result.verify`, `imaging.result.finalize`; `radiology_tech` + `imaging.result.upload`; `nurse`, `charge_nurse`, `physician` + `documents.request`; `pharmacist` + `meds.verify`, `meds.reject`. Add `labs.result.verify`, `imaging.result.finalize`, `meds.verify` to `ADMIN_EXCLUDED_CLINICAL_KEYS` if not already.
- Migration `039_phase_c_workflows.sql`:
  - `lab_results`: `verified_by TEXT REFERENCES users(id)`, `verified_at TIMESTAMPTZ`, `reviewed_by TEXT`, `reviewed_at TIMESTAMPTZ` (non-critical "mark reviewed").
  - `lab_result_attachments(id, tenant_id, lab_order_id, lab_result_id NULL, document_id REFERENCES patient_documents(id), uploaded_by, created_at)` with index on `(tenant_id, lab_order_id)`.
  - `radiology_orders`: `report_document_id TEXT REFERENCES patient_documents(id)`, `finalized_by`, `finalized_at` *(verify existing columns first; the result endpoint may already store narrative text)*.
  - `record_requests(id, tenant_id, patient_id, encounter_id NULL, requested_by, request_type CHECK IN ('outside_records','prior_imaging','scanned_consent','referral_letter','other'), notes, status CHECK IN ('open','in_progress','fulfilled','rejected') DEFAULT 'open', assigned_to NULL, fulfilled_document_id NULL, rejection_reason NULL, created_at, updated_at, fulfilled_at)` with index `(tenant_id, status, created_at)`.
  - `orders`: `verification_status TEXT CHECK IN ('pending','verified','rejected') DEFAULT 'pending'`, `rejection_reason TEXT` (keep `verified_at/by` from 036).
- Regenerate `permissions.ts`; add `tests/permissions.unit.test.js` assertions for the admin exclusions.
- **Accept:** migration applies on the dev DB; `sync-permissions --check` passes; suite green.

### C1. Laboratory (3 days)

- `lib/notifications.js` `notify()` (needed from here on; full migration of old inserts is C5).
- `POST /lab-orders/:id/results`: status rule from §2; response includes `status`.
- `POST /lab-orders/:id/attachments` (`labs.result.upload`): body = same shape as `uploadDocument` plus optional `labResultId`; creates the `patient_documents` row with `document_type='lab_report'` through the shared upload helper (extract `records.js` upload validation into `lib/documentUpload.js` so both routes use it), then the join row. `GET /lab-orders/:id/attachments` (`labs.result.view`), download via the existing document endpoint.
- `POST /lab-results/:rid/verify` (`labs.result.verify`): `preliminary → final`, sets `verified_by/at` from `req.user`; 409 if already final. On success: `notify()` the ordering user and attending (`resolveCriticalNotifyTargets` without the critical fan-out) with `type='lab', action='result_final'`, metadata `{labOrderId, labResultId, patientId, link}`.
- `POST /lab-results/:rid/review` (`labs.result.view` + clinical role: physician, nurse, charge_nurse, pharmacist): sets `reviewed_by/at` for non-critical finals (criticals keep `acknowledge`).
- Reader filters: `GET /lab-results/by-patient/:patientId` and the chart Labs tab exclude `preliminary` for callers without `labs.result.enter`/`verify`; `GET /lab-orders/:id/results` keeps everything (technician view).
- Worklists: lab portal gains tab + tile `awaiting_verify` (results in `preliminary`), replacing the `critical_open` slot per the Phase B hook; row action "Verify" (`labs.result.verify`) and "Attach report" (`labs.result.upload`). Provider and nursing portals' "results to review" = finals on my patients with `reviewed_at IS NULL AND acknowledged_at IS NULL`.
- **Results inbox** `GET /api/worklists/results?tab=critical|final|reviewed` (permission `labs.result.view`, scoped: physician = my patients + my orders; nurse/charge nurse = assigned beds → unit → all, same chain as nursing; pharmacist = all, read-only) and page `/app/worklist/results` (`pages/worklist/ResultsInboxPage.tsx`) using `DepartmentWorklist`; actions Acknowledge (critical, existing endpoint), Mark reviewed (new), Open chart, Download report. Add to the worklists registry and to `ROLE_HOME`? No: landing stays the provider/nursing worklist; the inbox is linked from their "results to review" tile and from the Clinical nav group (`permission: 'labs.result.view'`).
- Frontend: `LabOrders.tsx` result form gets a drop-zone (reuse the document upload component from C3 if built first; otherwise a minimal one) and a Verify button; `Labs.tsx` shows report chips with download; status pill shows Preliminary / Final / Corrected.
- Tests `tests/labWorkflow.test.js`: tech enters → preliminary; nurse cannot verify (403); physician verifies → final + notification row for orderer; admin cannot verify (403); attachment upload by tech, download by physician, 403 for billing; inbox scoping (nurse sees only unit patients when assigned); tenant isolation on every new endpoint.
- **Accept:** seed flow end-to-end in the browser as `lab@` then `physician@`: enter result with PDF → verify → bell shows one notification → inbox lists it → mark reviewed clears it. Suite green.

### C2. Imaging (2 days)

- `PUT /api/Radiology/order/:orderId/report` (`imaging.result.upload`): upload via the shared helper with `document_type='imaging_report'`, sets `report_document_id`, status → `awaiting_read` *(verify status vocabulary in `clinicalOps.js`)*.
- `PUT /api/Radiology/order/:orderId/finalize` (`imaging.result.finalize`, physician): sets `finalized_by/at`, status → `final`; `notify()` ordering physician with `type='radiology', action='result_final'`.
- Imaging worklist: "awaiting read" tab now real (report uploaded, not finalized); actions Upload report (tech), Finalize (physician); chart `Radiology.tsx` shows report chip and Finalize button.
- Results inbox: `final` tab unions imaging finals on my patients; row shows modality and report download.
- Tests `tests/imagingWorkflow.test.js`: tech uploads (ok), nurse uploads (403), physician finalizes (ok, notification), tech finalizes (403), tenant isolation.
- **Accept:** `radiology@` uploads a report, `physician@` finalizes it from the imaging worklist, bell and inbox show it.

### C3. Medical records requests (2 days)

- `routes/recordRequests.js` mounted in `app.js`: `POST /api/record-requests` (`documents.request`; body `patientId, encounterId?, requestType, notes`); `GET /api/record-requests?status=&patientId=` (`documents.upload` for the queue, or `documents.request` for "my requests" — scope by `requested_by = me` when the caller lacks `documents.upload`); `POST /api/record-requests/:id/assign` (HIM, self); `POST /api/record-requests/:id/fulfil` (`documents.upload`; body = upload payload + `documentType`; creates the document via the shared helper, links `fulfilled_document_id`, status `fulfilled`, `notify()` requester `type='records', action='request_fulfilled'`); `POST /api/record-requests/:id/reject` (reason, notify requester).
- HIM worklist: `requests` tile and tab become real (open + in_progress, oldest first, requester, type, notes, age); actions Assign to me, Fulfil (opens an upload modal), Reject.
- Chart `Documents.tsx`: "Request records" button (`<Can perm="documents.request">`) with a small form; a "Requests" strip listing the patient's open requests with status; the fulfilled document appears in the normal list (document scope rules unchanged). This also delivers the general-purpose **document upload UI** that `module-inventory.md` #10 lists as missing: an "Upload document" button for `documents.upload` holders using the same upload component.
- Front-desk / nursing portals: no change.
- Tests `tests/recordRequests.test.js`: nurse creates; lab tech cannot (403); HIM lists, assigns, fulfils with a file → request fulfilled, document visible to physician, notification row for the nurse; billing cannot see the request queue (403); reject path; tenant isolation.
- **Accept:** `nurse@` requests outside records on a seed patient, `him@` fulfils it from the queue with a PDF, `nurse@` sees the bell and the document on the chart.

### C4. Pharmacy verification (1.5 days)

- `POST /api/orders/:id/verify` (`meds.verify`): medication / PRN-STAT orders only (`orderTypeScopeForRole` already limits pharmacists); sets `verified_at/by`, `verification_status='verified'`; 409 if not pending. `POST /api/orders/:id/reject` (`meds.reject`): `verification_status='rejected'`, `rejection_reason` required from a fixed list (`dose`, `interaction`, `allergy`, `duplicate`, `formulary`, `clarification`, `other`) + free text; `notify()` ordering user `type='pharmacy', action='order_rejected'`; order stays active but MAR shows "rejected, do not give" until a new order replaces it *(verify how MAR reads `orders`; the Phase B badge reads `verified_at` — extend to `verification_status`)*.
- Pharmacy queue: actions Verify, Reject (modal with reason); tab `rejected` added; "orders to verify" counts `verification_status='pending'`.
- MAR (`MarTab.tsx` *(verify path)*): badge Verified / Pending / Rejected; the Give control is disabled on `rejected` and shows the reason. Pending remains giveable (current behaviour; blocking on pending is a customer decision for Medication Safety).
- Tests `tests/pharmacyVerification.test.js`: pharmacist verifies (ok), nurse verifies (403), admin verifies (403), reject requires reason, rejection notifies prescriber, MAR payload carries the status, tenant isolation.
- **Accept:** `pharmacist@` verifies one seed order and rejects another; `nurse@` sees both states on the MAR; `physician@` gets the rejection in the bell.

### C5. Notifications consolidation and bell (1 day)

- Migrate the inline inserts in `labs.js`, `clinicalOps.js`, `adt.js`, `jobs/criticalResultEscalation.js` to `notify()`; behaviour-preserving (same type/action/metadata). Add a unit test that `notify()` strips patient name/MRN from `message` and dedupes recipients.
- `GET /notifications`: add `?unread=1` and a `link` in each row's metadata; bell dropdown in `Header.tsx` shows the newest 10 with type icon, relative time, and navigates to `metadata.link` on click (marks read). Unread count in the tab title *(optional)*.
- Notification preference: none in this phase; every producer is on.
- **Accept:** all five producers covered by tests; suite green; bell shows lab final, imaging final, record fulfilled, order rejected, and the existing critical/escalation types.

### C6. Finishing (1 day)

- Seed enrichment (`seedOps.js`): one preliminary lab result awaiting verify, one imaging study with a report awaiting read, one open record request, one rejected medication order, so every portal and the inbox show rows for a demo.
- `role-based-ui-design.html`: mark the lab flow steps 4-7 as existing; `role-access-test-matrix.xlsx`: new action rows.
- `docs/healthcare-audit/rbac/07-phase-c-completed.md`, progress-log entry, refresh `project-status-2026-12-07.md` §3 and §5, client summary bullets.
- Re-run the headless role walk if the scratchpad script survives; otherwise capture the four new screens manually into `screenshots/`.

## 4. Schedule

| Days | Work |
|---|---|
| 1 | C0 keys + migration, `notify()` skeleton |
| 2-4 | C1 laboratory (attachments, verify, inbox) |
| 5-6 | C2 imaging |
| 7-8 | C3 medical records requests + document upload UI |
| 9-10 | C4 pharmacy verification |
| 11 | C5 notifications consolidation and bell |
| 12 | C6 seed, docs, screenshots, demo |

Two developers: C1+C2 in parallel with C3+C4 after C0 lands; C5 and C6 last.

## 5. Definition of done

1. All five flows work in the browser with the seed users, each hand-off producing a notification the requester can click through.
2. No new list outside `worklists.js` + `DepartmentWorklist`; no notification written outside `notify()`.
3. Every new write endpoint has allow, deny (wrong role), admin-excluded where clinical, and tenant-isolation tests; suite ≥ 171 + new tests, both lints at 0 errors, `sync-permissions --check` clean.
4. Preliminary results are invisible to reviewers until verified; criticals still notify immediately.
5. Housekeeping and billing never receive clinical notifications and cannot reach any new endpoint (tested).
6. Completion report, progress log, project status, and client summary updated.

## 6. Customer decisions to confirm before C1 (defaults in brackets)

1. Who verifies lab results: physician only, or also a senior technician? [physician; add a `lab_supervisor` role later if needed]
2. Should the MAR block administration while pharmacy verification is pending? [no; shows Pending. Blocking belongs to the Medication Safety module]
3. Record request types list. [outside records, prior imaging, scanned consent, referral letter, other]
4. Do rejected medication orders need the prescriber to acknowledge? [no; notification only]

## 7. Kickoff prompt for a fresh session

```
Implement RBAC Phase C from docs/healthcare-audit/rbac/06-phase-c-plan.md.

Read that file in full, then docs/healthcare-audit/rbac/05-phase-b-completed.md and docs/healthcare-audit/chart-notes/01-completed-work.md. Work on branch feature/chart-notes-rbac-phase-b (or a branch cut from it) and do tasks C0 to C6 in order, one commit per task, using the defaults in section 6 unless told otherwise. Follow the fixed design decisions in section 2: attachments are patient_documents rows, technician lab results are preliminary until verified, every new list is a worklists.js endpoint plus DepartmentWorklist page, every notification goes through lib/notifications.js notify(), every actor comes from req.user. Verify each "(verify)" item before relying on it. Run the backend suite and npm run lint on both sides before every commit and report the baseline before you start. When the definition of done in section 5 is met, write docs/healthcare-audit/rbac/07-phase-c-completed.md, add a progress-log entry, and refresh project-status-2026-12-07.md and the client summary.
```
