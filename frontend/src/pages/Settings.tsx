import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { usePermissions } from '../auth/usePermissions';
import { SETTINGS_NAV_ITEMS, type SettingsNavId } from '../modules/settings/config/settingsNav.config';
import { SettingsSidebar } from '../modules/settings/components/SettingsSidebar';
import { SettingsBreadcrumb } from '../modules/settings/components/SettingsBreadcrumb';
import { FacilityManagementCard } from '../modules/settings/components/FacilityManagementCard';
import { UsersRolesCard } from '../modules/settings/components/UsersRolesCard';
import { RolesPermissionsCard } from '../modules/settings/components/RolesPermissionsCard';
import { PracticeInformationCard } from '../modules/settings/components/PracticeInformationCard';
import { PharmaciesCard } from '../modules/settings/components/PharmaciesCard';
import { CareNotificationsCard } from '../modules/settings/components/CareNotificationsCard';
import { ClinicalAlertsCard } from '../modules/settings/components/ClinicalAlertsCard';
import { ConnectedAppsCard } from '../modules/settings/components/ConnectedAppsCard';
import { AuditTrailCard } from '../modules/settings/components/AuditTrailCard';
import { SecurityCard } from '../modules/settings/components/SecurityCard';
import {
    settingsContentClass,
    settingsContentInnerClass,
    settingsWorkspaceClass,
} from '../styles/settingsPageClasses';

const Settings: React.FC = () => {
    const [searchParams] = useSearchParams();
    const { canAny } = usePermissions();
    // Only the sections this role may open (RBAC Phase A). Security (own MFA/sessions) is open to all.
    const allowed = useMemo(() => SETTINGS_NAV_ITEMS.filter((item) => canAny(item.permission)), [canAny]);
    const allowedIds = useMemo(() => new Set(allowed.map((item) => item.id)), [allowed]);
    const tabParam = searchParams.get('tab');
    const initialId: SettingsNavId =
        tabParam && allowedIds.has(tabParam as SettingsNavId) ? (tabParam as SettingsNavId) : (allowed[0]?.id ?? 'security');
    const [requestedId, setActiveId] = useState<SettingsNavId>(initialId);
    // A section outside the role's scope is never shown — fall back to the first allowed one.
    const activeId: SettingsNavId = allowedIds.has(requestedId) ? requestedId : (allowed[0]?.id ?? 'security');
    const activeNav = SETTINGS_NAV_ITEMS.find((item) => item.id === activeId) ?? SETTINGS_NAV_ITEMS[0];
    const patientIdParam = searchParams.get('patientId') ?? undefined;
    const canOpenActive = allowedIds.has(activeId);

    return (
        <div className={settingsWorkspaceClass}>
            <SettingsSidebar activeId={activeId} onNavigate={setActiveId} />

            <div className={settingsContentClass}>
                <div className={settingsContentInnerClass}>
                    <SettingsBreadcrumb currentLabel={activeNav.label} />

                    {canOpenActive && activeId === 'facility' ? <FacilityManagementCard /> : null}
                    {canOpenActive && activeId === 'users' ? <UsersRolesCard /> : null}
                    {canOpenActive && activeId === 'roles' ? <RolesPermissionsCard /> : null}
                    {canOpenActive && activeId === 'practice' ? <PracticeInformationCard /> : null}
                    {canOpenActive && activeId === 'pharmacies' ? <PharmaciesCard /> : null}
                    {canOpenActive && activeId === 'careNotifications' ? <CareNotificationsCard /> : null}
                    {canOpenActive && activeId === 'clinicalAlerts' ? <ClinicalAlertsCard /> : null}
                    {canOpenActive && activeId === 'connectedApps' ? <ConnectedAppsCard /> : null}
                    {canOpenActive && activeId === 'auditTrail' ? <AuditTrailCard initialPatientId={patientIdParam} /> : null}
                    {canOpenActive && activeId === 'security' ? <SecurityCard /> : null}
                </div>
            </div>
        </div>
    );
};

export default Settings;
