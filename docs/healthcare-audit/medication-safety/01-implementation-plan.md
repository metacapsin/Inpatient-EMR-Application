# Medication Safety: Implementation Plan (single order path + electronic MAR)

Date: 2026-12-17. Status: **plan, not started**. Refreshes `00-proposal.md` (2026-11-13) against the code as it stands after RBAC Phases A to D and the dead-code cleanup (`../rbac/09-phase-d-completed.md`, branch `feature/rbac-phase-d`, 13 commits ahead of `main`, not yet merged). The proposal's clinical rationale, scope and issue list stand; this file replaces its §4 to §10 with what to build now. Verify anything marked *(verify)*.

## 0. Order of work

| Step | What | Effort |
|---|---|---|
| **P** | Merge `feature/rbac-phase-d` → `main` (PR, migrations 040-044 on deploy; migration 043 moves History "Medical" rows, tell customers). Cut `feature/medication-safety` from the merged `main` | half day |
| **M** | Medication safety: one order path, scheduled MAR, discontinue propagation, CDS ledger completeness, module gate | 10 days |

Nursing documentation (`../nursing-documentation/00-proposal.md`) follows; its nursing-dashboard tile for due/late/missed doses is produced by this module (M6), so nothing there blocks on it.

## 1. What changed since the proposal (verified 2026-12-17)

| Proposal said | Now |
|---|---|
| Migration `025_medication_safety.sql` | Latest is `044_phase_d_hardening.sql`; this module is **`045_medication_safety.sql`** |
| Gates with `requireClinicalRole` | All gates are `requirePermission`; keys already exist: `meds.view`, `meds.prescribe`, `meds.sign`, `meds.dispense`, `meds.verify`, `meds.reject`, `mar.view`, `mar.administer`, `medrec.edit`, `medrec.complete`. Admin is excluded from `mar.administer`, `meds.sign`, `meds.dispense`, `meds.verify` by `ADMIN_EXCLUDED_CLINICAL_KEYS`. Route code must use `userHas(req.user, key)` (effective permissions incl. tenant overrides), never `roleHas(role, key)` |
| "RBAC in flight, finish first" | Done. Pharmacy verification exists (`orders.verification_status pending/verified/rejected`, `verified_at/by`, `POST /api/orders/:id/verify` and `/reject` in `orders.js:471-510`); the MAR tab shows the badge and disables Give on `rejected` (`MarTab.tsx:139-189`) |
| Legacy write paths to remove | Still present: `POST /api/patients/:patientId/medications` (`medication.js:56`, `meds.prescribe`), `POST /api/mar` (`medication.js:92`, `mar.administer`, client-supplied `givenBy`), `POST /api/prn-stat` (`medication.js:146`, `mar.administer`). Callers: `medicationManagement.service.ts:217,250`, `MarTab.tsx`, `PrnStatTab.tsx`; tests `api.test.js:364-368`, `ai.test.js:98`, `worklists.test.js:302`, `pharmacyVerification.test.js:113` (GET only) |
| CPOE medication insert | `orders.js:232` inserts `medications (tenant_id, patient_id, encounter_id, name, dose, route, frequency, next_scheduled_time, rxnorm_code, priority)`; CDS check at 213-227 throws `409 CDS_OVERRIDE_REQUIRED` **before** `recordCdsAlerts`, so `outcome='blocked'` is still never written (SAF-17 open); `CDS_OUTCOMES` already lists `blocked` |
| `medications` columns | `001_init` + `encounter_id` (006), `source home/inpatient`, `rxnorm_code`, `last_taken_at`, `reported_by`, `instructions` (015), `priority` (030). Still no `status`, `stop_at`, `is_prn`, `high_alert`, `controlled_schedule`, `dose_unit`, `indication`, `order_id` |
| `mar_entries` | Unchanged since `001_init.sql:298` (free-text `status` default `due`, `given_by TEXT`, no FK, no unique slot) |
| Allergy class enum (SAF-16) | Still free text in `records.js:202-220` |
| `RXNAV_MODE` | `rxnav.js:12` defaults to `stub` even outside test; proposal wants `live` in production |
| Module gate (SAF-23) | `moduleGate.js` has no `/api/mar`, `/api/prn-stat` or med-rec rules *(verify the rule table format before adding)* |
| e-Rx error persisted (SAF-18) | `medication.js:310` already writes `status='error'` via `setRxStatus` after a failed transmit *(verify it runs outside the rolled-back transaction; if so SAF-18 is closed and only needs a test)* |
| Nursing dashboard tile | Nursing worklist already computes "meds due" from `medications.next_scheduled_time` plus `mar_entries.status='due'` (`worklists.js:529-555`); it must be rewritten to read the new dose table (M6) or the nursing portal breaks the day the MAR changes |
| Reference implementation `api/services/clinical/marScheduleService.js` | The `api/` tree was **deleted** in the cleanup (K2). The frequency table and derived-status rule are restated in §3 so nothing depends on the deleted code |

