import { describe, expect, it } from 'vitest';
import { hasAllPermissions, hasAnyPermission, resolvePermissions } from './usePermissions';
import { ADMIN_EXCLUDED_CLINICAL_KEYS, ROLES, ROLE_PERMISSIONS, landingRouteForRole, roleHas } from './permissions';

describe('permission helpers', () => {
    it('any-of / all-of semantics; nothing required is always allowed', () => {
        const granted = ['labs.result.view', 'patients.view'];
        expect(hasAnyPermission(granted, 'labs.result.view')).toBe(true);
        expect(hasAnyPermission(granted, ['notes.view', 'patients.view'])).toBe(true);
        expect(hasAnyPermission(granted, 'notes.view')).toBe(false);
        expect(hasAnyPermission(granted, undefined)).toBe(true);
        expect(hasAnyPermission(granted, [])).toBe(true);
        expect(hasAnyPermission(null, 'patients.view')).toBe(false);
        expect(hasAllPermissions(granted, ['labs.result.view', 'patients.view'])).toBe(true);
        expect(hasAllPermissions(granted, ['labs.result.view', 'notes.view'])).toBe(false);
    });

    it('falls back to the generated role map only when the server set is absent', () => {
        expect(resolvePermissions(null, 'evs')).toEqual(ROLE_PERMISSIONS.evs);
        expect(resolvePermissions(['x.y'], 'evs')).toEqual(['x.y']);
        expect(resolvePermissions(undefined, 'not-a-role')).toEqual([]);
    });

    it('generated map keeps the SEC-17 admin exclusions and routes every role', () => {
        for (const k of ADMIN_EXCLUDED_CLINICAL_KEYS) expect(roleHas('admin', k)).toBe(false);
        for (const r of ROLES) expect(landingRouteForRole(r)).toMatch(/^\/app\//);
        expect(landingRouteForRole('ghost')).toBe('/app/dashboard');
    });
});
