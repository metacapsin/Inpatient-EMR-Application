import { lazy, type ReactNode } from 'react';
import { Navigate } from 'react-router-dom';
import ProtectedRoute from '../components/auth/ProtectedRoute';
import PermissionGuard from '../components/auth/PermissionGuard';
import RoleLandingRedirect from '../components/auth/RoleLandingRedirect';
import PlatformProtectedRoute from '../components/platform/PlatformProtectedRoute';
import { ErrorBoundary } from '../components/ErrorBoundary';

const LoginPage = lazy(() => import('../pages/auth/LoginPage'));
const ForgotPasswordPage = lazy(() => import('../pages/auth/ForgotPasswordPage'));
const SetPasswordPage = lazy(() => import('../pages/auth/SetPasswordPage'));
const PatientSetPasswordPage = lazy(() => import('../pages/patient-access/SetPasswordPage'));
const PatientLoginPage = lazy(() => import('../pages/patient-access/LoginPage'));
const PatientAuthorizePage = lazy(() => import('../pages/patient-access/AuthorizePage'));
const PlatformLoginPage = lazy(() => import('../pages/platform/PlatformLoginPage'));
const TenantDirectoryPage = lazy(() => import('../pages/platform/TenantDirectoryPage'));
const TenantProvisioningPage = lazy(() => import('../pages/platform/TenantProvisioningPage'));
const OnboardingWizardPage = lazy(() => import('../pages/onboarding/OnboardingWizardPage'));
const Dashboard = lazy(() => import('../pages/Dashboard'));
const PatientList = lazy(() => import('../pages/patients/PatientList'));
const PatientRegistrationPage = lazy(() => import('../pages/patients/PatientRegistrationPage'));
const AdtStandalonePage = lazy(() => import('../pages/adt/AdtStandalonePage'));
const LiveBedBoardPage = lazy(() => import('../pages/bed-board/LiveBedBoardPage'));
const ClinicalWorkflowsPage = lazy(() => import('../pages/inpatient/ClinicalWorkflowsPage'));
const DischargeReadinessPage = lazy(() => import('../pages/inpatient/DischargeReadinessPage'));
const OrderDashboardPage = lazy(() => import('../pages/inpatient/OrderDashboardPage'));
const MedicationManagementPage = lazy(() => import('../pages/inpatient/medication-management/MedicationManagementPage'));
const CodeEventPage = lazy(() => import('../pages/inpatient/CodeEventPage'));
const CarePlanPage = lazy(() => import('../pages/inpatient/CarePlanPage'));
const FacesheetPage = lazy(() => import('../pages/facesheet/FacesheetPage'));
const HealthMonitoring = lazy(() => import('../pages/patient/HealthSummary'));
const StaffSchedulingPage = lazy(() => import('../pages/staff-scheduling/StaffSchedulingPage'));
const AppointmentList = lazy(() => import('../pages/appointments/AppointmentList'));
const AppointmentCalendarPage = lazy(() => import('../pages/appointments/AppointmentCalendarPage'));
const AddAppointment = lazy(() => import('../pages/appointments/AddAppointment'));
const Settings = lazy(() => import('../pages/Settings'));
const FacilitySettingsPage = lazy(() => import('../modules/settings/facility/FacilitySettingsPage'));
const EVSQueuePage = lazy(() => import('../pages/operations/EVSQueuePage'));
const LabWorklistPage = lazy(() => import('../pages/lab/LabWorklistPage'));
const ImagingWorklistPage = lazy(() => import('../pages/imaging/ImagingWorklistPage'));
const ProviderWorklistPage = lazy(() => import('../pages/worklist/ProviderWorklistPage'));
const ResultsInboxPage = lazy(() => import('../pages/worklist/ResultsInboxPage'));
const NursingWorklistPage = lazy(() => import('../pages/worklist/NursingWorklistPage'));
const PharmacyQueuePage = lazy(() => import('../pages/pharmacy/PharmacyQueuePage'));
const HimQueuePage = lazy(() => import('../pages/him/HimQueuePage'));
const FrontDeskBoardPage = lazy(() => import('../pages/front-desk/FrontDeskBoardPage'));
const InfectionDashboardPage = lazy(() => import('../pages/quality/InfectionDashboardPage'));
const QualityMeasuresPage = lazy(() => import('../pages/reports/QualityMeasuresPage'));
const Demographic = lazy(() => import('../pages/patient/Demographic'));
const Vitals = lazy(() => import('../pages/patient/Vitals'));
const History = lazy(() => import('../pages/patient/History'));
const DiagnosesLegacyRedirect = lazy(() => import('../pages/patient/DiagnosesLegacyRedirect'));
const Medications = lazy(() => import('../pages/patient/Medications'));
const Prescriptions = lazy(() => import('../pages/patient/Prescriptions'));
const Allergies = lazy(() => import('../pages/patient/Allergies'));
const Documents = lazy(() => import('../pages/patient/Documents'));
const Labs = lazy(() => import('../pages/patient/Labs'));
const LabOrders = lazy(() => import('../pages/patient/LabOrders'));
const Notes = lazy(() => import('../pages/patient/Notes'));
const Immunizations = lazy(() => import('../pages/patient/Immunizations'));
const PreventiveScreening = lazy(() => import('../pages/patient/PreventiveScreening'));
const PatientAssessment = lazy(() => import('../pages/patient/PatientAssessment'));
const DailyLog = lazy(() => import('../pages/patient/DailyLog'));
const HealthAlerts = lazy(() => import('../pages/patient/HealthAlerts'));
const HealthTrends = lazy(() => import('../pages/patient/HealthTrends'));
const AIAssistantPage = lazy(() => import('../pages/AIAssistantPage'));
const SubscriptionPage = lazy(() => import('../pages/subscription/SubscriptionPage'));
const SubscriptionSuccessPage = lazy(() => import('../pages/subscription/SubscriptionSuccessPage'));
const DenialWorklistPage = lazy(() => import('../pages/billing/DenialWorklistPage'));
const CDIWorklistPage = lazy(() => import('../pages/billing/CDIWorklistPage'));