## 2. Fixed design decisions

- **One medication write path.** Every medication reaches the database through `POST /api/orders` (type `medication` or `prn_stat`), with CDS and RxNorm. `POST /api/patients/:id/medications` returns `410` pointing at `/api/orders`; `POST /api/prn-stat` becomes a thin adapter that calls the same handler with `isPrn=true`; `POST /api/mar` is removed.
- **Doses are rows, statuses are derived.** `mar_entries` becomes the dose table: stored status is one of `scheduled, given, held, refused, not_given, voided`; `due`, `late`, `missed` are computed on read from `scheduled_time` (−30 / +30 / +120 min). No background job writes status.
- **The signer is the session.** `given_by_id = req.user.id`, `given_by = req.user.name`; any client-supplied signer is ignored. Witness is a second user id, required for `high_alert` or controlled drugs, and may not equal the giver.
- **One slot per order per time.** Partial unique index on `(medication_id, scheduled_time) WHERE voided_at IS NULL AND source='schedule'`; a double tap returns `409`.
- **Discontinue is one transaction** across `orders.status`, `medications.status/is_active`, and future `scheduled` MAR rows (voided with reason `order_discontinued`); `held` pauses generation and voids nothing.
- **Pharmacy verification stays advisory.** Give on `verification_status='pending'` is allowed and shown as Pending (customer default from Phase C); Give on `rejected` is refused server-side (`409 ORDER_REJECTED`), not only hidden in the UI.
- **Frequency table is a pure function**, unit-tested, anchored on `start_at` (hospital standard times are a later tenant setting): `daily/QD 24h, BID 12h, TID 8h, QID 6h, Q4H 4h, Q6H 6h, Q8H 8h, Q12H 12h, QHS once at 21:00 facility time, once 1 dose, PRN none`. Unknown frequency → order accepted, no doses generated, flagged on the MAR for the nurse to escalate.
- **Generation is lazy and idempotent**: the MAR read tops up the next 24 h for active orders (`ON CONFLICT DO NOTHING` on the slot index); no scheduler.
- **Facility time** for QHS and day boundaries uses the Postgres session zone already set from `FACILITY_TIMEZONE`.

## 3. Database (migration `045_medication_safety.sql`)

- `medications`: add `dose_unit TEXT`, `indication TEXT`, `start_at TIMESTAMPTZ NOT NULL DEFAULT now()`, `stop_at TIMESTAMPTZ`, `is_prn BOOLEAN NOT NULL DEFAULT FALSE`, `high_alert BOOLEAN NOT NULL DEFAULT FALSE`, `controlled_schedule TEXT CHECK IN ('II','III','IV','V')`, `status TEXT NOT NULL DEFAULT 'active' CHECK IN ('active','held','discontinued','completed')`, `discontinued_at`, `discontinued_by REFERENCES users`, `discontinue_reason`, `ordered_by REFERENCES users`, `order_id TEXT` (ledger `orders.id`), `min_interval_minutes INTEGER` and `max_doses_per_day INTEGER` (PRN limits). Backfill `status` from `is_active`; backfill `order_id` by joining `orders` where `ref_table='medications' AND ref_id = medications.id` *(verify ledger column names in `030_cpoe_full.sql`)*.
- `mar_entries`: add `encounter_id REFERENCES encounters`, `dose`, `route`, `given_by_id REFERENCES users`, `witness_id REFERENCES users`, `reason_code`, `is_prn`, `high_alert`, `source TEXT NOT NULL DEFAULT 'schedule' CHECK IN ('schedule','prn','legacy')`, `voided_at`, `voided_by`, `void_reason`, `amended_from REFERENCES mar_entries`, `late_reason`, `updated_at`. `UPDATE status='scheduled' WHERE status='due'`; mark pre-existing rows `source='legacy'`; backfill `encounter_id` from the encounter active at `scheduled_time` (null if none). Then add `CHECK (status IN ('scheduled','given','held','refused','not_given','voided'))`, FK `medication_id → medications ON DELETE CASCADE` (delete orphans first, counted in the migration log), the partial unique slot index, and `(encounter_id, scheduled_time)` index.
- `mar_reason_codes(code PK, kind CHECK IN ('held','refused','not_given'), label)` seeded with the proposal's eight codes plus `order_discontinued` (kind `not_given`, system use).
- `cds_alerts`: no schema change; `outcome='blocked'` rows start being written.
- `allergies.allergy_class`: add CHECK against the CDS class list *(verify the list in `lib/cds/`; migrate unknown existing values to `other` first)*.

