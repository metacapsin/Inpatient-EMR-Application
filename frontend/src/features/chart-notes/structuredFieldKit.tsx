import type { ReactNode, ChangeEvent } from 'react';
import { InputText } from 'primereact/inputtext';
import { InputTextarea } from 'primereact/inputtextarea';
import { Dropdown } from 'primereact/dropdown';
import { ClinicalFieldLabel } from './notesUi';

type Opt = { label: string; value: string };

export function TextField({
    label,
    required,
    value,
    onChange,
    readOnly,
    error,
    rows = 3,
    placeholder,
}: {
    label: string;
    required?: boolean;
    value: string;
    onChange: (v: string) => void;
    readOnly?: boolean;
    error?: string;
    rows?: number;
    placeholder?: string;
}) {
    return (
        <div className="min-w-0">
            <ClinicalFieldLabel required={required}>{label}</ClinicalFieldLabel>
            <InputTextarea
                className="w-full text-sm"
                rows={rows}
                autoResize
                value={value}
                disabled={readOnly}
                placeholder={placeholder}
                onChange={(e: ChangeEvent<HTMLTextAreaElement>) => onChange(e.target.value)}
            />
            {error ? <p className="mt-1 text-xs text-danger">{error}</p> : null}
        </div>
    );
}

export function LineField({
    label,
    required,
    value,
    onChange,
    readOnly,
    error,
    placeholder,
    type = 'text',
}: {
    label: string;
    required?: boolean;
    value: string;
    onChange: (v: string) => void;
    readOnly?: boolean;
    error?: string;
    placeholder?: string;
    type?: string;
}) {
    return (
        <div className="min-w-0">
            <ClinicalFieldLabel required={required}>{label}</ClinicalFieldLabel>
            <InputText
                className="w-full"
                type={type}
                value={value}
                disabled={readOnly}
                placeholder={placeholder}
                onChange={(e: ChangeEvent<HTMLInputElement>) => onChange(e.target.value)}
            />
            {error ? <p className="mt-1 text-xs text-danger">{error}</p> : null}
        </div>
    );
}

export function SelectField({
    label,
    required,
    value,
    options,
    onChange,
    readOnly,
    error,
}: {
    label: string;
    required?: boolean;
    value: string;
    options: readonly Opt[] | Opt[];
    onChange: (v: string) => void;
    readOnly?: boolean;
    error?: string;
}) {
    return (
        <div className="min-w-0">
            <ClinicalFieldLabel required={required}>{label}</ClinicalFieldLabel>
            <Dropdown
                value={value}
                options={[...options]}
                disabled={readOnly}
                className="w-full"
                appendTo={typeof document !== 'undefined' ? document.body : undefined}
                panelClassName="notes-dd-panel"
                onChange={(e) => onChange(e.value || '')}
            />
            {error ? <p className="mt-1 text-xs text-danger">{error}</p> : null}
        </div>
    );
}

export function CheckField({
    label,
    checked,
    onChange,
    readOnly,
    error,
}: {
    label: ReactNode;
    checked: boolean;
    onChange: (v: boolean) => void;
    readOnly?: boolean;
    error?: string;
}) {
    return (
        <div className="min-w-0">
            <label className="inline-flex items-start gap-2 text-sm text-gray-700 dark:text-gray-200">
                <input
                    type="checkbox"
                    className="mt-0.5"
                    checked={checked}
                    disabled={readOnly}
                    onChange={(e) => onChange(e.target.checked)}
                />
                <span>{label}</span>
            </label>
            {error ? <p className="mt-1 text-xs text-danger">{error}</p> : null}
        </div>
    );
}
