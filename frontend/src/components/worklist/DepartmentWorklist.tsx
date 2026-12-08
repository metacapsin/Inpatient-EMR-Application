import { type ReactNode, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, RefreshCw, type LucideIcon } from 'lucide-react';
import { usePermissions } from '../../auth/usePermissions';
import type { WorklistRowBase, WorklistTile } from '../../types/worklists';
import {
    ipdEyebrowClass,
    ipdModuleCardClass,
    ipdPageHeaderClass,
    ipdPageSubtitleClass,
    ipdPageTitleClass,
    ipdShellClass,
} from '../../styles/ipdDashboardClasses';
import { cn } from '@/lib/utils';
import { WorklistTiles } from './WorklistTiles';
import { WorklistStatusTabs, type WorklistStatusTab } from './WorklistStatusTabs';

export interface WorklistColumn<Row extends WorklistRowBase> {
    key: string;
    header: string;
    /** Cell renderer; defaults to the row field named `key`. */
    render?: (row: Row) => ReactNode;
    className?: string;
    /** Hide below the `md` breakpoint to keep phone layouts readable. */
    hideOnMobile?: boolean;
}

export interface WorklistRowAction<Row extends WorklistRowBase> {
    key: string;
    label: string;
    /** Link target (existing screen). Omitted → `onClick`. */
    to?: string;
    onClick?: (row: Row) => void;
    icon?: LucideIcon;
    /** Permission key(s) the signed-in role needs to see this action (any-of). */
    permission?: string | readonly string[];
    tone?: 'default' | 'primary' | 'danger';
}

export interface DepartmentWorklistProps<Row extends WorklistRowBase> {
    eyebrow: string;
    title: string;
    subtitle?: string;
    tiles: WorklistTile[];
    columns: WorklistColumn<Row>[];
    rows: Row[];
    statusTabs?: WorklistStatusTab[];
    activeStatus?: string;
    onStatusChange?: (key: string) => void;
    /** When a tile key matches a status tab key, clicking the tile selects that tab. */
    tileSelectsTab?: boolean;
    rowActions?: (row: Row) => WorklistRowAction<Row>[];
    /** Chart link for the row (used for the identity cell). Only rendered when the role holds `patients.view`. */
    rowHref?: (row: Row) => string | null;
    emptyText?: string;
    loading?: boolean;
    error?: string | null;
    onRefresh?: () => void;
    /** Optional "Assign to me" affordance (Phase C wires the write); hidden when omitted. */
    onAssignToMe?: (row: Row) => void;
    headerActions?: ReactNode;
    /** Extra content between the tiles and the table (e.g. a unit section). */
    children?: ReactNode;
    dataUpdatedAt?: number;
}

export function formatAge(minutes: number | null | undefined): string {
    if (minutes === null || minutes === undefined) return '—';
    if (minutes < 60) return `${minutes} min`;
    const h = Math.floor(minutes / 60);
    if (h < 48) return `${h} h ${minutes % 60 ? `${minutes % 60} min` : ''}`.trim();
    return `${Math.floor(h / 24)} d`;
}

export function ageTone(minutes: number | null | undefined, warnAfter = 60, dangerAfter = 240): string {
    if (minutes === null || minutes === undefined) return 'text-emr-muted dark:text-gray-400';
    if (minutes >= dangerAfter) return 'text-red-600 dark:text-red-400';
    if (minutes >= warnAfter) return 'text-amber-700 dark:text-amber-300';
    return 'text-emr-text dark:text-gray-200';
}

const PRIORITY_CLASS: Record<string, string> = {
    stat: 'bg-red-50 text-red-700 ring-red-200 dark:bg-red-950/40 dark:text-red-300 dark:ring-red-900/50',
    urgent: 'bg-amber-50 text-amber-800 ring-amber-200 dark:bg-amber-950/30 dark:text-amber-300 dark:ring-amber-900/50',
    high: 'bg-amber-50 text-amber-800 ring-amber-200 dark:bg-amber-950/30 dark:text-amber-300 dark:ring-amber-900/50',
};

export function PriorityBadge({ value }: { value: string | null | undefined }) {
    if (!value) return <span className="text-emr-muted">—</span>;
    const cls = PRIORITY_CLASS[value.toLowerCase()] ?? 'bg-emr-hover text-emr-text ring-emr-border dark:bg-white/5 dark:text-gray-300 dark:ring-white/10';
    return <span className={cn('inline-flex rounded-full px-2 py-0.5 text-[10.5px] font-bold uppercase tracking-wide ring-1', cls)}>{value}</span>;
}

