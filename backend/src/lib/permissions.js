/**
 * Permission registry — the single source of truth for role-based access on both sides of the app
 * (docs/healthcare-audit/rbac/02-role-based-ui-plan.md §3, §5, §10.2 A2).
 *
 * - `PERMISSIONS`: every permission key, `module.resource.action`.
 * - `ROLE_PERMISSIONS`: role → Set of keys. Derived from the approved access matrix (§5 of the plan
 *   and the customer-facing `role-based-ui-design.html`, which takes precedence).
 * - `ROLE_HOME`: the route each role lands on after login. Routes whose portal page does not exist
 *   yet (Phase B) point at `/app/dashboard`, which is permission-aware.
 *
 * SEC-17 is encoded here, not in the middleware: `admin` is a system-administration role, not a
 * clinical licence, so it never receives the ten clinical-attestation keys listed in
 * `ADMIN_EXCLUDED_CLINICAL_KEYS`. `requirePermission` has no admin bypass; admin's reach comes
 * entirely from this map.
 *
 * The frontend copy (`frontend/src/auth/permissions.ts`) is GENERATED from this file by
 * `scripts/sync-permissions.mjs`. Edit here, then run `npm run sync:permissions` at the repo root.
 */

export const ROLES = Object.freeze([
    'admin',
    'physician',
    'nurse',
    'charge_nurse',
    'pharmacist',
    'lab_tech',
    'radiology_tech',
    'him',
    'staff',
    'bed_manager',
    'billing',
    'evs',
    'quality',
]);

/** Display labels. `staff` is the stored value for the registration / front-desk role. */
export const ROLE_LABELS = Object.freeze({
    admin: 'Administrator',
    physician: 'Physician',
    nurse: 'Nurse',
    charge_nurse: 'Charge nurse',
    pharmacist: 'Pharmacist',
    lab_tech: 'Lab technician',
    radiology_tech: 'Radiology technologist',
    him: 'Medical records clerk',
    staff: 'Registration clerk',
    bed_manager: 'Bed manager',
    billing: 'Billing officer',
    evs: 'Housekeeping (EVS)',
    quality: 'Quality analyst',
});

/** Hospital department each role belongs to (matches the `departments.type` CHECK in migration 032). */
export const ROLE_DEPARTMENTS = Object.freeze({
    admin: 'administration',
    physician: 'medical_staff',
    nurse: 'nursing',
    charge_nurse: 'nursing',
    pharmacist: 'pharmacy',
    lab_tech: 'laboratory',
    radiology_tech: 'radiology',
    him: 'medical_records',
    staff: 'patient_access',
    bed_manager: 'bed_management',
    billing: 'revenue_cycle',
    evs: 'environmental_services',
    quality: 'quality',
});

export const PERMISSIONS = Object.freeze([
    // Patients
    'patients.view', 'patients.register', 'patients.edit', 'patients.merge', 'patients.delete',
    'patients.contacts.view', 'patients.contacts.manage', 'patients.portal.manage',
    // ADT / beds / EVS
    'adt.view', 'adt.admit', 'adt.transfer', 'adt.transfer.request', 'adt.discharge',
    'adt.notifications.view', 'adt.notifications.manage', 'adt.notifications.retry',
    'beds.view', 'beds.manage', 'beds.reserve',
    'evs.queue.view', 'evs.queue.request', 'evs.queue.work',
    // Appointments
    'appointments.view', 'appointments.manage',
    // Clinical documentation
    'notes.view', 'notes.unsigned.view', 'notes.physician.write', 'notes.physician.sign', 'notes.nursing.write', 'notes.nursing.sign',
    // Facesheet chart notes (patient_chart_notes: free-text + structured CPT forms; routes/patientChartNotes.js).
    // `chartnotes.error` covers mark-in-error / restore / soft-delete. Which note TYPES a role may author
    // is enforced per role in the router (nurses: nursing types; registration: clerical types).
    'chartnotes.view', 'chartnotes.write', 'chartnotes.sign', 'chartnotes.error',
    'vitals.view', 'vitals.record', 'flowsheet.view', 'flowsheet.write', 'careplan.view', 'careplan.write',
    'codeevent.manage',
    // Orders
    'orders.view', 'orders.place', 'orders.radiology.place', 'orders.cosign', 'orders.acknowledge', 'orders.cancel',
    // Laboratory
    'labs.worklist', 'labs.collect', 'labs.result.enter', 'labs.result.upload', 'labs.result.verify',
    'labs.result.view', 'labs.critical.acknowledge',
    // Imaging
    'imaging.worklist', 'imaging.perform', 'imaging.result.upload', 'imaging.result.finalize',
    'imaging.result.view', 'imaging.critical.acknowledge',
    // Medications
    'meds.view', 'meds.prescribe', 'meds.sign', 'meds.verify', 'meds.reject', 'meds.dispense',
    'mar.view', 'mar.administer', 'medrec.edit', 'medrec.complete',
    // Records
    'documents.view', 'documents.upload', 'documents.request', 'documents.release', 'documents.delete',
    'problems.view', 'problems.write', 'allergies.view', 'allergies.write', 'history.view', 'history.write',
    'consents.view', 'consents.capture',
    // Discharge
    'discharge.view', 'discharge.checklist', 'discharge.summary.sign', 'discharge.finalize',
    // Revenue cycle
    'billing.view', 'billing.denials', 'billing.cdi', 'billing.charges', 'billing.insurance',
    'billing.eligibility', 'billing.invoices',
    // Quality
    'quality.infection.view', 'quality.infection.write', 'quality.measures.view', 'reports.view',
    // Staffing
    'staffing.view', 'staffing.manage',
    // Settings
    'settings.facility', 'settings.users', 'settings.roles', 'settings.integrations', 'settings.audit',
    'settings.security',
    // AI
    'ai.assistant',
]);

