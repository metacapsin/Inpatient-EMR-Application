import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { toast } from '@/lib/toast';
import { FileSignature, FileStack, FolderOpen, Inbox, X } from 'lucide-react';
import { fileToBase64 } from '@/lib/fileToBase64';
import { AppModal } from '../../components/shared/AppModal';
import { DepartmentWorklist, StatusChip, ageTone, formatAge } from '../../components/worklist/DepartmentWorklist';
import type { WorklistColumn, WorklistRowAction } from '../../components/worklist/DepartmentWorklist';
import { getHimQueue, useWorklist } from '../../services/worklists.service';
import {
    assignRecordRequest,
    fulfilRecordRequest,
    rejectRecordRequest,
    RECORD_REQUEST_REJECT_REASON_LABEL,
    RECORD_REQUEST_TYPE_LABEL,
    type RecordRequestRejectReason,
} from '../../services/recordRequests.service';
import type { HimQueueRow } from '../../types/worklists';

const TABS = [
    { key: 'unsigned', label: 'Unsigned > 48 h' },
    { key: 'documents', label: 'Uploaded today' },
    { key: 'consents', label: 'Consents missing' },
    { key: 'requests', label: 'Open requests' },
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

    const [assigningId, setAssigningId] = useState<string | null>(null);
    const [fulfilTarget, setFulfilTarget] = useState<HimQueueRow | null>(null);
    const [fulfilBusy, setFulfilBusy] = useState(false);
    const [rejectTarget, setRejectTarget] = useState<HimQueueRow | null>(null);
    const [rejectReason, setRejectReason] = useState<RecordRequestRejectReason>('not_available');
    const [rejectBusy, setRejectBusy] = useState(false);

    async function assign(r: HimQueueRow) {
        setAssigningId(r.id);
        try {
            const res = await assignRecordRequest(r.id);
            if (!res.ok) return toast.error(res.message);
            toast.success('Assigned to you');
            await q.refetch();
        } finally {
            setAssigningId(null);
        }
    }

    async function fulfil(file: File) {
        if (!fulfilTarget) return;
        setFulfilBusy(true);
        try {
            const { base64, mimeType } = await fileToBase64(file);
            const res = await fulfilRecordRequest(fulfilTarget.id, { name: file.name, mimeType, contentBase64: base64 });
            if (!res.ok) return toast.error(res.message);
            toast.success('Request fulfilled');
            setFulfilTarget(null);
            await q.refetch();
        } catch {
            toast.error('Could not read that file');
        } finally {
            setFulfilBusy(false);
        }
    }

    async function reject() {
        if (!rejectTarget) return;
        setRejectBusy(true);
        try {
            const res = await rejectRecordRequest(rejectTarget.id, { reason: rejectReason });
            if (!res.ok) return toast.error(res.message);
            toast.success('Request rejected');
            setRejectTarget(null);
            await q.refetch();
        } finally {
            setRejectBusy(false);
        }
    }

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
        if (tab === 'consents') {
            return [
                patient,
                { key: 'missing', header: 'Missing consents', render: (r) => <span className="flex flex-wrap gap-1">{(r.missing ?? []).map((m) => <StatusChip key={m} value={m} tone="danger" />)}</span> },
                { key: 'encounterStatus', header: 'Encounter', hideOnMobile: true, render: (r) => <span className="capitalize">{(r.encounterStatus ?? '').replaceAll('_', ' ')}</span> },
                { key: 'ageMinutes', header: 'Admitted', render: (r) => <span className="tabular-nums">{formatAge(r.ageMinutes)} ago</span> },
            ];
        }
        return [
            patient,
            { key: 'requestType', header: 'Type', render: (r) => <span className="font-semibold">{RECORD_REQUEST_TYPE_LABEL[r.requestType as keyof typeof RECORD_REQUEST_TYPE_LABEL] ?? r.requestType}</span> },
            { key: 'notes', header: 'Notes', render: (r) => <span className="block max-w-[260px] truncate" title={r.notes ?? ''}>{r.notes || '—'}</span> },
            { key: 'requestedBy', header: 'Requested by', hideOnMobile: true, render: (r) => r.requestedBy ?? '—' },
            { key: 'status', header: 'Status', render: (r) => <StatusChip value={r.status ?? 'open'} tone={r.status === 'in_progress' ? 'info' : 'warning'} /> },
            { key: 'ageMinutes', header: 'Waiting', render: (r) => <span className="tabular-nums">{formatAge(r.ageMinutes)} ago</span> },
        ];
    }, [tab]);

    const rowActions = (r: HimQueueRow): WorklistRowAction<HimQueueRow>[] => {
        if (r.kind === 'document') return [{ key: 'docs', label: 'Documents', to: chart(r, '/documents') ?? '/app/documents', icon: FileStack, tone: 'primary' }];
        if (r.kind === 'consent') return [{ key: 'consents', label: 'Consents', to: chart(r, '/consents') ?? '/app/patients/list', icon: FileSignature, tone: 'primary' }];
        if (r.kind === 'chart_note') return [{ key: 'notes', label: 'Notes tab', to: chart(r, '/notes') ?? '/app/patients/list', icon: FolderOpen, tone: 'primary', permission: 'chartnotes.view' }];
        if (r.kind === 'request') {
            return [
                { key: 'assign', label: assigningId === r.id ? 'Assigning…' : 'Assign to me', onClick: () => void assign(r), icon: Inbox, tone: 'primary' },
                { key: 'fulfil', label: 'Fulfil', onClick: () => setFulfilTarget(r), icon: FileStack, tone: 'primary' },
                { key: 'reject', label: 'Reject', onClick: () => setRejectTarget(r), icon: X },
            ];
        }
        return [{ key: 'chart', label: 'Open chart', to: chart(r, '/documents') ?? '/app/patients/list', icon: FolderOpen, tone: 'primary' }];
    };

    return (
        <>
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
            emptyText={
                tab === 'unsigned'
                    ? 'No documentation older than 48 hours is unsigned.'
                    : tab === 'documents'
                      ? 'Nothing uploaded yet today.'
                      : tab === 'requests'
                        ? 'No open record requests.'
                        : 'Every open encounter has its required consents.'
            }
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

        <AppModal open={Boolean(fulfilTarget)} title="Fulfil record request" description={fulfilTarget ? `${RECORD_REQUEST_TYPE_LABEL[fulfilTarget.requestType as keyof typeof RECORD_REQUEST_TYPE_LABEL] ?? fulfilTarget.requestType} for ${fulfilTarget.patientName ?? 'this patient'}` : undefined} onClose={() => setFulfilTarget(null)}>
            <label className="btn btn-primary inline-flex w-full cursor-pointer items-center justify-center">
                {fulfilBusy ? 'Uploading…' : 'Choose file to attach'}
                <input
                    type="file"
                    className="hidden"
                    disabled={fulfilBusy}
                    accept=".pdf,.png,.jpg,.jpeg,.tif,.tiff,.txt,.dcm"
                    onChange={(e) => {
                        const file = e.target.files?.[0];
                        e.target.value = '';
                        if (file) void fulfil(file);
                    }}
                />
            </label>
        </AppModal>

        <AppModal open={Boolean(rejectTarget)} title="Reject record request" onClose={() => setRejectTarget(null)}>
            <div className="flex flex-col gap-3">
                <label className="text-xs font-semibold text-gray-700 dark:text-gray-300">
                    Reason
                    <select className="form-select mt-1 w-full" value={rejectReason} onChange={(e) => setRejectReason(e.target.value as RecordRequestRejectReason)}>
                        {Object.entries(RECORD_REQUEST_REJECT_REASON_LABEL).map(([value, label]) => (
                            <option key={value} value={value}>{label}</option>
                        ))}
                    </select>
                </label>
                <button type="button" disabled={rejectBusy} className="btn btn-danger" onClick={() => void reject()}>
                    {rejectBusy ? 'Rejecting…' : 'Reject request'}
                </button>
            </div>
        </AppModal>
        </>
    );
}
