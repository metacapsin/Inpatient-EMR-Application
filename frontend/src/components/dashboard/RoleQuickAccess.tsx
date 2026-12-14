import { Link } from 'react-router-dom';
import { useSelector } from 'react-redux';
import { ArrowRight, Building2 } from 'lucide-react';
import type { IRootState } from '../../store';
import { usePermissions } from '../../auth/usePermissions';
import { ROLE_DEPARTMENTS, roleLabel, type Role } from '../../auth/permissions';
import { APPOINTMENT_SUB_LINKS, MAIN_NAV_DROPDOWN_GROUPS, type MainNavLink } from '../Layouts/mainNavConfig';
import { useTenantModules } from '../../hooks/useTenantModules';
import { ipdEyebrowClass, ipdPageHeaderClass, ipdPageSubtitleClass, ipdPageTitleClass, ipdShellClass } from '../../styles/ipdDashboardClasses';
import { DEPARTMENT_LABELS } from '../../modules/settings/components/UsersRolesCard';

/**
 * Landing surface for roles whose department portal is not built yet and who must not see the
 * inpatient operations board (no `adt.view`): shows the screens their role can open, nothing else.
 */
export default function RoleQuickAccess() {
    const user = useSelector((s: IRootState) => s.auth.user);
    const { role, canAny } = usePermissions();
    const { isModuleEnabled } = useTenantModules();
    const visible = (links: readonly MainNavLink[]) => links.filter((l) => (!l.module || isModuleEnabled(l.module)) && canAny(l.permission));

    const groups = [
        { id: 'appointments', label: 'Appointments', items: visible(APPOINTMENT_SUB_LINKS) },
        ...MAIN_NAV_DROPDOWN_GROUPS.map((g) => ({ id: g.id, label: g.label, items: visible(g.items) })),
    ].filter((g) => g.items.length > 0);

    const dept = role ? ROLE_DEPARTMENTS[role as Role] : undefined;
    const firstName = (user?.firstName as string | undefined) || user?.username || '';

    return (
        <div className={ipdShellClass}>
            <div className={ipdPageHeaderClass}>
                <div className="min-w-0">
                    <p className={ipdEyebrowClass}>{dept ? DEPARTMENT_LABELS[dept] ?? dept : 'Home'}</p>
                    <h1 className={ipdPageTitleClass}>{firstName ? `Welcome, ${firstName}` : 'Welcome'}</h1>
                    <p className={`${ipdPageSubtitleClass} mt-0.5`}>
                        Signed in as <span className="font-semibold text-emr-text dark:text-gray-200">{roleLabel(role)}</span>. These are the screens available to your role.
                    </p>
                </div>
            </div>

            {groups.length === 0 ? (
                <div className="rounded-xl border border-emr-border/90 bg-white p-6 text-center text-sm text-emr-muted shadow-sm dark:border-white/10 dark:bg-[#161412]/80">
                    <Building2 className="mx-auto h-6 w-6 text-primary/70" aria-hidden />
                    <p className="mt-2">No screens are assigned to your role yet. Ask your administrator to review your access.</p>
                </div>
            ) : (
                <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
                    {groups.map((g) => (
                        <section key={g.id} className="rounded-xl border border-emr-border/90 bg-white p-4 shadow-sm dark:border-white/10 dark:bg-[#161412]/80" aria-labelledby={`qa-${g.id}`}>
                            <h2 id={`qa-${g.id}`} className="text-[11px] font-bold uppercase tracking-[0.12em] text-emr-muted dark:text-gray-500">{g.label}</h2>
                            <ul className="mt-2 space-y-1">
                                {g.items.map((l) => (
                                    <li key={l.to}>
                                        <Link to={l.to} className="group flex items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-[13px] font-medium text-emr-text transition hover:bg-emr-hover hover:text-primary dark:text-gray-200 dark:hover:bg-white/5">
                                            <span className="min-w-0">
                                                <span className="block truncate">{l.label}</span>
                                                {l.title ? <span className="block truncate text-[11px] font-normal text-emr-muted dark:text-gray-400">{l.title}</span> : null}
                                            </span>
                                            <ArrowRight className="h-3.5 w-3.5 shrink-0 opacity-0 transition group-hover:opacity-100" aria-hidden />
                                        </Link>
                                    </li>
                                ))}
                            </ul>
                        </section>
                    ))}
                </div>
            )}
        </div>
    );
}