/**
 * SEC-17: clinical attestations an administrator account must never be able to perform. Guarded by
 * tests/permissions.unit.test.js.
 */
export const ADMIN_EXCLUDED_CLINICAL_KEYS = Object.freeze([
    'notes.physician.sign',
    'notes.nursing.sign',
    'chartnotes.sign',
    'labs.critical.acknowledge',
    'labs.result.verify',
    'meds.sign',
    'meds.dispense',
    'mar.administer',
    'medrec.complete',
    'discharge.summary.sign',
    'imaging.critical.acknowledge',
    // Phase C: pathology/radiology sign-off and pharmacy verification are clinical attestations too.
    'imaging.result.finalize',
    'meds.verify',
    'meds.reject',
]);

const VIEW_KEYS = PERMISSIONS.filter((k) => k.endsWith('.view') || k === 'labs.worklist' || k === 'imaging.worklist');
const SETTINGS_KEYS = PERMISSIONS.filter((k) => k.startsWith('settings.'));

/** Everything a staff nurse can do. `charge_nurse` extends this. */
const NURSE = [
    'patients.view', 'patients.contacts.view', 'patients.contacts.manage', 'patients.portal.manage',
    'adt.view', 'adt.discharge', 'adt.transfer.request', 'adt.notifications.retry',
    'beds.view',
    'evs.queue.view', 'evs.queue.request',
    'appointments.view',
    'notes.view', 'notes.unsigned.view', 'notes.nursing.write', 'notes.nursing.sign',
    'chartnotes.view', 'chartnotes.write', 'chartnotes.sign',
    'vitals.view', 'vitals.record', 'flowsheet.view', 'flowsheet.write', 'careplan.view', 'careplan.write',
    'codeevent.manage',
    // Nurses enter verbal/telephone orders (read-back + physician co-sign enforced in orders.js) and
    // acknowledge orders; they do not co-sign.
    'orders.view', 'orders.place', 'orders.acknowledge', 'orders.cancel',
    'labs.result.view', 'labs.collect', 'labs.critical.acknowledge',
    'imaging.result.view', 'imaging.critical.acknowledge',
    'meds.view', 'mar.view', 'mar.administer', 'medrec.edit', 'medrec.complete',
    'documents.view', 'documents.request',
    'problems.view', 'problems.write', 'allergies.view', 'allergies.write', 'history.view', 'history.write',
    'consents.view', 'consents.capture',
    'discharge.view', 'discharge.checklist',
    'quality.infection.view', 'quality.infection.write',
    'staffing.view',
    'ai.assistant',
];

