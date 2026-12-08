/** G-Codes (Preventive Services) — aligned with EMR-ng field rules. */

export const G_CODES_NOTE_TYPE = 'G-Codes (Preventive Services)' as const;

export const G_CODE_TYPE_OPTIONS = [
    { label: 'G0436 — Smoking cessation counseling', value: 'G0436' },
    { label: 'G0442 — Alcohol screening', value: 'G0442' },
    { label: 'G0443 — Alcohol counseling', value: 'G0443' },
    { label: 'G0444 — Depression screening', value: 'G0444' },
] as const;

export const G0442_TOOL_OPTIONS = [
    { label: 'AUDIT', value: 'AUDIT' },
    { label: 'AUDIT-C', value: 'AUDIT-C' },
] as const;

export const G0444_TOOL_OPTIONS = [
    { label: 'PHQ-2', value: 'PHQ-2' },
    { label: 'PHQ-9', value: 'PHQ-9' },
] as const;

export const SCREENING_RESULT_OPTIONS = [
    { label: 'Negative', value: 'Negative' },
    { label: 'Positive', value: 'Positive' },
] as const;

export type GCodesData = {
    gCodeType: string;
    g0436: { tobaccoStatus: string; counselingProvided: string; timeSpent: string; plan: string };
    g0442: { toolUsed: string; score: string; result: string };
    g0443: { positiveScreeningAddressed: string; counselingProvided: string; timeSpent: string };
    g0444: { toolUsed: string; score: string; result: string; planIfPositive: string };
};

export function emptyGCodesData(): GCodesData {
    return {
        gCodeType: '',
        g0436: { tobaccoStatus: '', counselingProvided: '', timeSpent: '', plan: '' },
        g0442: { toolUsed: '', score: '', result: '' },
        g0443: { positiveScreeningAddressed: '', counselingProvided: '', timeSpent: '' },
        g0444: { toolUsed: '', score: '', result: '', planIfPositive: '' },
    };
}

/** EMR-ng score helpers */
export function getG0442MaxScore(toolUsed: string): number {
    switch (toolUsed.toUpperCase()) {
        case 'AUDIT-C':
            return 15;
        case 'AUDIT':
            return 45;
        default:
            return 50;
    }
}

export function getG0442MinScore(_toolUsed: string): number {
    return 0;
}

export function getG0444MaxScore(toolUsed: string): number {
    switch (toolUsed.toUpperCase()) {
        case 'PHQ-2':
            return 8;
        case 'PHQ-9':
            return 30;
        default:
            return 40;
    }
}

export function getG0444MinScore(_toolUsed: string): number {
    return 0;
}

export function getG0442GeneralRangeText(toolUsed: string): string {
    switch (toolUsed.toUpperCase()) {
        case 'AUDIT-C':
            return '0-12';
        case 'AUDIT':
            return '0-40';
        default:
            return '';
    }
}

export function getG0444GeneralRangeText(toolUsed: string): string {
    switch (toolUsed.toUpperCase()) {
        case 'PHQ-2':
            return '0-6';
        case 'PHQ-9':
            return '0-27';
        default:
            return '';
    }
}

/** AUDIT-C uses gender thresholds (≥4 male / ≥3 female); unknown gender defaults to male. */
export function evaluateG0442Result(
    toolUsed: string,
    score: number,
    patientGender?: string | null,
): 'Positive' | 'Negative' | null {
    if (!toolUsed || Number.isNaN(score)) return null;
    const g = String(patientGender || '').toUpperCase();
    const isMale = g === 'MALE' || g === 'M';
    const isFemale = g === 'FEMALE' || g === 'F';

    switch (toolUsed.toUpperCase()) {
        case 'AUDIT-C':
            if (isFemale) return score >= 3 ? 'Positive' : 'Negative';
            return score >= 4 ? 'Positive' : 'Negative';
        case 'AUDIT':
            return score >= 8 ? 'Positive' : 'Negative';
        default:
            return null;
    }
}

export function evaluateG0444Result(toolUsed: string, score: number): 'Positive' | 'Negative' | null {
    if (!toolUsed || Number.isNaN(score)) return null;
    switch (toolUsed.toUpperCase()) {
        case 'PHQ-2':
            return score >= 3 ? 'Positive' : 'Negative';
        case 'PHQ-9':
            return score >= 10 ? 'Positive' : 'Negative';
        default:
            return null;
    }
}

