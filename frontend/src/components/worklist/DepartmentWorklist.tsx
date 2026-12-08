import { type ReactNode, useId, useMemo } from 'react';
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
    /** Hide below the `md` breakpoint (table) — the phone card layout still shows it. */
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
    /** First load / tab change with no rows to show yet (skeleton + "Loading…"). */
    loading?: boolean;
    /** Background refetch in progress (small spinner only; the rows stay put). */
    refreshing?: boolean;
    /** Server stopped at its row limit; the page says so instead of silently dropping rows. */
    truncated?: boolean;
    error?: string | null;
    onRefresh?: () => void;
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

/** Identity cell: name + MRN + bed, linking to the chart when the role may open it. Status-only rows show the bed once. */
export function PatientCell({ row, href }: { row: WorklistRowBase; href: string | null }) {
    const primary = row.patientName ?? row.location ?? 'Bed';
    const sub = row.patientName ? [row.mrn, row.location].filter(Boolean).join(' · ') : null;
    const inner = (
        <>
            <span className="block truncate font-semibold text-emr-text dark:text-gray-100">{primary}</span>
            {sub ? <span className="block truncate text-[11px] text-emr-muted dark:text-gray-400">{sub}</span> : null}
        </>
    );
    return href ? (
        <Link to={href} className="block min-w-0 rounded-sm hover:text-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary/40">
            {inner}
        </Link>
    ) : (
        <span className="block min-w-0">{inner}</span>
    );
}

const ACTION_BASE = 'inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary/40';

