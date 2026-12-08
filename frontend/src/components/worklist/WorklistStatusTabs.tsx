import { useRef, type KeyboardEvent } from 'react';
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
    /** id of the element the tabs control (the rows region), for `aria-controls`. */
    controlsId?: string;
}

/**
 * Status filter strip above the rows (maps to the endpoint's `status` / `tab` query parameter).
 * Real WAI-ARIA tab semantics: one tab stop, Arrow / Home / End move and select, `aria-controls`
 * points at the rows region.
 */
export function WorklistStatusTabs({ tabs, active, onChange, ariaLabel = 'Filter by status', controlsId }: Props) {
    const refs = useRef<(HTMLButtonElement | null)[]>([]);
    if (!tabs.length) return null;
    const activeIndex = Math.max(0, tabs.findIndex((t) => t.key === active));

    const move = (e: KeyboardEvent<HTMLButtonElement>, from: number) => {
        let to = from;
        if (e.key === 'ArrowRight') to = (from + 1) % tabs.length;
        else if (e.key === 'ArrowLeft') to = (from - 1 + tabs.length) % tabs.length;
        else if (e.key === 'Home') to = 0;
        else if (e.key === 'End') to = tabs.length - 1;
        else return;
        e.preventDefault();
        onChange(tabs[to].key);
        refs.current[to]?.focus();
    };

    return (
        <div role="tablist" aria-label={ariaLabel} className="flex flex-wrap items-center gap-1 border-b border-emr-border/80 px-3 pt-2 dark:border-white/10 sm:px-4">
            {tabs.map((t, i) => {
                const selected = i === activeIndex;
                return (
                    <button
                        key={t.key}
                        ref={(el) => {
                            refs.current[i] = el;
                        }}
                        type="button"
                        role="tab"
                        id={controlsId ? `${controlsId}-tab-${t.key}` : undefined}
                        aria-selected={selected}
                        aria-controls={controlsId}
                        tabIndex={selected ? 0 : -1}
                        onClick={() => onChange(t.key)}
                        onKeyDown={(e) => move(e, i)}
                        className={cn(
                            '-mb-px inline-flex items-center gap-1.5 rounded-t-md border-b-2 px-2.5 py-1.5 text-xs font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary/40',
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
                                aria-label={`${t.count} items`}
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