export function StatusChip({ value, tone = 'default' }: { value: string; tone?: 'default' | 'info' | 'warning' | 'danger' | 'success' }) {
    const map = {
        default: 'bg-emr-hover text-emr-text dark:bg-white/5 dark:text-gray-300',
        info: 'bg-blue-50 text-blue-800 dark:bg-blue-950/40 dark:text-blue-300',
        warning: 'bg-amber-50 text-amber-800 dark:bg-amber-950/30 dark:text-amber-300',
        danger: 'bg-red-50 text-red-700 dark:bg-red-950/40 dark:text-red-300',
        success: 'bg-emerald-50 text-emerald-800 dark:bg-emerald-950/35 dark:text-emerald-300',
    } as const;
    return <span className={cn('inline-flex rounded-md px-2 py-0.5 text-[11px] font-semibold', map[tone])}>{value}</span>;
}

/** Identity cell: name + MRN + bed, linking to the chart when the role may open it. */
export function PatientCell({ row, href }: { row: WorklistRowBase; href: string | null }) {
    const name = row.patientName ?? 'Patient';
    const sub = [row.mrn, row.location].filter(Boolean).join(' · ');
    const inner = (
        <>
            <span className="block truncate font-semibold text-emr-text dark:text-gray-100">{row.patientName ? name : row.location ?? 'Bed'}</span>
            {sub ? <span className="block truncate text-[11px] text-emr-muted dark:text-gray-400">{sub}</span> : null}
        </>
    );
    return href ? (
        <Link to={href} className="block min-w-0 hover:text-primary">
            {inner}
        </Link>
    ) : (
        <span className="block min-w-0">{inner}</span>
    );
}

function ActionLink<Row extends WorklistRowBase>({ action, row }: { action: WorklistRowAction<Row>; row: Row }) {
    const cls = cn(
        'inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-semibold transition-colors',
        action.tone === 'primary'
            ? 'border-primary/30 bg-primary/5 text-primary hover:bg-primary/10'
            : action.tone === 'danger'
              ? 'border-red-200 text-red-700 hover:bg-red-50 dark:border-red-900/50 dark:text-red-300'
              : 'border-emr-border/90 text-emr-text hover:border-primary/30 hover:text-primary dark:border-white/10 dark:text-gray-200',
    );
    const Icon = action.icon;
    const body = (
        <>
            {Icon ? <Icon className="h-3.5 w-3.5" aria-hidden /> : null}
            <span>{action.label}</span>
        </>
    );
    if (action.to) {
        return (
            <Link to={action.to} className={cls}>
                {body}
            </Link>
        );
    }
    return (
        <button type="button" className={cls} onClick={() => action.onClick?.(row)}>
            {body}
        </button>
    );
}

/**
 * The one component every department portal renders (plan §3 B0): count tiles, status tabs, a
 * table of rows with existing-screen actions, and an empty / error state. Read-only by design.
 */
