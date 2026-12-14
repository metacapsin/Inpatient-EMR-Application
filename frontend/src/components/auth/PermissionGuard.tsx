import React from 'react';
import { Link, Navigate } from 'react-router-dom';
import { ShieldOff } from 'lucide-react';
import { usePermissions } from '../../auth/usePermissions';
import type { PermissionInput } from '../../auth/usePermissions';

interface PermissionGuardProps {
    /** One key, or several — the user needs ANY of them (`mode="all"` to require every key). */
    permission: PermissionInput;
    mode?: 'any' | 'all';
    children: React.ReactNode;
    /** Rendered instead of children when the check fails. By default the user is sent to their
     *  role's landing route — screens outside a role's scope are hidden, never announced. */
    fallback?: React.ReactNode;
}

export function NoAccessPanel({ landingRoute }: { landingRoute: string }) {
    return (
        <div className="flex min-h-[40vh] items-center justify-center p-8">
            <div className="max-w-sm text-center">
                <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-emr-active text-primary dark:bg-primary/15">
                    <ShieldOff className="h-5 w-5" aria-hidden />
                </div>
                <h2 className="mt-3 text-sm font-semibold text-emr-text dark:text-gray-100">Your role doesn&apos;t have access to this page</h2>
                <p className="mt-1 text-xs text-emr-muted dark:text-gray-400">
                    Access is assigned per department role. If you need this screen for your work, ask your administrator to review your role.
                </p>
                <Link
                    to={landingRoute}
                    className="mt-4 inline-flex items-center rounded-lg border border-emr-border/90 bg-white px-3 py-1.5 text-xs font-semibold text-emr-text shadow-sm hover:border-primary/25 hover:text-primary dark:border-white/10 dark:bg-[#1c1916] dark:text-gray-200"
                >
                    Go to my home screen
                </Link>
            </div>
        </div>
    );
}

/**
 * Permission-gates a route or a block of UI to mirror a backend `requirePermission()` gate
 * (RBAC Phase A). Render-only — the backend is the authority. A role without access is redirected
 * to its own landing route (nothing is announced); pass `fallback` to render something instead.
 */
const PermissionGuard: React.FC<PermissionGuardProps> = ({ permission, mode = 'any', children, fallback }) => {
    const { canAny, canAll, landingRoute } = usePermissions();
    const allowed = mode === 'all' ? canAll(permission) : canAny(permission);
    if (allowed) return <>{children}</>;
    if (fallback !== undefined) return <>{fallback}</>;
    return <Navigate to={landingRoute} replace />;
};

export default PermissionGuard;
