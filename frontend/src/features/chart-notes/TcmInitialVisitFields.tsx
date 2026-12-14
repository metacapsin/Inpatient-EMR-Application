import type { TcmInitialVisitData } from './tcmInitialVisit.types';
import { TCM_CONTACT_MODE_OPTIONS, TCM_MDM_OPTIONS } from './tcmInitialVisit.types';
import { ClinicalNoteSection as Section } from './notesUi';
import { LineField, SelectField, TextField } from './structuredFieldKit';

type Props = {
    value: TcmInitialVisitData;
    onChange: (next: TcmInitialVisitData) => void;
    readOnly?: boolean;
    errors?: Record<string, string>;
};

export function TcmInitialVisitFields({ value, onChange, readOnly, errors = {} }: Props) {
    const patch = (partial: Partial<TcmInitialVisitData>) => onChange({ ...value, ...partial });

    return (
        <div>
            <Section title="1 — Hospital discharge">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <LineField
                        label="Discharging facility"
                        value={value.dischargeFacility}
                        readOnly={readOnly}
                        onChange={(v) => patch({ dischargeFacility: v })}
                    />
                    <LineField
                        label="Discharge date"
                        required
                        type="date"
                        value={value.dischargeDate}
                        readOnly={readOnly}
                        error={errors.dischargeDate}
                        onChange={(v) => patch({ dischargeDate: v })}
                    />
                    <div className="sm:col-span-2">
                        <TextField
                            label="Primary discharge diagnosis"
                            required
                            value={value.primaryDischargeDx}
                            readOnly={readOnly}
                            error={errors.primaryDischargeDx}
                            onChange={(v) => patch({ primaryDischargeDx: v })}
                        />
                    </div>
                    <SelectField
                        label="MDM / CPT level"
                        required
                        value={value.mdmLevel}
                        options={TCM_MDM_OPTIONS}
                        readOnly={readOnly}
                        error={errors.mdmLevel}
                        onChange={(v) => patch({ mdmLevel: v })}
                    />
                </div>
            </Section>
            <Section title="2 — Interactive contact (≤2 days)">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <LineField
                        label="Contact date"
                        required
                        type="date"
                        value={value.interactiveContactDate}
                        readOnly={readOnly}
                        error={errors.interactiveContactDate}
                        onChange={(v) => patch({ interactiveContactDate: v })}
                    />
                    <SelectField
                        label="Contact mode"
                        required
                        value={value.contactMode}
                        options={TCM_CONTACT_MODE_OPTIONS}
                        readOnly={readOnly}
                        error={errors.contactMode}
                        onChange={(v) => patch({ contactMode: v })}
                    />
                    <LineField
                        label="Contact with"
                        value={value.contactWith}
                        readOnly={readOnly}
                        placeholder="patient / caregiver"
                        onChange={(v) => patch({ contactWith: v })}
                    />
                    <div className="sm:col-span-2">
                        <TextField
                            label="Contact summary"
                            required
                            value={value.contactSummary}
                            readOnly={readOnly}
                            error={errors.contactSummary}
                            rows={3}
                            onChange={(v) => patch({ contactSummary: v })}
                        />
                    </div>
                </div>
            </Section>
            <Section title="3 — Clinical follow-up">
                <div className="space-y-3">
                    <TextField
                        label="Medication reconciliation"
                        required
                        value={value.medicationReconciliation}
                        readOnly={readOnly}
                        error={errors.medicationReconciliation}
                        rows={3}
                        onChange={(v) => patch({ medicationReconciliation: v })}
                    />
                    <TextField label="Interval history" value={value.intervalHistory} readOnly={readOnly} onChange={(v) => patch({ intervalHistory: v })} />
                    <TextField label="Vitals" value={value.vitals} readOnly={readOnly} rows={2} onChange={(v) => patch({ vitals: v })} />
                    <TextField label="Exam findings" value={value.examFindings} readOnly={readOnly} onChange={(v) => patch({ examFindings: v })} />
                    <TextField
                        label="Assessment & plan"
                        required
                        value={value.assessmentPlan}
                        readOnly={readOnly}
                        error={errors.assessmentPlan}
                        rows={4}
                        onChange={(v) => patch({ assessmentPlan: v })}
                    />
                    <LineField
                        label="Face-to-face visit date"
                        required
                        type="date"
                        value={value.faceToFaceDate}
                        readOnly={readOnly}
                        error={errors.faceToFaceDate}
                        onChange={(v) => patch({ faceToFaceDate: v })}
                    />
                </div>
            </Section>
        </div>
    );
}
