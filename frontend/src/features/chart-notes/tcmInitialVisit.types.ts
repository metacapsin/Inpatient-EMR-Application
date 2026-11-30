/** TCM Initial Visit (99496) — inpatient v1 core discharge + contact + clinical sections. */

export const TCM_INITIAL_VISIT_NOTE_TYPE = 'Transitional care Management (TCM) Initial Visit' as const;

export const TCM_CONTACT_MODE_OPTIONS = [
    { label: 'Phone', value: 'phone' },
    { label: 'Electronic', value: 'electronic' },
    { label: 'In person', value: 'in_person' },
] as const;

export type TcmInitialVisitData = {
    dischargeFacility: string;
    dischargeDate: string;
    primaryDischargeDx: string;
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

export function validateTcmInitialVisit(data: TcmInitialVisitData): Record<string, string> {
    const e: Record<string, string> = {};
    if (!data.dischargeDate.trim()) e.dischargeDate = 'Discharge date is required.';
    if (!data.primaryDischargeDx.trim()) e.primaryDischargeDx = 'Primary discharge diagnosis is required.';
    if (!data.interactiveContactDate.trim()) e.interactiveContactDate = 'Interactive contact date is required.';
    if (!data.contactSummary.trim()) e.contactSummary = 'Contact summary is required.';
    if (!data.medicationReconciliation.trim()) e.medicationReconciliation = 'Medication reconciliation is required.';
    if (!data.faceToFaceDate.trim()) e.faceToFaceDate = 'Face-to-face visit date is required.';
    if (!data.assessmentPlan.trim()) e.assessmentPlan = 'Assessment & plan is required.';
    return e;
}
