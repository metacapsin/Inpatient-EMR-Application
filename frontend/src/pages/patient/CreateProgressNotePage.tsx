import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { toast } from '@/lib/toast';
import { getApiErrorMessage } from '../../lib/httpError';
import { Button } from 'primereact/button';
import { Dropdown } from 'primereact/dropdown';
import { InputTextarea } from 'primereact/inputtextarea';
import { AlertTriangle, CheckCircle2, FileText, Pencil, Save, Signature } from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';
import { usePermissions } from '../../auth/usePermissions';
import { Can } from '../../components/auth/Can';
import { usePatientId } from '../../hooks/usePatientId';
import { useFacesheetChartLayout } from '../../hooks/useFacesheetChartLayout';
import { FollowUpProgressFields } from '../../features/chart-notes/FollowUpProgressFields';
import { NeurologyHpFields } from '../../features/chart-notes/NeurologyHpFields';
import { HpHighComplexityFields } from '../../features/chart-notes/HpHighComplexityFields';
import { TcmInitialVisitFields } from '../../features/chart-notes/TcmInitialVisitFields';
import { CcmFuStaffTimeFields } from '../../features/chart-notes/CcmFuStaffTimeFields';
import { CcmOffice99487Fields } from '../../features/chart-notes/CcmOffice99487Fields';
import { GCodesFields } from '../../features/chart-notes/GCodesFields';
import { NotesDateInput } from '../../features/chart-notes/NotesDateInput';
import { composeFollowUpNote } from '../../features/chart-notes/composeFollowUpNote';
import { composeNeurologyHpNote } from '../../features/chart-notes/composeNeurologyHpNote';
import { composeHpHighComplexityNote } from '../../features/chart-notes/composeHpHighComplexity';
import { composeTcmInitialVisitNote } from '../../features/chart-notes/composeTcmInitialVisit';
import { composeCcmFuStaffTimeNote } from '../../features/chart-notes/composeCcmFuStaffTime';
import { composeCcmOffice99487Note } from '../../features/chart-notes/composeCcmOffice99487';
import { composeGCodesNote } from '../../features/chart-notes/composeGCodes';
import {
    ClinicalFieldLabel,
    ClinicalNoteActionBar,
    ClinicalNoteSection,
    NoteFormSkeleton,
    NoteStatusTag,
    notesDropdownOptionTemplate,
    notesDropdownValueTemplate,
    syncOverlayWidth,
} from '../../features/chart-notes/notesUi';
import {
    emptyFollowUpProgressData,
    FOLLOW_UP_NOTE_TYPE,
    validateFollowUpProgress,
    type FollowUpProgressData,
} from '../../features/chart-notes/followUpProgress.types';
import {
    emptyNeurologyHpData,
    NEUROLOGY_HP_NOTE_TYPE,
    validateNeurologyHp,
    type NeurologyHpData,
} from '../../features/chart-notes/neurologyHp.types';
import {
    emptyHpHighComplexityData,
    HP_HIGH_COMPLEXITY_NOTE_TYPE,
    validateHpHighComplexity,
    type HpHighComplexityData,
} from '../../features/chart-notes/hpHighComplexity.types';
import {
    emptyTcmInitialVisitData,
    TCM_INITIAL_VISIT_NOTE_TYPE,
    validateTcmInitialVisit,
    type TcmInitialVisitData,
} from '../../features/chart-notes/tcmInitialVisit.types';
import {
    emptyCcmFuStaffTimeData,
    CCM_FU_STAFF_TIME_NOTE_TYPE,
    validateCcmFuStaffTime,
    type CcmFuStaffTimeData,
} from '../../features/chart-notes/ccmFuStaffTime.types';
import {
    emptyCcmOffice99487Data,
    CCM_OFFICE_99487_NOTE_TYPE,
    validateCcmOffice99487,
    type CcmOffice99487Data,
} from '../../features/chart-notes/ccmOffice99487.types';
import {
    emptyGCodesData,
    G_CODES_NOTE_TYPE,
    validateGCodes,
    type GCodesData,
} from '../../features/chart-notes/gCodes.types';
import {
    chartNoteTypesForPermissions,
    NOTE_TYPE_SHORT_LABEL,
    PHASE1_NOTE_TYPES,
    PHONE_NOTE_TYPE,
    PROGRESS_NOTE_TYPE,
    createPatientChartNote,
    fetchActiveEncountersForPatient,
    fetchProviderOptions,
    getPatientChartNoteById,
    isPhase1NoteType,
    isStructuredNoteType,
    signPatientChartNote,
    updatePatientChartNote,
    type PatientChartNote,
    type Phase1NoteType,
} from '../../services/patientChartNotes.service';

