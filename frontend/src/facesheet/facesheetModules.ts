import type { LucideIcon } from 'lucide-react';
import { hasAnyPermission } from '../auth/usePermissions';
import {
    Activity,
    BedDouble,
    Biohazard,
    Hospital,
    ClipboardList,
    ClipboardPenLine,
    FileSignature,
    FileStack,
    FileText,
    Receipt,
    FlaskConical,
    History,
    ListChecks,
    NotebookPen,
    Pill,
    ShieldAlert,
    ShieldCheck,
    ScanLine,
    Stethoscope,
    Syringe,
    TestTubes,
    UserRound,
    UsersRound,
    UtensilsCrossed,
} from 'lucide-react';

export type FacesheetModuleGroupId = 'overview' | 'clinical' | 'labs' | 'care' | 'social';

export interface FacesheetModuleDef {
    path: string;
    label: string;
    icon: LucideIcon;
    group: FacesheetModuleGroupId;
    /** Permission key(s) a role needs to open this chart tab (any-of) — mirrors the backend read gate
     *  on the tab's data (RBAC Phase A, matrix §5: "a role sees a tab only if it has the matching
     *  *.view permission"). */
    permission: string | readonly string[];
}

export const FACESHEET_MODULE_GROUPS: Record<FacesheetModuleGroupId, string> = {
    overview: 'Overview',
    clinical: 'Clinical',
    labs: 'Labs & records',
    care: 'Care plan',
    social: 'Social',
};

export const FACESHEET_MODULES: FacesheetModuleDef[] = [
    { path: 'demographic', label: 'Demographics', icon: UserRound, group: 'overview', permission: 'patients.view' },
    { path: 'dietary', label: 'Dietary', icon: UtensilsCrossed, group: 'overview', permission: 'orders.view' },
    { path: 'vitals', label: 'Vitals', icon: Activity, group: 'overview', permission: 'vitals.view' },
    { path: 'location', label: 'Location', icon: BedDouble, group: 'overview', permission: 'adt.view' },
    { path: 'adt', label: 'ADT', icon: Hospital, group: 'overview', permission: 'adt.view' },
    { path: 'prior-auth', label: 'Prior Auth', icon: ShieldCheck, group: 'overview', permission: 'billing.view' },
    { path: 'invoices', label: 'Invoices', icon: Receipt, group: 'overview', permission: 'billing.invoices' },
    { path: 'history', label: 'History', icon: History, group: 'clinical', permission: 'history.view' },
    { path: 'diagnoses', label: 'Diagnoses', icon: Stethoscope, group: 'clinical', permission: 'problems.view' },
    { path: 'medications', label: 'Medications', icon: Pill, group: 'clinical', permission: 'meds.view' },
    { path: 'prescriptions', label: 'Prescriptions', icon: ClipboardList, group: 'clinical', permission: 'meds.view' },
    { path: 'allergies', label: 'Allergies', icon: ShieldAlert, group: 'clinical', permission: 'allergies.view' },
    { path: 'immunizations', label: 'Immunizations', icon: Syringe, group: 'clinical', permission: 'history.view' },
    {
        path: 'clinical/nursing-flowsheet',
        label: 'Nursing Flowsheet',
        icon: ClipboardPenLine,
        group: 'clinical',
        permission: 'flowsheet.view',
    },
    {
        path: 'clinical/care-plan',
        label: 'Care Plan',
        icon: ClipboardList,
        group: 'clinical',
        permission: 'careplan.view',
    },
    {
        path: 'infection-control',
        label: 'Infection Control',
        icon: Biohazard,
        group: 'clinical',
        permission: 'quality.infection.view',
    },
    {
        path: 'clinical/unified-orders',
        label: 'Orders',
        icon: ListChecks,
        group: 'clinical',
        permission: 'orders.view',
    },
    { path: 'labs', label: 'Labs', icon: FlaskConical, group: 'labs', permission: 'labs.result.view' },
    { path: 'lab-orders', label: 'Lab Orders', icon: TestTubes, group: 'labs', permission: 'labs.result.view' },
    { path: 'radiology', label: 'Radiology', icon: ScanLine, group: 'labs', permission: 'imaging.result.view' },
    { path: 'documents', label: 'Documents', icon: FileStack, group: 'labs', permission: 'documents.view' },
    { path: 'consents', label: 'Consents', icon: FileSignature, group: 'labs', permission: 'consents.view' },
    // The Notes tab lists patient_chart_notes (facesheet chart notes), gated like its API (chartnotes.view).
    { path: 'notes', label: 'Notes', icon: NotebookPen, group: 'care', permission: 'chartnotes.view' },
    { path: 'preventive-screening', label: 'Preventive', icon: FileText, group: 'care', permission: 'notes.view' },
    { path: 'visitors-contacts', label: 'Visitors & Contacts', icon: UsersRound, group: 'social', permission: 'patients.contacts.view' },
];

