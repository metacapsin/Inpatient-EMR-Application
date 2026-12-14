import type { CcmOffice99487Data } from './ccmOffice99487.types';

function t(v: unknown) {
    return v == null ? '' : String(v).trim();
}

export function composeCcmOffice99487Note(data: CcmOffice99487Data | null | undefined): string {
    if (!data) return '';
    const out: string[] = ['CCM INITIAL MD VISIT — OFFICE 99487'];
    const push = (title: string, body: string) => {
        if (t(body)) out.push(`\n${title}\n${t(body)}`);
    };
    push(
        'ENCOUNTER',
        [
            `Documented by: ${t(data.documentedBy) || '—'}`,
            `Setting: ${t(data.setting) || '—'}`,
            `Consent: ${data.consentObtained ? 'Yes' : 'No'}${data.consentDate ? ` (${t(data.consentDate)})` : ''}`,
        ].join('\n'),
    );
    push('CHRONIC CONDITIONS', data.chronicConditions);
    push('MEDICATIONS', data.medications);
    push('ALLERGIES', data.allergies);
    push('SDOH', data.sdohNotes);
    push('CARE PLAN GOALS', data.carePlanGoals);
    push('CARE PLAN PROBLEMS', data.carePlanProblems);
    push('EDUCATION / SELF-MANAGEMENT', data.education);
    push('PREVENTIVE GAPS', data.preventiveGaps);
    push('ADVANCE CARE PLANNING', data.advanceCarePlanning);
    if (t(data.totalMinutes)) out.push(`\nTOTAL TIME: ${t(data.totalMinutes)} minutes`);
    push('COMPLEXITY / MDM', data.complexityAttestation);
    push('PHYSICIAN ATTESTATION', data.physicianAttestation);
    return out.join('\n').trim();
}
