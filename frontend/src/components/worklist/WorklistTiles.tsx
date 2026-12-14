import type { WorklistTile, WorklistTone } from '../../types/worklists';
import { ipdKpiCardClass } from '../../styles/ipdDashboardClasses';
import { cn } from '@/lib/utils';

const TONE_VALUE: Record<WorklistTone, string> = {
    default: 'text-emr-text dark:text-white',
    info: 'text-emr-info dark:text-blue-300',
    warning: 'text-amber-700 dark:text-amber-300',
    danger: 'text-red-700 dark:text-red-300',
    success: 'text-emr-success dark:text-emerald-300',
};

const TONE_BAR: Record<WorklistTone, string> = {
    default: 'bg-emr-border',
    info: 'bg-emr-info',
    warning: 'bg-amber-500',
    danger: 'bg-red-500',
    success: 'bg-emr-success',
};

/** Static class map: Tailwind cannot see dynamically built class names. */
const GRID_COLS: Record<number, string> = { 1: 'lg:grid-cols-1', 2: 'lg:grid-cols-2', 3: 'lg:grid-cols-3' };

interface Props {
    tiles: WorklistTile[];
    /** First load (no data yet): render the skeleton. */
    loading?: boolean;
    /** Highlights the tile whose key matches the active status tab. */
    activeKey?: string | null;
    /** Only tiles whose key is in this set become buttons; the rest are plain cards. */
    selectableKeys?: ReadonlySet<string>;
    onSelect?: (key: string) => void;
}

/** Count cards across the top of a department worklist (one per tile the endpoint returns). */
export function WorklistTiles({ tiles, loading, activeKey, selectableKeys, onSelect }: Props) {
    if (!tiles.length && loading) {
        return (
            <div className="grid grid-cols-2 gap-2.5 sm:gap-3 lg:grid-cols-4" aria-busy aria-label="Loading counts">
                {Array.from({ length: 4 }).map((_, i) => (
                    <div key={i} className={cn(ipdKpiCardClass, 'animate-pulse')}>
                        <div className="h-3 w-24 rounded bg-emr-hover dark:bg-white/10" />
                        <div className="mt-3 h-7 w-12 rounded bg-emr-hover dark:bg-white/10" />
                    </div>
                ))}
            </div>
        );
    }
    if (!tiles.length) return null;
    return (
        <div className={cn('grid grid-cols-2 gap-2.5 sm:gap-3', tiles.length >= 4 ? 'lg:grid-cols-4' : GRID_COLS[tiles.length])} role="list" aria-label="Summary counts">
            {tiles.map((t) => {
                const tone: WorklistTone = t.tone ?? 'default';
                const interactive = Boolean(onSelect) && (selectableKeys ? selectableKeys.has(t.key) : true);
                const active = activeKey === t.key;
                const body = (
                    <>
                        <span className="text-[10.5px] font-bold uppercase tracking-[0.12em] text-emr-muted dark:text-gray-500">{t.label}</span>
                        <span className={cn('mt-1 text-2xl font-bold tabular-nums leading-none', TONE_VALUE[tone])}>{t.value}</span>
                        <span aria-hidden className={cn('absolute inset-x-0 bottom-0 h-0.5 opacity-70', TONE_BAR[tone])} />
                    </>
                );
                return interactive ? (
                    <button
                        key={t.key}
                        type="button"
                        role="listitem"
                        onClick={() => onSelect?.(t.key)}
                        aria-pressed={active}
                        aria-label={`${t.label}: ${t.value}. Show these rows`}
                        className={cn(
                            ipdKpiCardClass,
                            'cursor-pointer text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary/40',
                            active && 'border-primary/40 ring-1 ring-primary/30 dark:border-primary/40',
                        )}
                    >
                        {body}
                    </button>
                ) : (
                    <div key={t.key} role="listitem" className={cn(ipdKpiCardClass, 'text-left')} aria-label={`${t.label}: ${t.value}`}>
                        {body}
                    </div>
                );
            })}
        </div>
    );
}

export default WorklistTiles;
