import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCheck, ClipboardCheck, FileSignature, FlaskConical, FolderOpen } from 'lucide-react';
import { useSelector } from 'react-redux';
import type { IRootState } from '../../store';
import { DepartmentWorklist, StatusChip, ageTone, formatAge } from '../../components/worklist/DepartmentWorklist';
import type { WorklistColumn, WorklistRowAction } from '../../components/worklist/DepartmentWorklist';
import { getProviderWorklist, useWorklist } from '../../services/worklists.service';
import type { ProviderWorklistRow } from '../../types/worklists';

const TABS = [
    { key: 'patients', label: 'My patients' },
    { key: 'notes', label: 'Unsigned notes' },
    { key: 'results', label: 'Results to review' },
    { key: 'cosign', label: 'Co-signs pending' },
] as const;
type TabKey = (typeof TABS)[number]['key'];

const NOTE_TYPE_LABEL: Record<string, string> = { hp: 'H&P', progress: 'Progress note', discharge_summary: 'Discharge summary', consult: 'Consult', code_event: 'Code event' };

const chart = (r: ProviderWorklistRow, tab = '') => (r.patientId ? `/app/facesheet/${encodeURIComponent(r.patientId)}${tab}` : null);
const workspace = (r: ProviderWorklistRow) =>
    r.patientId ? `/app/inpatient/clinical?patientId=${encodeURIComponent(r.patientId)}${r.encounterId ? `&encounterId=${encodeURIComponent(r.encounterId)}` : ''}` : '/app/inpatient/clinical';

/**
 * Provider worklist (RBAC Phase B, portal 3): physicians land here. "Mine" is the encounters where
 * the physician is the attending. Reads GET /api/worklists/provider; signing, acknowledging and
 * co-signing happen on the clinical workspace, the chart and the orders dashboard.
 */