const ROLE_PERMISSION_LISTS = {
    // Administrator: every view, every settings key, user management, and the non-clinical writes
    // (registration, ADT, beds, EVS, appointments, documents, consents, staffing, insurance). Never a
    // clinical write or attestation (see ADMIN_EXCLUDED_CLINICAL_KEYS and the §5 matrix).
    admin: [
        ...VIEW_KEYS,
        ...SETTINGS_KEYS,
        'patients.register', 'patients.edit', 'patients.merge', 'patients.delete',
        'patients.contacts.manage', 'patients.portal.manage',
        'adt.admit', 'adt.transfer', 'adt.transfer.request', 'adt.discharge',
        'adt.notifications.manage', 'adt.notifications.retry',
        'beds.manage', 'beds.reserve',
        'evs.queue.request', 'evs.queue.work',
        'appointments.manage',
        'documents.upload', 'documents.request', 'documents.release', 'documents.delete',
        'consents.capture',
        // Records correction (mark a chart note in error / restore) is an administrative act, not an
        // attestation; authoring and signing stay with the clinical roles.
        'chartnotes.error',
        'billing.insurance', 'billing.eligibility', 'billing.invoices',
        'staffing.manage',
        'ai.assistant',
    ],

    physician: [
        'patients.view', 'patients.contacts.view', 'patients.portal.manage',
        'adt.view', 'adt.discharge', 'adt.transfer.request', 'adt.notifications.retry',
        'beds.view',
        'appointments.view',
        'notes.view', 'notes.unsigned.view', 'notes.physician.write', 'notes.physician.sign', 'notes.nursing.write',
        'chartnotes.view', 'chartnotes.write', 'chartnotes.sign', 'chartnotes.error',
        'vitals.view', 'vitals.record', 'flowsheet.view', 'flowsheet.write', 'careplan.view', 'careplan.write',
        'codeevent.manage',
        // Imaging orders are physician-only (radiation / contrast safety sign-off), hence the extra key.
        'orders.view', 'orders.place', 'orders.radiology.place', 'orders.cosign', 'orders.acknowledge', 'orders.cancel',
        'labs.result.view', 'labs.result.verify', 'labs.critical.acknowledge',
        'imaging.result.view', 'imaging.result.finalize', 'imaging.critical.acknowledge',
        'meds.view', 'meds.prescribe', 'meds.sign', 'mar.view', 'medrec.edit', 'medrec.complete',
        'documents.view', 'documents.request',
        'problems.view', 'problems.write', 'allergies.view', 'allergies.write', 'history.view', 'history.write',
        'consents.view',
        'discharge.view', 'discharge.checklist', 'discharge.summary.sign', 'discharge.finalize',
        'billing.cdi',
        'quality.infection.view', 'quality.infection.write', 'quality.measures.view', 'reports.view',
        'ai.assistant',
    ],

    nurse: NURSE,

    charge_nurse: [
        ...NURSE,
        'adt.transfer',
        'beds.manage', 'beds.reserve',
        'staffing.manage',
        'quality.measures.view', 'reports.view',
    ],

    pharmacist: [
        'patients.view',
        'orders.view',
        'labs.result.view',
        'meds.view', 'meds.verify', 'meds.reject', 'meds.dispense', 'mar.view', 'medrec.edit', 'medrec.complete',
        'allergies.view', 'problems.view',
        'discharge.view',
        'ai.assistant',
    ],

    lab_tech: [
        'patients.view',
        'orders.view',
        'labs.worklist', 'labs.collect', 'labs.result.enter', 'labs.result.upload', 'labs.result.view',
    ],

    radiology_tech: [
        'patients.view',
        'orders.view',
        'imaging.worklist', 'imaging.perform', 'imaging.result.upload', 'imaging.result.view',
    ],

    him: [
        'patients.view', 'patients.contacts.view',
        'documents.view', 'documents.upload', 'documents.request', 'documents.release', 'documents.delete',
        'consents.view',
        'problems.view',
        'notes.view', 'chartnotes.view',
        'settings.audit',
    ],

    // Registration / front desk (stored role value `staff`).
    staff: [
        'patients.view', 'patients.register', 'patients.edit', 'patients.merge',
        'patients.contacts.view', 'patients.contacts.manage',
        'adt.view', 'adt.admit', 'adt.notifications.view', 'adt.notifications.retry',
        'beds.view', 'beds.reserve',
        'appointments.view', 'appointments.manage',
        'consents.view', 'consents.capture',
        // Front desk writes clerical chart notes only (Office Form / Work Note / Phone Note — router-enforced).
        'chartnotes.view', 'chartnotes.write',
        'billing.insurance', 'billing.eligibility',
    ],

    bed_manager: [
        'patients.view',
        'adt.view', 'adt.transfer', 'adt.transfer.request',
        'beds.view', 'beds.manage', 'beds.reserve',
        'evs.queue.view', 'evs.queue.request',
    ],

    billing: [
        'patients.view',
        'billing.view', 'billing.denials', 'billing.cdi', 'billing.charges', 'billing.insurance',
        'billing.eligibility', 'billing.invoices',
        'discharge.view',
        'documents.view',
    ],

    evs: [
        'beds.view',
        'evs.queue.view', 'evs.queue.work',
    ],

    quality: [
        'patients.view',
        'vitals.view', 'notes.view', 'notes.unsigned.view', 'chartnotes.view', 'orders.view', 'labs.result.view', 'problems.view', 'flowsheet.view',
        'quality.infection.view', 'quality.infection.write', 'quality.measures.view', 'reports.view',
        'settings.audit',
    ],
};

