import type { TcmInitialVisitData } from './tcmInitialVisit.types';

function t(v: unknown) {
    return v == null ? '' : String(v).trim();
}

export function composeTcmInitialVisitNote(data: TcmInitialVisitData | null | undefined): string {
    if (!data) return '';
    const out: string[] = [
        `TRANSITIONAL CARE MANAGEMENT — INITIAL VISIT (${t(data.mdmLevel) || '99496'})`,
    ];
    const push = (title: string, body: string) => {
        if (t(body)) out.push(`\n${title}\n${t(body)}`);
    };
    push(
        'DISCHARGE',
        [
            data.dischargeFacility && `Facility: ${t(data.dischargeFacility)}`,
            data.dischargeDate && `Date: ${t(data.dischargeDate)}`,
            data.primaryDischargeDx && `Primary dx: ${t(data.primaryDischargeDx)}`,
            data.mdmLevel && `MDM/CPT: ${t(data.mdmLevel)}`,
        ]
            .filter(Boolean)
            .join('\n'),
    );
    push(
        'INTERACTIVE CONTACT (within 2 business days)',
        [
            data.interactiveContactDate && `Date: ${t(data.interactiveContactDate)}`,
            data.contactMode && `Mode: ${t(data.contactMode)}`,
            data.contactWith && `With: ${t(data.contactWith)}`,
            data.contactSummary && t(data.contactSummary),
        ]
            .filter(Boolean)
            .join('\n'),
    );
    push('MEDICATION RECONCILIATION', data.medicationReconciliation);
    push('INTERVAL HISTORY', data.intervalHistory);
    push('VITALS', data.vitals);
    push('EXAM', data.examFindings);
    push('ASSESSMENT & PLAN', data.assessmentPlan);
    push('FACE-TO-FACE VISIT', data.faceToFaceDate ? `Date: ${t(data.faceToFaceDate)}` : '');
    return out.join('\n').trim();
}
