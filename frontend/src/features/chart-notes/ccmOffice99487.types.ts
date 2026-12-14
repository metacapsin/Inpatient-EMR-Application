/** CCM Initial MD Visit Office 99487 — EMR-ng core gates without assessment-engine sprawl. */

export const CCM_OFFICE_99487_NOTE_TYPE = 'CCM Initial MD Visit Office 99487' as const;

export type CcmOffice99487Data = {
    documentedBy: string;
    setting: string;
    consentObtained: boolean;
    consentDate: string;
    chronicConditions: string;
    medications: string;
    allergies: string;
    sdohNotes: string;
    carePlanGoals: string;
    carePlanProblems: string;
    education: string;
    preventiveGaps: string;
    advanceCarePlanning: string;
    totalMinutes: string;
    complexityAttestation: string;
    physicianAttestation: string;
};

export function emptyCcmOffice99487Data(): CcmOffice99487Data {
    return {
        documentedBy: 'physician',
        setting: 'office',
        consentObtained: false,
        consentDate: '',
        chronicConditions: '',
        medications: '',
        allergies: '',
        sdohNotes: '',
        carePlanGoals: '',
        carePlanProblems: '',
        education: '',
        preventiveGaps: '',
        advanceCarePlanning: '',
        totalMinutes: '',
        complexityAttestation: '',
        physicianAttestation: '',
    };
}

function countConditions(text: string): number {
    return text
        .split(/[\n,;]+/)
        .map((s) => s.trim())
        .filter(Boolean).length;
}

export function validateCcmOffice99487(data: CcmOffice99487Data): Record<string, string> {
    const e: Record<string, string> = {};
    if (!data.consentObtained) e.consentObtained = 'Patient consent for CCM is required.';
    if (data.consentObtained && !data.consentDate.trim()) {
        e.consentDate = 'Consent date is required.';
    }
    if (!data.chronicConditions.trim()) {
        e.chronicConditions = 'At least two chronic conditions should be documented.';
    } else if (countConditions(data.chronicConditions) < 2) {
        e.chronicConditions = 'List at least 2 chronic conditions (separate by comma or new line).';
    }
    if (!data.carePlanGoals.trim() && !data.carePlanProblems.trim()) {
        e.carePlanGoals = 'Care plan goals or problems are required.';
    }
    if (!data.education.trim()) e.education = 'Patient education / self-management is required.';
    const mins = Number(data.totalMinutes);
    if (!data.totalMinutes.trim() || Number.isNaN(mins) || mins < 60) {
        e.totalMinutes = 'CPT 99487 requires at least 60 minutes.';
    }
    if (!data.physicianAttestation.trim()) e.physicianAttestation = 'Physician attestation is required.';
    return e;
}