export default function ProviderWorklistPage() {
    const [tab, setTab] = useState<TabKey>('patients');
    const user = useSelector((s: IRootState) => s.auth.user);
    const q = useWorklist(['provider', tab], () => getProviderWorklist(tab));
    const tiles = useMemo(() => q.data?.tiles ?? [], [q.data?.tiles]);
    // Rows kept from the previous tab (placeholderData) are not shown under the new tab's columns.
    const rows = q.isPlaceholderData ? [] : q.data?.rows ?? [];
    const tabs = useMemo(() => TABS.map((t) => ({ ...t, count: tiles.find((x) => x.key === t.key)?.value })), [tiles]);

    const columns = useMemo<WorklistColumn<ProviderWorklistRow>[]>(() => {
        const patient: WorklistColumn<ProviderWorklistRow> = { key: 'patient', header: 'Patient', className: 'min-w-[200px]' };
        if (tab === 'patients') {
            return [
                patient,
                { key: 'diagnosis', header: 'Diagnosis', render: (r) => <span className="block max-w-[260px] truncate" title={r.diagnosis ?? ''}>{r.diagnosis ?? '—'}</span> },
                { key: 'admissionType', header: 'Admission', hideOnMobile: true, render: (r) => <span className="capitalize">{r.admissionType ?? '—'}</span> },
                { key: 'ageMinutes', header: 'Length of stay', render: (r) => <span className="tabular-nums">{formatAge(r.ageMinutes)}</span> },
                {
                    key: 'open',
                    header: 'Open items',
                    render: (r) => (
                        <span className="flex flex-wrap gap-1">
                            {r.draftNotes ? <StatusChip value={`${r.draftNotes} draft note${r.draftNotes === 1 ? '' : 's'}`} tone="warning" /> : null}
                            {r.criticalOpen ? <StatusChip value={`${r.criticalOpen} critical`} tone="danger" /> : null}
                            {r.cosignOpen ? <StatusChip value={`${r.cosignOpen} co-sign`} tone="info" /> : null}
                            {!r.draftNotes && !r.criticalOpen && !r.cosignOpen ? <span className="text-emr-muted">—</span> : null}
                        </span>
                    ),
                },
            ];
        }
        if (tab === 'notes') {
            return [
                patient,
                { key: 'noteType', header: 'Note', render: (r) => <span>{NOTE_TYPE_LABEL[r.noteType ?? ''] ?? r.noteType}{r.title ? <span className="block truncate text-[11px] text-emr-muted">{r.title}</span> : null}</span> },
                { key: 'status', header: 'Status', render: () => <StatusChip value="Draft" tone="warning" /> },
                { key: 'ageMinutes', header: 'Open for', render: (r) => <span className={`font-semibold tabular-nums ${ageTone(r.ageMinutes, 24 * 60, 48 * 60)}`}>{formatAge(r.ageMinutes)}</span> },
            ];
        }
        if (tab === 'results') {
            return [
                patient,
                { key: 'testName', header: 'Result', render: (r) => <span><span className="font-semibold">{r.testName}</span> <span className="font-mono">{r.value}</span>{r.abnormalFlag ? <StatusChip value={r.abnormalFlag} tone="danger" /> : null}</span> },
                { key: 'resultStatus', header: 'Status', hideOnMobile: true, render: (r) => <span className="flex flex-wrap gap-1"><StatusChip value={`Critical · ${r.resultStatus}`} tone="danger" />{r.escalation ? <StatusChip value={r.escalation === 'attending' ? 'Escalated to you' : 'Escalated · charge nurse'} tone="warning" /> : null}</span> },
                { key: 'ageMinutes', header: 'Unacknowledged for', render: (r) => <span className={`font-semibold tabular-nums ${ageTone(r.ageMinutes, 30, 60)}`}>{formatAge(r.ageMinutes)}</span> },
            ];
        }
        return [
            patient,
            {
                key: 'item',
                header: 'Item',
                render: (r) =>
                    r.kind === 'order' ? (
                        <span><span className="font-semibold capitalize">{r.orderType}</span> order{r.isVerbal ? <StatusChip value="verbal" tone="info" /> : null}</span>
                    ) : (
                        <span><span className="font-semibold">{NOTE_TYPE_LABEL[r.noteType ?? ''] ?? r.noteType}</span> (nurse note)</span>
                    ),
            },
            { key: 'enteredBy', header: 'Entered by', hideOnMobile: true, render: (r) => r.enteredBy ?? '—' },
            { key: 'ageMinutes', header: 'Waiting', render: (r) => <span className={`font-semibold tabular-nums ${ageTone(r.ageMinutes, 60, 24 * 60)}`}>{formatAge(r.ageMinutes)}</span> },
        ];
    }, [tab]);

    const rowActions = (r: ProviderWorklistRow): WorklistRowAction<ProviderWorklistRow>[] => {
        const open = { key: 'open', label: 'Open chart', to: chart(r, '/demographic') ?? '/app/patients/list', icon: FolderOpen } as const;
        if (r.kind === 'patient') return [{ key: 'ws', label: 'Workspace', to: workspace(r), icon: ClipboardCheck, tone: 'primary' }, open];
        if (r.kind === 'note') return [{ key: 'sign', label: tab === 'cosign' ? 'Co-sign note' : 'Sign note', to: workspace(r), icon: FileSignature, permission: 'notes.physician.sign', tone: 'primary' }, open];
        if (r.kind === 'result') return [{ key: 'ack', label: 'Acknowledge', to: chart(r, '/lab-orders') ?? '/app/lab-orders', icon: FlaskConical, permission: 'labs.critical.acknowledge', tone: 'primary' }, open];
        return [{ key: 'cosign', label: 'Co-sign', to: '/app/inpatient/orders', icon: CheckCheck, permission: 'orders.cosign', tone: 'primary' }, open];
    };

    const first = (user?.firstName as string | undefined) || '';
    return (
        <DepartmentWorklist<ProviderWorklistRow>
            eyebrow="Medical staff"
            title="Provider worklist"
            subtitle={`${first ? `Dr ${first}'s` : 'Your'} inpatients, documentation and results needing attention.`}
            tiles={tiles}
            columns={columns}
            rows={rows}
            statusTabs={tabs}
            activeStatus={tab}
            onStatusChange={(k) => setTab(k as TabKey)}
            rowActions={rowActions}
            rowHref={(r) => chart(r, '/demographic')}
            emptyText={tab === 'patients' ? 'No inpatients list you as attending right now.' : 'Nothing waiting here.'}
            loading={q.isPending || q.isPlaceholderData}
            refreshing={q.isFetching}
            truncated={q.data?.truncated}
            error={q.error ? q.error.message : null}
            onRefresh={() => void q.refetch()}
            dataUpdatedAt={q.dataUpdatedAt}
            headerActions={
                <Link to="/app/dashboard" className="text-[11px] font-semibold text-primary hover:underline">
                    Operations board
                </Link>
            }
        />
    );
}
