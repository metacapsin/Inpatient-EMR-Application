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
    pregnancyStatus: string | null;
    contrastAllergy: 'none' | 'unknown' | 'confirmed' | string | null;
}