function ActionLink<Row extends WorklistRowBase>({ action, row }: { action: WorklistRowAction<Row>; row: Row }) {
    const cls = cn(
        ACTION_BASE,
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

function cell<Row extends WorklistRowBase>(c: WorklistColumn<Row>, row: Row, href: string | null): ReactNode {
    if (c.key === 'patient' && !c.render) return <PatientCell row={row} href={href} />;
    if (c.render) return c.render(row);
    return String((row as unknown as Record<string, unknown>)[c.key] ?? '—');
}

/**
 * The one component every department portal renders (plan §3 B0): count tiles, status tabs, rows
 * (a table from `md` up, stacked cards on phones) with existing-screen actions, and empty / error /
 * truncation states. Read-only by design.
 */
export function DepartmentWorklist<Row extends WorklistRowBase>(props: DepartmentWorklistProps<Row>) {
    const {
        eyebrow, title, subtitle, tiles, columns, rows, statusTabs, activeStatus, onStatusChange, tileSelectsTab = true,
        rowActions, rowHref, emptyText = 'Nothing waiting right now.', loading, refreshing, truncated, error, onRefresh, headerActions, children, dataUpdatedAt,
    } = props;
    const { can, canAny } = usePermissions();
    const canOpenChart = can('patients.view');
    const regionId = useId();
    const tabKeys = useMemo(() => new Set((statusTabs ?? []).map((t) => t.key)), [statusTabs]);
    const updated = dataUpdatedAt ? new Date(dataUpdatedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : null;
    const hasTabs = Boolean(statusTabs && statusTabs.length && onStatusChange);
    const activeTab = hasTabs ? activeStatus ?? statusTabs![0].key : undefined;
    const actionsFor = (row: Row) => (rowActions ? rowActions(row) : []).filter((a) => !a.permission || canAny(a.permission));
    const hasActions = Boolean(rowActions);
    const busy = loading || refreshing;

    return (
        <div className={ipdShellClass}>
            <div className={ipdPageHeaderClass}>
                <div className="min-w-0">
                    <p className={ipdEyebrowClass}>{eyebrow}</p>
                    <h1 className={ipdPageTitleClass}>{title}</h1>
                    {subtitle ? <p className={`${ipdPageSubtitleClass} mt-0.5`}>{subtitle}</p> : null}
                </div>
                <div className="flex shrink-0 flex-wrap items-center gap-2">
                    {headerActions}
                    {updated ? (
                        <span className="text-[11px] text-emr-muted dark:text-gray-500" aria-live="polite">
                            Updated {updated}
                        </span>
                    ) : null}
                    {onRefresh ? (
                        <button
                            type="button"
                            onClick={onRefresh}
                            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-emr-border/90 text-emr-muted hover:text-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary/40 dark:border-white/10"
                            aria-label={busy ? 'Refreshing' : 'Refresh'}
                            title="Refresh"
                        >
                            <RefreshCw className={cn('h-3.5 w-3.5', busy && 'animate-spin')} aria-hidden />
                        </button>
                    ) : null}
                </div>
            </div>

            <WorklistTiles
                tiles={tiles}
                loading={loading}
                activeKey={tileSelectsTab ? activeStatus ?? null : null}
                selectableKeys={tileSelectsTab ? tabKeys : new Set()}
                onSelect={tileSelectsTab && onStatusChange ? onStatusChange : undefined}
            />

            {children}

            <section className={cn(ipdModuleCardClass, 'min-h-[240px]')} aria-label={`${title} rows`}>
                {hasTabs ? <WorklistStatusTabs tabs={statusTabs!} active={activeTab!} onChange={onStatusChange!} controlsId={regionId} /> : null}

                {error ? (
                    <div className="m-4 flex items-start gap-2 rounded-lg border border-red-200/80 bg-red-50 px-3 py-2 text-xs text-red-900 dark:border-red-900/40 dark:bg-red-950/30 dark:text-red-200" role="alert">
                        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
                        <span>{error}</span>
                    </div>
                ) : null}
                {truncated ? (
                    <p className="mx-4 mt-3 rounded-lg border border-amber-200/80 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-900/40 dark:bg-amber-950/30 dark:text-amber-200" role="status">
                        Showing the first {rows.length} rows. Narrow the list with the status tabs; the counts above are complete.
                    </p>
                ) : null}

                <div
                    id={regionId}
                    role={hasTabs ? 'tabpanel' : undefined}
                    aria-labelledby={hasTabs && activeTab ? `${regionId}-tab-${activeTab}` : undefined}
                    aria-busy={loading || undefined}
                    className="min-h-0 flex-1"
                >
                    {/* ≥ md: table */}
                    <div className="hidden min-h-0 flex-1 overflow-auto md:block">
                        <table className="w-full min-w-[640px] border-separate border-spacing-0 text-left text-xs" aria-label={title}>
                            <thead className="sticky top-0 z-10 bg-[#faf9f7] dark:bg-[#161412]">
                                <tr>
                                    {columns.map((c) => (
                                        <th
                                            key={c.key}
                                            scope="col"
                                            className={cn(
                                                'border-b border-emr-border/80 px-3 py-2 text-[10.5px] font-bold uppercase tracking-[0.1em] text-emr-muted dark:border-white/10 dark:text-gray-500',
                                                c.className,
                                            )}
                                        >
                                            {c.header}
                                        </th>
                                    ))}
                                    {hasActions ? (
                                        <th scope="col" className="border-b border-emr-border/80 px-3 py-2 text-right text-[10.5px] font-bold uppercase tracking-[0.1em] text-emr-muted dark:border-white/10 dark:text-gray-500">
                                            Actions
                                        </th>
                                    ) : null}
                                </tr>
                            </thead>
                            <tbody>
                                {rows.length === 0 ? (
                                    <tr>
                                        <td colSpan={columns.length + (hasActions ? 1 : 0)} className="px-3 py-12 text-center text-sm text-emr-muted dark:text-gray-400">
                                            {loading && !error ? 'Loading…' : emptyText}
                                        </td>
                                    </tr>
                                ) : (
                                    rows.map((row) => {
                                        const href = canOpenChart && rowHref ? rowHref(row) : null;
                                        return (
                                            <tr key={row.id} className="group align-top hover:bg-emr-hover/60 dark:hover:bg-white/[0.03]">
                                                {columns.map((c) => (
                                                    <td key={c.key} className={cn('border-b border-emr-border/60 px-3 py-2 text-emr-text dark:border-white/5 dark:text-gray-200', c.className)}>
                                                        {cell(c, row, href)}
                                                    </td>
                                                ))}
                                                {hasActions ? (
                                                    <td className="border-b border-emr-border/60 px-3 py-2 text-right dark:border-white/5">
                                                        <div className="flex flex-wrap justify-end gap-1">
                                                            {actionsFor(row).map((a) => (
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

                    {/* < md: one card per row, every column as a label/value pair, actions in full */}
                    <ul className="divide-y divide-emr-border/60 md:hidden dark:divide-white/5" aria-label={`${title} list`}>
                        {rows.length === 0 ? (
                            <li className="px-4 py-10 text-center text-sm text-emr-muted dark:text-gray-400">{loading && !error ? 'Loading…' : emptyText}</li>
                        ) : (
                            rows.map((row) => {
                                const href = canOpenChart && rowHref ? rowHref(row) : null;
                                const [first, ...rest] = columns;
                                return (
                                    <li key={row.id} className="px-4 py-3">
                                        <div className="text-sm">{cell(first, row, href)}</div>
                                        <dl className="mt-2 grid grid-cols-[minmax(0,7rem)_1fr] gap-x-3 gap-y-1 text-xs">
                                            {rest.map((c) => (
                                                <div key={c.key} className="contents">
                                                    <dt className="text-[10.5px] font-bold uppercase tracking-[0.08em] text-emr-muted dark:text-gray-500">{c.header}</dt>
                                                    <dd className="min-w-0 text-emr-text dark:text-gray-200">{cell(c, row, href)}</dd>
                                                </div>
                                            ))}
                                        </dl>
                                        {hasActions ? (
                                            <div className="mt-2 flex flex-wrap gap-1">
                                                {actionsFor(row).map((a) => (
                                                    <ActionLink key={a.key} action={a} row={row} />
                                                ))}
                                            </div>
                                        ) : null}
                                    </li>
                                );
                            })
                        )}
                    </ul>
                </div>
            </section>
        </div>
    );
}

export default DepartmentWorklist;
