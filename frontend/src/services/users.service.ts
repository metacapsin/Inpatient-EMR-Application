import api, { userAPI } from './api';

/** Staff account as returned by the backend's publicUser() (auth.js). */
export interface StaffUser {
    id: string;
    email: string;
    username: string;
    firstName: string;
    lastName: string;
    name: string;
    role: string;
    roleLabel: string;
    department: string | null;
    departmentId: string | null;
    permissions: string[];
    landingRoute: string;
    npi: string;
    deaNumber: string;
    mfaEnabled: boolean;
    isActive: boolean;
    createdAt: string | null;
}

export interface Department {
    id: string;
    name: string;
    type: string;
    /** Phase D2: the wards this (nursing) department covers — scopes its nurses' worklists. */
    wardIds: string[];
    createdAt?: string;
}

export interface CreateStaffUserInput {
    email: string;
    password: string;
    firstName: string;
    lastName: string;
    role: string;
    departmentId?: string | null;
    npi?: string;
    deaNumber?: string;
}

export type UpdateStaffUserInput = Partial<Omit<CreateStaffUserInput, 'email' | 'password'>> & {
    email?: string;
    password?: string;
    isActive?: boolean;
};

export type ServiceResult<T> = { ok: true; data: T } | { ok: false; message: string };

function fail(err: unknown, fallback: string): { ok: false; message: string } {
    const e = err as { response?: { data?: { message?: string } } };
    return { ok: false, message: e?.response?.data?.message || fallback };
}

const data = <T,>(res: { data?: { data?: T } }): T => res.data?.data as T;

export async function listStaffUsers(): Promise<ServiceResult<StaffUser[]>> {
    try {
        return { ok: true, data: data<StaffUser[]>(await userAPI.getUsers()) ?? [] };
    } catch (e) {
        return fail(e, 'Could not load users');
    }
}

export async function createStaffUser(input: CreateStaffUserInput): Promise<ServiceResult<StaffUser>> {
    try {
        return { ok: true, data: data<StaffUser>(await userAPI.registerUser(input)) };
    } catch (e) {
        return fail(e, 'Could not create the user');
    }
}

export async function updateStaffUser(id: string, input: UpdateStaffUserInput): Promise<ServiceResult<StaffUser>> {
    try {
        return { ok: true, data: data<StaffUser>(await userAPI.updateUser(id, input)) };
    } catch (e) {
        return fail(e, 'Could not update the user');
    }
}

export async function deleteStaffUser(id: string): Promise<ServiceResult<null>> {
    try {
        await userAPI.deleteUser(id);
        return { ok: true, data: null };
    } catch (e) {
        return fail(e, 'Could not delete the user');
    }
}

export async function listDepartments(): Promise<ServiceResult<Department[]>> {
    try {
        return { ok: true, data: data<Department[]>(await api.get('/api/departments')) ?? [] };
    } catch (e) {
        return fail(e, 'Could not load departments');
    }
}

export async function createDepartment(input: { name: string; type: string; wardIds?: string[] }): Promise<ServiceResult<Department>> {
    try {
        return { ok: true, data: data<Department>(await api.post('/api/departments', input)) };
    } catch (e) {
        return fail(e, 'Could not create the department');
    }
}

export async function updateDepartment(id: string, input: { name?: string; type?: string; wardIds?: string[] }): Promise<ServiceResult<Department>> {
    try {
        return { ok: true, data: data<Department>(await api.put(`/api/departments/${encodeURIComponent(id)}`, input)) };
    } catch (e) {
        return fail(e, 'Could not update the department');
    }
}

/** Temporary password for a new account — meets the NIST length policy; the user changes it at first sign-in. */
export function generateTemporaryPassword(): string {
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
    const bytes = new Uint8Array(14);
    crypto.getRandomValues(bytes);
    const body = Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
    return `Tmp-${body}!7`;
}
