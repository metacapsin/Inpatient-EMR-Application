/** G-Codes (Preventive Services) — inpatient v1 subtype forms. */

export const G_CODES_NOTE_TYPE = 'G-Codes (Preventive Services)' as const;

export const G_CODE_TYPE_OPTIONS = [
    { label: 'G0436 — Tobacco cessation counseling', value: 'G0436' },
    { label: 'G0442 — Annual alcohol screening', value: 'G0442' },
    { label: 'G0443 — Brief alcohol counseling', value: 'G0443' },
    { label: 'G0444 — Annual depression screening', value: 'G0444' },
] as const;

export type GCodesData = {
    gCodeType: string;
    g0436: { tobaccoStatus: string; counselingProvided: boolean; timeSpent: string; plan: string };
    g0442: { toolUsed: string; score: string; result: string };
    g0443: { positiveScreeningAddressed: boolean; counselingProvided: boolean; timeSpent: string };
    g0444: { toolUsed: string; score: string; result: string; planIfPositive: string };
};

export function emptyGCodesData(): GCodesData {
    return {
        gCodeType: 'G0436',
        g0436: { tobaccoStatus: '', counselingProvided: false, timeSpent: '', plan: '' },
        g0442: { toolUsed: '', score: '', result: '' },
        g0443: { positiveScreeningAddressed: false, counselingProvided: false, timeSpent: '' },
        g0444: { toolUsed: '', score: '', result: '', planIfPositive: '' },
    };
}

export function validateGCodes(data: GCodesData): Record<string, string> {
    const e: Record<string, string> = {};
    if (!data.gCodeType) e.gCodeType = 'Select a G-code type.';
    if (data.gCodeType === 'G0436') {
        if (!data.g0436.tobaccoStatus.trim()) e.tobaccoStatus = 'Tobacco use status is required.';
        if (!data.g0436.counselingProvided) e.counselingProvided = 'Counseling must be documented.';
        const mins = Number(data.g0436.timeSpent);
        if (!data.g0436.timeSpent.trim() || Number.isNaN(mins) || mins < 3 || mins > 10) {
            e.timeSpent = 'Time spent must be 3–10 minutes for G0436.';
        }
    } else if (data.gCodeType === 'G0442') {
        if (!data.g0442.toolUsed.trim()) e.toolUsed = 'Screening tool is required.';
        if (!data.g0442.score.trim()) e.score = 'Score is required.';
    } else if (data.gCodeType === 'G0443') {
        if (!data.g0443.counselingProvided) e.counselingProvided = 'Counseling must be documented.';
        const mins = Number(data.g0443.timeSpent);
        if (!data.g0443.timeSpent.trim() || Number.isNaN(mins) || mins < 1 || mins > 15) {
            e.timeSpent = 'Counseling time must be 1–15 minutes for G0443.';
        }
    } else if (data.gCodeType === 'G0444') {
        if (!data.g0444.toolUsed.trim()) e.toolUsed = 'Screening tool is required.';
        if (!data.g0444.score.trim()) e.score = 'Score is required.';
        const positive = /positive|elevated|high/i.test(data.g0444.result);
        if (positive && !data.g0444.planIfPositive.trim()) {
            e.planIfPositive = 'Plan is required when screening is positive.';
        }
    }
    return e;
}
