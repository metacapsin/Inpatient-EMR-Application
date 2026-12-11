import api from './api';
import { getApiErrorMessage } from '../lib/httpError';
import type { ServiceResult } from '../types/dischargeReadiness';

export type RecordRequestType = 'outside_records' | 'prior_imaging' | 'scanned_consent' | 'referral_letter' | 'other';
export type RecordRequestStatus = 'open' | 'in_progress' | 'fulfilled' | 'rejected';
export type RecordRequestRejectReason = 'insufficient_info' | 'wrong_facility' | 'duplicate' | 'not_available' | 'other';

export const RECORD_REQUEST_TYPE_LABEL: Record<RecordRequestType, string> = {
    outside_records: 'Outside records',
    prior_imaging: 'Prior imaging',
    scanned_consent: 'Scanned consent',
    referral_letter: 'Referral letter',
    other: 'Other',
};

export const RECORD_REQUEST_REJECT_REASON_LABEL: Record<RecordRequestRejectReason, string> = {
    insufficient_info: 'Insufficient information',
    wrong_facility: 'Wrong facility',
    duplicate: 'Duplicate request',
    not_available: 'Record not available',
    other: 'Other',
};

export interface RecordRequest {
    id: string;
    patientId: string;
    encounterId: string | null;
    requestedBy: string | null;
    requestedByName: string | null;
    requestType: RecordRequestType;
    notes: string;
    status: RecordRequestStatus;
    assignedTo: string | null;
    assignedToName: string | null;
    fulfilledDocumentId: string | null;
    rejectionReason: string | null;
    createdAt: string;
    updatedAt: string;
    fulfilledAt: string | null;
}

const unwrap = <T,>(body: unknown): T => (body && typeof body === 'object' && 'data' in (body as object) ? (body as { data: T }).data : (body as T));

export async function listRecordRequests(params: { status?: RecordRequestStatus; patientId?: string } = {}): Promise<RecordRequest[]> {
    const { data } = await api.get('/api/record-requests', { params });
    const raw = unwrap<RecordRequest[]>(data);
    return Array.isArray(raw) ? raw : [];
}

export async function createRecordRequest(body: { patientId: string; encounterId?: string; requestType: RecordRequestType; notes?: string }): Promise<ServiceResult<RecordRequest>> {
    try {
        const { data } = await api.post('/api/record-requests', body);
        return { ok: true, data: unwrap(data) };
    } catch (e) {
        return { ok: false, message: getApiErrorMessage(e, 'Could not submit the records request') };
    }
}

export async function assignRecordRequest(id: string): Promise<ServiceResult<RecordRequest>> {
    try {
        const { data } = await api.post(`/api/record-requests/${encodeURIComponent(id)}/assign`);
        return { ok: true, data: unwrap(data) };
    } catch (e) {
        return { ok: false, message: getApiErrorMessage(e, 'Could not assign the request') };
    }
}

export async function fulfilRecordRequest(id: string, body: { name: string; mimeType: string; contentBase64: string; documentType?: string }): Promise<ServiceResult<RecordRequest>> {
    try {
        const { data } = await api.post(`/api/record-requests/${encodeURIComponent(id)}/fulfil`, body);
        return { ok: true, data: unwrap(data) };
    } catch (e) {
        return { ok: false, message: getApiErrorMessage(e, 'Could not fulfil the request') };
    }
}

export async function rejectRecordRequest(id: string, body: { reason: RecordRequestRejectReason; notes?: string }): Promise<ServiceResult<RecordRequest>> {
    try {
        const { data } = await api.post(`/api/record-requests/${encodeURIComponent(id)}/reject`, body);
        return { ok: true, data: unwrap(data) };
    } catch (e) {
        return { ok: false, message: getApiErrorMessage(e, 'Could not reject the request') };
    }
}
