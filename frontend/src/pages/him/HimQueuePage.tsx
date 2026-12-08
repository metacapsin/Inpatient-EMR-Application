import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { FileSignature, FileStack, FolderOpen } from 'lucide-react';
import { DepartmentWorklist, StatusChip, ageTone, formatAge } from '../../components/worklist/DepartmentWorklist';
import type { WorklistColumn, WorklistRowAction } from '../../components/worklist/DepartmentWorklist';
import { getHimQueue, useWorklist } from '../../services/worklists.service';
import type { HimQueueRow } from '../../types/worklists';

const TABS = [
    { key: 'unsigned', label: 'Unsigned > 48 h' },
    { key: 'documents', label: 'Uploaded today' },
    { key: 'consents', label: 'Consents missing' },
] as const;
type TabKey = (typeof TABS)[number]['key'];

const NOTE_TYPE_LABEL: Record<string, string> = { hp: 'H&P', progress: 'Progress note', discharge_summary: 'Discharge summary', consult: 'Consult', code_event: 'Code event' };

const chart = (r: HimQueueRow, tab: string) => (r.patientId ? `/app/facesheet/${encodeURIComponent(r.patientId)}${tab}` : null);

function formatBytes(n: number | undefined): string {
    if (!n) return '—';
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
    return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

/**
 * Medical records queue (RBAC Phase B, portal 7): HIM clerks land here. Reads GET /api/worklists/him.
 * Shows who owes a signature, what was filed today and which open encounters lack a required
 * consent; the open record-request tab arrives with Phase C. Every action opens the chart.
 */
export default function HimQueuePage() {
    const [tab, setTab] = useState<TabKey>('unsigned');
    const q = useWorklist(['him', tab], () => getHimQueue(tab));
    const tiles = useMemo(() => q.data?.tiles ?? [], [q.data?.tiles]);
    // Rows kept from the previous tab (placeholderData) are not shown under the new tab's columns.
    const rows = q.isPlaceholderData ? [] : q.data?.rows ?? [];
    const tabs = useMemo(() => TABS.map((t) => ({ ...t, count: tiles.find((x) => x.key === t.key)?.value })), [tiles]);

    const columns = useMemo<WorklistColumn<HimQueueRow>[]>(() => {
        const patient: WorklistColumn<HimQueueRow> = { key: 'patient', header: 'Patient', className: 'min-w-[200px]' };
        if (tab === 'unsigned') {
            return [
                patient,
                {
                    key: 'noteType',
                    header: 'Document',
                    render: (r) => (
                        <span className="block">
                            <span className="font-semibold">{r.kind === 'chart_note' ? r.noteType : NOTE_TYPE_LABEL[r.noteType ?? ''] ?? r.noteType}</span>
                            <span className="block text-[11px] text-emr-muted dark:text-gray-400">{r.kind === 'chart_note' ? 'Chart note' : 'Clinical workspace note'}{r.title ? ` · ${r.title}` : ''}</span>
                        </span>
                    ),
                },
                { key: 'author', header: 'Owed by', render: (r) => <span>{r.assignedProvider ?? r.author ?? '—'}{r.authorRole ? <span className="block text-[11px] capitalize text-emr-muted">{r.authorRole.replaceAll('_', ' ')}</span> : null}</span> },
                { key: 'owes', header: 'Needs', hideOnMobile: true, render: (r) => <StatusChip value={r.owes ?? 'signature'} tone="warning" /> },
                { key: 'ageMinutes', header: 'Outstanding', render: (r) => <span className={`font-semibold tabular-nums ${ageTone(r.ageMinutes, 48 * 60, 7 * 24 * 60)}`}>{formatAge(r.ageMinutes)}</span> },
            ];
        }
        if (tab === 'documents') {
            return [
                patient,
                { key: 'name', header: 'Document', render: (r) => <span className="block"><span className="font-semibold">{r.name}</span><span className="block text-[11px] text-emr-muted dark:text-gray-400">{[r.documentType, r.mimeType, formatBytes(r.bytes)].filter(Boolean).join(' · ')}</span></span> },
                { key: 'uploadedBy', header: 'Uploaded by', hideOnMobile: true, render: (r) => r.uploadedBy ?? '—' },
                { key: 'documentDate', header: 'Document date', hideOnMobile: true, render: (r) => r.documentDate ?? '—' },
                { key: 'ageMinutes', header: 'Uploaded', render: (r) => <span className="tabular-nums">{formatAge(r.ageMinutes)} ago</span> },
            ];
        }
        return [
            patient,
            { key: 'missing', header: 'Missing consents', render: (r) => <span className="flex flex-wrap gap-1">{(r.missing ?? []).map((m) => <StatusChip key={m} value={m} tone="danger" />)}</span> },
            { key: 'encounterStatus', header: 'Encounter', hideOnMobile: true, render: (r) => <span className="capitalize">{(r.encounterStatus ?? '').replaceAll('_', ' ')}</span> },
            { key: 'ageMinutes', header: 'Admitted', render: (r) => <span className="tabular-nums">{formatAge(r.ageMinutes)} ago</span> },
        ];
    }, [tab]);

    const rowActions = (r: HimQueueRow): WorklistRowAction<HimQueueRow>[] => {
        if (r.kind === 'document') return [{ key: 'docs', label: 'Documents', to: chart(r, '/documents') ?? '/app/documents', icon: FileStack, tone: 'primary' }];
        if (r.kind === 'consent') return [{ key: 'consents', label: 'Consents', to: chart(r, '/consents') ?? '/app/patients/list', icon: FileSignature, tone: 'primary' }];
        if (r.kind === 'chart_note') return [{ key: 'notes', label: 'Notes tab', to: chart(r, '/notes') ?? '/app/patients/list', icon: FolderOpen, tone: 'primary', permission: 'chartnotes.view' }];
        return [{ key: 'chart', label: 'Open chart', to: chart(r, '/documents') ?? '/app/patients/list', icon: FolderOpen, tone: 'primary' }];
    };

    return (
        <DepartmentWorklist<HimQueueRow>
            eyebrow="Medical records"
            title="Medical records queue"
            subtitle="Outstanding signatures, today's filing and consent gaps across open encounters."
            tiles={tiles}
            columns={columns}
            rows={rows}
            statusTabs={tabs}
            activeStatus={tab}
            onStatusChange={(k) => setTab(k as TabKey)}
            rowActions={rowActions}
            rowHref={(r) => chart(r, '/documents')}
            emptyText={tab === 'unsigned' ? 'No documentation older than 48 hours is unsigned.' : tab === 'documents' ? 'Nothing uploaded yet today.' : 'Every open encounter has its required consents.'}
            loading={q.isPending || q.isPlaceholderData}
            refreshing={q.isFetching}
            truncated={q.data?.truncated}
            error={q.error ? q.error.message : null}
            onRefresh={() => void q.refetch()}
            dataUpdatedAt={q.dataUpdatedAt}
            headerActions={
                <Link to="/app/settings?tab=auditTrail" className="text-[11px] font-semibold text-primary hover:underline">
                    Audit trail
                </Link>
            }
        />
    );
}
