import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { CalendarPlus, FileSignature, Hospital, ShieldCheck, UserPlus } from 'lucide-react';
import { DepartmentWorklist, StatusChip, ageTone, formatAge } from '../../components/worklist/DepartmentWorklist';
import type { WorklistColumn, WorklistRowAction } from '../../components/worklist/DepartmentWorklist';
import { getFrontDeskBoard, useWorklist } from '../../services/worklists.service';
import type { FrontDeskRow } from '../../types/worklists';

const TABS = [
    { key: 'admissions', label: 'Admissions today' },
    { key: 'appointments', label: 'Appointments today' },
    { key: 'eligibility', label: 'Eligibility pending' },
    { key: 'consents', label: 'Consents missing' },
] as const;
type TabKey = (typeof TABS)[number]['key'];

const APPT_TONE: Record<string, 'default' | 'info' | 'warning' | 'danger' | 'success'> = {
    Scheduled: 'default',
    Confirmed: 'info',
    'Checked In': 'success',
    'In Progress': 'info',
    Completed: 'success',
    'No Show': 'danger',
    Cancelled: 'default',
};

const chart = (r: FrontDeskRow, tab: string) => (r.patientId ? `/app/facesheet/${encodeURIComponent(r.patientId)}${tab}` : null);

/**
 * Front-desk board (RBAC Phase B, portal 8): registration clerks land here. Reads
 * GET /api/worklists/front-desk. Register / admit / book / run eligibility all happen on the
 * existing screens this board links to.
 */
