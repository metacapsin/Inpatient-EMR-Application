/** CCM Follow-Up Visit Staff Time — EMR-ng core requireds without full FormArrays. */

export const CCM_FU_STAFF_TIME_NOTE_TYPE = 'CCM Follow-Up Visit Staff Time' as const;

export const CCM_CPT_OPTIONS = [
    { label: '99490 — Standard CCM', value: '99490' },
    { label: '99439 — Add-on', value: '99439' },
    { label: '99487 — Complex CCM', value: '99487' },
    { label: '99489 — Complex add-on', value: '99489' },
] as const;

export type CcmFuStaffTimeData = {
    billingMonth: string;
    treatingPhysician: string;
    careManager: string;
    billingCpt: string;
    /** EMR-ng eligibility attestations (requiredTrue) — kept lean. */
    eligConsentOnFile: boolean;
    eligChronicConditions: boolean;
    eligCarePlanReviewed: boolean;
    chronicConditions: string;
    contactsSummary: string;
    medicationReview: string;
    carePlanReview: string;
    educationProvided: string;
    referrals: string;
    timeLog: string;
    totalMinutes: string;
    physicianOversight: string;
};

export function emptyCcmFuStaffTimeData(): CcmFuStaffTimeData {
    return {
        billingMonth: '',
        treatingPhysician: '',
        careManager: '',
        billingCpt: '99490',
        eligConsentOnFile: false,
        eligChronicConditions: false,
        eligCarePlanReviewed: false,
        chronicConditions: '',
        contactsSummary: '',
        medicationReview: '',
        carePlanReview: '',
        educationProvided: '',
        referrals: '',
        timeLog: '',
        totalMinutes: '',
        physicianOversight: '',
    };
}

export function validateCcmFuStaffTime(data: CcmFuStaffTimeData): Record<string, string> {
    const e: Record<string, string> = {};
    if (!data.billingMonth.trim()) e.billingMonth = 'Billing month is required.';
    if (!data.billingCpt) e.billingCpt = 'Billing CPT is required.';
    if (!data.treatingPhysician.trim()) e.treatingPhysician = 'Treating physician is required.';
    if (!data.careManager.trim()) e.careManager = 'Care manager is required.';
    if (!data.eligConsentOnFile) e.eligConsentOnFile = 'Consent on file must be attested.';
    if (!data.eligChronicConditions) e.eligChronicConditions = '≥2 chronic conditions eligibility must be attested.';
    if (!data.eligCarePlanReviewed) e.eligCarePlanReviewed = 'Care plan review eligibility must be attested.';
    if (!data.chronicConditions.trim()) e.chronicConditions = 'Qualifying chronic conditions are required.';
    const activityOk =
        data.contactsSummary.trim() || data.medicationReview.trim() || data.carePlanReview.trim();
    if (!activityOk) {
        e.contactsSummary = 'Document at least one activity (contacts, medication review, or care plan).';
    }
    if (!data.timeLog.trim() && !data.totalMinutes.trim()) {
        e.timeLog = 'Time log or total minutes is required.';
    }
    const mins = Number(data.totalMinutes);
    if (data.totalMinutes.trim() && (Number.isNaN(mins) || mins < 1)) {
        e.totalMinutes = 'Enter valid total minutes.';
    }
    return e;
}
