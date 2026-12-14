import { lazy, Suspense, useEffect } from 'react';
import { Link, Navigate, Route, Routes, useParams } from 'react-router-dom';
import { useDispatch, useSelector } from 'react-redux';
import type { AppDispatch, IRootState } from '../../store';
import { fetchFacesheetPatient } from '../../store/facesheetSlice';
import { mergeActiveEncountersFromServer } from '../../store/adtEncounterSlice';
import { activeEncounterRowsToAdtMergePayload, listActiveEncounters } from '../../services/adt.service';
import { Loader2 } from 'lucide-react';
import { EncounterHeader } from '../../components/facesheet/EncounterHeader';
import { ModuleContainer } from '../../components/facesheet/ModuleContainer';
import { FacesheetModuleTabs } from '../../components/facesheet/FacesheetModuleTabs';
import { FacesheetEmptyState } from '../../components/facesheet/FacesheetEmptyState';
import { FacesheetChartNav } from '../../components/Layouts/FacesheetChartNav';
import { isFacesheetModuleAllowed, visibleFacesheetModules } from '../../facesheet/facesheetModules';
import { usePermissions } from '../../auth/usePermissions';
import PermissionGuard from '../../components/auth/PermissionGuard';

const Demographic = lazy(() => import('../patient/Demographic'));
const Vitals = lazy(() => import('../patient/Vitals'));
const History = lazy(() => import('../patient/History'));
const Diagnoses = lazy(() => import('../patient/Diagnoses'));
const Medications = lazy(() => import('../patient/Medications'));
const Prescriptions = lazy(() => import('../patient/Prescriptions'));
const Allergies = lazy(() => import('../patient/Allergies'));
const Immunizations = lazy(() => import('../patient/Immunizations'));
const Labs = lazy(() => import('../patient/Labs'));
const LabOrders = lazy(() => import('../patient/LabOrders'));
const Documents = lazy(() => import('../patient/Documents'));
const Notes = lazy(() => import('../patient/Notes'));
const CreateProgressNotePage = lazy(() => import('../patient/CreateProgressNotePage'));
const PreventiveScreening = lazy(() => import('../patient/PreventiveScreening'));
const VisitorsContacts = lazy(() => import('../patient/VisitorsContacts'));
const PatientLocation = lazy(() => import('../patient/PatientLocation'));
const Adt = lazy(() => import('../patient/Adt'));
const NursingFlowsheetPage = lazy(() => import('./NursingFlowsheetPage'));
const CarePlanFacesheetRedirect = lazy(() =>
    import('../inpatient/CarePlanPage').then((m) => ({ default: m.CarePlanFacesheetRedirect }))
);
const DietaryTab = lazy(() => import('./DietaryTab'));
const InfectionControlTab = lazy(() => import('./InfectionControlTab'));
const Radiology = lazy(() => import('../patient/Radiology'));
const UnifiedOrders = lazy(() => import('../patient/UnifiedOrders'));
const Consents = lazy(() => import('../patient/Consents'));
const PriorAuth = lazy(() => import('../patient/PriorAuth'));
const Invoices = lazy(() => import('../patient/Invoices'));

function ModuleFallback() {
    return (
        <div className="flex min-h-[240px] flex-col items-center justify-center gap-3 px-4 py-8">
            <Loader2 className="h-8 w-8 animate-spin text-primary/80" aria-hidden />
            <p className="text-sm font-medium text-gray-500 dark:text-gray-400">Loading module…</p>
        </div>
    );
}

