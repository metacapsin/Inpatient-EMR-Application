import { forwardRef, useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { Check, Copy, KeyRound, Pencil, Plus, Search, ShieldCheck, Trash2, UserRoundX, UserRoundCheck, X } from 'lucide-react';
import { useSelector } from 'react-redux';
import type { IRootState } from '../../../store';
import { SettingsCardHeader } from './SettingsCardHeader';
import {
    settingsFieldLabelClass,
    settingsGhostButtonClass,
    settingsMetricLabelClass,
    settingsMetricValueClass,
    settingsPrimaryButtonClass,
    settingsSecondaryCardClass,
    settingsSectionLabelClass,
} from '../../../styles/settingsPageClasses';
import { Link } from 'react-router-dom';
import { ROLES, ROLE_DEPARTMENTS, ROLE_LABELS, ROLE_PERMISSIONS, type Role } from '../../../auth/permissions';
import { usePermissions } from '../../../auth/usePermissions';
import { listRolePermissions } from '../../../services/rolePermissions.service';
import {
    createDepartment,
    createStaffUser,
    deleteStaffUser,
    generateTemporaryPassword,
    listDepartments,
    listStaffUsers,
    updateDepartment,
    updateStaffUser,
    type Department,
    type StaffUser,
} from '../../../services/users.service';
import { getWards } from '../../../services/rooms.service';
import type { FacilityWard } from '../../../types/facility';

const INPUT =
    'h-9 w-full rounded-lg border border-emr-border/90 bg-white px-2.5 text-[13px] text-emr-text outline-none focus:border-primary/40 focus:ring-2 focus:ring-primary/10 disabled:opacity-60 dark:border-white/10 dark:bg-[#1c1916] dark:text-gray-100';

/** Department display names (matches departments.type / ROLE_DEPARTMENTS). */
export const DEPARTMENT_LABELS: Record<string, string> = {
    administration: 'Administration',
    medical_staff: 'Medical staff',
    nursing: 'Nursing',
    pharmacy: 'Pharmacy',
    laboratory: 'Laboratory',
    radiology: 'Radiology',
    medical_records: 'Medical records (HIM)',
    patient_access: 'Patient access / registration',
    bed_management: 'Bed management',
    revenue_cycle: 'Revenue cycle',
    environmental_services: 'Environmental services',
    quality: 'Quality & infection control',
    allied_health: 'Allied health',
    other: 'Other',
};

const DEPARTMENT_TYPES = Object.keys(DEPARTMENT_LABELS);

/** Badge colour per department so a role is recognisable at a glance in the table. */
const DEPT_BADGE: Record<string, string> = {
    administration: 'bg-slate-100 text-slate-700 dark:bg-slate-500/15 dark:text-slate-200',
    medical_staff: 'bg-sky-100 text-sky-800 dark:bg-sky-500/15 dark:text-sky-200',
    nursing: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-200',
    pharmacy: 'bg-violet-100 text-violet-800 dark:bg-violet-500/15 dark:text-violet-200',
    laboratory: 'bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-200',
    radiology: 'bg-orange-100 text-orange-800 dark:bg-orange-500/15 dark:text-orange-200',
    medical_records: 'bg-teal-100 text-teal-800 dark:bg-teal-500/15 dark:text-teal-200',
    patient_access: 'bg-cyan-100 text-cyan-800 dark:bg-cyan-500/15 dark:text-cyan-200',
    bed_management: 'bg-indigo-100 text-indigo-800 dark:bg-indigo-500/15 dark:text-indigo-200',
    revenue_cycle: 'bg-rose-100 text-rose-800 dark:bg-rose-500/15 dark:text-rose-200',
    environmental_services: 'bg-lime-100 text-lime-800 dark:bg-lime-500/15 dark:text-lime-200',
    quality: 'bg-fuchsia-100 text-fuchsia-800 dark:bg-fuchsia-500/15 dark:text-fuchsia-200',
};

export function RoleBadge({ role }: { role: string }) {
    const dept = ROLE_DEPARTMENTS[role as Role] ?? 'other';
    const cls = DEPT_BADGE[dept] ?? 'bg-gray-100 text-gray-700 dark:bg-white/10 dark:text-gray-200';
    return (
        <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold ${cls}`}>
            {ROLE_LABELS[role as Role] ?? role}
        </span>
    );
}

/** Roles grouped by department for the <select> (admin first, then clinical, then support). */
const ROLE_GROUPS: { department: string; roles: Role[] }[] = (() => {
    const order = ['administration', 'medical_staff', 'nursing', 'pharmacy', 'laboratory', 'radiology', 'medical_records', 'patient_access', 'bed_management', 'revenue_cycle', 'environmental_services', 'quality'];
    return order
        .map((department) => ({ department, roles: ROLES.filter((r) => ROLE_DEPARTMENTS[r] === department) }))
        .filter((g) => g.roles.length > 0);
})();

const PRESCRIBER_ROLES: readonly string[] = ['physician', 'pharmacist'];

interface UserForm {
    firstName: string;
    lastName: string;
    email: string;
    role: Role;
    departmentId: string;
    npi: string;
    deaNumber: string;
    password: string;
}

const emptyForm = (): UserForm => ({ firstName: '', lastName: '', email: '', role: 'nurse', departmentId: '', npi: '', deaNumber: '', password: generateTemporaryPassword() });

function initials(u: StaffUser): string {
    const s = `${u.firstName?.[0] ?? ''}${u.lastName?.[0] ?? ''}`.trim();
    return (s || u.email[0] || '?').toUpperCase();
}

/** Compact, human description of what a role can do — derived from the permission map, not hand-written. */
function summarisePermissions(keys: readonly string[]): { group: string; actions: string[] }[] {
    const groups = new Map<string, Set<string>>();
    for (const k of keys) {
        const [mod, ...rest] = k.split('.');
        const label = MODULE_LABELS[mod] ?? mod;
        if (!groups.has(label)) groups.set(label, new Set());
        groups.get(label)!.add(rest.join(' ').replace(/_/g, ' '));
    }
    return [...groups.entries()].map(([group, actions]) => ({ group, actions: [...actions].sort() }));
}

export const MODULE_LABELS: Record<string, string> = {
    patients: 'Patients',
    adt: 'Admissions, transfers & discharges',
    beds: 'Beds',
    evs: 'Housekeeping',
    appointments: 'Appointments',
    notes: 'Clinical notes',
    vitals: 'Vitals',
    flowsheet: 'Nursing flowsheet',
    careplan: 'Care plan',
    codeevent: 'Code events',
    orders: 'Orders',
    labs: 'Laboratory',
    imaging: 'Imaging',
    meds: 'Medications',
    mar: 'MAR',
    medrec: 'Medication reconciliation',
    documents: 'Documents',
    problems: 'Problem list',
    allergies: 'Allergies',
    history: 'History & immunizations',
    consents: 'Consents',
    discharge: 'Discharge',
    billing: 'Revenue cycle',
    quality: 'Quality',
    reports: 'Reports',
    staffing: 'Staffing',
    settings: 'Settings',
    ai: 'AI assistant',
};

/**
 * Settings → Users & Roles. Staff accounts, department roles and what each role can do.
 * Backend: GET /tenants/users, POST /auth/register-user, PUT/DELETE /auth/users/:id, /api/departments.
 */
export const UsersRolesCard = forwardRef<HTMLElement>(function UsersRolesCard(_, ref) {
    const me = useSelector((s: IRootState) => s.auth.user);
    const [users, setUsers] = useState<StaffUser[]>([]);
    const [departments, setDepartments] = useState<Department[]>([]);
    const [loading, setLoading] = useState(true);
    const [search, setSearch] = useState('');
    const [roleFilter, setRoleFilter] = useState<'all' | Role>('all');
    const [showInactive, setShowInactive] = useState(false);

    const [panel, setPanel] = useState<'none' | 'add' | 'edit'>('none');
    const [editing, setEditing] = useState<StaffUser | null>(null);
    const [form, setForm] = useState<UserForm>(emptyForm());
    const [saving, setSaving] = useState(false);
    const [revealPassword, setRevealPassword] = useState<{ email: string; password: string } | null>(null);
    const [copied, setCopied] = useState(false);

    const [newDept, setNewDept] = useState<{ open: boolean; name: string; type: string; wardIds: string[] }>({ open: false, name: '', type: 'nursing', wardIds: [] });
    // Phase D2: wards for the department ward picker (nursing departments scope their nurses' worklists).
    const [wards, setWards] = useState<FacilityWard[]>([]);
    const [deptEdit, setDeptEdit] = useState<{ id: string; wardIds: string[] } | null>(null);
    const [deptSaving, setDeptSaving] = useState(false);
    const [referenceRole, setReferenceRole] = useState<Role>('nurse');
    // Phase D: the role reference shows this hospital's EFFECTIVE set (registry + overrides) when the
    // caller may read it; otherwise the static registry map.
    const { can } = usePermissions();
    const canReadOverrides = can('settings.roles');
    const [effective, setEffective] = useState<Record<string, readonly string[]> | null>(null);
    useEffect(() => {
        if (!canReadOverrides) return;
        void listRolePermissions().then((r) => {
            if (r.ok) setEffective(Object.fromEntries(r.data.roles.map((v) => [v.role, v.effective])));
        });
    }, [canReadOverrides]);
    const permissionsOf = (r: Role): readonly string[] => effective?.[r] ?? ROLE_PERMISSIONS[r];

    const load = async () => {
        setLoading(true);
        const [u, d, w] = await Promise.all([listStaffUsers(), listDepartments(), getWards().catch(() => null)]);
        if (!u.ok) toast.error(u.message);
        else setUsers(u.data);
        if (d.ok) setDepartments(d.data);
        if (w) setWards(w);
        else toast.error('Ward list unavailable — department wards cannot be edited right now');
        setLoading(false);
    };
    useEffect(() => {
        void load();
    }, []);

    const departmentName = (id: string | null) => departments.find((d) => d.id === id)?.name ?? null;

    const filtered = useMemo(() => {
        const q = search.trim().toLowerCase();
        return users
            .filter((u) => (showInactive ? true : u.isActive))
            .filter((u) => (roleFilter === 'all' ? true : u.role === roleFilter))
            .filter((u) => !q || `${u.name} ${u.email} ${u.roleLabel} ${departmentName(u.departmentId) ?? ''}`.toLowerCase().includes(q))
            .sort((a, b) => a.name.localeCompare(b.name));
    }, [users, search, roleFilter, showInactive, departments]);

    const stats = useMemo(() => {
        const active = users.filter((u) => u.isActive);
        const depts = new Set(active.map((u) => ROLE_DEPARTMENTS[u.role as Role] ?? 'other'));
        return { total: users.length, active: active.length, departments: depts.size, mfa: active.filter((u) => u.mfaEnabled).length };
    }, [users]);

    const openAdd = () => {
        setEditing(null);
        setForm(emptyForm());
        setPanel('add');
    };
    const openEdit = (u: StaffUser) => {
        setEditing(u);
        setForm({ firstName: u.firstName, lastName: u.lastName, email: u.email, role: (u.role as Role) ?? 'nurse', departmentId: u.departmentId ?? '', npi: u.npi ?? '', deaNumber: u.deaNumber ?? '', password: '' });
        setPanel('edit');
    };
    const closePanel = () => {
        setPanel('none');
        setEditing(null);
    };
    const set = <K extends keyof UserForm>(k: K) => (v: UserForm[K]) => setForm((f) => ({ ...f, [k]: v }));

    async function submit(e: React.FormEvent) {
        e.preventDefault();
        if (!form.email.trim() || !/^\S+@\S+\.\S+$/.test(form.email.trim())) return toast.error('A valid email is required');
        if (!form.firstName.trim()) return toast.error('First name is required');
        if (form.npi && !/^\d{10}$/.test(form.npi)) return toast.error('NPI must be 10 digits');
        setSaving(true);
        if (panel === 'add') {
            const r = await createStaffUser({
                email: form.email.trim(),
                password: form.password,
                firstName: form.firstName.trim(),
                lastName: form.lastName.trim(),
                role: form.role,
                departmentId: form.departmentId || null,
                npi: form.npi || undefined,
                deaNumber: form.deaNumber || undefined,
            });
            setSaving(false);
            if (!r.ok) return toast.error(r.message);
            toast.success(`${r.data.name} added as ${ROLE_LABELS[form.role]}`);
            setRevealPassword({ email: r.data.email, password: form.password });
            closePanel();
            await load();
            return;
        }
        if (!editing) return;
        const r = await updateStaffUser(editing.id, {
            firstName: form.firstName.trim(),
            lastName: form.lastName.trim(),
            role: form.role,
            departmentId: form.departmentId || null,
            npi: form.npi,
            deaNumber: form.deaNumber,
            ...(form.password ? { password: form.password } : {}),
        });
        setSaving(false);
        if (!r.ok) return toast.error(r.message);
        toast.success(`${r.data.name} updated`);
        if (form.password) setRevealPassword({ email: r.data.email, password: form.password });
        closePanel();
        await load();
    }

    async function toggleActive(u: StaffUser) {
        if (u.id === me?.id) return toast.error('You cannot deactivate your own account');
        const r = await updateStaffUser(u.id, { isActive: !u.isActive });
        if (!r.ok) return toast.error(r.message);
        toast.success(u.isActive ? `${u.name} deactivated — their sessions are revoked` : `${u.name} reactivated`);
        await load();
    }

    async function remove(u: StaffUser) {
        if (u.id === me?.id) return toast.error('You cannot delete your own account');
        if (!window.confirm(`Permanently delete ${u.name} (${u.email})? Deactivating is usually the safer choice because it keeps the audit history intact.`)) return;
        const r = await deleteStaffUser(u.id);
        if (!r.ok) return toast.error(r.message);
        toast.success(`${u.name} deleted`);
        await load();
    }

    async function addDepartment(e: React.FormEvent) {
        e.preventDefault();
        if (!newDept.name.trim()) return toast.error('Department name is required');
        const r = await createDepartment({ name: newDept.name.trim(), type: newDept.type, wardIds: newDept.type === 'nursing' ? newDept.wardIds : [] });
        if (!r.ok) return toast.error(r.message);
        toast.success(`${r.data.name} created`);
        setDepartments((d) => [...d, r.data].sort((a, b) => a.name.localeCompare(b.name)));
        setForm((f) => ({ ...f, departmentId: r.data.id }));
        setNewDept({ open: false, name: '', type: 'nursing', wardIds: [] });
    }

    async function saveDeptWards() {
        if (!deptEdit) return;
        setDeptSaving(true);
        const r = await updateDepartment(deptEdit.id, { wardIds: deptEdit.wardIds });
        setDeptSaving(false);
        if (!r.ok) return toast.error(r.message);
        setDepartments((d) => d.map((x) => (x.id === r.data.id ? r.data : x)));
        setDeptEdit(null);
        toast.success(`${r.data.name}: ${r.data.wardIds.length} ward${r.data.wardIds.length === 1 ? '' : 's'} — nurses see the change on their next request`);
    }
    const wardName = (id: string) => wards.find((w) => String(w.id) === id)?.name ?? id;
    const toggleWard = (list: string[], id: string) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);

    const copyPassword = async () => {
        if (!revealPassword) return;
        try {
            await navigator.clipboard.writeText(revealPassword.password);
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
        } catch {
            toast.error('Clipboard unavailable — copy it manually');
        }
    };

    const showPrescriber = PRESCRIBER_ROLES.includes(form.role);
    const reference = useMemo(() => summarisePermissions(permissionsOf(referenceRole)), [referenceRole, effective]); // eslint-disable-line react-hooks/exhaustive-deps

    return (
        <section ref={ref} id="settings-users" className={settingsSecondaryCardClass} aria-labelledby="users-roles-heading">
            <SettingsCardHeader
                title="Users & Roles"
                description="Staff accounts, department roles and what each role can see and do. Access is enforced by the server for every request."
                actions={
                    <button type="button" className={settingsPrimaryButtonClass} onClick={panel === 'add' ? closePanel : openAdd}>
                        {panel === 'add' ? <X className="h-3.5 w-3.5" aria-hidden /> : <Plus className="h-3.5 w-3.5" aria-hidden />}
                        {panel === 'add' ? 'Close' : 'Add user'}
                    </button>
                }
            />
            <h2 id="users-roles-heading" className="sr-only">Users and roles</h2>

            <div className="space-y-5 px-4 py-4 sm:px-5 sm:py-5">
                {/* Summary */}
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    {[
                        ['Accounts', stats.total],
                        ['Active', stats.active],
                        ['Departments staffed', stats.departments],
                        ['MFA enabled', stats.mfa],
                    ].map(([label, value]) => (
                        <div key={String(label)} className="rounded-lg border border-emr-border/80 bg-emr-hover/30 px-3 py-2.5 dark:border-white/10 dark:bg-white/[0.03]">
                            <p className={settingsMetricValueClass}>{value}</p>
                            <p className={settingsMetricLabelClass}>{label}</p>
                        </div>
                    ))}
                </div>

                {/* Temporary-password reveal (shown once) */}
                {revealPassword ? (
                    <div className="flex flex-wrap items-start gap-3 rounded-lg border border-amber-300/70 bg-amber-50 px-3 py-2.5 text-[12.5px] text-amber-950 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-100" role="status">
                        <KeyRound className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                        <div className="min-w-0 flex-1">
                            <p className="font-semibold">Temporary password for {revealPassword.email}</p>
                            <p className="mt-0.5">
                                Share it through a secure channel. It is shown once and is not stored anywhere you can read it back from.
                            </p>
                            <code className="mt-1.5 inline-block rounded bg-white/70 px-2 py-1 font-mono text-[12px] tracking-wide dark:bg-black/30">{revealPassword.password}</code>
                        </div>
                        <div className="flex gap-1">
                            <button type="button" className={settingsGhostButtonClass} onClick={() => void copyPassword()}>
                                {copied ? <Check className="h-3.5 w-3.5" aria-hidden /> : <Copy className="h-3.5 w-3.5" aria-hidden />}
                                {copied ? 'Copied' : 'Copy'}
                            </button>
                            <button type="button" className={settingsGhostButtonClass} onClick={() => setRevealPassword(null)} aria-label="Dismiss">
                                <X className="h-3.5 w-3.5" aria-hidden />
                            </button>
                        </div>
                    </div>
                ) : null}

                {/* Add / edit panel */}
                {panel !== 'none' ? (
                    <form onSubmit={submit} className="rounded-lg border border-emr-border/80 bg-emr-hover/30 p-3 dark:border-white/10 dark:bg-white/[0.03]">
                        <p className={settingsSectionLabelClass}>{panel === 'add' ? 'New staff account' : `Edit ${editing?.name}`}</p>
                        <div className="mt-2 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                            <label><span className={settingsFieldLabelClass}>First name *</span><input className={INPUT} value={form.firstName} onChange={(e) => set('firstName')(e.target.value)} autoComplete="off" /></label>
                            <label><span className={settingsFieldLabelClass}>Last name</span><input className={INPUT} value={form.lastName} onChange={(e) => set('lastName')(e.target.value)} autoComplete="off" /></label>
                            <label className="sm:col-span-2"><span className={settingsFieldLabelClass}>Work email *</span><input className={INPUT} type="email" value={form.email} disabled={panel === 'edit'} onChange={(e) => set('email')(e.target.value)} autoComplete="off" /></label>
                            <label>
                                <span className={settingsFieldLabelClass}>Role *</span>
                                <select className={INPUT} value={form.role} onChange={(e) => set('role')(e.target.value as Role)}>
                                    {ROLE_GROUPS.map((g) => (
                                        <optgroup key={g.department} label={DEPARTMENT_LABELS[g.department]}>
                                            {g.roles.map((r) => (
                                                <option key={r} value={r}>{ROLE_LABELS[r]}</option>
                                            ))}
                                        </optgroup>
                                    ))}
                                </select>
                            </label>
                            <label>
                                <span className={settingsFieldLabelClass}>Department / unit</span>
                                <select className={INPUT} value={form.departmentId} onChange={(e) => (e.target.value === '__new' ? setNewDept((d) => ({ ...d, open: true })) : set('departmentId')(e.target.value))}>
                                    <option value="">— Not assigned —</option>
                                    {departments.map((d) => (
                                        <option key={d.id} value={d.id}>{d.name}</option>
                                    ))}
                                    <option value="__new">+ New department…</option>
                                </select>
                            </label>
                            {showPrescriber ? (
                                <>
                                    <label><span className={settingsFieldLabelClass}>NPI</span><input className={INPUT} inputMode="numeric" value={form.npi} onChange={(e) => set('npi')(e.target.value.replace(/\D/g, '').slice(0, 10))} /></label>
                                    <label><span className={settingsFieldLabelClass}>DEA number</span><input className={INPUT} value={form.deaNumber} onChange={(e) => set('deaNumber')(e.target.value.toUpperCase().slice(0, 9))} /></label>
                                </>
                            ) : null}
                            <label className={showPrescriber ? 'sm:col-span-2' : 'sm:col-span-2 lg:col-span-2'}>
                                <span className={settingsFieldLabelClass}>{panel === 'add' ? 'Temporary password' : 'Reset password (leave blank to keep)'}</span>
                                <div className="flex gap-1.5">
                                    <input className={`${INPUT} font-mono`} value={form.password} onChange={(e) => set('password')(e.target.value)} autoComplete="new-password" />
                                    <button type="button" className={settingsGhostButtonClass} onClick={() => set('password')(generateTemporaryPassword())} title="Generate">
                                        <KeyRound className="h-3.5 w-3.5" aria-hidden />
                                    </button>
                                </div>
                            </label>
                        </div>

                        {newDept.open ? (
                            <div className="mt-3 grid gap-2 rounded-md border border-dashed border-primary/30 bg-white/60 p-2.5 dark:bg-black/20 sm:grid-cols-[1fr_200px_auto_auto]">
                                <input className={INPUT} placeholder="Department name, e.g. ICU, Core Lab, 4B" value={newDept.name} onChange={(e) => setNewDept((d) => ({ ...d, name: e.target.value }))} />
                                <select className={INPUT} value={newDept.type} onChange={(e) => setNewDept((d) => ({ ...d, type: e.target.value }))}>
                                    {DEPARTMENT_TYPES.map((t) => (
                                        <option key={t} value={t}>{DEPARTMENT_LABELS[t]}</option>
                                    ))}
                                </select>
                                <button type="button" className={settingsGhostButtonClass} onClick={(e) => void addDepartment(e)}>Create</button>
                                <button type="button" className={settingsGhostButtonClass} onClick={() => setNewDept({ open: false, name: '', type: 'nursing', wardIds: [] })}>Cancel</button>
                                {newDept.type === 'nursing' && wards.length ? (
                                    <fieldset className="sm:col-span-4">
                                        <legend className={settingsFieldLabelClass}>Wards this nursing department covers (scopes its nurses' worklists)</legend>
                                        <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1">
                                            {wards.map((w) => (
                                                <label key={w.id} className="flex items-center gap-1 text-[12px] text-emr-text dark:text-gray-200">
                                                    <input type="checkbox" className="accent-primary" checked={newDept.wardIds.includes(String(w.id))} onChange={() => setNewDept((d) => ({ ...d, wardIds: toggleWard(d.wardIds, String(w.id)) }))} />
                                                    {w.name}
                                                </label>
                                            ))}
                                        </div>
                                    </fieldset>
                                ) : null}
                            </div>
                        ) : null}

                        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                            <p className="text-[11.5px] text-emr-muted dark:text-gray-400">
                                <ShieldCheck className="mr-1 inline h-3.5 w-3.5 align-text-bottom" aria-hidden />
                                {ROLE_LABELS[form.role]} · {DEPARTMENT_LABELS[ROLE_DEPARTMENTS[form.role]]} · {permissionsOf(form.role).length} permissions
                                {form.role === 'admin' ? ' · cannot sign, administer, dispense or acknowledge clinically' : ''}
                            </p>
                            <div className="flex gap-1.5">
                                <button type="button" className={settingsGhostButtonClass} onClick={closePanel}>Cancel</button>
                                <button type="submit" disabled={saving} className={settingsPrimaryButtonClass}>{saving ? 'Saving…' : panel === 'add' ? 'Create account' : 'Save changes'}</button>
                            </div>
                        </div>
                    </form>
                ) : null}

                {/* Toolbar */}
                <div className="flex flex-wrap items-center gap-2">
                    <div className="relative min-w-[200px] flex-1">
                        <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-emr-muted/80" aria-hidden />
                        <input type="search" className={`${INPUT} pl-8`} placeholder="Search name, email, role or department…" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search users" />
                    </div>
                    <select className={`${INPUT} w-auto`} value={roleFilter} onChange={(e) => setRoleFilter(e.target.value as 'all' | Role)} aria-label="Filter by role">
                        <option value="all">All roles</option>
                        {ROLES.map((r) => (
                            <option key={r} value={r}>{ROLE_LABELS[r]}</option>
                        ))}
                    </select>
                    <label className="flex items-center gap-1.5 text-[12.5px] text-emr-text dark:text-gray-200">
                        <input type="checkbox" className="accent-primary" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} /> Show inactive
                    </label>
                </div>

                {/* Table */}
                {loading ? (
                    <div className="space-y-2">
                        {[0, 1, 2].map((i) => <div key={i} className="h-9 animate-pulse rounded bg-emr-border/40 dark:bg-white/10" />)}
                    </div>
                ) : filtered.length === 0 ? (
                    <p className="text-[13px] text-emr-muted dark:text-gray-400">No users match.</p>
                ) : (
                    <div className="overflow-x-auto rounded-lg border border-emr-border/70 dark:border-white/10">
                        <table className="min-w-full text-left text-[13px]">
                            <thead className="bg-emr-hover/40 text-[11px] uppercase tracking-wide text-emr-muted dark:bg-white/[0.03] dark:text-gray-500">
                                <tr>
                                    <th className="px-3 py-2">User</th>
                                    <th className="px-3 py-2">Role</th>
                                    <th className="px-3 py-2">Department</th>
                                    <th className="px-3 py-2">Status</th>
                                    <th className="px-3 py-2">MFA</th>
                                    <th className="px-3 py-2 text-right">Actions</th>
                                </tr>
                            </thead>
                            <tbody>
                                {filtered.map((u) => (
                                    <tr key={u.id} className={`border-t border-emr-border/60 dark:border-white/10 ${u.isActive ? '' : 'opacity-60'}`}>
                                        <td className="px-3 py-2">
                                            <div className="flex items-center gap-2.5">
                                                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary/10 text-[11px] font-bold text-primary">{initials(u)}</span>
                                                <div className="min-w-0">
                                                    <p className="truncate font-medium text-emr-text dark:text-gray-100">
                                                        {u.name}
                                                        {u.id === me?.id ? <span className="ml-1.5 text-[10px] font-semibold text-emr-muted">(you)</span> : null}
                                                    </p>
                                                    <p className="truncate text-[11.5px] text-emr-muted dark:text-gray-400">{u.email}</p>
                                                </div>
                                            </div>
                                        </td>
                                        <td className="px-3 py-2"><RoleBadge role={u.role} /></td>
                                        <td className="px-3 py-2 text-emr-text dark:text-gray-200">
                                            {departmentName(u.departmentId) ?? <span className="text-emr-muted">{DEPARTMENT_LABELS[u.department ?? ''] ?? '—'}</span>}
                                        </td>
                                        <td className="px-3 py-2">
                                            <span className={`inline-flex items-center gap-1 text-[11.5px] font-semibold ${u.isActive ? 'text-emerald-700 dark:text-emerald-300' : 'text-emr-muted'}`}>
                                                <span className={`h-1.5 w-1.5 rounded-full ${u.isActive ? 'bg-emerald-500' : 'bg-gray-400'}`} aria-hidden />
                                                {u.isActive ? 'Active' : 'Inactive'}
                                            </span>
                                        </td>
                                        <td className="px-3 py-2 text-[11.5px]">{u.mfaEnabled ? <span className="font-semibold text-emerald-700 dark:text-emerald-300">On</span> : <span className="text-emr-muted">Off</span>}</td>
                                        <td className="px-3 py-2 text-right">
                                            <div className="inline-flex gap-1">
                                                <button type="button" title="Edit" className={settingsGhostButtonClass} onClick={() => openEdit(u)}><Pencil className="h-3.5 w-3.5" aria-hidden /></button>
                                                <button type="button" title={u.isActive ? 'Deactivate' : 'Reactivate'} className={settingsGhostButtonClass} onClick={() => void toggleActive(u)} disabled={u.id === me?.id}>
                                                    {u.isActive ? <UserRoundX className="h-3.5 w-3.5" aria-hidden /> : <UserRoundCheck className="h-3.5 w-3.5" aria-hidden />}
                                                </button>
                                                <button type="button" title="Delete" className={settingsGhostButtonClass} onClick={() => void remove(u)} disabled={u.id === me?.id}><Trash2 className="h-3.5 w-3.5" aria-hidden /></button>
                                            </div>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                )}

                {/* Departments (Phase D2: nursing departments carry the wards that scope their nurses) */}
                {departments.length ? (
                    <div className="rounded-lg border border-emr-border/80 dark:border-white/10">
                        <div className="border-b border-emr-border/70 px-3 py-2.5 dark:border-white/10">
                            <p className={settingsSectionLabelClass}>Departments</p>
                            <p className="text-[12px] text-emr-muted dark:text-gray-400">A nursing department's wards scope its nurses' worklist and results inbox (assigned beds first, then these wards). Charge nurses may look across wards.</p>
                        </div>
                        <ul className="divide-y divide-emr-border/60 dark:divide-white/[0.06]">
                            {departments.map((d) => (
                                <li key={d.id} className="flex flex-wrap items-start justify-between gap-2 px-3 py-2 text-[12.5px]">
                                    <div className="min-w-0">
                                        <span className="font-medium text-emr-text dark:text-gray-100">{d.name}</span>
                                        <span className="ml-2 text-emr-muted">{DEPARTMENT_LABELS[d.type] ?? d.type}</span>
                                        {d.type === 'nursing' ? (
                                            <p className="text-[11.5px] text-emr-muted dark:text-gray-400">
                                                Wards: {d.wardIds.length ? d.wardIds.map(wardName).join(', ') : 'none — nurses see every ward until wards are set'}
                                            </p>
                                        ) : null}
                                        {deptEdit?.id === d.id ? (
                                            <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1">
                                                {wards.map((w) => (
                                                    <label key={w.id} className="flex items-center gap-1 text-[12px] text-emr-text dark:text-gray-200">
                                                        <input type="checkbox" className="accent-primary" checked={deptEdit.wardIds.includes(String(w.id))} onChange={() => setDeptEdit((e) => (e ? { ...e, wardIds: toggleWard(e.wardIds, String(w.id)) } : e))} />
                                                        {w.name}
                                                    </label>
                                                ))}
                                                <button type="button" className={settingsPrimaryButtonClass} disabled={deptSaving} onClick={() => void saveDeptWards()}>{deptSaving ? 'Saving…' : 'Save wards'}</button>
                                                <button type="button" className={settingsGhostButtonClass} onClick={() => setDeptEdit(null)}>Cancel</button>
                                            </div>
                                        ) : null}
                                    </div>
                                    {d.type === 'nursing' && deptEdit?.id !== d.id && wards.length ? (
                                        <button type="button" className={settingsGhostButtonClass} onClick={() => setDeptEdit({ id: d.id, wardIds: [...d.wardIds] })}>
                                            <Pencil className="h-3.5 w-3.5" aria-hidden /> Wards
                                        </button>
                                    ) : null}
                                </li>
                            ))}
                        </ul>
                    </div>
                ) : null}

                {/* Role reference */}
                <div className="rounded-lg border border-emr-border/80 dark:border-white/10">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-emr-border/70 px-3 py-2.5 dark:border-white/10">
                        <div>
                            <p className={settingsSectionLabelClass}>Role reference</p>
                            <p className="text-[12px] text-emr-muted dark:text-gray-400">
                                What each department role can see and do at this hospital.
                                {canReadOverrides ? (
                                    <>
                                        {' '}Adjust it under <Link to="/app/settings?tab=roles" className="font-semibold text-primary hover:underline">Roles &amp; Permissions</Link>.
                                    </>
                                ) : null}
                            </p>
                        </div>
                        <select className={`${INPUT} w-auto`} value={referenceRole} onChange={(e) => setReferenceRole(e.target.value as Role)} aria-label="Role to describe">
                            {ROLES.map((r) => (
                                <option key={r} value={r}>{ROLE_LABELS[r]}</option>
                            ))}
                        </select>
                    </div>
                    <div className="grid gap-2 px-3 py-3 sm:grid-cols-2 lg:grid-cols-3">
                        {reference.map((g) => (
                            <div key={g.group} className="rounded-md bg-emr-hover/30 px-2.5 py-2 dark:bg-white/[0.03]">
                                <p className="text-[11.5px] font-semibold text-emr-text dark:text-gray-100">{g.group}</p>
                                <p className="mt-0.5 text-[11.5px] text-emr-muted dark:text-gray-400">{g.actions.join(' · ')}</p>
                            </div>
                        ))}
                    </div>
                </div>
            </div>
        </section>
    );
});
