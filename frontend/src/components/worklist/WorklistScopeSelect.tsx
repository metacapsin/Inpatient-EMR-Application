interface Option {
    id: string;
    name: string;
}

interface Props {
    value: string | undefined;
    onChange: (id: string | undefined) => void;
    options: Option[];
    allLabel: string;
    label?: string;
}

/** Small unit/ward selector used in worklist headers (Phase D2 nurse unit scoping). */
export function WorklistScopeSelect({ value, onChange, options, allLabel, label = 'Unit' }: Props) {
    return (
        <label className="flex items-center gap-1.5 text-[11px] font-semibold text-emr-muted dark:text-gray-400">
            {label}
            <select
                value={value ?? ''}
                onChange={(e) => onChange(e.target.value || undefined)}
                aria-label={label}
                className="rounded-md border border-emr-border/90 bg-white px-2 py-1 text-xs text-emr-text dark:border-white/10 dark:bg-[#1c1916] dark:text-gray-200"
            >
                <option value="">{allLabel}</option>
                {options.map((o) => (
                    <option key={o.id} value={o.id}>
                        {o.name}
                    </option>
                ))}
            </select>
        </label>
    );
}
