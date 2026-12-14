import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Activity, FlaskConical, Pill } from 'lucide-react';
import { usePermissions } from '../../auth/usePermissions';
import { DepartmentWorklist, StatusChip, ageTone, formatAge } from '../../components/worklist/DepartmentWorklist';
import type { WorklistColumn, WorklistRowAction } from '../../components/worklist/DepartmentWorklist';
import { getNursingWorklist, useWorklist } from '../../services/worklists.service';
import type { NursingWorklistPayload, NursingWorklistRow } from '../../types/worklists';
import { UnitOverviewSection } from './UnitOverviewSection';
import { WorklistScopeSelect } from '../../components/worklist/WorklistScopeSelect';

const SHIFT_LABEL = { day: 'Day shift (07–15)', evening: 'Evening shift (15–23)', night: 'Night shift (23–07)' } as const;

const chart = (r: NursingWorklistRow, tab: string) => (r.patientId ? `/app/facesheet/${encodeURIComponent(r.patientId)}${tab}` : null);
const mar = (r: NursingWorklistRow) => `/app/inpatient/medication-management${r.patientId ? `?patientId=${encodeURIComponent(r.patientId)}` : ''}`;

/**
 * Nursing worklist (RBAC Phase B, portal 4; Phase D2 unit scoping): nurses and charge nurses land
 * here. The server scopes rows to the beds assigned to me on today's staffing assignment, then to my
 * department's wards, then to a requested unit, then every active encounter — and says which applied. Charge nurses (beds.manage) also get the unit overview
 * section (portal 5). Reads only; MAR, vitals and acknowledgements stay on their own screens.
 */
