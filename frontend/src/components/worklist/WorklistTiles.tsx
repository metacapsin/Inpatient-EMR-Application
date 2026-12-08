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

interface Props {
    tiles: WorklistTile[];
    loading?: boolean;
    /** Highlights the tile whose key matches the active status tab. */
    activeKey?: string | null;
    onSelect?: (key: string) => void;
}

/** Count cards across the top of a department worklist (one per tile the endpoint returns). */
export function WorklistTiles({ tiles, loading, activeKey, onSelect }: Props) {
    if (!tiles.length && loading) {
        return (
            <div className="grid grid-cols-2 gap-2.5 sm:gap-3 lg:grid-cols-4" aria-busy>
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
        <div className={cn('grid grid-cols-2 gap-2.5 sm:gap-3', tiles.length >= 4 ? 'lg:grid-cols-4' : `lg:grid-cols-${tiles.length}`)}>
            {tiles.map((t) => {
                const tone: WorklistTone = t.tone ?? (t.value > 0 ? 'default' : 'default');
                const interactive = Boolean(onSelect);
                const active = activeKey === t.key;
                const Comp = interactive ? 'button' : 'div';
                return (
                    <Comp
                        key={t.key}
                        type={interactive ? 'button' : undefined}
                        onClick={interactive ? () => onSelect?.(t.key) : undefined}
                        aria-pressed={interactive ? active : undefined}
                        className={cn(
                            ipdKpiCardClass,
                            'text-left',
                            interactive && 'cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary/40',
                            active && 'border-primary/40 ring-1 ring-primary/30 dark:border-primary/40',
                        )}
                    >
                        <span className="text-[10.5px] font-bold uppercase tracking-[0.12em] text-emr-muted dark:text-gray-500">{t.label}</span>
                        <span className={cn('mt-1 text-2xl font-bold tabular-nums leading-none', TONE_VALUE[tone])}>{loading && t.value === 0 ? '…' : t.value}</span>
                        <span aria-hidden className={cn('absolute inset-x-0 bottom-0 h-0.5 opacity-70', TONE_BAR[tone])} />
                    </Comp>
                );
            })}
        </div>
    );
}

export default WorklistTiles;