## 4. Tasks

One commit per task; backend suite and both lints before each commit; `npm run sync:permissions -- --check` after any registry touch (none expected).

### M1. Migration + schedule library (1.5 days)

- `045_medication_safety.sql` as §3.
- `backend/src/lib/marSchedule.js`: `computeScheduleTimes({frequency, startAt, stopAt, from, to, tz})` (pure), `deriveStatus(row, now)` (`scheduled → due/late/missed`), `generateDoses(db, {medicationId, encounterId, window})` using `INSERT … ON CONFLICT DO NOTHING`, `topUpActiveOrders(db, {tenantId, encounterId})`.
- `tests/marSchedule.unit.test.js`: every frequency, window edge exclusivity, QHS at facility 21:00 across a DST change, PRN yields none, `stopAt` truncation, idempotent top-up, derived status at −31/−29/+29/+31/+119/+121 minutes.
- **Accept:** migration applies on the dev DB (existing seed MAR rows become `scheduled`/`legacy`, orphans reported); unit tests green.

### M2. Single order path (1.5 days)

- `POST /api/orders` medication/PRN-STAT: body gains `doseUnit, indication (required for medication type), startAt, stopAt, isPrn, highAlert, controlledSchedule, minIntervalMinutes, maxDosesPerDay`; `insertOrderDetail` writes the new columns, `ordered_by = req.user.id`, `order_id = ledger id`; after commit calls `generateDoses` for 24 h.
- CDS: write `cds_alerts` with `outcome='blocked'` **before** throwing `409 CDS_OVERRIDE_REQUIRED` (own statement, outside the rolled-back transaction, as the e-Rx error path does); existing `overridden`/`advisory` writes unchanged. Cover `POST /api/orders/:id/modify` and order-set placement (`orders.js:446`) with the same rule.
- `POST /api/patients/:patientId/medications` → `410 Gone` with `{ use: '/api/orders' }`; `GET` and `DELETE` unchanged (`DELETE` becomes "discontinue" semantics in M3 *(decide: keep as soft discontinue with reason `legacy_delete`)*).
- `POST /api/prn-stat` → adapter into the orders handler (`orderType='prn_stat'`, `isPrn=true`), response shape preserved for `PrnStatTab`.
- `RXNAV_MODE`: default `live` when `NODE_ENV==='production'`, `stub` otherwise; document in `.env.example`.
- Tests: update `api.test.js:364`, `ai.test.js:98`, `worklists.test.js:302` to place medication orders via `/api/orders`; new block in `tests/medicationSafety.test.js`: legacy POST 410; CDS blocked persisted; PRN adapter runs CDS (allergy on file → 409 + blocked row); indication required.
- **Accept:** every medication in the test DB has an `order_id`; `SELECT count(*) FROM cds_alerts WHERE outcome='blocked'` grows when an interaction is refused.

### M3. Discontinue / hold propagation (1 day)

- `PUT /api/orders/:id/status` (`writers`): allowed transitions `active → held | discontinued | cancelled`, `held → active | discontinued`; `reason` required (free text + fixed list `completed_course, adverse_reaction, changed_therapy, duplicate, error, other`). In one transaction: `orders.status`, `medications.status/is_active/discontinued_*`, void future `scheduled` rows (`void_reason='order_discontinued'`), and for `held` set `medications.status='held'` so `topUp` skips it. Cancelled before first dose = discontinued with reason `cancelled`.
- `DELETE /api/patients/:patientId/medications/:id` → same transaction with reason `legacy_delete` *(or 410; decide in M2)*.
- Tests: discontinue voids 2 future doses and keeps the given one; held pauses generation; reactivate resumes; wrong role 403; tenant isolation.
- **Accept:** facesheet Medications tab shows `status` and `stop_at`; orders dashboard mirrors it.

### M4. MAR routes (2 days)

New `backend/src/routes/mar.js` (mounted in the `app.js` protected array; `/api/mar` added to `moduleGate.js` under the `medication` module *(verify format)*), replacing `GET /api/mar/:patientId` and `POST /api/mar` in `medication.js`:

