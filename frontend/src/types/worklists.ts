/** Department worklists (RBAC Phase B). Shapes returned by GET /api/worklists/:portal. */

export type WorklistTone = 'default' | 'info' | 'warning' | 'danger' | 'success';

export interface WorklistTile {
    key: string;
    label: string;
    value: number;
    tone?: WorklistTone;
}

/** Identity block shared by every row. `patientName` / `mrn` are null for roles without `patients.view`. */
export interface WorklistPatientRef {
    patientId: string | null;
    encounterId: string | null;
    patientName: string | null;
    mrn: string | null;
    location: string | null;
}

export interface WorklistRowBase extends WorklistPatientRef {
    id: string;
    /** Minutes since the request was raised; null when unknown. */
    ageMinutes: number | null;
}

export interface WorklistPayload<Row extends WorklistRowBase = WorklistRowBase> {
    tiles: WorklistTile[];
    rows: Row[];
    /** True when the server stopped at its row limit (counts in `tiles` are still complete). */
    truncated?: boolean;
}

export interface WorklistPortalLink {
    key: string;
    label: string;
    route: string;
}

// ---------------------------------------------------------------- per-portal row shapes

export interface LabWorklistRow extends WorklistRowBase {
    status: 'Ordered' | 'Collected' | 'In Progress' | 'Resulted' | 'Cancelled' | string;
    priority: 'Routine' | 'Urgent' | 'STAT' | string;
    tests: string[];
    accessionNumber: string | null;
    orderedBy: string | null;
    orderedAt: string | null;
    collectedAt: string | null;
    resultedAt: string | null;
    criticalOpen: number;
    preliminaryOpen: number;
}

/** Phase C: GET /api/worklists/results?tab=critical|final|reviewed */
export interface ResultsInboxRow extends WorklistRowBase {
    type: 'lab' | 'imaging';
    testName: string;
    value: string;
    unit: string;
    status: 'preliminary' | 'final' | 'corrected';
    isCritical: boolean;
    acknowledgedAt: string | null;
    reviewedAt: string | null;
    /** Phase D3: latest escalation step fired on an unacknowledged critical (charge nurse at 30 min, attending at 60). */
    escalation?: 'charge' | 'attending' | null;
    labOrderId: string | null;
    radiologyOrderId?: string | null;
    reportDownloadUrl?: string | null;
    accessionNumber: string | null;
    resultedAt: string | null;
}

export interface ImagingWorklistRow extends WorklistRowBase {
    status: string;
    priority: string;
    modality: string;
    bodyRegion: string;
    laterality: string | null;
    contrast: string | null;
    clinicalIndication: string | null;
    transportRequired: boolean;
    scheduledFor: string | null;
    orderedBy: string | null;
    orderedAt: string | null;
    performedAt: string | null;
    criticalOpen: boolean;
    reportDocumentId: string | null;
    pregnancyStatus: string | null;
    contrastAllergy: 'none' | 'unknown' | 'confirmed' | string | null;
}

/** Provider worklist rows differ per tab; `kind` says which fields are present. */
export interface ProviderWorklistRow extends WorklistRowBase {
    kind: 'patient' | 'note' | 'result' | 'order';
    // patient
    diagnosis?: string | null;
    admissionType?: string | null;
    encounterStatus?: string;
    admittedAt?: string | null;
    draftNotes?: number;
    criticalOpen?: number;
    cosignOpen?: number;
    // note (draft or awaiting co-sign)
    noteType?: string;
    title?: string | null;
    createdAt?: string | null;
    updatedAt?: string | null;
    signedAt?: string | null;
    // result
    labOrderId?: string;
    testName?: string;
    value?: string;
    abnormalFlag?: string | null;
    resultStatus?: string;
    escalation?: 'charge' | 'attending' | null;
    resultedAt?: string | null;
    // order awaiting co-sign
    orderType?: string;
    status?: string;
    isVerbal?: boolean;
    enteredBy?: string | null;
    orderedAt?: string | null;
}

export interface NursingWorklistRow extends WorklistRowBase {
    diagnosis: string | null;
    admissionType: string | null;
    attendingName: string | null;
    isolation: boolean;
    isolationType: string | null;
    admittedAt: string | null;
    lastVitalsAt: string | null;
    vitalsOverdue: boolean;
    medsDue: number;
    criticalOpen: number;
    ordersToAcknowledge: number;
}

