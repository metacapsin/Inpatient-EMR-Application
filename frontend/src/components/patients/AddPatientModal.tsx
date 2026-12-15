import { useState } from 'react';
import { X } from 'lucide-react';
import { toast } from '@/lib/toast';
import { Link } from 'react-router-dom';
import { createPatient, type PatientRegistrationPayload } from '../../services/patient.service';

interface AddPatientModalProps {
    open: boolean;
    onClose: () => void;
    onCreated: () => void;
}

const FIELD_LABELS: Partial<Record<string, string>> = { firstName: 'First name', lastName: 'Last name', dOB: 'Date of birth', sex: 'Sex' };

const EMPTY = {
    firstName: '',
    middleName: '',
    lastName: '',
    dOB: '',
    sex: '',
    mobilePhone: '',
    email: '',
    address1: '',
    city: '',
    state: '',
    zipCode: '',
    unknownPatient: false,
};

type FormState = typeof EMPTY;

const INPUT =
    'h-10 w-full rounded-lg border border-gray-200 bg-white px-3 text-sm text-gray-900 outline-none transition focus:border-primary focus:ring-1 focus:ring-primary dark:border-white/10 dark:bg-[#1a1816] dark:text-gray-100';
const LABEL = 'mb-1 block text-xs font-semibold text-gray-600 dark:text-gray-300';