export default function FrontDeskBoardPage() {
    const [tab, setTab] = useState<TabKey>('admissions');
    const q = useWorklist(['front-desk', tab], () => getFrontDeskBoard(tab));
    const tiles = useMemo(() => q.data?.tiles ?? [], [q.data?.tiles]);
    // Rows kept from the previous tab (placeholderData) are not shown under the new tab's columns.
    const rows = q.isPlaceholderData ? [] : q.data?.rows ?? [];
    const tabs = useMemo(() => TABS.map((t) => ({ ...t, count: tiles.find((x) => x.key === t.key)?.value })), [tiles]);

    const columns = useMemo<WorklistColumn<FrontDeskRow>[]>(() => {
        const patient: WorklistColumn<FrontDeskRow> = { key: 'patient', header: 'Patient', className: 'min-w-[200px]' };
        if (tab === 'admissions') {
            return [
                patient,
                { key: 'admissionType', header: 'Admission', render: (r) => <span className="capitalize">{r.admissionType ?? '—'}{r.source ? <span className="block text-[11px] normal-case text-emr-muted">{r.source}</span> : null}</span> },
                { key: 'attendingName', header: 'Attending', hideOnMobile: true, render: (r) => r.attendingName ?? '—' },
                { key: 'consentsMissing', header: 'Consents', render: (r) => (r.consentsMissing ? <StatusChip value={`${r.consentsMissing} missing`} tone="danger" /> : <StatusChip value="Complete" tone="success" />) },
                { key: 'ageMinutes', header: 'Admitted', render: (r) => <span className="tabular-nums">{formatAge(r.ageMinutes)} ago</span> },
            ];
        }
        if (tab === 'appointments') {
            return [
                { key: 'startTime', header: 'Time', render: (r) => <span className="font-mono text-[12px] font-semibold">{r.startTime ?? '—'}{r.duration ? <span className="ml-1 text-[10px] font-normal text-emr-muted">{r.duration} min</span> : null}</span> },
                patient,
                { key: 'reason', header: 'Visit', render: (r) => <span>{r.reason ?? '—'}{r.visitMode ? <span className="block text-[11px] text-emr-muted">{r.visitMode}</span> : null}</span> },
                { key: 'providerName', header: 'Provider', hideOnMobile: true, render: (r) => r.providerName ?? '—' },
                {
                    key: 'status',
                    header: 'Status',
                    render: (r) => (
                        <span className="flex flex-wrap gap-1">
                            <StatusChip value={r.status ?? ''} tone={APPT_TONE[r.status ?? ''] ?? 'default'} />
                            {r.ageMinutes && r.ageMinutes > 10 ? <span className={`text-[11px] font-semibold ${ageTone(r.ageMinutes, 10, 30)}`}>{formatAge(r.ageMinutes)} late</span> : null}
                        </span>
                    ),
                },
            ];
        }
        if (tab === 'eligibility') {
            return [
                patient,
                { key: 'payer', header: 'Coverage', render: (r) => <span>{r.payer ?? '—'}<span className="block text-[11px] text-emr-muted">{[r.planType, r.rank, r.memberId ? `member ${r.memberId}` : null].filter(Boolean).join(' · ')}</span></span> },
                { key: 'appointmentTime', header: 'Today', hideOnMobile: true, render: (r) => (r.appointmentTime ? `Appointment ${r.appointmentTime}` : r.encounterId ? 'Inpatient' : '—') },
                { key: 'ageMinutes', header: 'Last check', render: (r) => (r.lastCheckedAt ? <span className="tabular-nums">{formatAge(r.ageMinutes)} ago</span> : <StatusChip value="Never checked" tone="warning" />) },
            ];
        }
        return [
            patient,
            { key: 'missing', header: 'Missing consents', render: (r) => <span className="flex flex-wrap gap-1">{(r.missing ?? []).map((m) => <StatusChip key={m} value={m} tone="danger" />)}</span> },
            { key: 'encounterStatus', header: 'Encounter', hideOnMobile: true, render: (r) => <span className="capitalize">{(r.encounterStatus ?? '').replaceAll('_', ' ')}</span> },
            { key: 'ageMinutes', header: 'Admitted', render: (r) => <span className="tabular-nums">{formatAge(r.ageMinutes)} ago</span> },
        ];
    }, [tab]);

    const rowActions = (r: FrontDeskRow): WorklistRowAction<FrontDeskRow>[] => {
        if (r.kind === 'admission') return [{ key: 'adt', label: 'ADT', to: chart(r, '/adt') ?? '/app/adt', icon: Hospital, permission: 'adt.view', tone: 'primary' }, { key: 'demo', label: 'Demographics', to: chart(r, '/demographic') ?? '/app/patients/list' }];
        if (r.kind === 'appointment') return [{ key: 'appts', label: 'Appointment list', to: '/app/appointments', icon: CalendarPlus, permission: 'appointments.view', tone: 'primary' }, { key: 'demo', label: 'Demographics', to: chart(r, '/demographic') ?? '/app/patients/list' }];
        if (r.kind === 'eligibility') return [{ key: 'elig', label: 'Run eligibility', to: chart(r, '/demographic') ?? '/app/patients/list', icon: ShieldCheck, permission: 'billing.eligibility', tone: 'primary' }];
        return [{ key: 'consents', label: 'Capture consent', to: chart(r, '/consents') ?? '/app/patients/list', icon: FileSignature, permission: 'consents.capture', tone: 'primary' }];
    };

    return (
        <DepartmentWorklist<FrontDeskRow>
            eyebrow="Patient access"
            title="Front-desk board"
            subtitle="Today's admissions and appointments, coverage still to verify, and consents still to capture."
            tiles={tiles}
            columns={columns}
            rows={rows}
            statusTabs={tabs}
            activeStatus={tab}
            onStatusChange={(k) => setTab(k as TabKey)}
            rowActions={rowActions}
            rowHref={(r) => chart(r, '/demographic')}
            emptyText={tab === 'admissions' ? 'No admissions yet today.' : tab === 'appointments' ? 'No appointments today.' : tab === 'eligibility' ? 'Every covered patient has a recent eligibility check.' : 'Every open encounter has its required consents.'}
            loading={q.isPending || q.isPlaceholderData}
            refreshing={q.isFetching}
            truncated={q.data?.truncated}
            error={q.error ? q.error.message : null}
            onRefresh={() => void q.refetch()}
            dataUpdatedAt={q.dataUpdatedAt}
            headerActions={
                <>
                    <Link to="/app/patients/register" className="inline-flex items-center gap-1 text-[11px] font-semibold text-primary hover:underline">
                        <UserPlus className="h-3.5 w-3.5" aria-hidden /> Register
                    </Link>
                    <Link to="/app/appointments/add" className="inline-flex items-center gap-1 text-[11px] font-semibold text-primary hover:underline">
                        <CalendarPlus className="h-3.5 w-3.5" aria-hidden /> Book
                    </Link>
                </>
            }
        />
    );
}
