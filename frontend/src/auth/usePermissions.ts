import { useMemo } from 'react';
import { useSelector } from 'react-redux';
import type { IRootState } from '../store';
import { landingRouteForRole, permissionsForRole } from './permissions';

export type PermissionInput = string | readonly string[];

const toKeys = (input: PermissionInput | undefined): readonly string[] =>
    input === undefined ? [] : typeof input === 'string' ? [input] : input;

/** Pure any-of check — used by the hook, the guards and the nav filters. */
export function hasAnyPermission(granted: readonly string[] | null | undefined, required: PermissionInput | undefined): boolean {
    const keys = toKeys(required);
    if (keys.length === 0) return true; // nothing required
    if (!granted || granted.length === 0) return false;
    return keys.some((k) => granted.includes(k));
}

/** Pure all-of check. */
export function hasAllPermissions(granted: readonly string[] | null | undefined, required: PermissionInput | undefined): boolean {
    const keys = toKeys(required);
    if (keys.length === 0) return true;
    if (!granted || granted.length === 0) return false;
    return keys.every((k) => granted.includes(k));
}

/**
 * Effective permissions for the signed-in user. The server is the source (profile / login payload,
 * `state.auth.permissions`); until that has loaded — or if an older server omits it — fall back to the
 * generated role map so the UI never flashes a nav it will immediately hide.
 */
export function resolvePermissions(stored: readonly string[] | null | undefined, role: string | null | undefined): readonly string[] {
    // An array from the server is authoritative even when empty (Phase D overrides can revoke every
    // key); the registry fallback is only for "not loaded yet".
    if (Array.isArray(stored)) return stored;
    return permissionsForRole(role);
}

export interface UsePermissionsResult {
    role: string | null;
    permissions: readonly string[];
    landingRoute: string;
    /** True when the role holds ANY of the given keys. No keys = allowed. */
    can: (...keys: string[]) => boolean;
    canAny: (keys: PermissionInput | undefined) => boolean;
    canAll: (keys: PermissionInput | undefined) => boolean;
}

export function usePermissions(): UsePermissionsResult {
    const role = useSelector((s: IRootState) => s.auth.role);
    const stored = useSelector((s: IRootState) => s.auth.permissions);
    const storedLanding = useSelector((s: IRootState) => s.auth.landingRoute);
    const permissions = useMemo(() => resolvePermissions(stored, role), [stored, role]);
    const landingRoute = storedLanding ?? landingRouteForRole(role);
    return useMemo(
        () => ({
            role,
            permissions,
            landingRoute,
            can: (...keys: string[]) => hasAnyPermission(permissions, keys),
            canAny: (keys) => hasAnyPermission(permissions, keys),
            canAll: (keys) => hasAllPermissions(permissions, keys),
        }),
        [role, permissions, landingRoute],
    );
}
