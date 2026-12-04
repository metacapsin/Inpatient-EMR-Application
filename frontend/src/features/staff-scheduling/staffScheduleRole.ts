import { hasAnyPermission } from '../../auth/usePermissions';

/** Staffing screen visibility mirrors staffing.js: staffing.view to look, staffing.manage to edit. */
export function canViewStaffSchedule(permissions: readonly string[]): boolean {
    return hasAnyPermission(permissions, 'staffing.view');
}

export function canManageStaffSchedule(permissions: readonly string[]): boolean {
    return hasAnyPermission(permissions, 'staffing.manage');
}