const TOBACCO_STATUS_RE = /^[A-Za-z][A-Za-z\s]*$/;
const CLINICAL_TEXT_RE = /^[A-Za-z0-9\s.,()'"/\-]+$/;

export function validateGCodes(data: GCodesData): Record<string, string> {
    const e: Record<string, string> = {};
    if (!data.gCodeType) e.gCodeType = 'G-Code selection is required.';

    if (data.gCodeType === 'G0436') {
        const status = data.g0436.tobaccoStatus.trim();
        if (!status) e.tobaccoStatus = 'Tobacco Use Status is required.';
        else if (!TOBACCO_STATUS_RE.test(status)) e.tobaccoStatus = 'Enter a valid tobacco use status (letters only).';
        else if (status.length < 2) e.tobaccoStatus = 'Tobacco Use Status must be at least 2 characters.';
        else if (status.length > 50) e.tobaccoStatus = 'Tobacco Use Status cannot exceed 50 characters.';

        const counseling = data.g0436.counselingProvided.trim();
        if (!counseling) e.counselingProvided = 'Counseling Provided is required.';
        else if (counseling.length < 10) e.counselingProvided = 'Counseling Provided must be at least 10 characters.';
        else if (counseling.length > 500) e.counselingProvided = 'Counseling Provided cannot exceed 500 characters.';
        else if (!CLINICAL_TEXT_RE.test(counseling)) e.counselingProvided = 'Enter valid counseling notes (avoid special symbols).';

        const mins = Number(data.g0436.timeSpent);
        if (!data.g0436.timeSpent.trim() || Number.isNaN(mins)) e.timeSpent = 'Time Spent is required.';
        else if (mins < 3) e.timeSpent = 'Time must be at least 3 minutes.';
        else if (mins > 10) e.timeSpent = 'Time must not exceed 10 minutes.';

        const plan = data.g0436.plan.trim();
        if (!plan) e.plan = 'Plan is required.';
        else if (plan.length < 5) e.plan = 'Plan must be at least 5 characters.';
        else if (plan.length > 500) e.plan = 'Plan cannot exceed 500 characters.';
        else if (!CLINICAL_TEXT_RE.test(plan)) e.plan = 'Enter a valid plan (avoid special symbols).';
    } else if (data.gCodeType === 'G0442') {
        if (!data.g0442.toolUsed.trim()) e.toolUsed = 'Tool Used is required.';
        const scoreRaw = data.g0442.score.trim();
        if (!scoreRaw) e.score = 'Score is required.';
        else if (!/^[0-9]+$/.test(scoreRaw)) e.score = 'Score must be a valid number.';
        else {
            const score = Number(scoreRaw);
            const min = getG0442MinScore(data.g0442.toolUsed);
            const max = getG0442MaxScore(data.g0442.toolUsed);
            if (score < min) e.score = `Score cannot be less than ${min}.`;
            else if (score > max) e.score = `Score cannot exceed ${max}.`;
        }
        if (!data.g0442.result.trim()) e.result = 'Result is required.';
    } else if (data.gCodeType === 'G0443') {
        if (!data.g0443.positiveScreeningAddressed.trim()) {
            e.positiveScreeningAddressed = 'Positive Screening Addressed is required.';
        }
        if (!data.g0443.counselingProvided.trim()) e.counselingProvided = 'Counseling Provided is required.';
        const mins = Number(data.g0443.timeSpent);
        if (!data.g0443.timeSpent.trim() || Number.isNaN(mins)) e.timeSpent = 'Time Spent is required.';
        else if (mins > 15) e.timeSpent = 'Time must not exceed 15 minutes.';
        else if (mins < 1) e.timeSpent = 'Time must be at least 1 minute.';
    } else if (data.gCodeType === 'G0444') {
        if (!data.g0444.toolUsed.trim()) e.toolUsed = 'Tool Used is required.';
        const scoreRaw = data.g0444.score.trim();
        if (!scoreRaw) e.score = 'Score is required.';
        else if (!/^[0-9]+$/.test(scoreRaw)) e.score = 'Score must be a valid number.';
        else {
            const score = Number(scoreRaw);
            const min = getG0444MinScore(data.g0444.toolUsed);
            const max = getG0444MaxScore(data.g0444.toolUsed);
            if (score < min) e.score = `Score cannot be less than ${min}.`;
            else if (score > max) e.score = `Score cannot exceed ${max}.`;
        }
        if (!data.g0444.result.trim()) e.result = 'Result is required.';
        if (data.g0444.result === 'Positive' && !data.g0444.planIfPositive.trim()) {
            e.planIfPositive = 'Follow-up plan is required for positive depression screening results.';
        }
    }
    return e;
}
