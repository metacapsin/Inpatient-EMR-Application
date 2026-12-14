import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { FlaskConical, ListChecks } from 'lucide-react';
import { DepartmentWorklist, PriorityBadge, StatusChip, ageTone, formatAge } from '../../components/worklist/DepartmentWorklist';
import type { WorklistColumn, WorklistRowAction } from '../../components/worklist/DepartmentWorklist';
import { getLabWorklist, useWorklist } from '../../services/worklists.service';
import type { LabWorklistRow } from '../../types/worklists';

/** Status tabs map 1:1 to the endpoint's `status` parameter and to the first tiles. */
const STATUS_TABS = [
    { key: 'to_collect', label: 'To collect' },
    { key: 'in_progress', label: 'In progress' },
    { key: 'resulted_today', label: 'Resulted today' },
    { key: 'awaiting_verify', label: 'Awaiting verify' },
    { key: 'all', label: 'All open' },
] as const;

type StatusKey = (typeof STATUS_TABS)[number]['key'];

const STATUS_TONE: Record<string, 'default' | 'info' | 'warning' | 'danger' | 'success'> = {
    Ordered: 'warning',
    Collected: 'info',
    'In Progress': 'info',
    Resulted: 'success',
    Cancelled: 'default',
};

const chartLabOrders = (row: LabWorklistRow) => (row.patientId ? `/app/facesheet/${encodeURIComponent(row.patientId)}/lab-orders` : null);

/**
 * Lab worklist (RBAC Phase B, portal 1): laboratory technicians land here. Reads GET /api/worklists/lab;
 * every action links to the existing chart Lab Orders tab, where collect / enter results / flag
 * critical already live.
 */
export default function LabWorklistPage() {
    const [status, setStatus] = useState<StatusKey>('to_collect');
    const q = useWorklist(['lab', status], () => getLabWorklist(status));
    const tiles = useMemo(() => q.data?.tiles ?? [], [q.data?.tiles]);
    // Rows kept from the previous tab (placeholderData) are not shown under the new tab's columns.
    const rows = q.isPlaceholderData ? [] : q.data?.rows ?? [];

    const tabs = useMemo(
        () => STATUS_TABS.map((t) => ({ ...t, count: tiles.find((x) => x.key === t.key)?.value })),
        [tiles],
    );

    const columns: WorklistColumn<LabWorklistRow>[] = [
        { key: 'patient', header: 'Patient', className: 'min-w-[200px]' },
        {
            key: 'tests',
            header: 'Tests',
            render: (r) => (
                <span className="block max-w-[320px] truncate" title={r.tests.join(', ')}>
                    {r.tests.length ? r.tests.join(', ') : '—'}
                </span>
            ),
        },
        { key: 'priority', header: 'Priority', render: (r) => <PriorityBadge value={r.priority} /> },
        { key: 'status', header: 'Status', render: (r) => <StatusChip value={r.status} tone={STATUS_TONE[r.status] ?? 'default'} /> },
        {
            key: 'accessionNumber',
            header: 'Accession',
            hideOnMobile: true,
            render: (r) => <span className="font-mono text-[11px]">{r.accessionNumber ?? '—'}</span>,
        },
        {
            key: 'ageMinutes',
            header: 'Waiting',
            render: (r) => <span className={`font-semibold tabular-nums ${ageTone(r.ageMinutes, 60, 240)}`}>{formatAge(r.ageMinutes)}</span>,
        },
        {
            key: 'criticalOpen',
            header: 'Critical',
            hideOnMobile: true,
            render: (r) => (r.criticalOpen > 0 ? <StatusChip value={`${r.criticalOpen} unacknowledged`} tone="danger" /> : <span className="text-emr-muted">—</span>),
        },
        {
            key: 'preliminaryOpen',
            header: 'Awaiting verify',
            hideOnMobile: true,
            render: (r) => (r.preliminaryOpen > 0 ? <StatusChip value={`${r.preliminaryOpen} preliminary`} tone="warning" /> : <span className="text-emr-muted">—</span>),
        },
    ];

    const rowActions = (r: LabWorklistRow): WorklistRowAction<LabWorklistRow>[] => {
        const to = chartLabOrders(r);
        if (!to) return [];
        if (r.preliminaryOpen > 0) {
            return [{ key: 'verify', label: 'Verify', to, icon: ListChecks, permission: 'labs.result.verify', tone: 'primary' }, { key: 'attach', label: 'Attach report', to, icon: FlaskConical, permission: 'labs.result.upload' }];
        }
        if (r.status === 'Ordered') return [{ key: 'collect', label: 'Collect', to, icon: FlaskConical, permission: 'labs.collect', tone: 'primary' }];
        if (r.status === 'Collected' || r.status === 'In Progress') {
            return [{ key: 'result', label: 'Enter results', to, icon: ListChecks, permission: 'labs.result.enter', tone: 'primary' }];
        }
        return [{ key: 'open', label: 'Open', to, icon: ListChecks }];
    };

    return (
        <DepartmentWorklist<LabWorklistRow>
            eyebrow="Laboratory"
            title="Lab worklist"
            subtitle="Specimens to collect, orders in progress and today's results across the hospital."
            tiles={tiles}
            columns={columns}
            rows={rows}
            statusTabs={tabs}
            activeStatus={status}
            onStatusChange={(k) => setStatus(k as StatusKey)}
            rowActions={rowActions}
            rowHref={chartLabOrders}
            emptyText={status === 'to_collect' ? 'No specimens waiting to be collected.' : 'Nothing in this list right now.'}
            loading={q.isPending || q.isPlaceholderData}
            refreshing={q.isFetching}
            truncated={q.data?.truncated}
            error={q.error ? q.error.message : null}
            onRefresh={() => void q.refetch()}
            dataUpdatedAt={q.dataUpdatedAt}
            headerActions={
                <Link to="/app/inpatient/orders" className="text-[11px] font-semibold text-primary hover:underline">
                    Orders dashboard
                </Link>
            }
        />
    );
}
