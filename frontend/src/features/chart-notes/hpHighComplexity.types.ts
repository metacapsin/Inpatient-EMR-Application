/** H&P High Complexity — inpatient v1 (EMR-ng core sections, not full 18-section PDF). */

export const HP_HIGH_COMPLEXITY_NOTE_TYPE = 'H&P High Complexity (99205/99345)' as const;

export const HP_VISIT_TYPE_OPTIONS = [
    { label: '99205 — New patient office (high)', value: '99205' },
    { label: '99345 — Home visit (high)', value: '99345' },
] as const;

export type HpHighComplexityData = {
    encounter: {
        visitType: string;
        visitSetting: string;
        attendingPhysician: string;
        modifier: string;
    };
    chiefComplaint: string;
    hpi: string;
    pmh: string;
    psh: string;
    medications: string;
    allergies: string;
    familyHistory: string;
    socialHistory: string;
    ros: string;
    physicalExam: string;
    labs: string;
    assessmentPlan: string;
    mdmSummary: string;
    preventiveCare: string;
    advanceCarePlanning: string;
};

export function emptyHpHighComplexityData(): HpHighComplexityData {
    return {
        encounter: { visitType: '99205', visitSetting: 'office', attendingPhysician: '', modifier: '' },
        chiefComplaint: '',
        hpi: '',
        pmh: '',
        psh: '',
        medications: '',
        allergies: '',
        familyHistory: '',
        socialHistory: '',
        ros: '',
        physicalExam: '',
        labs: '',
        assessmentPlan: '',
        mdmSummary: '',
        preventiveCare: '',
        advanceCarePlanning: '',
    };
}

export function validateHpHighComplexity(data: HpHighComplexityData): Record<string, string> {
    const e: Record<string, string> = {};
    if (!data.encounter.visitType) e.visitType = 'Visit / CPT type is required.';
    if (!data.encounter.attendingPhysician.trim()) {
        e.attendingPhysician = 'Attending physician is required.';
    }
    if (!data.chiefComplaint.trim()) e.chiefComplaint = 'Chief complaint is required.';
    if (!data.hpi.trim() || data.hpi.trim().length < 5) e.hpi = 'HPI is required (min 5 characters).';
    // EMR-ng requires ≥10 ROS systems; free-text proxy = substantial ROS narrative
    if (!data.ros.trim() || data.ros.trim().length < 40) {
        e.ros = 'Review of systems is required (document multiple systems).';
    }
    if (!data.physicalExam.trim() || data.physicalExam.trim().length < 20) {
        e.physicalExam = 'Physical exam is required.';
    }
    if (!data.assessmentPlan.trim()) e.assessmentPlan = 'Assessment & plan is required.';
    if (!data.mdmSummary.trim()) e.mdmSummary = 'MDM summary is required for high-complexity visits.';
    return e;
}