| Route | Permission | Behaviour |
|---|---|---|
| `GET /api/mar/encounter/:encounterId?from=&to=` | `mar.view` | tops up 24 h, returns doses grouped per medication with derived status, `verificationStatus`, `highAlert`, `isPrn`, `holdReason`; default window = current shift ± 8 h |
| `GET /api/mar/:patientId` | `mar.view` | kept for the facesheet; resolves the active encounter and delegates |
| `POST /api/mar/doses/:id/administer` | `mar.administer` | body `givenTime ≤ now`, `lateReason` required if outside ±2 h, `witnessId` required when `high_alert` or `controlled_schedule` (≠ giver, must hold `mar.administer`), `remarks`; `409` unless `scheduled`; `409 ORDER_REJECTED` if the order's `verification_status='rejected'`; signer from session |
| `POST /api/mar/doses/:id/hold`, `/refuse`, `/not-given` | `mar.administer` | `reasonCode` from `mar_reason_codes` of the matching kind, `remarks` |
| `POST /api/mar/doses/:id/void` | `mar.administer` or `meds.verify` (pharmacist) | `reason` required; row kept; optional `amend` payload creates a corrected row with `amended_from` |
| `POST /api/mar/prn` | `mar.administer` | give against an active PRN order: enforces `min_interval_minutes` since last non-voided give and `max_doses_per_day`; `source='prn'` |
| `GET /api/mar/worklist?unit=` | `mar.view` | due / late / missed across the caller's nursing scope (`lib/worklists/nursingScope.js`), for the nursing portal tile and a MAR worklist tab |

Every write goes through the audit middleware; `recordAuditEvent` adds the status transition and witness. Rows never expose another patient's data; tenant predicate on every query.

- Tests `tests/mar.test.js`: BID order → 2 doses in 24 h; give sets signer from session and ignores body `givenBy`; second give on the slot 409; hold with reason; high-alert without witness 400, with giver as witness 400; rejected order 409; PRN interval enforced; void keeps row; nurse reads, billing 403, admin give 403 (SEC-17); tenant isolation; legacy `POST /api/mar` 404.
- **Accept:** suite green; `curl` of the encounter MAR shows derived `due` for a dose 10 minutes out.

### M5. Frontend MAR (2.5 days)

- `services/medicationManagement.service.ts` + `types/medicationManagement.ts`: new dose endpoints; remove `postMar`; PRN posts unchanged path.
- `MarTab.tsx`: shift grid (06-14 / 14-22 / 22-06 in facility time) × medication rows; cell colour by derived status; Give dialog (time defaulting to now, witness picker shown when required, remarks, late-reason prompt); Hold / Refuse / Not given dialog with reason-code select; Void with reason; "Given by" input removed (shows session user); Pending / Verified / Rejected badge kept; `<Can perm="mar.administer">` on every action.
- `PrnStatTab.tsx`: posts through the adapter; PRN give button opens the PRN dialog with interval/max-dose hints.
- CPOE `NewOrderForm.tsx` (medication): dose unit, indication (required), start/stop, PRN toggle with interval and max/day, high-alert and controlled flags; CDS override dialog unchanged; `types/cpoeOrders.ts` updated.
- `OrdersTimeline.tsx` / order dashboard: Discontinue and Hold open a reason dialog.
- Facesheet `Medications.tsx`: status pill and stop date.
- `vitest`: `marSchedule` client helpers (status colour mapping, shift bucketing) if any logic moves client-side.
- **Accept:** as `nurse@` on a seed encounter with a BID order: grid shows two doses, Give on a high-alert drug demands a witness, Hold records a reason, a void leaves a struck-through row; as `admin@` the actions are absent and the API refuses.

### M6. Nursing portal tile and worklist alignment (half day)

- `worklists.js:529-555`: replace the `next_scheduled_time` + `status='due'` logic with a query over the dose table using `deriveStatus` semantics in SQL (`scheduled` within −30/+30 = due, past +30 = late, past +120 = missed); nursing worklist tiles "meds due" and new "meds late"; provider worklist unaffected.
- Pharmacy queue: "orders to verify" unchanged; add "held orders" count *(optional)*.
- Tests: extend `worklists.test.js` nursing case with one due and one late dose.
- **Accept:** nursing portal counts match the MAR worklist endpoint for the same scope.

### M7. Module gate, allergy enum, e-Rx check (half day)

- `moduleGate.js`: `/api/mar`, `/api/prn-stat`, med-rec paths under the `medication` module (SAF-23); `lib/medRec.js` tenant predicate on `medRecComplete` *(verify still missing)*.
- `records.js` allergy create/update: validate `allergyClass` against the CDS enum (SAF-16); migration already constrained the column.
- SAF-18: add a test proving a failed transmit leaves `prescriptions.status='error'` with the message; fix only if the test fails.
- **Accept:** disabled `medication` module → 403 on `/api/mar`; invalid allergy class → 400.

