import { z } from 'zod';
import api from './api';
import { getApiErrorMessage } from '../lib/httpError';
import type { ServiceResult } from './users.service';

/**
 * Settings → Roles & Permissions (RBAC Phase D). Per-tenant overrides on top of the registry:
 * GET /api/settings/role-permissions, PUT/DELETE /api/settings/role-permissions/:role.
 */
export const rolePermissionViewSchema = z.object({
    role: z.string(),
    label: z.string(),
    defaults: z.array(z.string()),
    grants: z.array(z.string()),
    revokes: z.array(z.string()),
    effective: z.array(z.string()),
    locked: z.array(z.string()),
    reason: z.string().nullable().optional(),
    updatedAt: z.string().nullable().optional(),
});
export type RolePermissionView = z.infer<typeof rolePermissionViewSchema>;

const listSchema = z.object({
    permissions: z.array(z.string()),
    adminExcluded: z.array(z.string()),
    roles: z.array(rolePermissionViewSchema),
});
export type RolePermissionsList = z.infer<typeof listSchema>;

const unwrap = <T>(body: unknown): T => (body && typeof body === 'object' && 'data' in (body as object) ? (body as { data: T }).data : (body as T));

export async function listRolePermissions(): Promise<ServiceResult<RolePermissionsList>> {
    try {
        const { data } = await api.get('/api/settings/role-permissions');
        return { ok: true, data: listSchema.parse(unwrap(data)) };
    } catch (e) {
        return { ok: false, message: getApiErrorMessage(e, 'Could not load role permissions') };
    }
}

export async function saveRolePermissions(role: string, input: { grants: string[]; revokes: string[]; reason?: string }): Promise<ServiceResult<RolePermissionView>> {
    try {
        const { data } = await api.put(`/api/settings/role-permissions/${encodeURIComponent(role)}`, input);
        return { ok: true, data: rolePermissionViewSchema.parse(unwrap(data)) };
    } catch (e) {
        return { ok: false, message: getApiErrorMessage(e, 'Could not save role permissions') };
    }
}

export async function resetRolePermissions(role: string): Promise<ServiceResult<RolePermissionView>> {
    try {
        const { data } = await api.delete(`/api/settings/role-permissions/${encodeURIComponent(role)}`);
        return { ok: true, data: rolePermissionViewSchema.parse(unwrap(data)) };
    } catch (e) {
        return { ok: false, message: getApiErrorMessage(e, 'Could not reset role permissions') };
    }
}
