import type { CcmOffice99487Data } from './ccmOffice99487.types';
import { ClinicalNoteSection as Section } from './notesUi';
import { CheckField, LineField, SelectField, TextField } from './structuredFieldKit';

type Props = {
    value: CcmOffice99487Data;
    onChange: (next: CcmOffice99487Data) => void;
    readOnly?: boolean;
    errors?: Record<string, string>;
};

const DOC_BY = [
    { label: 'Physician', value: 'physician' },
    { label: 'Clinical staff', value: 'staff' },
];
const SETTINGS = [
    { label: 'Office', value: 'office' },
    { label: 'SNF', value: 'snf' },
];

export function CcmOffice99487Fields({ value, onChange, readOnly, errors = {} }: Props) {
    const patch = (partial: Partial<CcmOffice99487Data>) => onChange({ ...value, ...partial });

    return (
        <div>
            <Section title="1 — Consent & setting">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <SelectField label="Documented by" value={value.documentedBy} options={DOC_BY} readOnly={readOnly} onChange={(v) => patch({ documentedBy: v })} />
                    <SelectField label="Setting" value={value.setting} options={SETTINGS} readOnly={readOnly} onChange={(v) => patch({ setting: v })} />
                    <CheckField
                        label="Patient consent obtained for CCM services"
                        checked={value.consentObtained}
                        readOnly={readOnly}
                        error={errors.consentObtained}
                        onChange={(v) => patch({ consentObtained: v })}
                    />
                    <LineField
                        label="Consent date"
                        required={value.consentObtained}
                        type="date"
                        value={value.consentDate}
                        readOnly={readOnly}
                        error={errors.consentDate}
                        onChange={(v) => patch({ consentDate: v })}
                    />
                </div>
            </Section>
            <Section title="2 — Conditions & history">
                <div className="space-y-3">
                    <TextField
                        label="Chronic conditions (≥2, comma or line separated)"
                        required
                        value={value.chronicConditions}
                        readOnly={readOnly}
                        error={errors.chronicConditions}
                        placeholder="e.g. CHF&#10;Diabetes mellitus type 2"
                        onChange={(v) => patch({ chronicConditions: v })}
                    />
                    <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                        <TextField label="Medications" value={value.medications} readOnly={readOnly} onChange={(v) => patch({ medications: v })} />
                        <TextField label="Allergies" value={value.allergies} readOnly={readOnly} onChange={(v) => patch({ allergies: v })} />
                    </div>
                    <TextField label="SDOH notes" value={value.sdohNotes} readOnly={readOnly} onChange={(v) => patch({ sdohNotes: v })} />
                </div>
            </Section>
            <Section title="3 — Care plan & education">
                <div className="space-y-3">
                    <TextField
                        label="Care plan goals"
                        required={!value.carePlanProblems.trim()}
                        value={value.carePlanGoals}
                        readOnly={readOnly}
                        error={errors.carePlanGoals}
                        onChange={(v) => patch({ carePlanGoals: v })}
                    />
                    <TextField label="Care plan problems" value={value.carePlanProblems} readOnly={readOnly} onChange={(v) => patch({ carePlanProblems: v })} />
                    <TextField
                        label="Education / self-management"
                        required
                        value={value.education}
                        readOnly={readOnly}
                        error={errors.education}
                        onChange={(v) => patch({ education: v })}
                    />
                    <TextField label="Preventive gaps" value={value.preventiveGaps} readOnly={readOnly} onChange={(v) => patch({ preventiveGaps: v })} />
                    <TextField label="Advance care planning" value={value.advanceCarePlanning} readOnly={readOnly} onChange={(v) => patch({ advanceCarePlanning: v })} />
                </div>
            </Section>
            <Section title="4 — Time & attestation (99487)">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <LineField
                        label="Total minutes"
                        required
                        type="number"
                        value={value.totalMinutes}
                        readOnly={readOnly}
                        error={errors.totalMinutes}
                        placeholder="≥ 60"
                        onChange={(v) => patch({ totalMinutes: v })}
                    />
                    <div className="sm:col-span-2">
                        <TextField label="Complexity / MDM attestation" value={value.complexityAttestation} readOnly={readOnly} onChange={(v) => patch({ complexityAttestation: v })} />
                    </div>
                    <div className="sm:col-span-2">
                        <TextField
                            label="Physician attestation"
                            required
                            value={value.physicianAttestation}
                            readOnly={readOnly}
                            error={errors.physicianAttestation}
                            onChange={(v) => patch({ physicianAttestation: v })}
                        />
                    </div>
                </div>
            </Section>
        </div>
    );
}
