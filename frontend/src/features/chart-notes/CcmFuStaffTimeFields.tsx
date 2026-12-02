import type { CcmFuStaffTimeData } from './ccmFuStaffTime.types';
import { CCM_CPT_OPTIONS } from './ccmFuStaffTime.types';
import { ClinicalNoteSection as Section } from './notesUi';
import { CheckField, LineField, SelectField, TextField } from './structuredFieldKit';

type Props = {
    value: CcmFuStaffTimeData;
    onChange: (next: CcmFuStaffTimeData) => void;
    readOnly?: boolean;
    errors?: Record<string, string>;
};

export function CcmFuStaffTimeFields({ value, onChange, readOnly, errors = {} }: Props) {
    const patch = (partial: Partial<CcmFuStaffTimeData>) => onChange({ ...value, ...partial });

    return (
        <div>
            <Section title="1 — Enrollment & billing">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <LineField
                        label="Billing month"
                        required
                        value={value.billingMonth}
                        readOnly={readOnly}
                        error={errors.billingMonth}
                        placeholder="YYYY-MM"
                        onChange={(v) => patch({ billingMonth: v })}
                    />
                    <SelectField
                        label="Billing CPT"
                        required
                        value={value.billingCpt}
                        options={CCM_CPT_OPTIONS}
                        readOnly={readOnly}
                        error={errors.billingCpt}
                        onChange={(v) => patch({ billingCpt: v })}
                    />
                    <LineField
                        label="Treating physician"
                        required
                        value={value.treatingPhysician}
                        readOnly={readOnly}
                        error={errors.treatingPhysician}
                        onChange={(v) => patch({ treatingPhysician: v })}
                    />
                    <LineField
                        label="Care manager"
                        required
                        value={value.careManager}
                        readOnly={readOnly}
                        error={errors.careManager}
                        onChange={(v) => patch({ careManager: v })}
                    />
                </div>
                <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
                    <CheckField
                        label="Consent on file"
                        checked={value.eligConsentOnFile}
                        readOnly={readOnly}
                        error={errors.eligConsentOnFile}
                        onChange={(v) => patch({ eligConsentOnFile: v })}
                    />
                    <CheckField
                        label="≥2 chronic conditions"
                        checked={value.eligChronicConditions}
                        readOnly={readOnly}
                        error={errors.eligChronicConditions}
                        onChange={(v) => patch({ eligChronicConditions: v })}
                    />
                    <CheckField
                        label="Care plan reviewed"
                        checked={value.eligCarePlanReviewed}
                        readOnly={readOnly}
                        error={errors.eligCarePlanReviewed}
                        onChange={(v) => patch({ eligCarePlanReviewed: v })}
                    />
                </div>
            </Section>
            <Section title="2 — Clinical coordination">
                <div className="space-y-3">
                    <TextField
                        label="Qualifying chronic conditions"
                        required
                        value={value.chronicConditions}
                        readOnly={readOnly}
                        error={errors.chronicConditions}
                        onChange={(v) => patch({ chronicConditions: v })}
                    />
                    <TextField
                        label="Patient / caregiver contacts"
                        value={value.contactsSummary}
                        readOnly={readOnly}
                        error={errors.contactsSummary}
                        onChange={(v) => patch({ contactsSummary: v })}
                    />
                    <TextField label="Medication review" value={value.medicationReview} readOnly={readOnly} onChange={(v) => patch({ medicationReview: v })} />
                    <TextField label="Care plan review" value={value.carePlanReview} readOnly={readOnly} onChange={(v) => patch({ carePlanReview: v })} />
                    <TextField label="Education provided" value={value.educationProvided} readOnly={readOnly} onChange={(v) => patch({ educationProvided: v })} />
                    <TextField label="Referrals / coordination" value={value.referrals} readOnly={readOnly} onChange={(v) => patch({ referrals: v })} />
                </div>
            </Section>
            <Section title="3 — Time & oversight">
                <div className="space-y-3">
                    <TextField
                        label="Time log"
                        required={!value.totalMinutes.trim()}
                        value={value.timeLog}
                        readOnly={readOnly}
                        error={errors.timeLog}
                        rows={4}
                        placeholder="Date · activity · minutes"
                        onChange={(v) => patch({ timeLog: v })}
                    />
                    <LineField
                        label="Total minutes"
                        type="number"
                        value={value.totalMinutes}
                        readOnly={readOnly}
                        error={errors.totalMinutes}
                        onChange={(v) => patch({ totalMinutes: v })}
                    />
                    <TextField label="Physician oversight" value={value.physicianOversight} readOnly={readOnly} onChange={(v) => patch({ physicianOversight: v })} />
                </div>
            </Section>
        </div>
    );
}
