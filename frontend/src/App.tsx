import { PropsWithChildren, useEffect, useRef } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { IRootState, AppDispatch } from './store';
import { toggleRTL, toggleTheme, toggleLocale, toggleMenu, toggleLayout, toggleAnimation, toggleNavbar, toggleSemidark } from './store/themeConfigSlice';
import { fetchCloudSubscriptions, checkTokenExpiration, hydrateStaffSession, bootstrapAuth } from './store/authSlice';
import { useIdleTimeout } from './hooks/useIdleTimeout';
import store from './store';

function App({ children }: PropsWithChildren) {
    const themeConfig = useSelector((state: IRootState) => state.themeConfig);
    const token = useSelector((state: IRootState) => state.auth.token);
    const role = useSelector((state: IRootState) => state.auth.role);
    const user = useSelector((state: IRootState) => state.auth.user);
    const dispatch = useDispatch<AppDispatch>();
    const staffHydrateStarted = useRef(false);
    const bootstrapStarted = useRef(false);

    useIdleTimeout();

    // RBAC Phase D: an administrator can change a role's permissions while this user is signed in.
    // The server applies it on the next request; the UI catches up by re-reading /auth/profile when
    // the tab regains focus (throttled) and whenever the API answers 403 PERMISSION_DENIED (see
    // services/api.ts) — so a revoked control disappears without a re-login, and a restored one
    // comes back the same way.
    const lastSyncRef = useRef(0);
    const inFlightRef = useRef<Promise<unknown> | null>(null);
    useEffect(() => {
        if (!token) return;
        const sync = (force: boolean) => {
            const now = Date.now();
            if (!force && now - lastSyncRef.current < 30_000) return;
            // A screen that fires several gated requests after a revoke must not fetch the profile
            // once per 403 — one in-flight profile read at a time, and at most one per 3 s when forced.
            if (inFlightRef.current || (force && now - lastSyncRef.current < 3_000)) return;
            lastSyncRef.current = now;
            inFlightRef.current = dispatch(hydrateStaffSession()).finally(() => { inFlightRef.current = null; });
        };
        const onFocus = () => sync(false);
        const onVisible = () => { if (document.visibilityState === 'visible') sync(false); };
        const onStale = () => sync(true);
        window.addEventListener('focus', onFocus);
        document.addEventListener('visibilitychange', onVisible);
        window.addEventListener('emr:permissions-stale', onStale);
        return () => {
            window.removeEventListener('focus', onFocus);
            document.removeEventListener('visibilitychange', onVisible);
            window.removeEventListener('emr:permissions-stale', onStale);
        };
    }, [dispatch, token]);

    // SEC-09: the access token is in-memory only, so a fresh page load always starts with
    // state.auth.token === null even for someone who's genuinely still logged in — this silently
    // tries to restore the session from the httpOnly refresh cookie once, on mount. On success,
    // bootstrapAuth.fulfilled sets state.token, which the effects below pick up via their own
    // `token` dependency (hydrateStaffSession, checkTokenExpiration, fetchCloudSubscriptions).
    useEffect(() => {
        if (token || bootstrapStarted.current) return;
        bootstrapStarted.current = true;
        void dispatch(bootstrapAuth());
    }, [dispatch, token]);

    useEffect(() => {
        dispatch(toggleTheme(localStorage.getItem('theme') || themeConfig.theme || 'light'));
        dispatch(toggleMenu(localStorage.getItem('menu') || themeConfig.menu));
        dispatch(toggleLayout(localStorage.getItem('layout') || themeConfig.layout));
        dispatch(toggleRTL(localStorage.getItem('rtlClass') || themeConfig.rtlClass));
        dispatch(toggleAnimation(localStorage.getItem('animation') || themeConfig.animation));
        dispatch(toggleNavbar(localStorage.getItem('navbar') || themeConfig.navbar));
        dispatch(toggleLocale(localStorage.getItem('i18nextLng') || themeConfig.locale));
        dispatch(toggleSemidark(localStorage.getItem('semidark') || themeConfig.semidark));
    }, [dispatch, themeConfig.theme, themeConfig.menu, themeConfig.layout, themeConfig.rtlClass, themeConfig.animation, themeConfig.navbar, themeConfig.locale, themeConfig.semidark]);

    // Check token expiration and fetch cloud subscriptions on mount
    useEffect(() => {
        if (token) {
            dispatch(checkTokenExpiration());
            dispatch(fetchCloudSubscriptions());
        }
    }, [dispatch, token]);

    /** Login only returns JWTs; load `/Users/getUserProfile` once when role is missing (e.g. page refresh). */
    useEffect(() => {
        if (!token) {
            staffHydrateStarted.current = false;
            return;
        }
        const hasRole =
            Boolean(role && String(role).trim()) ||
            (user?.role != null && String(user.role).trim() !== '');
        if (hasRole || staffHydrateStarted.current) return;
        staffHydrateStarted.current = true;
        void dispatch(hydrateStaffSession());
    }, [dispatch, token, role, user]);

    return (
        <div
            className={`${(store.getState().themeConfig.sidebar && 'toggle-sidebar') || ''} ${themeConfig.menu} ${themeConfig.layout} ${
                themeConfig.rtlClass
            } main-section main-topnav-layout antialiased relative font-nunito text-sm font-normal`}
        >
            {children}
        </div>
    );
}

export default App;
