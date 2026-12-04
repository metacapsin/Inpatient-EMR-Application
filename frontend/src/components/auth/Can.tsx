import React from 'react';
import { usePermissions } from '../../auth/usePermissions';
import type { PermissionInput } from '../../auth/usePermissions';

interface CanProps {
    /** One key, or several — renders when the user holds ANY of them (`mode="all"` to require every key). */
    perm: PermissionInput;
    mode?: 'any' | 'all';
    children: React.ReactNode;
    /** Rendered when the check fails (default: nothing). */
    otherwise?: React.ReactNode;
}

/** Inline render helper: `<Can perm="labs.result.upload"><UploadButton /></Can>`. */
export const Can: React.FC<CanProps> = ({ perm, mode = 'any', children, otherwise = null }) => {
    const { canAny, canAll } = usePermissions();
    const allowed = mode === 'all' ? canAll(perm) : canAny(perm);
    return <>{allowed ? children : otherwise}</>;
};

export default Can;
