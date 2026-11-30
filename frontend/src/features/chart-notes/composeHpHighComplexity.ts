import type { HpHighComplexityData } from './hpHighComplexity.types';

function t(v: unknown) {
    return v == null ? '' : String(v).trim();
}

export function composeHpHighComplexityNote(data: HpHighComplexityData | null | undefined): string {
    if (!data) return '';
    const out: string[] = ['HISTORY & PHYSICAL — HIGH COMPLEXITY'];
    const enc = data.encounter || ({} as HpHighComplexityData['encounter']);
    const meta = [
        enc.visitType && `CPT ${enc.visitType}`,
        enc.visitSetting && `Setting: ${enc.visitSetting}`,
        enc.attendingPhysician && `Attending: ${enc.attendingPhysician}`,
        enc.modifier && `Modifier: ${enc.modifier}`,
    ]
        .filter(Boolean)
        .join(' · ');
    if (meta) out.push(meta);
    const push = (title: string, body: string) => {
        if (t(body)) out.push(`\n${title}\n${t(body)}`);
    };
    push('CHIEF COMPLAINT', data.chiefComplaint);
    push('HPI', data.hpi);
    push('PAST MEDICAL HISTORY', data.pmh);
    push('PAST SURGICAL HISTORY', data.psh);
    push('MEDICATIONS', data.medications);
    push('ALLERGIES', data.allergies);
    push('FAMILY HISTORY', data.familyHistory);
    push('SOCIAL HISTORY', data.socialHistory);
    push('REVIEW OF SYSTEMS', data.ros);
    push('PHYSICAL EXAM', data.physicalExam);
    push('LABS / STUDIES', data.labs);
    push('ASSESSMENT & PLAN', data.assessmentPlan);
    push('MDM', data.mdmSummary);
    push('PREVENTIVE CARE', data.preventiveCare);
    push('ADVANCE CARE PLANNING', data.advanceCarePlanning);
    return out.join('\n').trim();
}