const FIELD_ERROR_LABELS: Record<string, string> = {
    encounterId: 'Encounter',
    date: 'Visit Date',
    assignedProvider: 'Assigned Provider',
    notesText: 'Final Clinical Note',
    visitType: 'Visit type',
    attendingPhysician: 'Attending physician',
    chiefComplaint: 'Chief complaint',
    hpi: 'HPI',
    assessmentPlan: 'Assessment & plan',
    mdmSummary: 'MDM summary',
    physicalExam: 'Physical exam',
    cptCode: 'CPT code',
    visitSetting: 'Visit setting',
    bp: 'Blood pressure',
    hr: 'Heart rate',
    ros: 'Review of systems',
    problemList: 'Problem list',
    localization: 'Localization',
    plan: 'Plan',
    dischargeDate: 'Discharge date',
    primaryDischargeDx: 'Primary discharge diagnosis',
    mdmLevel: 'MDM / CPT level',
    interactiveContactDate: 'Contact date',
    contactMode: 'Contact mode',
    contactSummary: 'Contact summary',
    medicationReconciliation: 'Medication reconciliation',
    faceToFaceDate: 'Face-to-face date',
    billingMonth: 'Billing month',
    billingCpt: 'Billing CPT',
    treatingPhysician: 'Treating physician',
    careManager: 'Care manager',
    eligConsentOnFile: 'Consent on file',
    eligChronicConditions: 'Chronic conditions eligibility',
    eligCarePlanReviewed: 'Care plan reviewed',
    chronicConditions: 'Chronic conditions',
    contactsSummary: 'Contacts / activities',
    timeLog: 'Time log',
    totalMinutes: 'Total minutes',
    consentObtained: 'CCM consent',
    consentDate: 'Consent date',
    carePlanGoals: 'Care plan goals',
    education: 'Education',
    physicianAttestation: 'Physician attestation',
    gCodeType: 'G-Code type',
    tobaccoStatus: 'Tobacco use status',
    counselingProvided: 'Counseling provided',
    timeSpent: 'Time spent',
    toolUsed: 'Tool used',
    score: 'Score',
    result: 'Result',
    planIfPositive: 'Plan if positive',
    positiveScreeningAddressed: 'Positive screening addressed',
};

function touchAllErrorKeys(errs: Record<string, string>): Record<string, boolean> {
    const next: Record<string, boolean> = {
        encounterId: true,
        date: true,
        assignedProvider: true,
        notesText: true,
        visitType: true,
        chiefComplaint: true,
        hpi: true,
        assessmentPlan: true,
        cptCode: true,
        bp: true,
        hr: true,
        ros: true,
    };
    for (const key of Object.keys(errs)) next[key] = true;
    return next;
}

function mergeFollowUpPayload(raw: unknown): FollowUpProgressData {
    const base = emptyFollowUpProgressData();
    if (!raw || typeof raw !== 'object') return base;
    const p = raw as Partial<FollowUpProgressData>;
    return {
        ...base,
        ...p,
        encounter: { ...base.encounter, ...(p.encounter || {}) },
        chiefComplaint: { ...base.chiefComplaint, ...(p.chiefComplaint || {}) },
        vitals: { ...base.vitals, ...(p.vitals || {}) },
        ros: { ...base.ros, ...(p.ros || {}) },
        physExam: { ...base.physExam, ...(p.physExam || {}) },
        assessmentPlan:
            Array.isArray(p.assessmentPlan) && p.assessmentPlan.length
                ? p.assessmentPlan.map((r) => ({
                      dx: r?.dx || '',
                      icd10: r?.icd10 || '',
                      plan: r?.plan || '',
                  }))
                : base.assessmentPlan,
    };
}

function mergeNeurologyPayload(raw: unknown): NeurologyHpData {
    const base = emptyNeurologyHpData();
    if (!raw || typeof raw !== 'object') return base;
    const p = raw as Partial<NeurologyHpData>;
    return {
        ...base,
        ...p,
        identifying: { ...base.identifying, ...(p.identifying || {}) },
        hpi: {
            ...base.hpi,
            ...(p.hpi || {}),
            neurologicSymptoms: {
                ...base.hpi.neurologicSymptoms,
                ...(p.hpi?.neurologicSymptoms || {}),
            },
        },
        pmh: { ...base.pmh, ...(p.pmh || {}) },
        psh: { ...base.psh, ...(p.psh || {}) },
        familyHistory: { ...base.familyHistory, ...(p.familyHistory || {}) },
        socialHistory: { ...base.socialHistory, ...(p.socialHistory || {}) },
        ros: typeof p.ros === 'string' ? p.ros : base.ros,
        physicalExam: {
            ...base.physicalExam,
            ...(p.physicalExam || {}),
            vitalSigns: {
                ...base.physicalExam.vitalSigns,
                ...(p.physicalExam?.vitalSigns || {}),
            },
        },
        assessment: { ...base.assessment, ...(p.assessment || {}) },
        plan: { ...base.plan, ...(p.plan || {}) },
    };
}

function mergeShallowPayload<T extends Record<string, unknown>>(empty: () => T, raw: unknown): T {
    const base = empty();
    if (!raw || typeof raw !== 'object') return base;
    return { ...base, ...(raw as Partial<T>) };
}

function mergeHpHighComplexityPayload(raw: unknown): HpHighComplexityData {
    const base = emptyHpHighComplexityData();
    if (!raw || typeof raw !== 'object') return base;
    const p = raw as Partial<HpHighComplexityData>;
    return { ...base, ...p, encounter: { ...base.encounter, ...(p.encounter || {}) } };
}

function asCounselingText(v: unknown): string {
    if (typeof v === 'boolean') return v ? 'Counseling documented.' : '';
    return v == null ? '' : String(v);
}

