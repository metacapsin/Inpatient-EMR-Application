import { Link } from 'react-router-dom';
import { ArrowRightLeft, BedDouble, Sparkles } from 'lucide-react';
import { usePermissions } from '../../auth/usePermissions';
import { PatientCell, StatusChip } from '../../components/worklist/DepartmentWorklist';
import { WorklistTiles } from '../../components/worklist/WorklistTiles';
import { getUnitOverview, useWorklist } from '../../services/worklists.service';
import type { UnitBedRow, UnitOverviewPayload } from '../../types/worklists';
import { ipdModuleCardClass, ipdModuleDescClass, ipdModuleHeaderClass, ipdModuleTitleClass } from '../../styles/ipdDashboardClasses';
import { cn } from '@/lib/utils';

const BED_TONE: Record<string, 'default' | 'info' | 'warning' | 'danger' | 'success'> = {
    occupied: 'info',
    awaiting_clean: 'warning',
    available: 'success',
    held: 'default',
    blocked: 'danger',
};
const BED_LABEL: Record<string, string> = { occupied: 'Occupied', awaiting_clean: 'Awaiting clean', available: 'Available' };

interface Props {
    unitId?: string;
    onUnitChange: (wardId: string | undefined) => void;
}

/**
 * Charge nurse unit view (RBAC Phase B, portal 5): rendered inside the nursing worklist for roles
 * with beds.manage. Reads GET /api/worklists/unit; the bed board, transfer queue and EVS queue stay
 * where they are.
 */
export function UnitOverviewSection({ unitId, onUnitChange }: Props) {
    const { can } = usePermissions();
    const q = useWorklist<UnitBedRow, UnitOverviewPayload>(['unit', unitId ?? ''], () => getUnitOverview(unitId));
    const data = q.data;
    const rows = data?.rows ?? [];
    const canOpenChart = can('patients.view');

    return (
        <section className={cn(ipdModuleCardClass, 'min-h-0 flex-none')} aria-label="Unit overview" aria-busy={q.isPending || undefined}>
            <div className={cn(ipdModuleHeaderClass, 'flex flex-wrap items-center justify-between gap-2')}>
                <div className="min-w-0">
                    <h2 className={ipdModuleTitleClass}>Unit overview{data?.ward ? ` · ${data.ward.name}` : ''}</h2>
                    <p className={ipdModuleDescClass}>Census, transfers, bed turnaround and staffing for the unit you are charging today.</p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    {data && data.wards.length > 1 ? (
                        <label className="flex items-center gap-1.5 text-[11px] font-semibold text-emr-muted dark:text-gray-400">
                            Unit
                            <select
                                value={unitId ?? data.ward?.id ?? ''}
                                onChange={(e) => onUnitChange(e.target.value || undefined)}
                                aria-label="Unit"
                                className="rounded-md border border-emr-border/90 bg-white px-2 py-1 text-xs text-emr-text dark:border-white/10 dark:bg-[#1c1916] dark:text-gray-200"
                            >
                                <option value="">My unit (today's assignment)</option>
                                {data.wards.map((w) => (
                                    <option key={w.id} value={w.id}>
                                        {w.name}
                                    </option>
                                ))}
                            </select>
                        </label>
                    ) : null}
                    <Link to="/app/bed-board" className="inline-flex items-center gap-1 text-[11px] font-semibold text-primary hover:underline">
                        <BedDouble className="h-3.5 w-3.5" aria-hidden /> Bed board
                    </Link>
                    <Link to="/app/bed-board?tab=requests" className="inline-flex items-center gap-1 text-[11px] font-semibold text-primary hover:underline">
                        <ArrowRightLeft className="h-3.5 w-3.5" aria-hidden /> Transfer queue
                    </Link>
                    <Link to="/app/operations/evs-queue" className="inline-flex items-center gap-1 text-[11px] font-semibold text-primary hover:underline">
                        <Sparkles className="h-3.5 w-3.5" aria-hidden /> EVS queue
                    </Link>
                </div>
            </div>
            <div className="p-3 sm:p-4">
                <WorklistTiles tiles={data?.tiles ?? []} loading={q.isPending} />
                {q.error ? <p className="mt-3 text-xs text-red-700 dark:text-red-300">{q.error.message}</p> : null}
                {rows.length ? (
                    <ul className="mt-3 grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
                        {rows.map((r) => {
                            const href = canOpenChart && r.patientId ? `/app/facesheet/${encodeURIComponent(r.patientId)}/demographic` : null;
                            return (
                                <li key={r.id} className="flex items-start justify-between gap-2 rounded-lg border border-emr-border/80 px-3 py-2 text-xs dark:border-white/10">
                                    <div className="min-w-0">
                                        <div className="flex items-center gap-2">
                                            <span className="font-mono text-[11px] font-bold text-emr-text dark:text-gray-100">{r.bedLabel}</span>
                                            <StatusChip value={BED_LABEL[r.bedStatus] ?? r.bedStatus} tone={BED_TONE[r.bedStatus] ?? 'default'} />
                                            {r.isolation ? <StatusChip value="Isolation" tone="warning" /> : null}
                                            {r.openTransfer ? <StatusChip value="Transfer requested" tone="warning" /> : null}
                                            {r.criticalOpen ? <StatusChip value={`${r.criticalOpen} critical`} tone="danger" /> : null}
                                        </div>
                                        {r.bedStatus === 'occupied' ? (
                                            <div className="mt-1">
                                                <PatientCell row={r} href={href} />
                                            </div>
                                        ) : null}
                                    </div>
                                    <div className="shrink-0 text-right text-[11px] text-emr-muted dark:text-gray-400">
                                        <div>{r.nurseName ? `RN ${r.nurseName}` : 'No nurse assigned'}</div>
                                        {r.attendingName ? <div>Dr {r.attendingName}</div> : null}
                                    </div>
                                </li>
                            );
                        })}
                    </ul>
                ) : !q.isPending ? (
                    <p className="mt-3 text-xs text-emr-muted dark:text-gray-400">No beds configured on this unit.</p>
                ) : null}
            </div>
        </section>
    );
}

export default UnitOverviewSection;