const FacesheetPage = () => {
    const { id } = useParams<{ id: string }>();
    const dispatch = useDispatch<AppDispatch>();
    const { patient, loading, error } = useSelector((s: IRootState) => s.facesheet);
    const { permissions } = usePermissions();
    // RBAC Phase A: a chart tab only mounts when the role holds its permission; the first allowed tab
    // is the chart's index so a lab tech opening a chart lands on Demographics, not a 403.
    const allowed = (path: string) => isFacesheetModuleAllowed(path, permissions);
    const firstTab = visibleFacesheetModules(permissions)[0]?.path ?? 'demographic';

    useEffect(() => {
        if (!id?.trim()) return;
        dispatch(fetchFacesheetPatient(id.trim()));
    }, [id, dispatch]);

    useEffect(() => {
        const pid = id?.trim();
        if (!pid) return;
        let cancelled = false;
        void (async () => {
            const res = await listActiveEncounters({ patientId: pid });
            if (cancelled || !res.ok) return;
            dispatch(mergeActiveEncountersFromServer(activeEncounterRowsToAdtMergePayload(res.data)));
        })();
        return () => {
            cancelled = true;
        };
    }, [id, dispatch]);

    if (!id?.trim()) {
        return <Navigate to="/app/patients/list" replace />;
    }

    const base = `/app/facesheet/${encodeURIComponent(id.trim())}`;

    if (loading && !patient) {
        return (
            <div className="mx-auto flex w-full max-w-3xl flex-col gap-3 p-2">
                <div className="h-16 animate-pulse rounded-lg bg-gray-100 dark:bg-white/5" />
                <div className="h-64 animate-pulse rounded-lg bg-gray-100 dark:bg-white/5" />
            </div>
        );
    }

    return (
        <div className="flex h-full min-h-0 w-full flex-1 flex-col overflow-hidden text-gray-900 dark:text-gray-100">
            {patient ? (
                <div className="flex shrink-0 flex-col">
                    <EncounterHeader patient={patient} />
                    <FacesheetModuleTabs
                        base={base}
                        className="shrink-0 border-b border-emr-border bg-emr-sidebar px-2 py-2 dark:border-white/10 lg:hidden"
                    />
                </div>
            ) : null}

            {!patient && error ? (
                <div
                    className="m-4 rounded-xl border border-red-200/80 bg-red-50 px-4 py-4 dark:border-red-900/40 dark:bg-red-950/30"
                    role="alert"
                >
                    <p className="text-sm font-semibold text-red-950 dark:text-red-100">Patient record could not be loaded</p>
                    <p className="mt-1 text-xs text-red-900/90 dark:text-red-200/90">{error}</p>
                    <p className="mt-1 text-xs text-red-800/80 dark:text-red-300/80">
                        Chart modules are hidden until the patient identity is confirmed, so clinical data is never shown
                        without a verified header.
                    </p>
                    <div className="mt-3 flex flex-wrap gap-2">
                        <button
                            type="button"
                            onClick={() => dispatch(fetchFacesheetPatient(id.trim()))}
                            className="inline-flex items-center rounded-lg bg-primary px-3 py-1.5 text-xs font-semibold text-white hover:opacity-95"
                        >
                            Retry
                        </button>
                        <Link
                            to="/app/patients/list"
                            className="inline-flex items-center rounded-lg border border-gray-200 bg-white px-3 py-1.5 text-xs font-semibold text-gray-800 hover:bg-gray-50 dark:border-white/15 dark:bg-transparent dark:text-gray-100"
                        >
                            Back to patient list
                        </Link>
                    </div>
                </div>
            ) : !patient ? (
                <FacesheetEmptyState
                    title="No patient data"
                    description="We could not display a header for this record. Return to the patient list and open the chart again."
                />
            ) : null}

            {patient ? (
            <div className="flex min-h-0 min-w-0 flex-1 overflow-hidden border-t border-emr-border dark:border-white/10">
                <FacesheetChartNav />
                <ModuleContainer>
                    <Suspense fallback={<ModuleFallback />}>
                    <Routes>
                        <Route index element={<Navigate to={firstTab} replace />} />
                        {allowed('demographic') ? <Route path="demographic" element={<Demographic />} /> : null}
                        {allowed('dietary') ? <Route path="dietary" element={<DietaryTab />} /> : null}
                        {allowed('vitals') ? <Route path="vitals" element={<Vitals />} /> : null}
                        {allowed('location') ? <Route path="location" element={<PatientLocation />} /> : null}
                        {allowed('adt') ? <Route path="adt" element={<Adt />} /> : null}
                        {allowed('prior-auth') ? <Route path="prior-auth" element={<PriorAuth />} /> : null}
                        {allowed('invoices') ? <Route path="invoices" element={<Invoices />} /> : null}
                        {allowed('history') ? <Route path="history" element={<History />} /> : null}
                        {allowed('diagnoses') ? <Route path="diagnoses" element={<Diagnoses />} /> : null}
                        {allowed('medications') ? <Route path="medications" element={<Medications />} /> : null}
                        {allowed('prescriptions') ? <Route path="prescriptions" element={<Prescriptions />} /> : null}
                        {allowed('allergies') ? <Route path="allergies" element={<Allergies />} /> : null}
                        {allowed('immunizations') ? <Route path="immunizations" element={<Immunizations />} /> : null}
                        {allowed('clinical/nursing-flowsheet') ? <Route path="risk-assessments" element={<Navigate to={`${base}/clinical/nursing-flowsheet?sub=risk`} replace />} /> : null}
                        {allowed('clinical/nursing-flowsheet') ? <Route path="clinical/nursing-flowsheet" element={<NursingFlowsheetPage />} /> : null}
                        {allowed('clinical/care-plan') ? <Route path="clinical/care-plan" element={<CarePlanFacesheetRedirect />} /> : null}
                        {allowed('infection-control') ? <Route path="infection-control" element={<InfectionControlTab />} /> : null}
                        {allowed('labs') ? <Route path="labs" element={<Labs />} /> : null}
                        {allowed('lab-orders') ? <Route path="lab-orders" element={<LabOrders />} /> : null}
                        {allowed('radiology') ? <Route path="radiology" element={<Radiology />} /> : null}
                        {allowed('clinical/unified-orders') ? <Route path="clinical/unified-orders" element={<UnifiedOrders />} /> : null}
                        {allowed('documents') ? <Route path="documents" element={<Documents />} /> : null}
                        {allowed('consents') ? <Route path="consents" element={<Consents />} /> : null}
                        {allowed('notes') ? <Route path="notes" element={<Notes />} /> : null}
                        {allowed('notes') ? (
                            <Route
                                path="notes/create"
                                element={
                                    <PermissionGuard permission="chartnotes.write">
                                        <CreateProgressNotePage />
                                    </PermissionGuard>
                                }
                            />
                        ) : null}
                        {allowed('notes') ? <Route path="notes/:noteId" element={<CreateProgressNotePage />} /> : null}
                        {allowed('preventive-screening') ? <Route path="preventive-screening" element={<PreventiveScreening />} /> : null}
                        {allowed('visitors-contacts') ? <Route path="visitors-contacts" element={<VisitorsContacts />} /> : null}
                        <Route path="*" element={<Navigate to={firstTab} replace />} />
                    </Routes>
                </Suspense>
                </ModuleContainer>
            </div>
            ) : null}
        </div>
    );
};

export default FacesheetPage;
