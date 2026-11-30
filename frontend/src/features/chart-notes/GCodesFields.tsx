import type { GCodesData } from './gCodes.types';
import { G_CODE_TYPE_OPTIONS } from './gCodes.types';
import { ClinicalNoteSection as Section } from './notesUi';
import { CheckField, LineField, SelectField, TextField } from './structuredFieldKit';

type Props = {
    value: GCodesData;
    onChange: (next: GCodesData) => void;
    readOnly?: boolean;
    errors?: Record<string, string>;
};

export function GCodesFields({ value, onChange, readOnly, errors = {} }: Props) {
    const patch = (partial: Partial<GCodesData>) => onChange({ ...value, ...partial });

    return (
        <div>
            <Section title="G-Code type">
                <SelectField
                    label="Preventive service code"
                    required
                    value={value.gCodeType}
                    options={G_CODE_TYPE_OPTIONS}
                    readOnly={readOnly}
                    error={errors.gCodeType}
                    onChange={(v) => patch({ gCodeType: v })}
                />
            </Section>

            {value.gCodeType === 'G0436' ? (
                <Section title="G0436 — Tobacco cessation">
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <LineField
                            label="Tobacco use status"
                            required
                            value={value.g0436.tobaccoStatus}
                            readOnly={readOnly}
                            error={errors.tobaccoStatus}
                            onChange={(v) => patch({ g0436: { ...value.g0436, tobaccoStatus: v } })}
                        />
                        <LineField
                            label="Time spent (3–10 min)"
                            required
                            type="number"
                            value={value.g0436.timeSpent}
                            readOnly={readOnly}
                            error={errors.timeSpent}
                            onChange={(v) => patch({ g0436: { ...value.g0436, timeSpent: v } })}
                        />
                        <div className="sm:col-span-2">
                            <CheckField
                                label="Counseling provided"
                                checked={value.g0436.counselingProvided}
                                readOnly={readOnly}
                                error={errors.counselingProvided}
                                onChange={(v) => patch({ g0436: { ...value.g0436, counselingProvided: v } })}
                            />
                        </div>
                        <div className="sm:col-span-2">
                            <TextField
                                label="Plan"
                                value={value.g0436.plan}
                                readOnly={readOnly}
                                onChange={(v) => patch({ g0436: { ...value.g0436, plan: v } })}
                            />
                        </div>
                    </div>
                </Section>
            ) : null}

            {value.gCodeType === 'G0442' ? (
                <Section title="G0442 — Alcohol screening">
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <LineField
                            label="Tool used"
                            required
                            value={value.g0442.toolUsed}
                            readOnly={readOnly}
                            error={errors.toolUsed}
                            placeholder="AUDIT-C, etc."
                            onChange={(v) => patch({ g0442: { ...value.g0442, toolUsed: v } })}
                        />
                        <LineField
                            label="Score"
                            required
                            value={value.g0442.score}
                            readOnly={readOnly}
                            error={errors.score}
                            onChange={(v) => patch({ g0442: { ...value.g0442, score: v } })}
                        />
                        <div className="sm:col-span-2">
                            <LineField
                                label="Result"
                                value={value.g0442.result}
                                readOnly={readOnly}
                                placeholder="Negative / Positive"
                                onChange={(v) => patch({ g0442: { ...value.g0442, result: v } })}
                            />
                        </div>
                    </div>
                </Section>
            ) : null}

            {value.gCodeType === 'G0443' ? (
                <Section title="G0443 — Brief alcohol counseling">
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <CheckField
                            label="Positive screening addressed"
                            checked={value.g0443.positiveScreeningAddressed}
                            readOnly={readOnly}
                            onChange={(v) => patch({ g0443: { ...value.g0443, positiveScreeningAddressed: v } })}
                        />
                        <CheckField
                            label="Counseling provided"
                            checked={value.g0443.counselingProvided}
                            readOnly={readOnly}
                            error={errors.counselingProvided}
                            onChange={(v) => patch({ g0443: { ...value.g0443, counselingProvided: v } })}
                        />
                        <LineField
                            label="Time spent (≤15 min)"
                            required
                            type="number"
                            value={value.g0443.timeSpent}
                            readOnly={readOnly}
                            error={errors.timeSpent}
                            onChange={(v) => patch({ g0443: { ...value.g0443, timeSpent: v } })}
                        />
                    </div>
                </Section>
            ) : null}

            {value.gCodeType === 'G0444' ? (
                <Section title="G0444 — Depression screening">
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <LineField
                            label="Tool used"
                            required
                            value={value.g0444.toolUsed}
                            readOnly={readOnly}
                            error={errors.toolUsed}
                            placeholder="PHQ-9, etc."
                            onChange={(v) => patch({ g0444: { ...value.g0444, toolUsed: v } })}
                        />
                        <LineField
                            label="Score"
                            required
                            value={value.g0444.score}
                            readOnly={readOnly}
                            error={errors.score}
                            onChange={(v) => patch({ g0444: { ...value.g0444, score: v } })}
                        />
                        <LineField
                            label="Result"
                            value={value.g0444.result}
                            readOnly={readOnly}
                            placeholder="Negative / Positive"
                            onChange={(v) => patch({ g0444: { ...value.g0444, result: v } })}
                        />
                        <div className="sm:col-span-2">
                            <TextField
                                label="Plan if positive"
                                value={value.g0444.planIfPositive}
                                readOnly={readOnly}
                                error={errors.planIfPositive}
                                onChange={(v) => patch({ g0444: { ...value.g0444, planIfPositive: v } })}
                            />
                        </div>
                    </div>
                </Section>
            ) : null}
        </div>
    );
}
