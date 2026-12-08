import type { HpHighComplexityData } from './hpHighComplexity.types';
import { HP_VISIT_TYPE_OPTIONS } from './hpHighComplexity.types';
import { ClinicalNoteSection as Section } from './notesUi';
import { LineField, SelectField, TextField } from './structuredFieldKit';

type Props = {
    value: HpHighComplexityData;
    onChange: (next: HpHighComplexityData) => void;
    readOnly?: boolean;
    errors?: Record<string, string>;
};

export function HpHighComplexityFields({ value, onChange, readOnly, errors = {} }: Props) {
    const patch = (partial: Partial<HpHighComplexityData>) => onChange({ ...value, ...partial });
    const patchEnc = (partial: Partial<HpHighComplexityData['encounter']>) =>
        onChange({ ...value, encounter: { ...value.encounter, ...partial } });

    return (
        <div className="space-y-0">
            <Section title="I — Encounter / CPT">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <SelectField
                        label="Visit type"
                        required
                        value={value.encounter.visitType}
                        options={HP_VISIT_TYPE_OPTIONS}
                        readOnly={readOnly}
                        error={errors.visitType}
                        onChange={(v) => patchEnc({ visitType: v })}
                    />
                    <LineField
                        label="Visit setting"
                        value={value.encounter.visitSetting}
                        readOnly={readOnly}
                        placeholder="office / home / SNF"
                        onChange={(v) => patchEnc({ visitSetting: v })}
                    />
                    <LineField
                        label="Attending physician"
                        required
                        value={value.encounter.attendingPhysician}
                        readOnly={readOnly}
                        error={errors.attendingPhysician}
                        onChange={(v) => patchEnc({ attendingPhysician: v })}
                    />
                    <LineField
                        label="Modifier"
                        value={value.encounter.modifier}
                        readOnly={readOnly}
                        placeholder="e.g. 25"
                        onChange={(v) => patchEnc({ modifier: v })}
                    />
                </div>
            </Section>
            <Section title="II — Chief complaint & HPI">
                <div className="space-y-3">
                    <TextField
                        label="Chief complaint"
                        required
                        value={value.chiefComplaint}
                        readOnly={readOnly}
                        error={errors.chiefComplaint}
                        rows={2}
                        onChange={(v) => patch({ chiefComplaint: v })}
                    />
                    <TextField
                        label="HPI"
                        required
                        value={value.hpi}
                        readOnly={readOnly}
                        error={errors.hpi}
                        rows={5}
                        onChange={(v) => patch({ hpi: v })}
                    />
                </div>
            </Section>
            <Section title="III — History">
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                    <TextField label="PMH" value={value.pmh} readOnly={readOnly} onChange={(v) => patch({ pmh: v })} />
                    <TextField label="PSH" value={value.psh} readOnly={readOnly} onChange={(v) => patch({ psh: v })} />
                    <TextField label="Medications" value={value.medications} readOnly={readOnly} onChange={(v) => patch({ medications: v })} />
                    <TextField label="Allergies" value={value.allergies} readOnly={readOnly} onChange={(v) => patch({ allergies: v })} />
                    <TextField label="Family history" value={value.familyHistory} readOnly={readOnly} onChange={(v) => patch({ familyHistory: v })} />
                    <TextField label="Social history" value={value.socialHistory} readOnly={readOnly} onChange={(v) => patch({ socialHistory: v })} />
                </div>
            </Section>
            <Section title="IV — ROS & exam">
                <div className="space-y-3">
                    <TextField
                        label="Review of systems"
                        required
                        value={value.ros}
                        readOnly={readOnly}
                        error={errors.ros}
                        rows={4}
                        placeholder="Document multiple systems (constitutional, CV, resp, neuro…)"
                        onChange={(v) => patch({ ros: v })}
                    />
                    <TextField
                        label="Physical exam"
                        required
                        value={value.physicalExam}
                        readOnly={readOnly}
                        error={errors.physicalExam}
                        rows={4}
                        onChange={(v) => patch({ physicalExam: v })}
                    />
                    <TextField label="Labs / studies" value={value.labs} readOnly={readOnly} onChange={(v) => patch({ labs: v })} />
                </div>
            </Section>
            <Section title="V — Assessment, MDM & preventive">
                <div className="space-y-3">
                    <TextField
                        label="Assessment & plan"
                        required
                        value={value.assessmentPlan}
                        readOnly={readOnly}
                        error={errors.assessmentPlan}
                        rows={5}
                        onChange={(v) => patch({ assessmentPlan: v })}
                    />
                    <TextField
                        label="MDM summary"
                        required
                        value={value.mdmSummary}
                        readOnly={readOnly}
                        error={errors.mdmSummary}
                        onChange={(v) => patch({ mdmSummary: v })}
                    />
                    <TextField label="Preventive care" value={value.preventiveCare} readOnly={readOnly} onChange={(v) => patch({ preventiveCare: v })} />
                    <TextField label="Advance care planning" value={value.advanceCarePlanning} readOnly={readOnly} onChange={(v) => patch({ advanceCarePlanning: v })} />
                </div>
            </Section>
        </div>
    );
}