export interface NursingWorklistPayload extends WorklistPayload<NursingWorklistRow> {
    /** Which scope the server applied (Phase D2 chain): my assigned beds → my department's wards →
     *  the requested unit → every active encounter. */
    scope: 'assigned' | 'charge' | 'department' | 'unit' | 'all';
    shift: 'day' | 'evening' | 'night';
    unitId: string | null;
    /** Wards the applied scope covers (department or unit), null for assigned/all. */
    wardIds: string[] | null;
    department: { id: string; name: string; wardIds: string[] } | null;
    /** Wards the caller may switch to: the department's wards, or every ward for `beds.manage` holders. */
    wards: { id: string; name: string; code: string | null }[];
    canViewAnyWard: boolean;
}

/** Phase D2: the results inbox reports the scope it applied (nursing chain, physician 'mine', or all). */
export interface ResultsInboxPayload extends WorklistPayload<ResultsInboxRow> {
    scope: 'assigned' | 'charge' | 'department' | 'unit' | 'all' | 'mine';
    department: { id: string; name: string; wardIds: string[] } | null;
}

export interface UnitBedRow extends WorklistRowBase {
    bedLabel: string;
    bedStatus: 'occupied' | 'awaiting_clean' | 'available' | string;
    evsStatus: string | null;
    isolation: boolean;
    isolationType: string | null;
    nurseName: string | null;
    attendingName: string | null;
    encounterStatus: string | null;
    openTransfer: boolean;
    criticalOpen: number;
    admittedAt: string | null;
}

export interface UnitOverviewPayload extends WorklistPayload<UnitBedRow> {
    ward: { id: string; name: string; code?: string | null } | null;
    wards: { id: string; name: string }[];
    shift: 'day' | 'evening' | 'night';
}

export interface PharmacyQueueRow extends WorklistRowBase {
    kind: 'order' | 'alert' | 'medrec' | 'discharge';
    // order
    orderType?: string;
    medication?: string | null;
    dose?: string | null;
    route?: string | null;
    frequency?: string | null;
    priority?: string;
    isVerbal?: boolean;
    awaitingCosign?: boolean;
    cdsOverrides?: number;
    orderedBy?: string | null;
    orderedAt?: string | null;
    verificationStatus?: 'pending' | 'verified' | 'rejected';
    rejectionReason?: string | null;
    // alert
    contextType?: string;
    contextId?: string;
    ruleId?: string;
    severity?: string;
    message?: string;
    overrideReason?: string | null;
    overriddenBy?: string | null;
    createdAt?: string | null;
    // medrec
    encounterStatus?: string;
    pending?: string[];
    admittedAt?: string | null;
    // discharge list
    medicationCount?: number;
    preparedBy?: string | null;
    reviewedBy?: string | null;
    counsellingDone?: boolean;
    dischargeInitiatedAt?: string | null;
    updatedAt?: string | null;
}

export interface HimQueueRow extends WorklistRowBase {
    kind: 'clinical_note' | 'chart_note' | 'document' | 'consent' | 'request';
    // unsigned documentation
    noteType?: string;
    title?: string | null;
    author?: string | null;
    authorRole?: string | null;
    assignedProvider?: string | null;
    owes?: string;
    createdAt?: string | null;
    // document
    name?: string;
    documentType?: string | null;
    mimeType?: string | null;
    bytes?: number;
    documentDate?: string | null;
    uploadedBy?: string | null;
    // consent
    encounterStatus?: string;
    missing?: string[];
    admittedAt?: string | null;
    // request (Phase C)
    requestType?: string;
    notes?: string | null;
    status?: string;
    requestedBy?: string | null;
}

export interface FrontDeskRow extends WorklistRowBase {
    kind: 'admission' | 'appointment' | 'eligibility' | 'consent';
    // admission
    admissionType?: string | null;
    source?: string | null;
    encounterStatus?: string;
    diagnosis?: string | null;
    attendingName?: string | null;
    consentsMissing?: number;
    admittedAt?: string | null;
    // appointment
    phone?: string | null;
    startTime?: string | null;
    duration?: number;
    status?: string;
    visitMode?: string | null;
    reason?: string | null;
    providerName?: string | null;
    minutesFromStart?: number | null;
    // eligibility
    payer?: string | null;
    memberId?: string | null;
    planType?: string | null;
    rank?: string | null;
    lastCheckedAt?: string | null;
    appointmentTime?: string | null;
    // consent
    missing?: string[];
}
