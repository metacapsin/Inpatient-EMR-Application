import type { LucideIcon } from 'lucide-react';
import { BellRing, Building2, ClipboardList, Pill, ShieldAlert, ShieldCheck, AppWindow, ScrollText, KeyRound, UsersRound } from 'lucide-react';

export type SettingsNavId = 'facility' | 'users' | 'roles' | 'practice' | 'pharmacies' | 'careNotifications' | 'clinicalAlerts' | 'connectedApps' | 'auditTrail' | 'security';

export interface SettingsNavItem {
    id: SettingsNavId;
    label: string;
    description: string;
    icon: LucideIcon;
    sectionId: string;
    /** Permission key(s) required to see this item (any-of). Omit for items every signed-in user may
     *  see — currently only Security, which manages the user's own MFA and sessions. */
    permission?: string | readonly string[];
}

/** Scalable nav registry — add future modules here without restructuring the sidebar. */
export const SETTINGS_NAV_ITEMS: SettingsNavItem[] = [
    {
        id: 'facility',
        label: 'Facility Management',
        description: 'Wards, rooms, beds & occupancy',
        icon: Building2,
        sectionId: 'settings-facility',
        permission: 'settings.facility',
    },
    {
        id: 'users',
        label: 'Users & Roles',
        description: 'Staff accounts, department roles & access',
        icon: UsersRound,
        sectionId: 'settings-users',
        permission: 'settings.users',
    },
    {
        id: 'roles',
        label: 'Roles & Permissions',
        description: 'Per-hospital overrides on what each role may do',
        icon: ShieldCheck,
        sectionId: 'settings-roles',
        permission: 'settings.roles',
    },
    {
        id: 'practice',
        label: 'Practice Information',
        description: 'Organization profile & identifiers',
        icon: ClipboardList,
        sectionId: 'settings-practice',
        permission: 'settings.facility',
    },
    {
        id: 'pharmacies',
        label: 'Pharmacies',
        description: 'e-Prescribing pharmacy directory',
        icon: Pill,
        sectionId: 'settings-pharmacies',
        permission: 'settings.integrations',
    },
    {
        id: 'careNotifications',
        label: 'Care Notifications',
        description: 'ADT notifications to PCP / post-acute (CMS CoP)',
        icon: BellRing,
        sectionId: 'settings-care-notifications',
        // SEC-05: mirrors the adt.notifications.view gate on the ADT notification log/recipients.
        permission: 'adt.notifications.view',
    },
    {
        id: 'clinicalAlerts',
        label: 'Clinical Alerts',
        description: 'Drug interaction severity policy (CDS)',
        icon: ShieldAlert,
        sectionId: 'settings-clinical-alerts',
        permission: 'settings.facility',
    },
    {
        id: 'connectedApps',
        label: 'Connected Apps',
        description: 'SMART on FHIR third-party apps',
        icon: AppWindow,
        sectionId: 'settings-connected-apps',
        permission: 'settings.integrations',
    },
    {
        id: 'auditTrail',
        label: 'Audit Trail',
        description: 'Who accessed or changed what, and when',
        icon: ScrollText,
        sectionId: 'settings-audit-trail',
        permission: 'settings.audit',
    },
    {
        id: 'security',
        label: 'Security',
        description: 'Two-factor authentication & active sessions',
        icon: KeyRound,
        sectionId: 'settings-security',
    },
];