function mergeGCodesPayload(raw: unknown): GCodesData {
    const base = emptyGCodesData();
    if (!raw || typeof raw !== 'object') return base;
    type G0436In = Partial<Omit<GCodesData['g0436'], 'counselingProvided'>> & { counselingProvided?: string | boolean };
    type G0443In = Partial<Omit<GCodesData['g0443'], 'counselingProvided' | 'positiveScreeningAddressed'>> & {
        counselingProvided?: string | boolean;
        positiveScreeningAddressed?: string | boolean;
    };
    const p = raw as Omit<Partial<GCodesData>, 'g0436' | 'g0443'> & { g0436?: G0436In; g0443?: G0443In };
    const g0436In: G0436In = p.g0436 || {};
    const g0443In: G0443In = p.g0443 || {};
    return {
        ...base,
        ...p,
        gCodeType: p.gCodeType || base.gCodeType,
        g0436: {
            ...base.g0436,
            ...g0436In,
            counselingProvided: asCounselingText(g0436In.counselingProvided),
        },
        g0442: { ...base.g0442, ...(p.g0442 || {}) },
        g0443: {
            ...base.g0443,
            ...g0443In,
            counselingProvided: asCounselingText(g0443In.counselingProvided),
            positiveScreeningAddressed:
                typeof g0443In.positiveScreeningAddressed === 'boolean'
                    ? g0443In.positiveScreeningAddressed
                        ? 'Positive screening addressed.'
                        : ''
                    : g0443In.positiveScreeningAddressed || '',
        },
        g0444: { ...base.g0444, ...(p.g0444 || {}) },
    };
}

type Mode = 'create' | 'edit' | 'view';

function displayName(user: { name?: string; firstName?: string; lastName?: string; username?: string; email?: string } | null | undefined): string {
    if (!user) return 'Provider';
    if (user.name?.trim()) return user.name.trim();
    const full = `${user.firstName || ''} ${user.lastName || ''}`.trim();
    if (full) return full;
    return user.username || user.email || 'Provider';
}

