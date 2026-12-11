import { useMemo, useState } from 'react';
import { toast } from '@/lib/toast';
import { FaPaperclip, FaStamp } from 'react-icons/fa';
import type { RadiologyOrder } from '../types/radiologyOrder.types';
import { RADIOLOGY_SECTION_CARD_CLASS } from '../constants/radiologyLayout';
import { formatRadiologyDateTime, resolveOrderId } from '../utils/radiologyMappers';
import { downloadRadiologyReport } from '../../../services/radiologyOrder.service';
import { RadiologyEmptyState } from './RadiologyEmptyState';

const FIELD_LABEL = 'text-[10px] font-bold uppercase tracking-wide text-gray-500 dark:text-gray-400';
const FIELD_VALUE = 'text-xs font-medium text-gray-900 dark:text-gray-100';

type ResultsReportsTabProps = {
    orders: RadiologyOrder[];
    /** Phase C: `imaging.result.finalize` — sign off on an uploaded report (the radiology tech's
     *  upload action lives on the Imaging Orders tab, which lists studies that don't have a report yet). */
    canFinalize?: boolean;
    onFinalize?: (orderId: string) => Promise<void>;
};

function hasResultData(order: RadiologyOrder): boolean {
    return Boolean(
        order.resultedAt ||
            order.performedAt ||
            order.impression?.trim() ||
            order.findings?.trim() ||
            order.radiologistName?.trim() ||
            order.reportDocumentId
    );
}

export function ResultsReportsTab({ orders, canFinalize, onFinalize }: ResultsReportsTabProps) {
    const withResults = useMemo(() => orders.filter(hasResultData), [orders]);
    const [selectedId, setSelectedId] = useState('');
    const [finalizing, setFinalizing] = useState(false);

    const selected = useMemo(() => {
        if (!withResults.length) return null;
        const id = selectedId || resolveOrderId(withResults[0]);
        return withResults.find((o) => resolveOrderId(o) === id) ?? withResults[0];
    }, [withResults, selectedId]);

    if (!withResults.length) {
        return (
            <RadiologyEmptyState
                title="No resulted studies"
                description="Final, preliminary, and amended reports will appear here once imaging results are filed for this encounter."
            />
        );
    }

    const contact = selected?.radiologistId?.trim()
        ? `ID: ${selected.radiologistId}`
        : '—';

    async function finalize() {
        if (!selected || !onFinalize) return;
        setFinalizing(true);
        try {
            await onFinalize(resolveOrderId(selected));
        } finally {
            setFinalizing(false);
        }
    }

    async function downloadReport() {
        if (!selected) return;
        try {
            await downloadRadiologyReport(resolveOrderId(selected));
        } catch {
            toast.error('Could not download the report');
        }
    }

    return (
        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-hidden px-2 py-1.5 lg:px-3">
            <div className="shrink-0">
                <label className="sr-only" htmlFor="rad-result-select">
                    Select study
                </label>
                <select
                    id="rad-result-select"
                    value={selected ? resolveOrderId(selected) : ''}
                    onChange={(e) => setSelectedId(e.target.value)}
                    className="h-9 w-full max-w-md rounded-lg border border-gray-200/80 bg-white px-2 text-xs dark:border-white/10 dark:bg-[#1a1816]"
                >
                    {withResults.map((o) => (
                        <option key={resolveOrderId(o)} value={resolveOrderId(o)}>
                            {o.modality} — {o.bodyRegion} ({formatRadiologyDateTime(o.resultedAt ?? o.performedAt)})
                        </option>
                    ))}
                </select>
            </div>

            {selected ? (
                <article className={`${RADIOLOGY_SECTION_CARD_CLASS} flex-1 overflow-y-auto p-4 [scrollbar-width:thin]`}>
                    {selected.reportDocumentId ? (
                        <div className="mb-3 flex flex-wrap items-center gap-2">
                            <button type="button" onClick={() => void downloadReport()} className="inline-flex items-center gap-1 rounded-full bg-gray-100 px-2 py-1 text-[11px] text-gray-700 hover:underline dark:bg-gray-800 dark:text-gray-200">
                                <FaPaperclip className="h-3 w-3" /> Report file
                            </button>
                            {selected.status === 'Final' || selected.status === 'Amended' ? (
                                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200">
                                    <FaStamp className="h-3 w-3" /> Finalized
                                </span>
                            ) : canFinalize && onFinalize ? (
                                <button type="button" disabled={finalizing} className="btn btn-sm btn-outline-success py-0.5" onClick={() => void finalize()}>
                                    <FaStamp className="mr-1 h-3 w-3" /> {finalizing ? 'Finalizing…' : 'Finalize'}
                                </button>
                            ) : (
                                <span className="text-[11px] text-amber-700">Awaiting radiologist sign-off</span>
                            )}
                        </div>
                    ) : null}
                    <dl className="grid grid-cols-12 gap-x-4 gap-y-4">
                        <div className="col-span-12 md:col-span-6">
                            <dt className={FIELD_LABEL}>Study Date/Time Performed</dt>
                            <dd className={FIELD_VALUE}>{formatRadiologyDateTime(selected.performedAt)}</dd>
                        </div>
                        <div className="col-span-12 md:col-span-6">
                            <dt className={FIELD_LABEL}>Resulted Date/Time</dt>
                            <dd className={FIELD_VALUE}>{formatRadiologyDateTime(selected.resultedAt)}</dd>
                        </div>
                        <div className="col-span-12 md:col-span-6">
                            <dt className={FIELD_LABEL}>Radiologist Name</dt>
                            <dd className={FIELD_VALUE}>{selected.radiologistName?.trim() || '—'}</dd>
                        </div>
                        <div className="col-span-12 md:col-span-6">
                            <dt className={FIELD_LABEL}>Radiologist Contact</dt>
                            <dd className={FIELD_VALUE}>{contact}</dd>
                        </div>
                        <div className="col-span-12">
                            <dt className={FIELD_LABEL}>Impression</dt>
                            <dd className={`${FIELD_VALUE} whitespace-pre-wrap`}>{selected.impression?.trim() || '—'}</dd>
                        </div>
                        <div className="col-span-12">
                            <dt className={FIELD_LABEL}>Findings</dt>
                            <dd className={`${FIELD_VALUE} whitespace-pre-wrap`}>{selected.findings?.trim() || '—'}</dd>
                        </div>
                        <div className="col-span-12 md:col-span-4">
                            <dt className={FIELD_LABEL}>Critical Value Flag</dt>
                            <dd className={FIELD_VALUE}>
                                {selected.criticalValue ? (
                                    <span className="font-bold text-red-700 dark:text-red-300">Critical</span>
                                ) : (
                                    'No'
                                )}
                            </dd>
                        </div>
                        <div className="col-span-12 md:col-span-4">
                            <dt className={FIELD_LABEL}>Critical Value Notified To</dt>
                            <dd className={FIELD_VALUE}>{selected.criticalValueNotifiedTo?.trim() || '—'}</dd>
                        </div>
                        <div className="col-span-12 md:col-span-4">
                            <dt className={FIELD_LABEL}>DICOM Viewer Link</dt>
                            <dd className={FIELD_VALUE}>
                                {selected.dicomViewerUrl?.trim() ? (
                                    <a
                                        href={selected.dicomViewerUrl}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="text-primary hover:underline"
                                    >
                                        Open viewer
                                    </a>
                                ) : (
                                    '—'
                                )}
                            </dd>
                        </div>
                    </dl>
                </article>
            ) : null}
        </div>
    );
}