/**
 * Chart modules whose backing service is not yet available in this product (dietary orders,
 * prior authorization, patient invoices, preventive screening). They are hidden from navigation
 * and from the facesheet routes unless `VITE_FACESHEET_PREVIEW_TABS=true`, so a chart never shows
 * demo or dead-endpoint data by default.
 */
export const FACESHEET_PREVIEW_MODULE_PATHS: ReadonlySet<string> = new Set([
    'dietary',
    'prior-auth',
    'invoices',
    'preventive-screening',
]);

export const FACESHEET_PREVIEW_TABS_ENABLED = import.meta.env.VITE_FACESHEET_PREVIEW_TABS === 'true';

export function isFacesheetModuleEnabled(path: string): boolean {
    return FACESHEET_PREVIEW_TABS_ENABLED || !FACESHEET_PREVIEW_MODULE_PATHS.has(path);
}

/** Preview-flag check AND the role's permission set (RBAC Phase A). */
export function isFacesheetModuleAllowed(path: string, permissions: readonly string[]): boolean {
    if (!isFacesheetModuleEnabled(path)) return false;
    const m = FACESHEET_MODULES.find((x) => x.path === path);
    if (!m) return false;
    return hasAnyPermission(permissions, m.permission);
}

function isVisibleInChartNav(m: FacesheetModuleDef, permissions: readonly string[]): boolean {
    return isFacesheetModuleEnabled(m.path) && hasAnyPermission(permissions, m.permission);
}

const ORDER: FacesheetModuleGroupId[] = ['overview', 'clinical', 'labs', 'care', 'social'];

/** Modules shown in patient chart sidebar and mobile tab strip for the signed-in role. */
export function visibleFacesheetModules(permissions: readonly string[]): FacesheetModuleDef[] {
    return FACESHEET_MODULES.filter((m) => isVisibleInChartNav(m, permissions));
}

export function facesheetModulesByGroup(permissions: readonly string[]): { group: FacesheetModuleGroupId; title: string; items: FacesheetModuleDef[] }[] {
    return ORDER.map((group) => ({
        group,
        title: FACESHEET_MODULE_GROUPS[group],
        items: FACESHEET_MODULES.filter((m) => m.group === group && isVisibleInChartNav(m, permissions)),
    })).filter((g) => g.items.length > 0);
}

const MODULES_BY_PATH_LENGTH = [...FACESHEET_MODULES].sort((a, b) => b.path.length - a.path.length);

/** Resolve active chart module from `/app/facesheet/:id/...` pathname. */
export function resolveFacesheetModuleFromPath(pathname: string): FacesheetModuleDef | null {
    const match = pathname.match(/^\/app\/facesheet\/[^/]+\/(.+?)\/?$/);
    if (!match?.[1]) return null;
    const sub = match[1];
    return (
        MODULES_BY_PATH_LENGTH.find((m) => sub === m.path || sub.startsWith(`${m.path}/`)) ?? null
    );
}
