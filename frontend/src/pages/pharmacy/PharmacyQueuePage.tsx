import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { toast } from '@/lib/toast';
import { CheckCircle2, ClipboardList, FolderOpen, Pill, ShieldAlert, XCircle } from 'lucide-react';
import { AppModal } from '../../components/shared/AppModal';
import { DepartmentWorklist, PriorityBadge, StatusChip, ageTone, formatAge } from '../../components/worklist/DepartmentWorklist';
import type { WorklistColumn, WorklistRowAction } from '../../components/worklist/DepartmentWorklist';
import { getPharmacyQueue, useWorklist } from '../../services/worklists.service';
import { rejectOrder, verifyOrder } from '../../services/cpoeOrders.service';
import { PHARMACY_REJECT_REASON_LABEL, PHARMACY_REJECT_REASONS, type PharmacyRejectReason } from '../../types/cpoeOrders';
import type { PharmacyQueueRow } from '../../types/worklists';

const TABS = [
    { key: 'verify', label: 'To verify' },
    { key: 'alerts', label: 'Overridden alerts' },
    { key: 'medrec', label: 'Med recs pending' },
    { key: 'discharge', label: 'Discharge lists' },
    { key: 'rejected', label: 'Rejected' },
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

    const [verifyingId, setVerifyingId] = useState<string | null>(null);
    const [rejectTarget, setRejectTarget] = useState<PharmacyQueueRow | null>(null);
    const [rejectReason, setRejectReason] = useState<PharmacyRejectReason>('dose');
    const [rejectNotes, setRejectNotes] = useState('');
    const [rejectBusy, setRejectBusy] = useState(false);

    async function verify(r: PharmacyQueueRow) {
        setVerifyingId(r.id);
        try {
            await verifyOrder(r.id);
            toast.success(`${r.medication ?? 'Order'} verified`);
            await q.refetch();
        } catch (e) {
            toast.error(e instanceof Error ? e.message : 'Could not verify the order');
        } finally {
            setVerifyingId(null);
        }
    }

    async function reject() {
        if (!rejectTarget) return;
        setRejectBusy(true);
        try {
            await rejectOrder(rejectTarget.id, rejectReason, rejectNotes.trim() || undefined);
            toast.success(`${rejectTarget.medication ?? 'Order'} rejected`);
            setRejectTarget(null);
            setRejectNotes('');
            await q.refetch();
        } catch (e) {
            toast.error(e instanceof Error ? e.message : 'Could not reject the order');
        } finally {
            setRejectBusy(false);
        }
    }

    const columns = useMemo<WorklistColumn<PharmacyQueueRow>[]>(() => {
        const patient: WorklistColumn<PharmacyQueueRow> = { key: 'patient', header: 'Patient', className: 'min-w-[200px]' };
        if (tab === 'verify' || tab === 'rejected') {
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
                tab === 'rejected'
                    ? { key: 'rejectionReason', header: 'Reason', render: (r) => <span className="block max-w-[260px] whitespace-normal text-[11px]">{r.rejectionReason ?? '—'}</span> }
                    : {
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
                { key: 'ageMinutes', header: tab === 'rejected' ? 'Rejected' : 'Waiting', render: (r) => <span className={`font-semibold tabular-nums ${ageTone(r.ageMinutes, 60, 240)}`}>{formatAge(r.ageMinutes)}</span> },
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
        if (r.kind === 'order' && tab === 'verify') {
            return [
                { key: 'verify', label: verifyingId === r.id ? 'Verifying…' : 'Verify', onClick: () => void verify(r), icon: CheckCircle2, permission: 'meds.verify', tone: 'primary' },
                { key: 'reject', label: 'Reject', onClick: () => setRejectTarget(r), icon: XCircle, permission: 'meds.reject' },
                meds,
            ];
        }
        if (r.kind === 'order') return [{ key: 'open', label: 'Open order', to: medMgmt(r, 'pharmacy'), icon: ClipboardList, tone: 'primary' }, meds];
        if (r.kind === 'alert') return [{ key: 'open', label: 'Review', to: chart(r, '/medications') ?? '/app/patients/list', icon: ShieldAlert, tone: 'primary' }];
        if (r.kind === 'medrec') return [{ key: 'rec', label: 'Med rec', to: medMgmt(r, 'reconciliation'), icon: ClipboardList, permission: 'medrec.edit', tone: 'primary' }, meds];
        return [{ key: 'dl', label: 'Discharge list', to: medMgmt(r, 'discharge'), icon: FolderOpen, tone: 'primary' }, meds];
    };

    return (
        <>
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
            emptyText={tab === 'verify' ? 'No medication orders waiting for verification.' : tab === 'rejected' ? 'No rejected orders.' : 'Nothing waiting here.'}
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

        <AppModal open={Boolean(rejectTarget)} title="Reject order" description={rejectTarget ? `${rejectTarget.medication ?? 'Order'} for ${rejectTarget.patientName ?? 'this patient'}` : undefined} onClose={() => setRejectTarget(null)}>
            <div className="flex flex-col gap-3">
                <label className="text-xs font-semibold text-gray-700 dark:text-gray-300">
                    Reason
                    <select className="form-select mt-1 w-full" value={rejectReason} onChange={(e) => setRejectReason(e.target.value as PharmacyRejectReason)}>
                        {PHARMACY_REJECT_REASONS.map((value) => (
                            <option key={value} value={value}>{PHARMACY_REJECT_REASON_LABEL[value]}</option>
                        ))}
                    </select>
                </label>
                <label className="text-xs font-semibold text-gray-700 dark:text-gray-300">
                    Notes (optional)
                    <textarea className="form-textarea mt-1 w-full" rows={3} value={rejectNotes} onChange={(e) => setRejectNotes(e.target.value)} />
                </label>
                <button type="button" disabled={rejectBusy} className="btn btn-danger" onClick={() => void reject()}>
                    {rejectBusy ? 'Rejecting…' : 'Reject order'}
                </button>
            </div>
        </AppModal>
        </>
    );
}