/** Local calendar date as yyyy-MM-dd (never via toISOString, which is UTC and shifts evenings to tomorrow). */
function localYmd(d: Date): string {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function toInputDate(value?: string): string {
    if (!value) return localYmd(new Date());
    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return localYmd(new Date());
    return localYmd(d);
}

const CreateProgressNotePage: React.FC = () => {
    const navigate = useNavigate();
    const { noteId } = useParams<{ noteId?: string }>();
    const [searchParams] = useSearchParams();
    const patientId = usePatientId();
    const { user } = useAuth();
    // RBAC: chartnotes.write / chartnotes.sign mirror the router gates; a physician signs any note, any
    // other signer must be the assigned provider (see assertCanSign in routes/patientChartNotes.js).
    const { permissions, can } = usePermissions();
    const allowedNoteTypes = useMemo(() => chartNoteTypesForPermissions(permissions), [permissions]);
    const { moduleSurfaceClass } = useFacesheetChartLayout();

    const canWrite = can('chartnotes.write');
    // ?mode=edit only unlocks the form for roles that can save it (otherwise typed work would be lost).
    const initialMode: Mode = noteId ? (searchParams.get('mode') === 'edit' && canWrite ? 'edit' : 'view') : 'create';
    const typeFromQuery = searchParams.get('notesType') || '';
    // Default to a type the caller's lane can actually save (a clerk's first type is Office Form).
    const initialNotesType: Phase1NoteType =
        isPhase1NoteType(typeFromQuery) && (allowedNoteTypes as readonly string[]).includes(typeFromQuery)
            ? typeFromQuery
            : allowedNoteTypes[0] ?? PROGRESS_NOTE_TYPE;
    const [mode, setMode] = useState<Mode>(initialMode);
    const [loading, setLoading] = useState(Boolean(noteId));
    const [saving, setSaving] = useState(false);
    const [note, setNote] = useState<PatientChartNote | null>(null);

    const [notesType, setNotesType] = useState<Phase1NoteType>(initialNotesType);
    const [encounterId, setEncounterId] = useState('');
    const [visitDate, setVisitDate] = useState(toInputDate());
    const [assignedProviderId, setAssignedProviderId] = useState('');
    const [notesText, setNotesText] = useState('');
    const [followUpData, setFollowUpData] = useState<FollowUpProgressData>(emptyFollowUpProgressData);
    const [neurologyData, setNeurologyData] = useState<NeurologyHpData>(emptyNeurologyHpData);
    const [hpHighData, setHpHighData] = useState<HpHighComplexityData>(emptyHpHighComplexityData);
    const [tcmData, setTcmData] = useState<TcmInitialVisitData>(emptyTcmInitialVisitData);
    const [ccmFuData, setCcmFuData] = useState<CcmFuStaffTimeData>(emptyCcmFuStaffTimeData);
    const [ccm99487Data, setCcm99487Data] = useState<CcmOffice99487Data>(emptyCcmOffice99487Data);
    const [gCodesData, setGCodesData] = useState<GCodesData>(emptyGCodesData);
    const [touched, setTouched] = useState<Record<string, boolean>>({});
    const [submitAttempted, setSubmitAttempted] = useState(false);

    const [providers, setProviders] = useState<Array<{ id: string; name: string }>>([]);
    const [encounters, setEncounters] = useState<Array<{ id: string; label: string }>>([]);

    const noteTypeDdRef = useRef<Dropdown>(null);
    const providerDdRef = useRef<Dropdown>(null);
    const encounterDdRef = useRef<Dropdown>(null);
    const validationBannerRef = useRef<HTMLDivElement>(null);

    const onDropdownShow = (ref: React.RefObject<Dropdown | null>, panelClass: string) => () => {
        syncOverlayWidth(ref.current?.getElement?.() ?? null, `.${panelClass}`, '--notes-dd-w');
    };

    const facesheetBase = patientId ? `/app/facesheet/${encodeURIComponent(patientId)}/notes` : '/app/notes';
    const isReadOnly = mode === 'view' || note?.noteStatus === 'Completed' || note?.noteStatus === 'Marked in Error';
    const isFollowUp = notesType === FOLLOW_UP_NOTE_TYPE;
    const isNeurology = notesType === NEUROLOGY_HP_NOTE_TYPE;
    const isHpHigh = notesType === HP_HIGH_COMPLEXITY_NOTE_TYPE;
    const isTcmInitial = notesType === TCM_INITIAL_VISIT_NOTE_TYPE;
    const isCcmFu = notesType === CCM_FU_STAFF_TIME_NOTE_TYPE;
    const isCcm99487 = notesType === CCM_OFFICE_99487_NOTE_TYPE;
    const isGCodes = notesType === G_CODES_NOTE_TYPE;
    const isStructured = isStructuredNoteType(notesType);
    const noteStatus = note?.noteStatus || 'In Draft';
    const userId = String(user?.id || user?._id || '');
    const userName = displayName(user);
    const canSign =
        Boolean(note?.id) &&
        !note?.providerSigned &&
        noteStatus !== 'Completed' &&
        noteStatus !== 'Marked in Error' &&
        mode !== 'create' &&
        Boolean(assignedProviderId) &&
        can('chartnotes.sign') &&
        (can('notes.physician.write') || userId === assignedProviderId);

    const noActiveEncounter = mode === 'create' && encounters.length === 0;
    const createBlockReason = noActiveEncounter
        ? 'Cannot create note: this patient has no active encounter. Admit the patient from ADT first.'
        : null;

    const composedStructured = useMemo(() => {
        if (isFollowUp) return composeFollowUpNote(followUpData);
        if (isNeurology) return composeNeurologyHpNote(neurologyData);
        if (isHpHigh) return composeHpHighComplexityNote(hpHighData);
        if (isTcmInitial) return composeTcmInitialVisitNote(tcmData);
        if (isCcmFu) return composeCcmFuStaffTimeNote(ccmFuData);
        if (isCcm99487) return composeCcmOffice99487Note(ccm99487Data);
        if (isGCodes) return composeGCodesNote(gCodesData);
        return '';
    }, [
        isFollowUp,
        isNeurology,
        isHpHigh,
        isTcmInitial,
        isCcmFu,
        isCcm99487,
        isGCodes,
        followUpData,
        neurologyData,
        hpHighData,
        tcmData,
        ccmFuData,
        ccm99487Data,
        gCodesData,
    ]);

    const errors = useMemo(() => {
        const e: Record<string, string> = {};
        if (!encounterId) e.encounterId = 'Encounter is required.';
        if (!visitDate) e.date = 'Visit Date is required.';
        if (!assignedProviderId) e.assignedProvider = 'Assigned Provider is required.';
        if (isStructured) {
            if (isFollowUp) Object.assign(e, validateFollowUpProgress(followUpData));
            else if (isNeurology) Object.assign(e, validateNeurologyHp(neurologyData));
            else if (isHpHigh) Object.assign(e, validateHpHighComplexity(hpHighData));
            else if (isTcmInitial) Object.assign(e, validateTcmInitialVisit(tcmData));
            else if (isCcmFu) Object.assign(e, validateCcmFuStaffTime(ccmFuData));
            else if (isCcm99487) Object.assign(e, validateCcmOffice99487(ccm99487Data));
            else if (isGCodes) Object.assign(e, validateGCodes(gCodesData));
            if (!composedStructured.trim() || composedStructured.trim().length < 5) {
                e.notesText = 'Complete the structured sections so the clinical note can be composed.';
            }
        } else if (!notesText.trim()) {
            e.notesText =
                notesType === PHONE_NOTE_TYPE ? 'Phone discussion is required.' : 'Notes text is required.';
        } else if (notesText.trim().length < 5) {
            e.notesText = 'Input should be more than 5 characters.';
        } else if (notesType === PHONE_NOTE_TYPE && notesText.trim().length > 1000) {
            e.notesText = 'Phone discussion cannot exceed 1000 characters.';
        }
        return e;
    }, [
        encounterId,
        visitDate,
        assignedProviderId,
        notesText,
        notesType,
        isStructured,
        isFollowUp,
        isNeurology,
        isHpHigh,
        isTcmInitial,
        isCcmFu,
        isCcm99487,
        isGCodes,
        followUpData,
        neurologyData,
        hpHighData,
        tcmData,
        ccmFuData,
        ccm99487Data,
        gCodesData,
        composedStructured,
    ]);

    const shortLabel = NOTE_TYPE_SHORT_LABEL[notesType] || 'Note';
    const shellTitle =
        mode === 'create' ? `New ${shortLabel}` : mode === 'edit' ? `Edit ${shortLabel}` : `View ${shortLabel}`;

    const loadLookups = useCallback(async () => {
        if (!patientId) return;
        try {
            const [prov, enc] = await Promise.all([
                fetchProviderOptions(),
                fetchActiveEncountersForPatient(patientId),
            ]);
            setProviders(prov);
            setEncounters(enc);
            if (!noteId) {
                if (enc.length === 1) setEncounterId(enc[0].id);
                if (userId && prov.some((p) => p.id === userId)) setAssignedProviderId(userId);
                else if (prov.length === 1) setAssignedProviderId(prov[0].id);
            }
        } catch {
            toast.error('Could not load providers or encounters');
        }
    }, [patientId, noteId, userId]);

    const loadNote = useCallback(async () => {
        if (!noteId) return;
        setLoading(true);
        try {
            const n = await getPatientChartNoteById(noteId);
            setNote(n);
            if (isPhase1NoteType(n.notesType)) setNotesType(n.notesType);
            setEncounterId(n.encounterId || '');
            setVisitDate(toInputDate(n.date));
            setAssignedProviderId(n.assignedProvider?.id || n.assignedProvider?._id || '');
            setNotesText(n.notesText || '');
            if (n.notesType === FOLLOW_UP_NOTE_TYPE) setFollowUpData(mergeFollowUpPayload(n.structuredPayload));
            if (n.notesType === NEUROLOGY_HP_NOTE_TYPE) setNeurologyData(mergeNeurologyPayload(n.structuredPayload));
            if (n.notesType === HP_HIGH_COMPLEXITY_NOTE_TYPE) setHpHighData(mergeHpHighComplexityPayload(n.structuredPayload));
            if (n.notesType === TCM_INITIAL_VISIT_NOTE_TYPE) {
                setTcmData(mergeShallowPayload(emptyTcmInitialVisitData, n.structuredPayload));
            }
            if (n.notesType === CCM_FU_STAFF_TIME_NOTE_TYPE) {
                setCcmFuData(mergeShallowPayload(emptyCcmFuStaffTimeData, n.structuredPayload));
            }
            if (n.notesType === CCM_OFFICE_99487_NOTE_TYPE) {
                setCcm99487Data(mergeShallowPayload(emptyCcmOffice99487Data, n.structuredPayload));
            }
            if (n.notesType === G_CODES_NOTE_TYPE) setGCodesData(mergeGCodesPayload(n.structuredPayload));
            if (n.noteStatus === 'Completed' || n.noteStatus === 'Marked in Error') setMode('view');
            else if (searchParams.get('mode') === 'edit' && canWrite) setMode('edit');
            else setMode('view');
        } catch (err: unknown) {
            toast.error(getApiErrorMessage(err, 'Failed to load note'));
            navigate(facesheetBase);
        } finally {
            setLoading(false);
        }
    }, [noteId, navigate, facesheetBase, searchParams, canWrite]);

    useEffect(() => {
        loadLookups();
    }, [loadLookups]);

    useEffect(() => {
        loadNote();
    }, [loadNote]);

    const markTouched = (key: string) => setTouched((t) => ({ ...t, [key]: true }));

    const buildPayload = () => {
        const provider = providers.find((p) => p.id === assignedProviderId);
        const text = isStructured ? composedStructured.trim() : notesText.trim();
        let structuredPayload: Record<string, unknown> | null = null;
        if (isFollowUp) structuredPayload = followUpData as unknown as Record<string, unknown>;
        else if (isNeurology) structuredPayload = neurologyData as unknown as Record<string, unknown>;
        else if (isHpHigh) structuredPayload = hpHighData as unknown as Record<string, unknown>;
        else if (isTcmInitial) structuredPayload = tcmData as unknown as Record<string, unknown>;
        else if (isCcmFu) structuredPayload = ccmFuData as unknown as Record<string, unknown>;
        else if (isCcm99487) structuredPayload = ccm99487Data as unknown as Record<string, unknown>;
        else if (isGCodes) structuredPayload = gCodesData as unknown as Record<string, unknown>;
        return {
            patientId: patientId!,
            encounterId,
            notesType,
            notesText: text,
            structuredPayload,
            date: visitDate,
            assignedProviderId,
            assignedProviderName: provider?.name || userName,
        };
    };

    const revealValidationErrors = (errs: Record<string, string>) => {
        setSubmitAttempted(true);
        setTouched(touchAllErrorKeys(errs));
        const messages = Object.entries(errs).map(([key, msg]) => {
            const label = FIELD_ERROR_LABELS[key] || key;
            return `${label}: ${msg}`;
        });
        const first = messages[0] || 'Please fix the required fields.';
        toast.error(first);
        requestAnimationFrame(() => {
            validationBannerRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        });
    };

    const handleSave = async () => {
        if (createBlockReason) {
            setSubmitAttempted(true);
            toast.error(createBlockReason);
            requestAnimationFrame(() => {
                validationBannerRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
            });
            return;
        }
        if (Object.keys(errors).length) {
            revealValidationErrors(errors);
            return;
        }
        if (!patientId) {
            toast.error('Patient ID is required');
            return;
        }
        setSubmitAttempted(false);
        setSaving(true);
        try {
            if (mode === 'create') {
                await createPatientChartNote(buildPayload());
                toast.success('Note created');
                navigate(facesheetBase, { replace: true });
            } else if (note?.id) {
                const updated = await updatePatientChartNote({ id: note.id, ...buildPayload() });
                setNote(updated);
                toast.success('Note updated');
                setMode('view');
            }
        } catch (err: unknown) {
            toast.error(getApiErrorMessage(err, 'Failed to save note'));
        } finally {
            setSaving(false);
        }
    };

    const handleSign = async () => {
        if (!note?.id) return;
        if (Object.keys(errors).length) {
            revealValidationErrors(errors);
            return;
        }
        setSaving(true);
        try {
            if (mode === 'edit') {
                await updatePatientChartNote({ id: note.id, ...buildPayload() });
            }
            await signPatientChartNote(note.id, userName);
            toast.success('Note signed');
            navigate(facesheetBase, { replace: true });
        } catch (err: unknown) {
            toast.error(getApiErrorMessage(err, 'Failed to sign note'));
        } finally {
            setSaving(false);
        }
    };

    const noteTypeOptions = useMemo(
        () => (mode === 'create' ? allowedNoteTypes : PHASE1_NOTE_TYPES).map((t) => ({ label: t, value: t })),
        [mode, allowedNoteTypes],
    );
    const providerOptions = useMemo(
        () => [{ label: 'Select provider', value: '' }, ...providers.map((p) => ({ label: p.name, value: p.id }))],
        [providers],
    );
    const encounterOptions = useMemo(() => {
        const opts = [{ label: 'Select encounter', value: '' }, ...encounters.map((e) => ({ label: e.label, value: e.id }))];
        if (encounterId && !encounters.some((e) => e.id === encounterId)) {
            opts.push({ label: `Current encounter · ${encounterId.slice(0, 8)}`, value: encounterId });
        }
        return opts;
    }, [encounters, encounterId]);

    if (!patientId) {
        return (
            <div className={moduleSurfaceClass}>
                <p className="text-sm text-gray-600 dark:text-gray-300">Open Notes from a patient facesheet to create documentation.</p>
            </div>
        );
    }

    if (loading) {
        return (
            <div className={`${moduleSurfaceClass} notes-module w-full min-w-0`}>
                <NoteFormSkeleton />
            </div>
        );
    }

    return (
        <div className={`${moduleSurfaceClass} notes-module w-full min-w-0`}>
            <header className="mb-5 flex flex-col gap-3 border-b border-emr-border/80 pb-4 pr-1 dark:border-white/10 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0 flex-1">
                    <nav aria-label="Breadcrumb" className="mb-1.5 flex flex-wrap items-center gap-2 text-sm text-gray-500">
                        <Link to={facesheetBase} className="text-primary hover:underline">
                            Clinical Notes
                        </Link>
                        <span aria-hidden>/</span>
                        <span className="font-medium text-gray-900 dark:text-white">{shellTitle}</span>
                        <NoteStatusTag status={noteStatus} />
                    </nav>
                    <h1 className="flex items-center gap-2 truncate text-xl font-semibold tracking-tight text-gray-900 dark:text-white">
                        <FileText className="h-5 w-5 shrink-0 text-primary" aria-hidden />
                        {shellTitle}
                    </h1>
                </div>
                <div className="notes-header-actions flex flex-wrap items-center gap-2">
                    {note?.providerSigned ? (
                        <span className="inline-flex items-center gap-1.5 rounded-lg bg-success/10 px-3 py-1.5 text-sm text-success">
                            <Signature className="h-4 w-4" aria-hidden />
                            Signed · {note.providerSigned}
                        </span>
                    ) : null}
                    <Link to={facesheetBase} className="inline-flex">
                        <Button type="button" label="Back" outlined size="small" className="notes-action-btn" />
                    </Link>
                </div>
            </header>

            <div ref={validationBannerRef}>
                {noActiveEncounter ? (
                    <div
                        className="mb-4 flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-900/40 dark:bg-amber-950/30 dark:text-amber-200"
                        role="alert"
                    >
                        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                        <div>
                            <p className="font-semibold">Cannot create note yet</p>
                            <p className="mt-0.5">
                                No active encounter for this patient. Admit the patient from ADT, then select the
                                encounter above.
                            </p>
                        </div>
                    </div>
                ) : null}

                {submitAttempted && Object.keys(errors).length > 0 ? (
                    <div
                        className="mb-4 flex items-start gap-2 rounded-lg border border-danger/30 bg-danger/5 px-4 py-3 text-sm text-gray-800 dark:border-red-900/40 dark:bg-red-950/20 dark:text-gray-100"
                        role="alert"
                    >
                        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-danger" aria-hidden />
                        <div className="min-w-0">
                            <p className="font-semibold text-danger">Please complete required fields</p>
                            <ul className="mt-1.5 list-disc space-y-0.5 pl-4 text-xs text-gray-700 dark:text-gray-300">
                                {Object.entries(errors).map(([key, msg]) => (
                                    <li key={key}>
                                        <span className="font-medium">{FIELD_ERROR_LABELS[key] || key}</span>
                                        {' — '}
                                        {msg}
                                    </li>
                                ))}
                            </ul>
                        </div>
                    </div>
                ) : null}
            </div>

            <ClinicalNoteSection title="Visit metadata">
                <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                    <div className="min-w-0">
                        <ClinicalFieldLabel>Note Type</ClinicalFieldLabel>
                        <Dropdown
                            ref={noteTypeDdRef}
                            value={notesType}
                            options={noteTypeOptions}
                            disabled={mode !== 'create'}
                            className="w-full"
                            panelClassName="notes-dd-panel notes-dd-panel-note-type"
                            appendTo={typeof document !== 'undefined' ? document.body : undefined}
                            itemTemplate={notesDropdownOptionTemplate}
                            valueTemplate={notesDropdownValueTemplate}
                            onShow={onDropdownShow(noteTypeDdRef, 'notes-dd-panel-note-type')}
                            onChange={(e) => {
                                const next = e.value as string;
                                if (isPhase1NoteType(next)) {
                                    setNotesType(next);
                                    if (next === FOLLOW_UP_NOTE_TYPE) setFollowUpData(emptyFollowUpProgressData());
                                    if (next === NEUROLOGY_HP_NOTE_TYPE) setNeurologyData(emptyNeurologyHpData());
                                    if (next === HP_HIGH_COMPLEXITY_NOTE_TYPE) setHpHighData(emptyHpHighComplexityData());
                                    if (next === TCM_INITIAL_VISIT_NOTE_TYPE) setTcmData(emptyTcmInitialVisitData());
                                    if (next === CCM_FU_STAFF_TIME_NOTE_TYPE) setCcmFuData(emptyCcmFuStaffTimeData());
                                    if (next === CCM_OFFICE_99487_NOTE_TYPE) setCcm99487Data(emptyCcmOffice99487Data());
                                    if (next === G_CODES_NOTE_TYPE) setGCodesData(emptyGCodesData());
                                }
                            }}
                        />
                    </div>
                    <div className="min-w-0">
                        <ClinicalFieldLabel required>Visit Date</ClinicalFieldLabel>
                        <NotesDateInput
                            id="notes-visit-date"
                            value={visitDate}
                            disabled={isReadOnly}
                            onChange={setVisitDate}
                            onBlur={() => markTouched('date')}
                        />
                        {(submitAttempted || touched.date) && errors.date ? (
                            <p className="mt-1 text-xs text-danger">{errors.date}</p>
                        ) : null}
                    </div>
                    <div className="min-w-0">
                        <ClinicalFieldLabel required>Assigned Provider</ClinicalFieldLabel>
                        <Dropdown
                            ref={providerDdRef}
                            value={assignedProviderId}
                            options={providerOptions}
                            disabled={isReadOnly}
                            className="w-full"
                            panelClassName="notes-dd-panel notes-dd-panel-assigned"
                            appendTo={typeof document !== 'undefined' ? document.body : undefined}
                            filter
                            filterPlaceholder="Search provider"
                            itemTemplate={notesDropdownOptionTemplate}
                            valueTemplate={notesDropdownValueTemplate}
                            onShow={onDropdownShow(providerDdRef, 'notes-dd-panel-assigned')}
                            onChange={(e) => {
                                setAssignedProviderId(e.value || '');
                                markTouched('assignedProvider');
                            }}
                        />
                        {(submitAttempted || touched.assignedProvider) && errors.assignedProvider ? (
                            <p className="mt-1 text-xs text-danger">{errors.assignedProvider}</p>
                        ) : null}
                    </div>
                    <div className="min-w-0">
                        <ClinicalFieldLabel required>Encounter</ClinicalFieldLabel>
                        <Dropdown
                            ref={encounterDdRef}
                            value={encounterId}
                            options={encounterOptions}
                            disabled={isReadOnly || (mode !== 'create' && Boolean(note?.encounterId))}
                            className="w-full"
                            panelClassName="notes-dd-panel notes-dd-panel-encounter"
                            appendTo={typeof document !== 'undefined' ? document.body : undefined}
                            itemTemplate={notesDropdownOptionTemplate}
                            valueTemplate={notesDropdownValueTemplate}
                            onShow={onDropdownShow(encounterDdRef, 'notes-dd-panel-encounter')}
                            onChange={(e) => {
                                setEncounterId(e.value || '');
                                markTouched('encounterId');
                            }}
                        />
                        {(submitAttempted || touched.encounterId) && errors.encounterId ? (
                            <p className="mt-1 text-xs text-danger">{errors.encounterId}</p>
                        ) : null}
                    </div>
                </div>
            </ClinicalNoteSection>

            {isFollowUp ? (
                <FollowUpProgressFields
                    value={followUpData}
                    onChange={setFollowUpData}
                    readOnly={isReadOnly}
                    errors={submitAttempted || Object.keys(touched).length ? errors : {}}
                />
            ) : null}

            {isNeurology ? (
                <NeurologyHpFields
                    value={neurologyData}
                    onChange={setNeurologyData}
                    readOnly={isReadOnly}
                    errors={submitAttempted || Object.keys(touched).length ? errors : {}}
                />
            ) : null}

            {isHpHigh ? (
                <HpHighComplexityFields
                    value={hpHighData}
                    onChange={setHpHighData}
                    readOnly={isReadOnly}
                    errors={submitAttempted || Object.keys(touched).length ? errors : {}}
                />
            ) : null}

            {isTcmInitial ? (
                <TcmInitialVisitFields
                    value={tcmData}
                    onChange={setTcmData}
                    readOnly={isReadOnly}
                    errors={submitAttempted || Object.keys(touched).length ? errors : {}}
                />
            ) : null}

            {isCcmFu ? (
                <CcmFuStaffTimeFields
                    value={ccmFuData}
                    onChange={setCcmFuData}
                    readOnly={isReadOnly}
                    errors={submitAttempted || Object.keys(touched).length ? errors : {}}
                />
            ) : null}

            {isCcm99487 ? (
                <CcmOffice99487Fields
                    value={ccm99487Data}
                    onChange={setCcm99487Data}
                    readOnly={isReadOnly}
                    errors={submitAttempted || Object.keys(touched).length ? errors : {}}
                />
            ) : null}

            {isGCodes ? (
                <GCodesFields
                    value={gCodesData}
                    onChange={setGCodesData}
                    readOnly={isReadOnly}
                    errors={submitAttempted || Object.keys(touched).length ? errors : {}}
                />
            ) : null}

            <ClinicalNoteSection
                title={notesType === PHONE_NOTE_TYPE ? 'Phone discussion *' : 'Final Clinical Note *'}
            >
                <p className="text-xs text-gray-500 dark:text-gray-400">
                    {isStructured
                        ? 'Auto-composed from the structured sections above. This is what gets signed.'
                        : notesType === PHONE_NOTE_TYPE
                          ? 'Document the phone encounter discussion (required, max 1000 characters). Visit date is above.'
                          : 'This is what gets signed and saved to the chart. Required.'}
                </p>
                <InputTextarea
                    id="notesTextChartNote"
                    className="notes-final-note-textarea w-full text-sm leading-relaxed"
                    rows={22}
                    placeholder={
                        isStructured
                            ? 'Fill the structured sections — the narrative appears here…'
                            : notesType === PHONE_NOTE_TYPE
                              ? 'Document counseling / discussion from the phone visit…'
                              : 'Compose or paste the final clinical note here…'
                    }
                    value={isStructured ? composedStructured : notesText}
                    disabled={isReadOnly || isStructured}
                    onBlur={() => markTouched('notesText')}
                    onChange={(e) => setNotesText(e.target.value)}
                />
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                        {(submitAttempted || touched.notesText) && errors.notesText ? (
                            <p className="text-xs text-danger">{errors.notesText}</p>
                        ) : (
                            <p className="text-xs text-gray-500">
                                {isStructured ? 'Narrative updates as you fill sections.' : 'Minimum 5 characters.'}
                            </p>
                        )}
                    </div>
                    <span className="text-xs tabular-nums text-gray-400">
                        {(isStructured ? composedStructured : notesText).length}
                    </span>
                </div>
            </ClinicalNoteSection>

            {note?.providerSigned ? (
                <div className="mb-5 flex items-start gap-2 rounded-lg border border-success/20 bg-success/5 px-4 py-3 text-sm text-gray-700 dark:text-gray-200">
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden />
                    <span>
                        Electronically signed by <strong>{note.providerSigned}</strong>
                        {note.signedDate ? ` on ${note.signedDate}` : ''}
                        {note.signedTime ? ` ${note.signedTime}` : ''}
                    </span>
                </div>
            ) : null}

            {createBlockReason || (submitAttempted && Object.keys(errors).length > 0) ? (
                <div className="mb-3 flex items-start gap-2 rounded-lg border border-danger/25 bg-danger/5 px-3 py-2.5 text-xs text-danger dark:border-red-900/40 dark:bg-red-950/20">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
                    <span>
                        {createBlockReason ||
                            `Fix ${Object.keys(errors).length} required field${Object.keys(errors).length === 1 ? '' : 's'} before saving.`}
                    </span>
                </div>
            ) : null}

            <ClinicalNoteActionBar>
                <Link to={facesheetBase}>
                    <Button type="button" label="Back" outlined className="notes-action-btn" />
                </Link>
                {mode === 'view' && noteStatus !== 'Completed' && noteStatus !== 'Marked in Error' ? (
                    <Can perm="chartnotes.write">
                        <Button
                            type="button"
                            label="Edit"
                            outlined
                            className="notes-action-btn"
                            icon={<Pencil className="mr-1.5 h-4 w-4" />}
                            onClick={() => setMode('edit')}
                        />
                    </Can>
                ) : null}
                {canSign ? (
                    <Button
                        type="button"
                        label="Sign"
                        className="notes-action-btn notes-action-btn--sign"
                        icon={<Signature className="mr-1.5 h-4 w-4" />}
                        disabled={saving}
                        loading={saving}
                        onClick={handleSign}
                    />
                ) : null}
                {(mode === 'create' || mode === 'edit') && noteStatus !== 'Completed' && noteStatus !== 'Marked in Error' ? (
                    <Can perm="chartnotes.write">
                        <Button
                            type="button"
                            label={mode === 'create' ? 'Create Note' : 'Update Note'}
                            className="notes-action-btn"
                            icon={<Save className="mr-1.5 h-4 w-4" />}
                            disabled={saving}
                            loading={saving}
                            title={createBlockReason || undefined}
                            onClick={handleSave}
                        />
                    </Can>
                ) : null}
            </ClinicalNoteActionBar>
        </div>
    );
};

export default CreateProgressNotePage;
