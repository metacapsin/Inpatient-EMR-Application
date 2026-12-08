import type { GCodesData } from './gCodes.types';
import {
    G0442_TOOL_OPTIONS,
    G0444_TOOL_OPTIONS,
    G_CODE_TYPE_OPTIONS,
    SCREENING_RESULT_OPTIONS,
    evaluateG0442Result,
    evaluateG0444Result,
    getG0442GeneralRangeText,
    getG0444GeneralRangeText,
} from './gCodes.types';
import { ClinicalNoteSection as Section } from './notesUi';
import { LineField, RadioGroupField, TextField } from './structuredFieldKit';

type Props = {
    value: GCodesData;
    onChange: (next: GCodesData) => void;
    readOnly?: boolean;
    errors?: Record<string, string>;
    /** Used for AUDIT-C positive thresholds (≥4 male / ≥3 female). */
    patientGender?: string | null;
};

export function GCodesFields({ value, onChange, readOnly, errors = {}, patientGender }: Props) {
    const patch = (partial: Partial<GCodesData>) => onChange({ ...value, ...partial });

    const patchG0442 = (partial: Partial<GCodesData['g0442']>, autoResult = true) => {
        const next = { ...value.g0442, ...partial };
        if (autoResult) {
            const score = Number(next.score);
            if (next.toolUsed && next.score.trim() !== '' && !Number.isNaN(score)) {
                const calc = evaluateG0442Result(next.toolUsed, score, patientGender);
                if (calc) next.result = calc;
            } else if (!next.score.trim()) {
                next.result = '';
            }
        }
        patch({ g0442: next });
    };

    const patchG0444 = (partial: Partial<GCodesData['g0444']>, autoResult = true) => {
        const next = { ...value.g0444, ...partial };
        if (autoResult) {
            const score = Number(next.score);
            if (next.toolUsed && next.score.trim() !== '' && !Number.isNaN(score)) {
                const calc = evaluateG0444Result(next.toolUsed, score);
                if (calc) next.result = calc;
            } else if (!next.score.trim()) {
                next.result = '';
            }
        }
        patch({ g0444: next });
    };

    return (
        <div>
            <Section title="G-Code selection">
                <RadioGroupField
                    label="Select G-Code"
                    required
                    name="gCodeType"
                    value={value.gCodeType}
                    options={G_CODE_TYPE_OPTIONS}
                    columns={2}
                    readOnly={readOnly}
                    error={errors.gCodeType}
                    onChange={(v) => patch({ gCodeType: v })}
                />
            </Section>

            {value.gCodeType === 'G0436' ? (
                <Section title="G0436 — Smoking cessation counseling">
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <LineField
                            label="Tobacco use status"
                            required
                            value={value.g0436.tobaccoStatus}
                            readOnly={readOnly}
                            error={errors.tobaccoStatus}
                            placeholder="Enter tobacco use status"
                            onChange={(v) => patch({ g0436: { ...value.g0436, tobaccoStatus: v } })}
                        />
                        <LineField
                            label="Time spent (minutes, 3–10)"
                            required
                            type="number"
                            value={value.g0436.timeSpent}
                            readOnly={readOnly}
                            error={errors.timeSpent}
                            placeholder="3–10"
                            onChange={(v) => patch({ g0436: { ...value.g0436, timeSpent: v } })}
                        />
                        <div className="sm:col-span-2">
                            <TextField
                                label="Counseling provided"
                                required
                                rows={4}
                                value={value.g0436.counselingProvided}
                                readOnly={readOnly}
                                error={errors.counselingProvided}
                                placeholder="Document counseling provided (risks, benefits, cessation methods)…"
                                onChange={(v) => patch({ g0436: { ...value.g0436, counselingProvided: v } })}
                            />
                        </div>
                        <div className="sm:col-span-2">
                            <TextField
                                label="Plan"
                                required
                                rows={4}
                                value={value.g0436.plan}
                                readOnly={readOnly}
                                error={errors.plan}
                                placeholder="Document plan…"
                                onChange={(v) => patch({ g0436: { ...value.g0436, plan: v } })}
                            />
                        </div>
                    </div>
                </Section>
            ) : null}

            {value.gCodeType === 'G0442' ? (
                <Section title="G0442 — Alcohol screening">
                    <div className="space-y-3">
                        <RadioGroupField
                            label="Tool used"
                            required
                            name="g0442ToolUsed"
                            value={value.g0442.toolUsed}
                            options={G0442_TOOL_OPTIONS}
                            columns={2}
                            readOnly={readOnly}
                            error={errors.toolUsed}
                            onChange={(v) => patchG0442({ toolUsed: v })}
                        />
                        <div>
                            <LineField
                                label="Score"
                                required
                                type="number"
                                value={value.g0442.score}
                                readOnly={readOnly}
                                error={errors.score}
                                placeholder="Enter score"
                                onChange={(v) => patchG0442({ score: v })}
                            />
                            {value.g0442.toolUsed ? (
                                <p className="mt-1 text-xs text-gray-500">
                                    General range: {getG0442GeneralRangeText(value.g0442.toolUsed)}
                                    {value.g0442.toolUsed === 'AUDIT-C'
                                        ? ' (≥4 Positive for males, ≥3 for females)'
                                        : value.g0442.toolUsed === 'AUDIT'
                                          ? ' (≥8 = Positive)'
                                          : ''}
                                </p>
                            ) : null}
                        </div>
                        <RadioGroupField
                            label="Result"
                            required
                            name="g0442Result"
                            value={value.g0442.result}
                            options={SCREENING_RESULT_OPTIONS}
                            columns={2}
                            readOnly={readOnly}
                            error={errors.result}
                            onChange={(v) => patchG0442({ result: v }, false)}
                        />
                    </div>
                </Section>
            ) : null}

            {value.gCodeType === 'G0443' ? (
                <Section title="G0443 — Alcohol counseling">
                    <div className="space-y-3">
                        <TextField
                            label="Positive screening addressed"
                            required
                            rows={4}
                            value={value.g0443.positiveScreeningAddressed}
                            readOnly={readOnly}
                            error={errors.positiveScreeningAddressed}
                            placeholder="Document how positive screening was addressed…"
                            onChange={(v) =>
                                patch({ g0443: { ...value.g0443, positiveScreeningAddressed: v } })
                            }
                        />
                        <TextField
                            label="Counseling provided"
                            required
                            rows={4}
                            value={value.g0443.counselingProvided}
                            readOnly={readOnly}
                            error={errors.counselingProvided}
                            placeholder="Document counseling provided…"
                            onChange={(v) => patch({ g0443: { ...value.g0443, counselingProvided: v } })}
                        />
                        <LineField
                            label="Time spent (≤15 minutes)"
                            required
                            type="number"
                            value={value.g0443.timeSpent}
                            readOnly={readOnly}
                            error={errors.timeSpent}
                            placeholder="Enter minutes (≤15)"
                            onChange={(v) => patch({ g0443: { ...value.g0443, timeSpent: v } })}
                        />
                    </div>
                </Section>
            ) : null}

            {value.gCodeType === 'G0444' ? (
                <Section title="G0444 — Depression screening">
                    <div className="space-y-3">
                        <RadioGroupField
                            label="Tool used"
                            required
                            name="g0444ToolUsed"
                            value={value.g0444.toolUsed}
                            options={G0444_TOOL_OPTIONS}
                            columns={2}
                            readOnly={readOnly}
                            error={errors.toolUsed}
                            onChange={(v) => patchG0444({ toolUsed: v })}
                        />
                        <div>
                            <LineField
                                label="Score"
                                required
                                type="number"
                                value={value.g0444.score}
                                readOnly={readOnly}
                                error={errors.score}
                                placeholder="Enter score"
                                onChange={(v) => patchG0444({ score: v })}
                            />
                            {value.g0444.toolUsed ? (
                                <p className="mt-1 text-xs text-gray-500">
                                    General range: {getG0444GeneralRangeText(value.g0444.toolUsed)}
                                    {value.g0444.toolUsed === 'PHQ-2'
                                        ? ' (≥3 = Positive)'
                                        : value.g0444.toolUsed === 'PHQ-9'
                                          ? ' (≥10 = Positive)'
                                          : ''}
                                </p>
                            ) : null}
                        </div>
                        <RadioGroupField
                            label="Result"
                            required
                            name="g0444Result"
                            value={value.g0444.result}
                            options={SCREENING_RESULT_OPTIONS}
                            columns={2}
                            readOnly={readOnly}
                            error={errors.result}
                            onChange={(v) => patchG0444({ result: v }, false)}
                        />
                        {value.g0444.result === 'Positive' ? (
                            <TextField
                                label="Plan if positive"
                                required
                                rows={4}
                                value={value.g0444.planIfPositive}
                                readOnly={readOnly}
                                error={errors.planIfPositive}
                                placeholder="Document plan if result is positive…"
                                onChange={(v) => patchG0444({ planIfPositive: v }, false)}
                            />
                        ) : null}
                    </div>
                </Section>
            ) : null}
        </div>
    );
}