export default function AddPatientModal({ open, onClose, onCreated }: AddPatientModalProps) {
    const [form, setForm] = useState<FormState>(EMPTY);
    const [errors, setErrors] = useState<Partial<Record<keyof FormState, string>>>({});
    const [saving, setSaving] = useState(false);

    if (!open) return null;

    const set = (key: keyof FormState) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
        setForm((prev) => ({ ...prev, [key]: e.target.value }));

    const validate = (): boolean => {
        const next: Partial<Record<keyof FormState, string>> = {};
        // Unknown/unidentified patient (trauma, unresponsive arrival): name is a server-generated
        // placeholder, not collected here.
        // Date of birth and sex are required by the server for every standard registration (they key
        // age ranges, dosing and CMS code sets) — only the unidentified-patient path may omit them.
        if (!form.unknownPatient) {
            if (!form.firstName.trim()) next.firstName = 'First name is required.';
            if (!form.lastName.trim()) next.lastName = 'Last name is required.';
            if (!form.dOB) next.dOB = 'Date of birth is required.';
            if (!form.sex) next.sex = 'Sex is required.';
        }
        if (form.email.trim() && !/^\S+@\S+\.\S+$/.test(form.email.trim())) next.email = 'Enter a valid email.';
        if (form.dOB && new Date(form.dOB) > new Date()) next.dOB = 'Date of birth cannot be in the future.';
        setErrors(next);
        return Object.keys(next).length === 0;
    };

    const close = () => {
        if (saving) return;
        setForm(EMPTY);
        setErrors({});
        onClose();
    };

    const submit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!validate()) return;
        setSaving(true);
        try {
            const { unknownPatient, ...rest } = form;
            // createPatient() drops empty optional fields so the API stores NULL instead of empty strings.
            await createPatient({
                ...rest,
                registrationType: unknownPatient ? 'unknown' : 'standard',
            } as unknown as PatientRegistrationPayload);
            toast.success(unknownPatient ? 'Unidentified patient registered.' : 'Patient added.');
            setForm(EMPTY);
            setErrors({});
            onCreated();
            onClose();
        } catch (err: any) {
            // A 400 from the server's own validation names the fields — show them inline, not as a
            // "dOB: dOB is required" toast.
            const details = err?.response?.data?.details;
            if (Array.isArray(details) && details.length) {
                const next: Partial<Record<keyof FormState, string>> = {};
                for (const d of details as { path?: string; message?: string }[]) {
                    const key = String(d.path ?? '') as keyof FormState;
                    if (key in form) next[key] = FIELD_LABELS[key] ? `${FIELD_LABELS[key]} is required.` : d.message ?? 'Invalid value.';
                }
                if (Object.keys(next).length) {
                    setErrors(next);
                    toast.error('Please fix the highlighted fields.');
                    return;
                }
            }
            toast.error(err?.response?.data?.message || 'Failed to add patient.');
        } finally {
            setSaving(false);
        }
    };

    const field = (key: Exclude<keyof FormState, 'unknownPatient'>, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
        <div>
            <label className={LABEL} htmlFor={`add-patient-${key}`}>
                {label}
            </label>
            <input id={`add-patient-${key}`} className={INPUT} value={form[key]} onChange={set(key)} {...props} />
            {errors[key] ? <p className="mt-1 text-xs font-medium text-red-600">{errors[key]}</p> : null}
        </div>
    );

    return (
        <div className="fixed inset-0 z-[11000] flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true" aria-label="Add patient">
            <form
                onSubmit={submit}
                className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-xl bg-white p-5 shadow-2xl dark:bg-[#141210]"
            >
                <div className="mb-4 flex items-center justify-between">
                    <div>
                        <h2 className="text-base font-semibold text-gray-900 dark:text-white">Quick Add Patient</h2>
                        <p className="text-xs text-gray-500 dark:text-gray-400">
                            Identity and contact only.{' '}
                            <Link to="/app/patients/register" onClick={close} className="font-medium text-primary hover:underline">
                                Use full registration
                            </Link>{' '}
                            for insurance, emergency contacts and demographics.
                        </p>
                    </div>
                    <button type="button" onClick={close} className="rounded-md p-1 text-gray-500 hover:bg-gray-100 dark:hover:bg-white/10" aria-label="Close">
                        <X className="h-4 w-4" />
                    </button>
                </div>

                <label className="mb-3 flex items-start gap-2 rounded-lg border border-dashed border-gray-200 p-3 text-sm text-gray-700 dark:border-white/10 dark:text-gray-200">
                    <input
                        type="checkbox"
                        className="mt-0.5 accent-primary"
                        checked={form.unknownPatient}
                        onChange={(e) => setForm((prev) => ({ ...prev, unknownPatient: e.target.checked, firstName: '', lastName: '' }))}
                    />
                    <span>
                        <span className="font-medium">Unidentified patient</span> — trauma or unresponsive arrival. A placeholder
                        identity is generated; update the name once it's known.
                    </span>
                </label>

                <div className="grid gap-3 sm:grid-cols-3">
                    {!form.unknownPatient ? (
                        <>
                            {field('firstName', 'First name *', { autoFocus: true, maxLength: 100 })}
                            {field('middleName', 'Middle name', { maxLength: 100 })}
                            {field('lastName', 'Last name *', { maxLength: 100 })}
                        </>
                    ) : null}
                    {field('dOB', form.unknownPatient ? 'Date of birth' : 'Date of birth *', { type: 'date', max: new Date().toISOString().slice(0, 10) })}
                    <div>
                        <label className={LABEL} htmlFor="add-patient-sex">
                            {form.unknownPatient ? 'Sex' : 'Sex *'}
                        </label>
                        <select id="add-patient-sex" className={INPUT} value={form.sex} onChange={set('sex')} aria-invalid={errors.sex ? true : undefined}>
                            <option value="">Select</option>
                            <option value="M">Male</option>
                            <option value="F">Female</option>
                            <option value="O">Other</option>
                            <option value="U">Unknown</option>
                        </select>
                        {errors.sex ? <p className="mt-1 text-xs font-medium text-red-600">{errors.sex}</p> : null}
                    </div>
                    {field('mobilePhone', 'Phone', { type: 'tel', maxLength: 30 })}
                    <div className="sm:col-span-3">{field('email', 'Email', { type: 'email', maxLength: 200 })}</div>
                    <div className="sm:col-span-3">{field('address1', 'Address', { maxLength: 200 })}</div>
                    {field('city', 'City', { maxLength: 100 })}
                    {field('state', 'State', { maxLength: 50 })}
                    {field('zipCode', 'ZIP code', { maxLength: 20 })}
                </div>

                <div className="mt-5 flex justify-end gap-2">
                    <button
                        type="button"
                        onClick={close}
                        className="h-9 rounded-lg border border-gray-200 px-4 text-sm font-medium text-gray-700 hover:bg-gray-50 dark:border-white/10 dark:text-gray-200 dark:hover:bg-white/5"
                    >
                        Cancel
                    </button>
                    <button
                        type="submit"
                        disabled={saving}
                        className="h-9 rounded-lg bg-primary px-4 text-sm font-semibold text-white shadow-primary transition hover:opacity-90 disabled:opacity-60"
                    >
                        {saving ? 'Saving…' : 'Add Patient'}
                    </button>
                </div>
            </form>
        </div>
    );
}
