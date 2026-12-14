import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, Baby, ScanLine } from 'lucide-react';
import { DepartmentWorklist, PriorityBadge, StatusChip, ageTone, formatAge } from '../../components/worklist/DepartmentWorklist';
import type { WorklistColumn, WorklistRowAction } from '../../components/worklist/DepartmentWorklist';
import { getImagingWorklist, useWorklist } from '../../services/worklists.service';
import type { ImagingWorklistRow } from '../../types/worklists';

const STATUS_TABS = [
    { key: 'ordered', label: 'Ordered' },
    { key: 'in_progress', label: 'In progress' },
    { key: 'awaiting_read', label: 'Awaiting read' },
    { key: 'critical', label: 'Critical open' },
    { key: 'all', label: 'All open' },
] as const;

type StatusKey = (typeof STATUS_TABS)[number]['key'];

const STATUS_TONE: Record<string, 'default' | 'info' | 'warning' | 'danger' | 'success'> = {
    Ordered: 'warning',
    Scheduled: 'warning',
    'Patient Arrived': 'info',
    'In Progress': 'info',
    Preliminary: 'info',
    Final: 'success',
    Amended: 'success',
    Cancelled: 'default',
};

const chartRadiology = (row: ImagingWorklistRow) => (row.patientId ? `/app/facesheet/${encodeURIComponent(row.patientId)}/radiology` : null);

/** Pregnancy / contrast-allergy flags captured at order entry, shown where the technologist decides. */
function SafetyBadges({ row }: { row: ImagingWorklistRow }) {
    const items: { key: string; label: string; tone: 'danger' | 'warning' | 'info'; icon: typeof AlertTriangle }[] = [];
    if (row.contrastAllergy === 'confirmed') items.push({ key: 'ca', label: 'Contrast allergy', tone: 'danger', icon: AlertTriangle });
    else if (row.contrastAllergy === 'unknown' && row.contrast && row.contrast !== 'none') items.push({ key: 'ca', label: 'Allergy unknown', tone: 'warning', icon: AlertTriangle });
    // Stored values come from PREGNANCY_STATUS_OPTIONS: 'Not applicable' | 'Unknown' | 'No' | 'Yes'.
    const preg = (row.pregnancyStatus ?? '').trim().toLowerCase();
    if (preg === 'yes') items.push({ key: 'pg', label: 'Pregnant', tone: 'danger', icon: Baby });
    else if (preg === 'unknown') items.push({ key: 'pg', label: 'Pregnancy unknown', tone: 'warning', icon: Baby });
    if (row.criticalOpen) items.push({ key: 'cr', label: 'Critical not communicated', tone: 'danger', icon: AlertTriangle });
    if (!items.length) return <span className="text-emr-muted">—</span>;
    return (
        <span className="flex flex-wrap gap-1">
            {items.map((it) => (
                <StatusChip key={it.key} value={it.label} tone={it.tone} />
            ))}
        </span>
    );
}

/**
 * Imaging worklist (RBAC Phase B, portal 2): radiology technologists land here. Reads
 * GET /api/worklists/imaging; acknowledge / perform / result stay on the chart Radiology tab.
 */
export default function ImagingWorklistPage() {
    const [status, setStatus] = useState<StatusKey>('ordered');
    const q = useWorklist(['imaging', status], () => getImagingWorklist(status));
    const tiles = useMemo(() => q.data?.tiles ?? [], [q.data?.tiles]);
    // Rows kept from the previous tab (placeholderData) are not shown under the new tab's columns.
    const rows = q.isPlaceholderData ? [] : q.data?.rows ?? [];
    const tabs = useMemo(() => STATUS_TABS.map((t) => ({ ...t, count: tiles.find((x) => x.key === t.key)?.value })), [tiles]);

    const columns: WorklistColumn<ImagingWorklistRow>[] = [
        { key: 'patient', header: 'Patient', className: 'min-w-[200px]' },
        {
            key: 'study',
            header: 'Study',
            render: (r) => (
                <span className="block">
                    <span className="font-semibold">{r.modality}</span> {r.bodyRegion}
                    {r.laterality ? ` (${r.laterality})` : ''}
                    {r.contrast && r.contrast !== 'none' ? <span className="ml-1 text-[11px] text-emr-muted">· contrast</span> : null}
                    {r.clinicalIndication ? <span className="block truncate text-[11px] text-emr-muted dark:text-gray-400" title={r.clinicalIndication}>{r.clinicalIndication}</span> : null}
                </span>
            ),
        },
        { key: 'priority', header: 'Priority', render: (r) => <PriorityBadge value={r.priority} /> },
        { key: 'status', header: 'Status', render: (r) => <StatusChip value={r.status} tone={STATUS_TONE[r.status] ?? 'default'} /> },
        { key: 'safety', header: 'Safety', render: (r) => <SafetyBadges row={r} /> },
        {
            key: 'scheduledFor',
            header: 'Scheduled',
            hideOnMobile: true,
            render: (r) => (r.scheduledFor ? new Date(r.scheduledFor).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—'),
        },
        { key: 'ageMinutes', header: 'Waiting', render: (r) => <span className={`font-semibold tabular-nums ${ageTone(r.ageMinutes, 120, 480)}`}>{formatAge(r.ageMinutes)}</span> },
    ];

    const rowActions = (r: ImagingWorklistRow): WorklistRowAction<ImagingWorklistRow>[] => {
        const to = chartRadiology(r);
        if (!to) return [];
        if (r.status === 'Ordered' || r.status === 'Scheduled') return [{ key: 'ack', label: 'Acknowledge', to, icon: ScanLine, permission: 'orders.acknowledge', tone: 'primary' }, { key: 'open', label: 'Open', to }];
        if (r.criticalOpen) return [{ key: 'crit', label: 'Communicate critical', to, icon: AlertTriangle, tone: 'danger' }];
        if (!r.reportDocumentId && (r.status === 'In Progress' || r.status === 'Patient Arrived')) {
            return [{ key: 'upload', label: 'Attach report', to, icon: ScanLine, permission: 'imaging.result.upload', tone: 'primary' }];
        }
        if (r.reportDocumentId && r.status === 'Preliminary') {
            return [{ key: 'finalize', label: 'Finalize', to, icon: ScanLine, permission: 'imaging.result.finalize', tone: 'primary' }];
        }
        return [{ key: 'open', label: 'Open', to, icon: ScanLine }];
    };

    return (
        <DepartmentWorklist<ImagingWorklistRow>
            eyebrow="Radiology"
            title="Imaging worklist"
            subtitle="Studies ordered, in progress and awaiting a read, with the safety flags captured at order entry."
            tiles={tiles}
            columns={columns}
            rows={rows}
            statusTabs={tabs}
            activeStatus={status}
            onStatusChange={(k) => setStatus(k as StatusKey)}
            rowActions={rowActions}
            rowHref={chartRadiology}
            emptyText={status === 'ordered' ? 'No new studies ordered.' : 'Nothing in this list right now.'}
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
