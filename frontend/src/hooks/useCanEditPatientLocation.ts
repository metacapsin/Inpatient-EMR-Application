import { usePermissions } from '../auth/usePermissions';

/**
 * Who may change a patient's bed placement / facility layout from the UI: the roles that hold
 * adt.transfer or beds.manage (charge nurse, bed manager, admin) — mirrors adt.js / facility.js.
 * Read-only otherwise. Replaces the old substring match on free-text role names.
 */
export function useCanEditPatientLocation(): boolean {
    const { can } = usePermissions();
    return can('adt.transfer', 'beds.manage', 'settings.facility');
}
