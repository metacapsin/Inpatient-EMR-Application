/**
 * Department worklists API client (RBAC Phase B). One function per portal over
 * GET /api/worklists/:portal; each returns `{ tiles, rows }`. `useWorklist` wraps them in React Query
 * with the 30 s refetch the portals share.
 */
import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import api from './api';
import { getApiErrorMessage } from '../lib/httpError';
import type { FrontDeskRow, HimQueueRow, ImagingWorklistRow, LabWorklistRow, NursingWorklistPayload, PharmacyQueueRow, ProviderWorklistRow, ResultsInboxPayload, ResultsInboxRow, UnitOverviewPayload, WorklistPayload, WorklistPortalLink, WorklistRowBase } from '../types/worklists';

type Envelope<T> = { status: string; message?: string; data?: T };

async function get<T>(url: string, params?: Record<string, string | undefined>, fallback = 'Failed to load worklist'): Promise<T> {
    try {
        const clean = params
            ? Object.fromEntries(Object.entries(params).filter(([, v]) => v !== undefined && v !== ''))
            : undefined;
        const { data } = await api.get<Envelope<T>>(url, { params: clean });
        if (data?.data === undefined) throw new Error(data?.message || fallback);
        return data.data;
    } catch (e) {
        throw new Error(getApiErrorMessage(e, fallback));
    }
}

function normalize<Row extends WorklistRowBase>(raw: WorklistPayload<Row> | undefined): WorklistPayload<Row> {
    return { tiles: Array.isArray(raw?.tiles) ? raw.tiles : [], rows: Array.isArray(raw?.rows) ? raw.rows : [], truncated: Boolean(raw?.truncated) };
}

export const WORKLIST_REFETCH_MS = 30_000;

/** Portals the signed-in role may open (server-side view of the registry). */
export async function listMyPortals(): Promise<WorklistPortalLink[]> {
    const rows = await get<WorklistPortalLink[]>('/api/worklists');
    return Array.isArray(rows) ? rows : [];
}

export async function getLabWorklist(status?: string): Promise<WorklistPayload<LabWorklistRow>> {
    return normalize(await get<WorklistPayload<LabWorklistRow>>('/api/worklists/lab', { status }));
}

export async function getImagingWorklist(status?: string): Promise<WorklistPayload<ImagingWorklistRow>> {
    return normalize(await get<WorklistPayload<ImagingWorklistRow>>('/api/worklists/imaging', { status }));
}

export async function getResultsInbox(tab?: string, unit?: string): Promise<ResultsInboxPayload> {
    const raw = await get<ResultsInboxPayload>('/api/worklists/results', { tab, unit });
    return { ...normalize<ResultsInboxRow>(raw), scope: raw?.scope ?? 'all', department: raw?.department ?? null };
}

export async function getProviderWorklist(tab?: string): Promise<WorklistPayload<ProviderWorklistRow>> {
    return normalize(await get<WorklistPayload<ProviderWorklistRow>>('/api/worklists/provider', { tab }));
}

export async function getNursingWorklist(unit?: string): Promise<NursingWorklistPayload> {
    const raw = await get<NursingWorklistPayload>('/api/worklists/nursing', { unit });
    return {
        ...normalize(raw),
        scope: raw?.scope ?? 'all',
        shift: raw?.shift ?? 'day',
        unitId: raw?.unitId ?? null,
        wardIds: Array.isArray(raw?.wardIds) ? raw.wardIds : null,
        department: raw?.department ?? null,
        wards: Array.isArray(raw?.wards) ? raw.wards : [],
        canViewAnyWard: raw?.canViewAnyWard ?? true,
    };
}

export async function getUnitOverview(wardId?: string): Promise<UnitOverviewPayload> {
    const raw = await get<UnitOverviewPayload>('/api/worklists/unit', { wardId });
    return { ...normalize(raw), ward: raw?.ward ?? null, wards: Array.isArray(raw?.wards) ? raw.wards : [], shift: raw?.shift ?? 'day' };
}

export async function getPharmacyQueue(tab?: string): Promise<WorklistPayload<PharmacyQueueRow>> {
    return normalize(await get<WorklistPayload<PharmacyQueueRow>>('/api/worklists/pharmacy', { tab }));
}

export async function getHimQueue(tab?: string): Promise<WorklistPayload<HimQueueRow>> {
    return normalize(await get<WorklistPayload<HimQueueRow>>('/api/worklists/him', { tab }));
}

export async function getFrontDeskBoard(tab?: string): Promise<WorklistPayload<FrontDeskRow>> {
    return normalize(await get<WorklistPayload<FrontDeskRow>>('/api/worklists/front-desk', { tab }));
}

/** Shared query options: 30 s refetch, refetch on focus. The previous payload is kept as placeholder
 *  data so the tiles do not blank out on a tab change; pages must not render placeholder rows under the
 *  new tab's columns (check `isPlaceholderData`). */
export function useWorklist<Row extends WorklistRowBase, P extends WorklistPayload<Row> = WorklistPayload<Row>>(
    key: readonly unknown[],
    fetcher: () => Promise<P>,
    opts: { enabled?: boolean } = {},
): UseQueryResult<P, Error> {
    return useQuery<P, Error>({
        queryKey: ['worklists', ...key],
        queryFn: fetcher,
        enabled: opts.enabled ?? true,
        staleTime: 10_000,
        refetchInterval: WORKLIST_REFETCH_MS,
        refetchOnWindowFocus: true,
        placeholderData: (prev) => prev,
    });
}
