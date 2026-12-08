import type { ReactNode, ChangeEvent } from 'react';
import { useRef } from 'react';
import { InputText } from 'primereact/inputtext';
import { InputTextarea } from 'primereact/inputtextarea';
import { Dropdown } from 'primereact/dropdown';
import {
    ClinicalFieldLabel,
    notesDropdownOptionTemplate,
    notesDropdownValueTemplate,
    syncOverlayWidth,
} from './notesUi';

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
                placeholder={placeholder || `Enter ${label.toLowerCase()}`}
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
    const ddRef = useRef<Dropdown>(null);
    const onShow = () => {
        syncOverlayWidth(ddRef.current?.getElement?.() ?? null, '.notes-dd-panel-field', '--notes-dd-w');
    };

    return (
        <div className="min-w-0">
            <ClinicalFieldLabel required={required}>{label}</ClinicalFieldLabel>
            <Dropdown
                ref={ddRef}
                value={value}
                options={[...options]}
                disabled={readOnly}
                className="w-full"
                placeholder="Select"
                appendTo={typeof document !== 'undefined' ? document.body : undefined}
                panelClassName="notes-dd-panel notes-dd-panel-field"
                itemTemplate={notesDropdownOptionTemplate}
                valueTemplate={notesDropdownValueTemplate}
                onShow={onShow}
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

function splitOptionLabel(label: string): { title: string; subtitle?: string } {
    const sep = label.includes(' — ') ? ' — ' : label.includes(' – ') ? ' – ' : null;
    if (!sep) return { title: label };
    const [title, ...rest] = label.split(sep);
    const subtitle = rest.join(sep).trim();
    return subtitle ? { title: title.trim(), subtitle } : { title: label };
}

export function RadioGroupField({
    label,
    required,
    name,
    value,
    options,
    onChange,
    readOnly,
    error,
    columns = 1,
}: {
    label: string;
    required?: boolean;
    name: string;
    value: string;
    options: readonly Opt[] | Opt[];
    onChange: (v: string) => void;
    readOnly?: boolean;
    error?: string;
    /** 2 = responsive 2×2 tile grid (preferred for short option sets). */
    columns?: 1 | 2;
}) {
    const gridClass =
        columns === 2
            ? 'mt-1.5 grid grid-cols-1 gap-2.5 sm:grid-cols-2'
            : 'mt-1.5 flex flex-col gap-2';

    return (
        <div className="min-w-0">
            <ClinicalFieldLabel required={required}>{label}</ClinicalFieldLabel>
            <div className={gridClass} role="radiogroup" aria-label={label}>
                {options.map((opt) => {
                    const selected = value === opt.value;
                    const { title, subtitle } = splitOptionLabel(opt.label);
                    return (
                        <label
                            key={opt.value}
                            className={`flex min-h-[3.25rem] cursor-pointer items-start gap-2.5 rounded-lg border px-3 py-2.5 transition-colors ${
                                selected
                                    ? 'border-primary/60 bg-primary/5 ring-1 ring-primary/25 dark:border-primary/50 dark:bg-primary/15'
                                    : 'border-emr-border/80 bg-white hover:border-emr-border hover:bg-emr-canvas dark:border-white/10 dark:bg-[#0e1726] dark:hover:bg-[#161311]'
                            } ${readOnly ? 'cursor-default opacity-70' : ''}`}
                        >
                            <input
                                type="radio"
                                className="mt-1 shrink-0 accent-primary"
                                name={name}
                                value={opt.value}
                                checked={selected}
                                disabled={readOnly}
                                onChange={() => onChange(opt.value)}
                            />
                            <span className="min-w-0 leading-snug">
                                <span className="block text-sm font-semibold text-gray-900 dark:text-white">
                                    {title}
                                </span>
                                {subtitle ? (
                                    <span className="mt-0.5 block text-xs text-gray-500 dark:text-gray-400">
                                        {subtitle}
                                    </span>
                                ) : null}
                            </span>
                        </label>
                    );
                })}
            </div>
            {error ? <p className="mt-1 text-xs text-danger">{error}</p> : null}
        </div>
    );
}