export function DepartmentWorklist<Row extends WorklistRowBase>(props: DepartmentWorklistProps<Row>) {
    const {
        eyebrow, title, subtitle, tiles, columns, rows, statusTabs, activeStatus, onStatusChange, tileSelectsTab = true,
        rowActions, rowHref, emptyText = 'Nothing waiting right now.', loading, error, onRefresh, onAssignToMe, headerActions, children, dataUpdatedAt,
    } = props;
    const { can, canAny } = usePermissions();
    const canOpenChart = can('patients.view');
    const tabKeys = useMemo(() => new Set((statusTabs ?? []).map((t) => t.key)), [statusTabs]);
    const updated = dataUpdatedAt ? new Date(dataUpdatedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : null;

    return (
        <div className={ipdShellClass}>
            <div className={ipdPageHeaderClass}>
                <div className="min-w-0">
                    <p className={ipdEyebrowClass}>{eyebrow}</p>
                    <h1 className={ipdPageTitleClass}>{title}</h1>
                    {subtitle ? <p className={`${ipdPageSubtitleClass} mt-0.5`}>{subtitle}</p> : null}
                </div>
                <div className="flex shrink-0 items-center gap-2">
                    {headerActions}
                    {updated ? <span className="hidden text-[11px] text-emr-muted sm:inline dark:text-gray-500">Updated {updated}</span> : null}
                    {onRefresh ? (
                        <button
                            type="button"
                            onClick={onRefresh}
                            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-emr-border/90 text-emr-muted hover:text-primary dark:border-white/10"
                            aria-label="Refresh"
                            title="Refresh"
                        >
                            <RefreshCw className={cn('h-3.5 w-3.5', loading && 'animate-spin')} aria-hidden />
                        </button>
                    ) : null}
                </div>
            </div>

            <WorklistTiles
                tiles={tiles}
                loading={loading}
                activeKey={tileSelectsTab ? activeStatus ?? null : null}
                onSelect={tileSelectsTab && onStatusChange ? (k) => (tabKeys.has(k) ? onStatusChange(k) : undefined) : undefined}
            />

            {children}

            <section className={cn(ipdModuleCardClass, 'min-h-[240px]')} aria-busy={loading || undefined}>
                {statusTabs && statusTabs.length && onStatusChange ? (
                    <WorklistStatusTabs tabs={statusTabs} active={activeStatus ?? statusTabs[0].key} onChange={onStatusChange} />
                ) : null}

                {error ? (
                    <div className="m-4 flex items-start gap-2 rounded-lg border border-red-200/80 bg-red-50 px-3 py-2 text-xs text-red-900 dark:border-red-900/40 dark:bg-red-950/30 dark:text-red-200" role="alert">
                        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
                        <span>{error}</span>
                    </div>
                ) : null}

                <div className="min-h-0 flex-1 overflow-auto">
                    <table className="w-full min-w-[640px] border-separate border-spacing-0 text-left text-xs">
                        <thead className="sticky top-0 z-10 bg-[#faf9f7] dark:bg-[#1c1916]">
                            <tr>
                                {columns.map((c) => (
                                    <th
                                        key={c.key}
                                        scope="col"
                                        className={cn(
                                            'border-b border-emr-border/80 px-3 py-2 text-[10.5px] font-bold uppercase tracking-[0.1em] text-emr-muted dark:border-white/10 dark:text-gray-500',
                                            c.hideOnMobile && 'hidden md:table-cell',
                                            c.className,
                                        )}
                                    >
                                        {c.header}
                                    </th>
                                ))}
                                {rowActions || onAssignToMe ? (
                                    <th scope="col" className="border-b border-emr-border/80 px-3 py-2 text-right text-[10.5px] font-bold uppercase tracking-[0.1em] text-emr-muted dark:border-white/10 dark:text-gray-500">
                                        Actions
                                    </th>
                                ) : null}
                            </tr>
                        </thead>
                        <tbody>
                            {rows.length === 0 ? (
                                <tr>
                                    <td colSpan={columns.length + (rowActions || onAssignToMe ? 1 : 0)} className="px-3 py-12 text-center text-sm text-emr-muted dark:text-gray-400">
                                        {loading && !error ? 'Loading…' : emptyText}
                                    </td>
                                </tr>
                            ) : (
                                rows.map((row) => {
                                    const href = canOpenChart && rowHref ? rowHref(row) : null;
                                    const actions = (rowActions ? rowActions(row) : []).filter((a) => !a.permission || canAny(a.permission));
                                    return (
                                        <tr key={row.id} className="group align-top hover:bg-emr-hover/60 dark:hover:bg-white/[0.03]">
                                            {columns.map((c) => (
                                                <td
                                                    key={c.key}
                                                    className={cn('border-b border-emr-border/60 px-3 py-2 text-emr-text dark:border-white/5 dark:text-gray-200', c.hideOnMobile && 'hidden md:table-cell', c.className)}
                                                >
                                                    {c.key === 'patient' && !c.render ? <PatientCell row={row} href={href} /> : c.render ? c.render(row) : String((row as unknown as Record<string, unknown>)[c.key] ?? '—')}
                                                </td>
                                            ))}
                                            {rowActions || onAssignToMe ? (
                                                <td className="border-b border-emr-border/60 px-3 py-2 text-right dark:border-white/5">
                                                    <div className="flex flex-wrap justify-end gap-1">
                                                        {onAssignToMe ? (
                                                            <button type="button" onClick={() => onAssignToMe(row)} className="inline-flex rounded-md border border-emr-border/90 px-2 py-1 text-[11px] font-semibold text-emr-text hover:text-primary dark:border-white/10 dark:text-gray-200">
                                                                Assign to me
                                                            </button>
                                                        ) : null}
                                                        {actions.map((a) => (
                                                            <ActionLink key={a.key} action={a} row={row} />
                                                        ))}
                                                    </div>
                                                </td>
                                            ) : null}
                                        </tr>
                                    );
                                })
                            )}
                        </tbody>
                    </table>
                </div>
            </section>
        </div>
    );
}

export default DepartmentWorklist;