/**
 * Authenticated route. `permission` (one key, or any-of several) mirrors the backend
 * requirePermission() gate on the page's data (RBAC Phase A, matrix in
 * docs/healthcare-audit/rbac/02-role-based-ui-plan.md §5). Only /app/dashboard and /app/settings are
 * open to every role: the dashboard renders a permission-aware surface and Settings filters its own
 * sections (Security is the per-user MFA/sessions page).
 */
function guard(page: ReactNode, permission?: string | readonly string[]) {
    return <ProtectedRoute>{permission ? <PermissionGuard permission={permission}>{page}</PermissionGuard> : page}</ProtectedRoute>;
}

function platformGuard(page: ReactNode) {
    return <PlatformProtectedRoute>{page}</PlatformProtectedRoute>;
}

const routes = [
    {
        path: '/',
        element: <Navigate to="/login" replace />,
        layout: 'blank' as const,
    },
    {
        // Role landing: profile `landingRoute` (bed_manager → bed board, billing → denials, evs → EVS
        // queue, quality → infection analytics; everyone else → the permission-aware dashboard).
        path: '/app',
        element: <RoleLandingRedirect />,
        layout: 'blank' as const,
    },
    {
        path: '/login',
        element: <LoginPage />,
        layout: 'blank' as const,
    },
    {
        path: '/forgot-password',
        element: <ForgotPasswordPage />,
        layout: 'blank' as const,
    },
    {
        path: '/set-password',
        element: <SetPasswordPage />,
        layout: 'blank' as const,
    },
    {
        path: '/patient/set-password',
        element: <PatientSetPasswordPage />,
        layout: 'blank' as const,
    },
    {
        path: '/patient/login',
        element: <PatientLoginPage />,
        layout: 'blank' as const,
    },
    {
        path: '/patient/authorize',
        element: <PatientAuthorizePage />,
        layout: 'blank' as const,
    },
    {
        path: '/platform/login',
        element: <PlatformLoginPage />,
        layout: 'blank' as const,
    },
    {
        path: '/platform/tenants',
        element: platformGuard(<TenantDirectoryPage />),
        layout: 'blank' as const,
    },
    {
        path: '/platform/tenants/new',
        element: platformGuard(<TenantProvisioningPage />),
        layout: 'blank' as const,
    },
    {
        path: '/app/onboarding',
        element: guard(<OnboardingWizardPage />, 'settings.users'),
        layout: 'blank' as const,
    },
    {
        path: '/app/dashboard',
        element: guard(<Dashboard />),
        layout: 'default' as const,
    },
    {
        path: '/app/patients/list',
        element: guard(<PatientList />, 'patients.view'),
        layout: 'default' as const,
    },
    {
        path: '/app/patients/register',
        element: guard(<PatientRegistrationPage />, 'patients.register'),
        layout: 'default' as const,
    },
    {
        path: '/app/patients/:id/edit',
        element: guard(<PatientRegistrationPage />, 'patients.edit'),
        layout: 'default' as const,
    },
    {
        path: '/app/adt',
        element: guard(<AdtStandalonePage />, 'adt.view'),
        layout: 'default' as const,
    },
    {
        path: '/app/bed-board',
        element: guard(<LiveBedBoardPage />, 'beds.view'),
        layout: 'default' as const,
    },
    {
        path: '/app/inpatient/clinical',
        element: guard(<ClinicalWorkflowsPage />, 'notes.view'),
        layout: 'default' as const,
    },
    {
        path: '/app/inpatient/orders',
        element: guard(<OrderDashboardPage />, 'orders.view'),
        layout: 'default' as const,
    },
    {
        path: '/app/inpatient/discharge-readiness',
        element: guard(<DischargeReadinessPage />, 'discharge.view'),
        layout: 'default' as const,
    },
    {
        path: '/app/billing/denials',
        element: guard(<DenialWorklistPage />, 'billing.view'),
        layout: 'default' as const,
    },
    {
        // SEC-05: billing works the CDI queue, physicians answer queries, admin reads (billing.view).
        path: '/app/billing/cdi',
        element: guard(<CDIWorklistPage />, ['billing.cdi', 'billing.view']),
        layout: 'default' as const,
    },
    {
        path: '/app/inpatient/medication-management',
        element: guard(<MedicationManagementPage />, 'meds.view'),
        layout: 'default' as const,
    },
    {
        path: '/app/inpatient/care-plan/:patientId/:encounterId',
        element: guard(<CarePlanPage />, 'careplan.view'),
        layout: 'default' as const,
    },
    {
        path: '/app/inpatient/care-plan',
        element: guard(<CarePlanPage />, 'careplan.view'),
        layout: 'default' as const,
    },
    {
        path: '/app/inpatient/code-event/:eventId',
        element: guard(<CodeEventPage />, 'codeevent.manage'),
        layout: 'default' as const,
    },
    {
        path: '/app/health-monitoring',
        element: guard(<HealthMonitoring />, 'vitals.view'),
        layout: 'default' as const,
    },
    {
        path: '/app/health-summary',
        element: guard(<Navigate to="/app/health-monitoring" replace />),
        layout: 'default' as const,
    },
    {
        path: '/app/ai-assistant',
        element: guard(<AIAssistantPage />, 'ai.assistant'),
        layout: 'default' as const,
    },
    {
        path: '/app/appointments',
        element: guard(<AppointmentList />, 'appointments.view'),
        layout: 'default' as const,
    },
    {
        path: '/app/staff-scheduling',
        element: guard(<StaffSchedulingPage />, 'staffing.view'),
        layout: 'default' as const,
    },
    {
        path: '/app/appointments/calendar',
        element: guard(<AppointmentCalendarPage />, 'appointments.view'),
        layout: 'default' as const,
    },
    {
        path: '/app/appointments/add',
        element: guard(<AddAppointment />, 'appointments.manage'),
        layout: 'default' as const,
    },
    {
        path: '/app/settings',
        element: guard(<Settings />),
        layout: 'default' as const,
    },
    {
        path: '/app/settings/facility',
        element: guard(<FacilitySettingsPage />, 'settings.facility'),
        layout: 'default' as const,
    },
    {
        path: '/app/operations/evs-queue',
        element: guard(<EVSQueuePage />, 'evs.queue.view'),
        layout: 'default' as const,
    },
    // RBAC Phase B department portals (one route per portal; each gated like its endpoint).
    {
        path: '/app/lab/worklist',
        element: guard(<LabWorklistPage />, 'labs.worklist'),
        layout: 'default' as const,
    },
    {
        path: '/app/imaging/worklist',
        element: guard(<ImagingWorklistPage />, 'imaging.worklist'),
        layout: 'default' as const,
    },
    {
        // Physician-only: nurses hold orders.place for verbal orders, so the co-sign key is the gate.
        path: '/app/worklist/provider',
        element: guard(<ProviderWorklistPage />, 'orders.cosign'),
        layout: 'default' as const,
    },
    {
        path: '/app/worklist/nursing',
        element: guard(<NursingWorklistPage />, 'mar.administer'),
        layout: 'default' as const,
    },
    {
        // Phase C: linked from the provider/nursing worklist's "results to review" tile.
        path: '/app/worklist/results',
        element: guard(<ResultsInboxPage />, 'labs.result.view'),
        layout: 'default' as const,
    },
    {
        path: '/app/pharmacy/queue',
        element: guard(<PharmacyQueuePage />, 'meds.verify'),
        layout: 'default' as const,
    },
    {
        path: '/app/him/queue',
        element: guard(<HimQueuePage />, 'documents.upload'),
        layout: 'default' as const,
    },
    {
        path: '/app/front-desk',
        element: guard(<FrontDeskBoardPage />, 'patients.register'),
        layout: 'default' as const,
    },
    {
        path: '/app/quality/infection-dashboard',
        element: guard(<InfectionDashboardPage />, 'quality.infection.view'),
        layout: 'default' as const,
    },
    {
        path: '/app/reports/quality-measures',
        element: guard(<QualityMeasuresPage />, 'quality.measures.view'),
        layout: 'default' as const,
    },
    {
        path: '/app/facesheet',
        element: guard(<Navigate to="/app/patients/list" replace />, 'patients.view'),
        layout: 'default' as const,
    },
    {
        path: '/app/facesheet/:id/*',
        element: guard(<FacesheetPage />, 'patients.view'),
        layout: 'default' as const,
    },
    {
        path: '/app/demographic',
        element: guard(<Demographic />, 'patients.view'),
        layout: 'default' as const,
    },
    {
        path: '/app/vitals',
        element: guard(<Vitals />, 'vitals.view'),
        layout: 'default' as const,
    },
    {
        path: '/app/history',
        element: guard(<History />, 'history.view'),
        layout: 'default' as const,
    },
    {
        path: '/app/diagnoses',
        element: guard(<DiagnosesLegacyRedirect />, 'problems.view'),
        layout: 'default' as const,
    },
    {
        path: '/app/medications',
        element: guard(<Medications />, 'meds.view'),
        layout: 'default' as const,
    },
    {
        path: '/app/prescriptions',
        element: guard(<Prescriptions />, 'meds.view'),
        layout: 'default' as const,
    },
    {
        path: '/app/allergies',
        element: guard(<Allergies />, 'allergies.view'),
        layout: 'default' as const,
    },
    {
        path: '/app/documents',
        element: guard(<Documents />, 'documents.view'),
        layout: 'default' as const,
    },
    {
        path: '/app/labs',
        element: guard(<Labs />, 'labs.result.view'),
        layout: 'default' as const,
    },
    {
        path: '/app/lab-orders',
        element: guard(<LabOrders />, 'labs.result.view'),
        layout: 'default' as const,
    },
    {
        path: '/app/notes',
        element: guard(<Notes />, 'chartnotes.view'),
        layout: 'default' as const,
    },
    {
        path: '/app/immunizations',
        element: guard(<Immunizations />, 'history.view'),
        layout: 'default' as const,
    },
    {
        path: '/app/preventive-screening',
        element: guard(<PreventiveScreening />, 'notes.view'),
        layout: 'default' as const,
    },
    {
        path: '/app/symptom-assessment',
        element: guard(
            <ErrorBoundary fallbackTitle="Assessment error" fallbackMessage="Something went wrong with the symptom assessment. Please try again or go back to the dashboard.">
                <PatientAssessment />
            </ErrorBoundary>
        , 'notes.view'),
        layout: 'default' as const,
    },
    {
        path: '/app/daily-log',
        element: guard(<DailyLog />, 'vitals.view'),
        layout: 'default' as const,
    },
    {
        path: '/app/health-alerts',
        element: guard(<HealthAlerts />, 'vitals.view'),
        layout: 'default' as const,
    },
    {
        path: '/app/health-trends',
        element: guard(<HealthTrends />, 'vitals.view'),
        layout: 'default' as const,
    },
    {
        path: '/app/subscription',
        element: guard(<SubscriptionPage />, 'settings.facility'),
        layout: 'default' as const,
    },
    {
        path: '/app/subscription/success',
        element: guard(<SubscriptionSuccessPage />, 'settings.facility'),
        layout: 'default' as const,
    },
];

export { routes };
