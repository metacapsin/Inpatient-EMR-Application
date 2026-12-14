import { Navigate } from 'react-router-dom';
import { useSelector } from 'react-redux';
import type { IRootState } from '../../store';
import { usePermissions } from '../../auth/usePermissions';

/**
 * `/app` → the signed-in role's landing route (profile `landingRoute`, falling back to the generated
 * ROLE_HOME map). Waits for the session bootstrap so a reload does not bounce through /login.
 */
export default function RoleLandingRedirect() {
    const bootstrapped = useSelector((s: IRootState) => s.auth.bootstrapped);
    const token = useSelector((s: IRootState) => s.auth.token);
    const { landingRoute } = usePermissions();
    if (!bootstrapped) return <div>Loading...</div>;
    if (!token) return <Navigate to="/login" replace />;
    return <Navigate to={landingRoute} replace />;
}
