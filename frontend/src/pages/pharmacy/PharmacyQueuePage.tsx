import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ClipboardList, FolderOpen, Pill, ShieldAlert } from 'lucide-react';
import { DepartmentWorklist, PriorityBadge, StatusChip, ageTone, formatAge } from '../../components/worklist/DepartmentWorklist';
import type { WorklistColumn, WorklistRowAction } from '../../components/worklist/DepartmentWorklist';
import { getPharmacyQueue, useWorklist } from '../../services/worklists.service';
import type { PharmacyQueueRow } from '../../types/worklists';

const TABS = [
    { key: 'verify', label: 'To verify' },
    { key: 'alerts', label: 'Overridden alerts' },
    { key: 'medrec', label: 'Med recs pending' },
    { key: 'discharge', label: 'Discharge lists' },
] as const;
type TabKey = (typeof TABS)[number]['key'];

/** CDS engine vocabulary (lib/cds/schemas.js): contraindicated > major > moderate > minor. */
const SEVERITY_TONE: Record<string, 'danger' | 'warning' | 'info' | 'default'> = { contraindicated: 'danger', major: 'danger', moderate: 'warning', minor: 'info' };

const chart = (r: PharmacyQueueRow, tab: string) => (r.patientId ? `/app/facesheet/${encodeURIComponent(r.patientId)}${tab}` : null);
const medMgmt = (r: PharmacyQueueRow, tab?: string) =>
    `/app/inpatient/medication-management?${[r.patientId ? `patientId=${encodeURIComponent(r.patientId)}` : '', tab ? `tab=${tab}` : ''].filter(Boolean).join('&')}`;

/**
 * Pharmacy queue (RBAC Phase B, portal 6): pharmacists land here. Reads GET /api/worklists/pharmacy.
 * "To verify" lists active medication orders without a pharmacist verification stamp
 * (orders.verified_at, migration 036); the verify action itself arrives in Phase C, so every action
 * here opens the existing medication screens.
 */