### M8. Seed, docs, walkthrough (1 day)

- `seedOps.js`: on the demo encounter, one BID high-alert order (insulin), one daily order, one PRN order with interval, one held order, one discontinued order, plus a given dose and a refused dose from the previous shift, so the MAR demo shows every colour.
- `scripts/role-walk.mjs`: capture MAR tab as nurse and pharmacist.
- `docs/healthcare-audit/medication-safety/02-completed-work.md`, progress-log entry, `module-inventory.md` rows #31, #32, #37 rescored, `project-status-2026-12-07.md` §2/§3/§5, both client summaries ("Medication safety / MAR: delivered"), `role-based-ui-design.html` nurse and pharmacist cards (MAR actions).
- **Accept:** definition of done below.

## 5. Schedule

| Days | Work |
|---|---|
| 0.5 | P: merge Phase D PR, cut branch |
| 1-2 | M1 migration + schedule library |
| 3-4 | M2 single order path + CDS blocked |
| 5 | M3 discontinue / hold |
| 6-7 | M4 MAR routes |
| 8-10 | M5 frontend MAR + CPOE fields |
| 10.5 | M6 worklist alignment |
| 11 | M7 gate / enum / e-Rx + M8 seed, docs, walkthrough |

Two developers: M4 and M5 overlap once M1 lands (agree the dose row shape in M1).

## 6. Definition of done

1. No medication can be written without CDS and RxNorm: legacy POST returns 410, PRN goes through the order handler, `blocked` outcomes are in `cds_alerts`.
2. A scheduled MAR exists for every active non-PRN order, generated from frequency, with derived due/late/missed and one slot per time; duplicate administration is impossible (tested with concurrent requests).
3. Every administration records the session user and, for high-alert/controlled drugs, a distinct witness; hold/refuse/not-given carry a coded reason; void keeps the row.
4. Discontinue and hold propagate in one transaction to the ledger, the medication and future doses.
5. Admin cannot administer or void (SEC-17 preserved); billing/HIM/registration/housekeeping cannot read the MAR; tenant isolation on every new route.
6. Nursing portal "meds due/late" reads the dose table and matches the MAR worklist.
7. Backend suite ≥ current baseline (216/217 on Phase D, one known local flake) + new tests; both lints at 0 errors; `tsc`, `vitest`, `vite build` clean; migration 045 applied on the dev DB.
8. Completion report, inventory rescoring, progress log, project status, client summaries, design page updated.

## 7. Customer decisions (defaults in brackets)

1. Standard administration times (e.g. BID = 09:00/21:00) or order-time anchoring? [order-time anchoring now; standard times as a tenant setting later]
2. Block administration while pharmacy verification is pending? [no; show Pending]
3. Witness required for which drugs? [high-alert flag or controlled schedule II-V]
4. Late-dose tolerance before a reason is required? [±2 hours; due/late/missed at −30/+30/+120 min]
5. Keep `DELETE .../medications/:id` as a soft discontinue, or retire it? [retire; 410 like the POST]

## 8. Kickoff prompt for a fresh session

```
Implement docs/healthcare-audit/medication-safety/01-implementation-plan.md.

Read that file in full, then docs/healthcare-audit/medication-safety/00-proposal.md (clinical rationale and scope; the plan's sections 1 to 4 replace its sections 4 to 10 where they differ) and docs/healthcare-audit/rbac/09-phase-d-completed.md. Start with Step P: open the PR feature/rbac-phase-d → main, merge it, run migrations 040-044 on the dev database, then cut feature/medication-safety from main. Then do tasks M1 to M8 in order, one commit per task, using the defaults in section 7 unless told otherwise. Follow the fixed decisions in section 2: one medication write path through POST /api/orders, doses are rows with derived due/late/missed, signer and witness from the session, one slot per order per time, discontinue in one transaction, pharmacy verification advisory except rejected orders cannot be given. Use userHas(req.user, key) for any in-handler permission check. Verify each "(verify)" item before relying on it. Run the backend suite and npm run lint on both sides before every commit and report the baseline before you start. When the definition of done in section 6 is met, write docs/healthcare-audit/medication-safety/02-completed-work.md, rescore module-inventory.md rows 31, 32 and 37, add a progress-log entry, refresh project-status-2026-12-07.md and both client summaries, and open a PR from feature/medication-safety to main.
```
