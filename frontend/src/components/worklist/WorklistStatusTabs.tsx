import { cn } from '@/lib/utils';

export interface WorklistStatusTab {
    key: string;
    label: string;
    /** Optional count badge (usually the matching tile's value). */
    count?: number;
}

interface Props {
    tabs: WorklistStatusTab[];
    active: string;
    onChange: (key: string) => void;
    ariaLabel?: string;
}

/** Status filter strip above the rows (maps to the endpoint's `status` query parameter). */
export function WorklistStatusTabs({ tabs, active, onChange, ariaLabel = 'Filter by status' }: Props) {
    if (!tabs.length) return null;
    return (
        <div role="tablist" aria-label={ariaLabel} className="flex flex-wrap items-center gap-1 border-b border-emr-border/80 px-3 pt-2 dark:border-white/10 sm:px-4">
            {tabs.map((t) => {
                const selected = t.key === active;
                return (
                    <button
                        key={t.key}
                        type="button"
                        role="tab"
                        aria-selected={selected}
                        onClick={() => onChange(t.key)}
                        className={cn(
                            '-mb-px inline-flex items-center gap-1.5 rounded-t-md border-b-2 px-2.5 py-1.5 text-xs font-semibold transition-colors',
                            selected
                                ? 'border-primary text-primary'
                                : 'border-transparent text-emr-muted hover:text-emr-text dark:text-gray-400 dark:hover:text-gray-200',
                        )}
                    >
                        <span>{t.label}</span>
                        {typeof t.count === 'number' ? (
                            <span
                                className={cn(
                                    'inline-flex min-w-[1.25rem] items-center justify-center rounded-full px-1.5 text-[10.5px] tabular-nums',
                                    selected ? 'bg-primary/10 text-primary' : 'bg-emr-hover text-emr-muted dark:bg-white/5 dark:text-gray-400',
                                )}
                            >
                                {t.count}
                            </span>
                        ) : null}
                    </button>
                );
            })}
        </div>
    );
}

export default WorklistStatusTabs;