export default function NursingWorklistPage() {
    const { can } = usePermissions();
    const [unit, setUnit] = useState<string | undefined>(undefined);
    const q = useWorklist<NursingWorklistRow, NursingWorklistPayload>(['nursing', unit ?? ''], () => getNursingWorklist(unit));
    const tiles = useMemo(() => q.data?.tiles ?? [], [q.data?.tiles]);
    // Rows kept from the previous tab (placeholderData) are not shown under the new tab's columns.
    const rows = q.isPlaceholderData ? [] : q.data?.rows ?? [];
    const scope = q.data?.scope ?? 'all';
    const shift = q.data?.shift ?? 'day';
    const wards = useMemo(() => q.data?.wards ?? [], [q.data?.wards]);
    const department = q.data?.department ?? null;
    const canViewAnyWard = q.data?.canViewAnyWard ?? true;
    // A unit that is no longer offered (removed from the department meanwhile) would 403 on every
    // poll — fall back to the default scope instead of sticking on the error.
    useEffect(() => {
        if (unit && wards.length && !wards.some((w) => w.id === unit)) setUnit(undefined);
    }, [unit, wards]);

    // Phase D2: say which step of the scope chain applied (assigned beds → department wards → unit → all).
    const scopeText = useMemo(() => {
        const wardName = (id: string) => wards.find((w) => w.id === id)?.name ?? 'selected unit';
        if (scope === 'assigned') return `Scope: your assigned beds · ${SHIFT_LABEL[shift]}`;
        if (scope === 'charge') return `Scope: ${(q.data?.wardIds ?? []).map(wardName).join(', ')} (the unit you are charging today) · ${SHIFT_LABEL[shift]}`;
        if (scope === 'unit') return `Scope: ${wardName(q.data?.unitId ?? '')}${department ? ` · ${department.name}` : ''} (selected unit)`;
        if (scope === 'department') {
            const names = (q.data?.wardIds ?? []).map(wardName).join(', ');
            return `Scope: ${names || 'your department\'s wards'} (${department?.name ?? 'your department'}) · no bed assignment for you today`;
        }
        return 'Scope: all active inpatients · no department wards or bed assignment for you today';
    }, [scope, shift, wards, department, q.data?.unitId, q.data?.wardIds]);

    const columns: WorklistColumn<NursingWorklistRow>[] = [
        { key: 'patient', header: 'Patient', className: 'min-w-[200px]' },
        {
            key: 'diagnosis',
            header: 'Diagnosis',
            hideOnMobile: true,
            render: (r) => (
                <span className="block max-w-[220px] truncate" title={r.diagnosis ?? ''}>
                    {r.diagnosis ?? '—'}
                    {r.isolation ? <StatusChip value={`Isolation${r.isolationType ? ` · ${r.isolationType}` : ''}`} tone="warning" /> : null}
                </span>
            ),
        },
        { key: 'attendingName', header: 'Attending', hideOnMobile: true, render: (r) => r.attendingName ?? '—' },
        { key: 'medsDue', header: 'Meds due', render: (r) => (r.medsDue ? <StatusChip value={`${r.medsDue} this hour`} tone="warning" /> : <span className="text-emr-muted">—</span>) },
        {
            key: 'ageMinutes',
            header: 'Last vitals',
            render: (r) => (
                <span className={`font-semibold tabular-nums ${r.vitalsOverdue ? 'text-red-600 dark:text-red-400' : ageTone(r.ageMinutes, 180, 240)}`}>
                    {r.lastVitalsAt ? `${formatAge(r.ageMinutes)} ago` : 'None'}
                    {r.vitalsOverdue ? <span className="ml-1 text-[10px] font-bold uppercase">overdue</span> : null}
                </span>
            ),
        },
        {
            key: 'criticalOpen',
            header: 'Alerts',
            render: (r) => (
                <span className="flex flex-wrap gap-1">
                    {r.criticalOpen ? <StatusChip value={`${r.criticalOpen} critical`} tone="danger" /> : null}
                    {r.ordersToAcknowledge ? <StatusChip value={`${r.ordersToAcknowledge} order${r.ordersToAcknowledge === 1 ? '' : 's'} to ack`} tone="info" /> : null}
                    {!r.criticalOpen && !r.ordersToAcknowledge ? <span className="text-emr-muted">—</span> : null}
                </span>
            ),
        },
    ];

    const rowActions = (r: NursingWorklistRow): WorklistRowAction<NursingWorklistRow>[] => [
        { key: 'mar', label: 'MAR', to: mar(r), icon: Pill, permission: 'mar.view', tone: r.medsDue ? 'primary' : 'default' },
        { key: 'vitals', label: 'Vitals', to: chart(r, '/vitals') ?? '/app/patients/list', icon: Activity, permission: 'vitals.view' },
        ...(r.criticalOpen ? [{ key: 'ack', label: 'Acknowledge', to: chart(r, '/lab-orders') ?? '/app/lab-orders', icon: FlaskConical, permission: 'labs.critical.acknowledge', tone: 'danger' as const }] : []),
    ];

    return (
        <DepartmentWorklist<NursingWorklistRow>
            eyebrow="Nursing"
            title={scope === 'assigned' ? 'My patients' : scope === 'charge' ? 'My unit' : 'Nursing worklist'}
            subtitle={scopeText}
            tiles={tiles}
            columns={columns}
            rows={rows}
            tileSelectsTab={false}
            rowActions={rowActions}
            rowHref={(r) => chart(r, '/demographic')}
            emptyText={scope === 'assigned' ? 'No patients in your assigned beds.' : 'No active inpatients.'}
            loading={q.isPending || q.isPlaceholderData}
            refreshing={q.isFetching}
            truncated={q.data?.truncated}
            error={q.error ? q.error.message : null}
            onRefresh={() => void q.refetch()}
            dataUpdatedAt={q.dataUpdatedAt}
            headerActions={
                <div className="flex flex-wrap items-center gap-3">
                    {/* Unit selector: a department nurse may pick only her department's wards; a charge
                        nurse (beds.manage) also has the unit overview's selector below, which drives
                        the same `unit` state, so it is only rendered here for staff nurses. */}
                    {!can('beds.manage') && wards.length > 1 ? (
                        <WorklistScopeSelect
                            value={unit}
                            onChange={setUnit}
                            options={wards}
                            allLabel={department ? `All ${department.name} wards` : 'All wards'}
                            label="Unit"
                        />
                    ) : null}
                    {!canViewAnyWard && department ? (
                        <span className="text-[11px] text-emr-muted dark:text-gray-400">Wards outside {department.name} need a charge nurse.</span>
                    ) : null}
                    <Link to="/app/staff-scheduling" className="text-[11px] font-semibold text-primary hover:underline">
                        Staffing
                    </Link>
                </div>
            }
        >
            {can('beds.manage') ? <UnitOverviewSection unitId={unit} onUnitChange={setUnit} /> : null}
        </DepartmentWorklist>
    );
}