/** role → Set<string> */
export const ROLE_PERMISSIONS = Object.freeze(
    Object.fromEntries(ROLES.map((role) => [role, new Set(ROLE_PERMISSION_LISTS[role])])),
);

/** Landing route per role (RBAC Phase B department portals; admin keeps the hospital dashboard). */
export const ROLE_HOME = Object.freeze({
    admin: '/app/dashboard',
    physician: '/app/worklist/provider',
    nurse: '/app/worklist/nursing',
    charge_nurse: '/app/worklist/nursing', // nursing worklist + unit overview section
    pharmacist: '/app/pharmacy/queue',
    lab_tech: '/app/lab/worklist',
    radiology_tech: '/app/imaging/worklist',
    him: '/app/him/queue',
    staff: '/app/front-desk',
    bed_manager: '/app/bed-board',
    billing: '/app/billing/denials',
    evs: '/app/operations/evs-queue',
    quality: '/app/quality/infection-dashboard',
});

export function isRole(role) {
    return ROLES.includes(role);
}

export function roleHas(role, key) {
    const set = ROLE_PERMISSIONS[role];
    return Boolean(set && set.has(key));
}

/** Sorted array of the role's permission keys (empty for an unknown role). */
export function permissionsForRole(role) {
    const set = ROLE_PERMISSIONS[role];
    return set ? [...set].sort() : [];
}

export function landingRouteForRole(role) {
    return ROLE_HOME[role] ?? '/app/dashboard';
}

/**
 * Department scoping of the shared order ledger (plan §3.4: "`orders.view` scoped by
 * `labs.worklist`"). Returns the ledger `order_type` values the role may see, or null for no
 * restriction. A role that can place orders sees everything; otherwise its worklist keys decide:
 * lab techs see lab orders, radiology techs imaging orders, pharmacists medication orders.
 */
export function orderTypeScopeForRole(role) {
    // Ordering roles and cross-department readers (admin holds every worklist key) are unrestricted.
    if (roleHas(role, 'orders.place') || (roleHas(role, 'labs.worklist') && roleHas(role, 'imaging.worklist'))) return null;
    const scope = [];
    if (roleHas(role, 'labs.worklist')) scope.push('lab');
    if (roleHas(role, 'imaging.worklist')) scope.push('radiology');
    if (roleHas(role, 'meds.verify')) scope.push('medication', 'prn_stat');
    return scope.length ? scope : null;
}

/**
 * Document scoping (plan §3.2: billing gets "documents.view (billing category)"). A role that can
 * only view documents — none of upload / request / release / delete — sees billing-category
 * documents only; everyone else with documents.view sees the whole folder.
 */
export function documentScopeForRole(role) {
    if (!roleHas(role, 'documents.view')) return 'none';
    const full = ['documents.upload', 'documents.request', 'documents.release', 'documents.delete'].some((k) => roleHas(role, k));
    return full ? 'all' : 'billing';
}

/** Document types that count as the billing category (matched case-insensitively as substrings). */
export const BILLING_DOCUMENT_TYPE_PATTERNS = Object.freeze([
    'billing', 'insurance', 'claim', 'invoice', 'eligibility', 'authorization', 'financial', 'payer', 'remittance', 'ub-04', 'cms-1500',
]);

/**
 * Chart note types (routes/patientChartNotes.js) a role may author or sign. Physician-level roles may
 * use every type; nurses the nursing / clinical-staff types; registration the clerical types only.
 * `null` means every type.
 */
export const CHART_NOTE_TYPES_NURSING = Object.freeze([
    'Office Note Free Text Progress Note',
    'Office Note Free Text TCM Note',
    'Office Note Free Text CCM Note',
    'Office Form',
    'Work Note',
    'Phone Note',
    'CCM Follow-Up Visit Staff Time',
]);
export const CHART_NOTE_TYPES_CLERICAL = Object.freeze(['Office Form', 'Work Note', 'Phone Note']);

export function chartNoteTypesForRole(role) {
    if (!roleHas(role, 'chartnotes.write')) return [];
    if (roleHas(role, 'notes.physician.write')) return null;
    if (roleHas(role, 'notes.nursing.write')) return CHART_NOTE_TYPES_NURSING;
    return CHART_NOTE_TYPES_CLERICAL;
}
