import type { GCodesData } from './gCodes.types';

function t(v: unknown) {
    return v == null ? '' : String(v).trim();
}

export function composeGCodesNote(data: GCodesData | null | undefined): string {
    if (!data) return '';
    const type = data.gCodeType || 'G-Code';
    const out: string[] = [`PREVENTIVE SERVICES — ${type}`];
    if (type === 'G0436') {
        const g = data.g0436;
        out.push(`Tobacco status: ${t(g.tobaccoStatus) || '—'}`);
        if (t(g.counselingProvided)) out.push(`Counseling provided:\n${t(g.counselingProvided)}`);
        if (t(g.timeSpent)) out.push(`Time spent: ${t(g.timeSpent)} minutes`);
        if (t(g.plan)) out.push(`Plan:\n${t(g.plan)}`);
    } else if (type === 'G0442') {
        const g = data.g0442;
        out.push(`Tool: ${t(g.toolUsed) || '—'}`);
        out.push(`Score: ${t(g.score) || '—'}`);
        if (t(g.result)) out.push(`Result: ${t(g.result)}`);
    } else if (type === 'G0443') {
        const g = data.g0443;
        if (t(g.positiveScreeningAddressed)) {
            out.push(`Positive screening addressed:\n${t(g.positiveScreeningAddressed)}`);
        }
        if (t(g.counselingProvided)) out.push(`Counseling provided:\n${t(g.counselingProvided)}`);
        if (t(g.timeSpent)) out.push(`Time spent: ${t(g.timeSpent)} minutes`);
    } else if (type === 'G0444') {
        const g = data.g0444;
        out.push(`Tool: ${t(g.toolUsed) || '—'}`);
        out.push(`Score: ${t(g.score) || '—'}`);
        if (t(g.result)) out.push(`Result: ${t(g.result)}`);
        if (t(g.planIfPositive)) out.push(`Plan if positive:\n${t(g.planIfPositive)}`);
    }
    return out.join('\n').trim();
}
