import { ArrowRightLeft, DoorOpen, UserPlus } from 'lucide-react';
import type { EncounterHeaderAdtModalState } from './encounterHeaderTypes';
import { CodeHeaderButton } from '../../features/code-event/components/CodeHeaderButton';
import type { CodeActivateContext } from '../../features/code-event/components/CodeActivateModal';
import { usePermissions } from '../../auth/usePermissions';

export interface EncounterActionButtonsProps {
    admitted: boolean;
    dischargeInitiated: boolean;
    codeEventContext?: CodeActivateContext;
    /** Encounter has a non-null bed assignment in workspace state (required to begin discharge). */
    bedReadyForDischarge: boolean;
    /** When true, transfer is disabled (no listed available beds after a successful fetch). */
    transferBlockedNoBeds: boolean;
    bedsFetchError: boolean;
    onOpenAdt: (state: EncounterHeaderAdtModalState) => void;
    onStartDischarge: () => void;
}

/** ADT quick actions for the compact facesheet header */
export function EncounterActionButtons({
    admitted,
    dischargeInitiated,
    bedReadyForDischarge,
    transferBlockedNoBeds,
    bedsFetchError,
    onOpenAdt,
    onStartDischarge,
    codeEventContext,
}: EncounterActionButtonsProps) {
    // RBAC Phase A: the quick actions mirror the server gates (adt.admit / adt.transfer /
    // adt.discharge / codeevent.manage) so a lab tech or billing officer is not offered a button
    // the server would 403.
    const { can } = usePermissions();
    const showCode = Boolean(codeEventContext?.patientId) && can('codeevent.manage');
    const transferDisabled =
        !admitted || dischargeInitiated || (transferBlockedNoBeds && !bedsFetchError);

    const transferTitle = dischargeInitiated
        ? 'Complete discharge before transferring'
        : transferBlockedNoBeds && !bedsFetchError
            ? 'No available beds in list — open ADT to enter a bed id manually'
            : undefined;

    if (!admitted) {
        return (
            <div className="flex shrink-0 items-center gap-2">
                {showCode ? <CodeHeaderButton context={codeEventContext!} size="sm" /> : null}
                {can('adt.admit') ? (
                <button
                    type="button"
                    onClick={() => onOpenAdt({ intent: 'admit' })}
                    className="inline-flex h-8 items-center justify-center gap-1.5 rounded-md border border-emr-border bg-emr-active px-3 text-xs font-semibold text-emr-accent transition hover:bg-emr-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emr-accent/40 disabled:pointer-events-none disabled:opacity-45 dark:border-primary-700/50 dark:bg-primary/20 dark:text-primary-200 dark:hover:bg-primary/30"
                >
                    <UserPlus className="h-3.5 w-3.5 shrink-0" aria-hidden />
                    Admit
                </button>
                ) : null}
            </div>
        );
    }

    return (
        <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
            {showCode ? <CodeHeaderButton context={codeEventContext!} size="sm" /> : null}
            {can('adt.transfer') ? (
            <button
                type="button"
                title={transferTitle}
                disabled={transferDisabled}
                onClick={() => onOpenAdt({ intent: 'transfer' })}
                className="inline-flex h-8 items-center justify-center gap-1.5 rounded-md border border-emr-border bg-emr-topnav px-3 text-xs font-semibold text-emr-text transition hover:bg-emr-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emr-accent/30 disabled:pointer-events-none disabled:opacity-45 dark:border-white/12 dark:bg-[#1a1816] dark:text-gray-100 dark:hover:bg-white/5"
            >
                <ArrowRightLeft className="h-3.5 w-3.5 shrink-0" aria-hidden />
                Transfer
            </button>
            ) : null}
            {can('adt.discharge') ? (
            <button
                type="button"
                title={
                    !bedReadyForDischarge
                        ? 'No bed linked to this encounter — refresh the chart or open from the bed board'
                        : dischargeInitiated
                          ? 'Continue discharge readiness and finalization'
                          : undefined
                }
                disabled={!bedReadyForDischarge}
                onClick={onStartDischarge}
                className="inline-flex h-8 items-center justify-center gap-1.5 rounded-md border border-amber-200/90 bg-amber-50 px-3 text-xs font-semibold text-amber-950 transition hover:bg-amber-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400/50 disabled:pointer-events-none disabled:opacity-45 dark:border-amber-900/45 dark:bg-amber-950/35 dark:text-amber-100 dark:hover:bg-amber-950/55"
            >
                <DoorOpen className="h-3.5 w-3.5 shrink-0" aria-hidden />
                {dischargeInitiated ? 'Continue discharge' : 'Start discharge'}
            </button>
            ) : null}
        </div>
    );
}

export { EncounterActionButtons as ActionButtons };
