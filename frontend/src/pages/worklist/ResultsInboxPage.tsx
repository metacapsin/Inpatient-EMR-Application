import { useMemo, useState } from 'react';
import { toast } from '@/lib/toast';
import { CheckCircle2, ClipboardCheck, FileText } from 'lucide-react';
import { DepartmentWorklist, StatusChip, ageTone, formatAge } from '../../components/worklist/DepartmentWorklist';
import type { WorklistColumn, WorklistRowAction } from '../../components/worklist/DepartmentWorklist';
import { getResultsInbox, useWorklist } from '../../services/worklists.service';
import { reviewResult } from '../../services/labs.service';
import type { ResultsInboxPayload, ResultsInboxRow } from '../../types/worklists';

const TABS = [
    { key: 'critical', label: 'Critical' },
    { key: 'final', label: 'Final, to review' },
    { key: 'reviewed', label: 'Reviewed' },
] as const;
type TabKey = (typeof TABS)[number]['key'];

/** Imaging rows (results-inbox 'final' tab unions them in) link to the Radiology chart tab, not Lab
 *  Orders — they're a different `type` with a different id space (radiology_orders, not lab_results). */
const chartFor = (r: ResultsInboxRow) => (r.patientId ? `/app/facesheet/${encodeURIComponent(r.patientId)}/${r.type === 'imaging' ? 'radiology' : 'lab-orders'}` : null);

/**
 * Results inbox (RBAC Phase C, C1 hook): physicians, nurses and pharmacists land here from their
 * worklist's "results to review" / "critical to acknowledge" tiles. Acknowledging a critical still
 * happens from the chart Lab Orders tab (the read-back confirmation dialog lives there); this page
 * adds "mark reviewed" for a non-critical final straight from the list.
 */
export default function ResultsInboxPage() {
    const [tab, setTab] = useState<TabKey>('critical');
    const [busyId, setBusyId] = useState<string | null>(null);
    const q = useWorklist<ResultsInboxRow, ResultsInboxPayload>(['results', tab], () => getResultsInbox(tab));
    // Phase D2: say which scope the server applied (nurses: assigned beds / department wards / unit / all).
    const scopeText = (() => {
        if (!q.data) return '';
        const sc = q.data.scope;
        const dept = q.data.department?.name;
        if (sc === 'mine') return 'Scope: your patients and your orders.';
        if (sc === 'assigned') return 'Scope: your assigned beds today.';
        if (sc === 'charge') return 'Scope: the unit you are charging today.';
        if (sc === 'department') return `Scope: ${dept ? `${dept}'s wards` : "your department's wards"}.`;
        return 'Scope: the whole facility.';
    })();
    const tiles = useMemo(() => q.data?.tiles ?? [], [q.data?.tiles]);
    const rows = q.isPlaceholderData ? [] : q.data?.rows ?? [];
    const tabs = useMemo(() => TABS.map((t) => ({ ...t, count: tiles.find((x) => x.key === t.key)?.value })), [tiles]);

    async function markReviewed(r: ResultsInboxRow) {
        setBusyId(r.id);
        try {
            const res = await reviewResult(r.id);
            if (!res.ok) return toast.error(res.message);
            toast.success(`${r.testName} marked reviewed`);
            await q.refetch();
        } finally {
            setBusyId(null);
        }
    }

    const columns: WorklistColumn<ResultsInboxRow>[] = [
        { key: 'patient', header: 'Patient', className: 'min-w-[200px]' },
        { key: 'testName', header: 'Test', render: (r) => <span className="font-semibold">{r.testName}</span> },
        { key: 'value', header: 'Result', render: (r) => `${r.value} ${r.unit}`.trim() },
        {
            key: 'status',
            header: 'Status',
            render: (r) => (
                <span className="flex flex-wrap gap-1">
                    <StatusChip value={r.status} tone={r.status === 'preliminary' ? 'warning' : 'success'} />
                    {r.escalation ? <StatusChip value={r.escalation === 'attending' ? 'Escalated · attending' : 'Escalated · charge nurse'} tone="danger" /> : null}
                </span>
            ),
        },
        { key: 'accessionNumber', header: 'Accession', hideOnMobile: true, render: (r) => <span className="font-mono text-[11px]">{r.accessionNumber ?? '—'}</span> },
        { key: 'ageMinutes', header: 'Resulted', render: (r) => <span className={`font-semibold tabular-nums ${ageTone(r.ageMinutes, 60, 240)}`}>{formatAge(r.ageMinutes)}</span> },
    ];

    const rowActions = (r: ResultsInboxRow): WorklistRowAction<ResultsInboxRow>[] => {
        const to = chartFor(r);
        const open = to ? ({ key: 'open', label: 'Open chart', to, icon: FileText } as const) : null;
        if (tab === 'critical') return [...(to ? [{ key: 'ack', label: 'Open to acknowledge', to, icon: ClipboardCheck, tone: 'primary' as const }] : [])];
        if (tab === 'final') {
            // Imaging has no separate "reviewed" step in this phase (worklists.js's imagingFinalRows) —
            // POST /lab-results/:id/review only exists for lab results, so hide it for imaging rows.
            return [
                ...(r.type === 'lab' ? [{ key: 'review', label: busyId === r.id ? 'Saving…' : 'Mark reviewed', onClick: () => void markReviewed(r), icon: CheckCircle2, tone: 'primary' as const }] : []),
                ...(open ? [open] : []),
            ];
        }
        return open ? [open] : [];
    };

    return (
        <DepartmentWorklist<ResultsInboxRow>
            eyebrow="Clinical"
            title="Results inbox"
            subtitle={`Critical lab results to acknowledge, final results to review, and what's already been cleared.${scopeText ? ` ${scopeText}` : ''}`}
            tiles={tiles}
            columns={columns}
            rows={rows}
            statusTabs={tabs}
            activeStatus={tab}
            onStatusChange={(k) => setTab(k as TabKey)}
            rowActions={rowActions}
            rowHref={chartFor}
            emptyText={tab === 'critical' ? 'No unacknowledged critical results.' : 'Nothing in this list right now.'}
            loading={q.isPending || q.isPlaceholderData}
            refreshing={q.isFetching}
            truncated={q.data?.truncated}
            error={q.error ? q.error.message : null}
            onRefresh={() => void q.refetch()}
            dataUpdatedAt={q.dataUpdatedAt}
        />
    );
}
