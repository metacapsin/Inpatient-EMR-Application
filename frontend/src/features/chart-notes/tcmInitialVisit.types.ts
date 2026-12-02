/** TCM Initial Visit — EMR-ng core rules (contact ≤2d, F2F window by CPT) without full PDF form. */

export const TCM_INITIAL_VISIT_NOTE_TYPE = 'Transitional care Management (TCM) Initial Visit' as const;

export const TCM_CONTACT_MODE_OPTIONS = [
    { label: 'Phone', value: 'phone' },
    { label: 'Electronic', value: 'electronic' },
    { label: 'In person', value: 'in_person' },
] as const;

export const TCM_MDM_OPTIONS = [
    { label: '99496 — High MDM (F2F ≤7 days)', value: '99496' },
    { label: '99495 — Moderate MDM (F2F ≤14 days)', value: '99495' },
] as const;

export type TcmInitialVisitData = {
    dischargeFacility: string;
    dischargeDate: string;
    primaryDischargeDx: string;
    mdmLevel: string;
    interactiveContactDate: string;
    contactMode: string;
    contactWith: string;
    contactSummary: string;
    medicationReconciliation: string;
    intervalHistory: string;
    vitals: string;
    examFindings: string;
    assessmentPlan: string;
    faceToFaceDate: string;
};

export function emptyTcmInitialVisitData(): TcmInitialVisitData {
    return {
        dischargeFacility: '',
        dischargeDate: '',
        primaryDischargeDx: '',
        mdmLevel: '99496',
        interactiveContactDate: '',
        contactMode: 'phone',
        contactWith: 'patient',
        contactSummary: '',
        medicationReconciliation: '',
        intervalHistory: '',
        vitals: '',
        examFindings: '',
        assessmentPlan: '',
        faceToFaceDate: '',
    };
}

function daysBetween(a: string, b: string): number | null {
    if (!a || !b) return null;
    const d0 = new Date(a);
    const d1 = new Date(b);
    if (Number.isNaN(d0.getTime()) || Number.isNaN(d1.getTime())) return null;
    return Math.round((d1.getTime() - d0.getTime()) / (1000 * 60 * 60 * 24));
}

export function validateTcmInitialVisit(data: TcmInitialVisitData): Record<string, string> {
    const e: Record<string, string> = {};
    if (!data.dischargeDate.trim()) e.dischargeDate = 'Discharge date is required.';
    if (!data.primaryDischargeDx.trim()) e.primaryDischargeDx = 'Primary discharge diagnosis is required.';
    if (!data.mdmLevel) e.mdmLevel = 'MDM / CPT level is required.';
    if (!data.interactiveContactDate.trim()) e.interactiveContactDate = 'Interactive contact date is required.';
    if (!data.contactMode) e.contactMode = 'Contact mode is required.';
    if (!data.contactSummary.trim()) e.contactSummary = 'Contact summary is required.';
    if (!data.medicationReconciliation.trim()) e.medicationReconciliation = 'Medication reconciliation is required.';
    if (!data.faceToFaceDate.trim()) e.faceToFaceDate = 'Face-to-face visit date is required.';
    if (!data.assessmentPlan.trim()) e.assessmentPlan = 'Assessment & plan is required.';

    const contactDays = daysBetween(data.dischargeDate, data.interactiveContactDate);
    if (contactDays != null && contactDays < 0) {
        e.interactiveContactDate = 'Contact date cannot be before discharge.';
    } else if (contactDays != null && contactDays > 2) {
        e.interactiveContactDate = 'Interactive contact must be within 2 days of discharge.';
    }

    const f2fDays = daysBetween(data.dischargeDate, data.faceToFaceDate);
    const f2fMax = data.mdmLevel === '99495' ? 14 : 7;
    if (f2fDays != null && f2fDays < 0) {
        e.faceToFaceDate = 'Face-to-face date cannot be before discharge.';
    } else if (f2fDays != null && f2fDays > f2fMax) {
        e.faceToFaceDate = `Face-to-face visit must be within ${f2fMax} days of discharge for ${data.mdmLevel || '99496'}.`;
    }
    return e;
}