export default function PharmacyQueuePage() {
    const [tab, setTab] = useState<TabKey>('verify');
    const q = useWorklist(['pharmacy', tab], () => getPharmacyQueue(tab));
    const tiles = useMemo(() => q.data?.tiles ?? [], [q.data?.tiles]);
    // Rows kept from the previous tab (placeholderData) are not shown under the new tab's columns.
    const rows = q.isPlaceholderData ? [] : q.data?.rows ?? [];
    const tabs = useMemo(() => TABS.map((t) => ({ ...t, count: tiles.find((x) => x.key === t.key)?.value })), [tiles]);

    const columns = useMemo<WorklistColumn<PharmacyQueueRow>[]>(() => {
        const patient: WorklistColumn<PharmacyQueueRow> = { key: 'patient', header: 'Patient', className: 'min-w-[200px]' };
        if (tab === 'verify') {
            return [
                patient,
                {
                    key: 'medication',
                    header: 'Order',
                    render: (r) => (
                        <span className="block">
                            <span className="font-semibold">{r.medication ?? '—'}</span>
                            <span className="block text-[11px] text-emr-muted dark:text-gray-400">{[r.dose, r.route, r.frequency].filter(Boolean).join(' · ') || (r.orderType === 'prn_stat' ? 'PRN / STAT' : '')}</span>
                        </span>
                    ),
                },
                { key: 'priority', header: 'Priority', render: (r) => <PriorityBadge value={r.priority ?? null} /> },
                {
                    key: 'flags',
                    header: 'Flags',
                    render: (r) => (
                        <span className="flex flex-wrap gap-1">
                            {r.cdsOverrides ? <StatusChip value={`${r.cdsOverrides} CDS override${r.cdsOverrides === 1 ? '' : 's'}`} tone="danger" /> : null}
                            {r.isVerbal ? <StatusChip value="verbal" tone="info" /> : null}
                            {r.awaitingCosign ? <StatusChip value="awaiting co-sign" tone="warning" /> : null}
                            {!r.cdsOverrides && !r.isVerbal && !r.awaitingCosign ? <span className="text-emr-muted">—</span> : null}
                        </span>
                    ),
                },
                { key: 'orderedBy', header: 'Ordered by', hideOnMobile: true, render: (r) => r.orderedBy ?? '—' },
                { key: 'ageMinutes', header: 'Waiting', render: (r) => <span className={`font-semibold tabular-nums ${ageTone(r.ageMinutes, 60, 240)}`}>{formatAge(r.ageMinutes)}</span> },
            ];
        }
        if (tab === 'alerts') {
            return [
                patient,
                { key: 'severity', header: 'Severity', render: (r) => <StatusChip value={r.severity ?? ''} tone={SEVERITY_TONE[r.severity ?? ''] ?? 'default'} /> },
                { key: 'message', header: 'Alert', render: (r) => <span className="block max-w-[360px] whitespace-normal">{r.message}</span> },
                { key: 'overrideReason', header: 'Override', hideOnMobile: true, render: (r) => <span className="block max-w-[240px] whitespace-normal"><span className="font-semibold">{r.overriddenBy ?? '—'}</span>{r.overrideReason ? <span className="block text-[11px] text-emr-muted">{r.overrideReason}</span> : null}</span> },
                { key: 'ageMinutes', header: 'When', render: (r) => <span className="tabular-nums">{formatAge(r.ageMinutes)} ago</span> },
            ];
        }
        if (tab === 'medrec') {
            return [
                patient,
                { key: 'pending', header: 'Pending reconciliation', render: (r) => <span className="flex flex-wrap gap-1">{(r.pending ?? []).map((p) => <StatusChip key={p} value={p} tone="warning" />)}</span> },
                { key: 'encounterStatus', header: 'Encounter', hideOnMobile: true, render: (r) => <span className="capitalize">{(r.encounterStatus ?? '').replaceAll('_', ' ')}</span> },
                { key: 'ageMinutes', header: 'Admitted', render: (r) => <span className="tabular-nums">{formatAge(r.ageMinutes)} ago</span> },
            ];
        }
        return [
            patient,
            { key: 'medicationCount', header: 'Medications', render: (r) => `${r.medicationCount ?? 0} on list` },
            { key: 'review', header: 'Review', render: (r) => <span className="flex flex-wrap gap-1">{r.reviewedBy ? <StatusChip value={`Reviewed · ${r.reviewedBy}`} tone="success" /> : <StatusChip value="Not reviewed" tone="warning" />}{r.counsellingDone ? <StatusChip value="Counselled" tone="success" /> : <StatusChip value="Counselling due" tone="info" />}</span> },
            { key: 'encounterStatus', header: 'Encounter', hideOnMobile: true, render: (r) => <span className="capitalize">{(r.encounterStatus ?? '').replaceAll('_', ' ')}</span> },
            { key: 'ageMinutes', header: 'Updated', render: (r) => <span className="tabular-nums">{formatAge(r.ageMinutes)} ago</span> },
        ];
    }, [tab]);

    const rowActions = (r: PharmacyQueueRow): WorklistRowAction<PharmacyQueueRow>[] => {
        const meds = { key: 'meds', label: 'Medications', to: chart(r, '/medications') ?? '/app/patients/list', icon: Pill, permission: 'meds.view' } as const;
        if (r.kind === 'order') return [{ key: 'open', label: 'Open order', to: medMgmt(r, 'pharmacy'), icon: ClipboardList, tone: 'primary' }, meds];
        if (r.kind === 'alert') return [{ key: 'open', label: 'Review', to: chart(r, '/medications') ?? '/app/patients/list', icon: ShieldAlert, tone: 'primary' }];
        if (r.kind === 'medrec') return [{ key: 'rec', label: 'Med rec', to: medMgmt(r, 'reconciliation'), icon: ClipboardList, permission: 'medrec.edit', tone: 'primary' }, meds];
        return [{ key: 'dl', label: 'Discharge list', to: medMgmt(r, 'discharge'), icon: FolderOpen, tone: 'primary' }, meds];
    };

    return (
        <DepartmentWorklist<PharmacyQueueRow>
            eyebrow="Pharmacy"
            title="Pharmacy queue"
            subtitle="Medication orders awaiting verification, overridden interaction alerts, reconciliations and discharge lists."
            tiles={tiles}
            columns={columns}
            rows={rows}
            statusTabs={tabs}
            activeStatus={tab}
            onStatusChange={(k) => setTab(k as TabKey)}
            rowActions={rowActions}
            rowHref={(r) => chart(r, '/medications')}
            emptyText={tab === 'verify' ? 'No medication orders waiting for verification.' : 'Nothing waiting here.'}
            loading={q.isPending || q.isPlaceholderData}
            refreshing={q.isFetching}
            truncated={q.data?.truncated}
            error={q.error ? q.error.message : null}
            onRefresh={() => void q.refetch()}
            dataUpdatedAt={q.dataUpdatedAt}
            headerActions={
                <Link to="/app/inpatient/medication-management" className="text-[11px] font-semibold text-primary hover:underline">
                    Medication management
                </Link>
            }
        />
    );
}
