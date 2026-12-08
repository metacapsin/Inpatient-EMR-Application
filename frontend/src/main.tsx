import React, { Suspense } from 'react';
import ReactDOM from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

// Perfect Scrollbar
import 'react-perfect-scrollbar/dist/css/styles.css';

// Tailwind css
import './tailwind.css';
import './lib/primereact-theme.css';
import { syncDocumentDarkClass } from './theme/persistedDarkSync';

// i18n (needs to be bundled)
import './i18n';

syncDocumentDarkClass();

// Router
import { RouterProvider } from 'react-router-dom';
import router from './router/index';

// Redux
import { Provider } from 'react-redux';
import store from './store/index';
import { registerAccessTokenSync, registerAuthClear } from './services/auth-events';
import { setToken, logout } from './store/authSlice';

registerAccessTokenSync((token) => {
    store.dispatch(setToken(token));
});
registerAuthClear(() => {
    store.dispatch(logout());
});
import { AdtLegacySessionMigration } from './components/adt/AdtLegacySessionMigration';

// Contexts
import { SettingsProvider } from './contexts/SettingsContext';
import { SidebarProvider } from './contexts/SidebarContext';
import { InfectionControlProvider } from './contexts/InfectionControlContext';

// Single global toast surface (Sonner)
import { GlobalToaster } from './lib/toast';

const queryClient = new QueryClient({
    defaultOptions: {
        queries: { staleTime: 60_000, retry: 1, refetchOnWindowFocus: false },
    },
});

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
    <React.StrictMode>
        <Suspense>
            <QueryClientProvider client={queryClient}>
                <Provider store={store}>
                    <AdtLegacySessionMigration />
                    <SettingsProvider>
                        <InfectionControlProvider>
                            <SidebarProvider>
                                <RouterProvider router={router} />
                                <GlobalToaster />
                            </SidebarProvider>
                        </InfectionControlProvider>
                    </SettingsProvider>
                </Provider>
            </QueryClientProvider>
        </Suspense>
    </React.StrictMode>,
);
