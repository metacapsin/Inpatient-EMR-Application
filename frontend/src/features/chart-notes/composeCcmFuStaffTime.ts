import type { CcmFuStaffTimeData } from './ccmFuStaffTime.types';

function t(v: unknown) {
    return v == null ? '' : String(v).trim();
}

export function composeCcmFuStaffTimeNote(data: CcmFuStaffTimeData | null | undefined): string {
    if (!data) return '';
    const out: string[] = ['CHRONIC CARE MANAGEMENT — FOLLOW-UP STAFF TIME'];
    const push = (title: string, body: string) => {
        if (t(body)) out.push(`\n${title}\n${t(body)}`);
    };
    push(
        'ENROLLMENT / BILLING',
        [
            data.billingMonth && `Billing month: ${t(data.billingMonth)}`,
            data.billingCpt && `CPT: ${t(data.billingCpt)}`,
            data.treatingPhysician && `Treating physician: ${t(data.treatingPhysician)}`,
            data.careManager && `Care manager: ${t(data.careManager)}`,
            data.eligConsentOnFile && 'Eligibility: consent on file',
            data.eligChronicConditions && 'Eligibility: ≥2 chronic conditions',
            data.eligCarePlanReviewed && 'Eligibility: care plan reviewed',
        ]
            .filter(Boolean)
            .join('\n'),
    );
    push('CHRONIC CONDITIONS', data.chronicConditions);
    push('CONTACTS', data.contactsSummary);
    push('MEDICATION REVIEW', data.medicationReview);
    push('CARE PLAN REVIEW', data.carePlanReview);
    push('EDUCATION', data.educationProvided);
    push('REFERRALS / COORDINATION', data.referrals);
    push('TIME LOG', data.timeLog);
    if (t(data.totalMinutes)) out.push(`\nTOTAL MINUTES: ${t(data.totalMinutes)}`);
    push('PHYSICIAN OVERSIGHT', data.physicianOversight);
    return out.join('\n').trim();
}
