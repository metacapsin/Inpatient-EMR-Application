import { forwardRef, useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from '@/lib/toast';
import { Check, Lock, Minus, Plus, RotateCcw, Save, ShieldAlert } from 'lucide-react';
import { SettingsCardHeader } from './SettingsCardHeader';
import { MODULE_LABELS, RoleBadge } from './UsersRolesCard';
import {
    settingsFieldLabelClass,
    settingsGhostButtonClass,
    settingsPrimaryButtonClass,
    settingsSecondaryCardClass,
    settingsSectionLabelClass,
} from '../../../styles/settingsPageClasses';
import { ROLES, type Role } from '../../../auth/permissions';
import { listRolePermissions, resetRolePermissions, saveRolePermissions, type RolePermissionView } from '../../../services/rolePermissions.service';

const INPUT = 'h-9 w-full rounded-lg border border-emr-border/90 bg-white px-2.5 text-[13px] text-emr-text outline-none focus:border-primary/40 focus:ring-2 focus:ring-primary/10 dark:border-white/10 dark:bg-[#1c1916] dark:text-gray-100';

type RowState = 'default' | 'granted' | 'revoked';

/** Human label for a key: `labs.result.verify` → "result verify". */
const actionLabel = (key: string) => key.split('.').slice(1).join(' ').replace(/_/g, ' ');

/**
 * Settings → Roles & Permissions (RBAC Phase D, D1). The registry is the default for every role; a
 * hospital may grant or revoke single keys per role here. Locked rows are keys the role can never be
 * given (today: an administrator and any clinical attestation, SEC-17). Changes take effect on the
 * next request every affected user makes — no re-login.
 */
export const RolesPermissionsCard = forwardRef<HTMLElement>(function RolesPermissionsCard(_, ref) {
    const [views, setViews] = useState<RolePermissionView[]>([]);
    const [permissions, setPermissions] = useState<string[]>([]);
    const [loading, setLoading] = useState(true);
    const [role, setRole] = useState<Role>('nurse');
    const [draft, setDraft] = useState<Set<string>>(new Set());
    const [reason, setReason] = useState('');
    const [saving, setSaving] = useState(false);

    const view = useMemo(() => views.find((v) => v.role === role) ?? null, [views, role]);

    const load = useCallback(async () => {
        setLoading(true);
        const r = await listRolePermissions();
        setLoading(false);
        if (!r.ok) return toast.error(r.message);
        setViews(r.data.roles);
        setPermissions(r.data.permissions);
    }, []);
    useEffect(() => {
        void load();
    }, [load]);

    // Reset the draft whenever the selected role's server view changes.
    useEffect(() => {
        if (!view) return;
        setDraft(new Set(view.effective));
        setReason(view.reason ?? '');
    }, [view]);

    const defaults = useMemo(() => new Set(view?.defaults ?? []), [view]);
    const locked = useMemo(() => new Set(view?.locked ?? []), [view]);
    const grants = useMemo(() => [...draft].filter((k) => !defaults.has(k)).sort(), [draft, defaults]);
    const revokes = useMemo(() => [...defaults].filter((k) => !draft.has(k)).sort(), [draft, defaults]);
    const savedGrants = view?.grants ?? [];
    const savedRevokes = view?.revokes ?? [];
    const keysDirty = grants.join() !== savedGrants.join() || revokes.join() !== savedRevokes.join();
    // The reason is stored with the override rows, so on its own (no overrides) there is nothing to save.
    const dirty = keysDirty || ((grants.length > 0 || revokes.length > 0) && (reason || '') !== (view?.reason ?? ''));
    const hasOverrides = savedGrants.length > 0 || savedRevokes.length > 0;

    const groups = useMemo(() => {
        const map = new Map<string, string[]>();
        for (const k of permissions) {
            const mod = k.split('.')[0];
            const label = MODULE_LABELS[mod] ?? mod;
            if (!map.has(label)) map.set(label, []);
            map.get(label)!.push(k);
        }
        return [...map.entries()];
    }, [permissions]);

    const rowState = (k: string): RowState => {
        const on = draft.has(k);
        const def = defaults.has(k);
        if (on && !def) return 'granted';
        if (!on && def) return 'revoked';
        return 'default';
    };

    const toggle = (k: string) => {
        if (locked.has(k)) return;
        setDraft((d) => {
            const n = new Set(d);
            if (n.has(k)) n.delete(k);
            else n.add(k);
            return n;
        });
    };

    async function save() {
        if (!view) return;
        setSaving(true);
        const r = await saveRolePermissions(role, { grants, revokes, reason: reason.trim() || undefined });
        setSaving(false);
        if (!r.ok) return toast.error(r.message);
        setViews((vs) => vs.map((v) => (v.role === role ? r.data : v)));
        toast.success(`${r.data.label}: ${grants.length} granted, ${revokes.length} revoked. Applies on each user's next request.`);
    }

    async function reset() {
        if (!view) return;
        if (!window.confirm(`Reset ${view.label} to the registry defaults? Every override for this role is removed.`)) return;
        setSaving(true);
        const r = await resetRolePermissions(role);
        setSaving(false);
        if (!r.ok) return toast.error(r.message);
        setViews((vs) => vs.map((v) => (v.role === role ? r.data : v)));
        toast.success(`${r.data.label} reset to defaults`);
    }

    const overrideCount = (v: RolePermissionView) => v.grants.length + v.revokes.length;

    return (
        <section ref={ref} id="settings-roles" className={settingsSecondaryCardClass} aria-labelledby="roles-permissions-heading">
            <SettingsCardHeader
                title="Roles & Permissions"
                description="What each department role may do at this hospital. The registry is the default; grant or revoke single keys per role. Changes apply on every affected user's next request — no re-login."
                actions={
                    <div className="flex gap-1.5">
                        <button type="button" className={settingsGhostButtonClass} onClick={() => void reset()} disabled={saving || !hasOverrides} title="Remove every override for this role">
                            <RotateCcw className="h-3.5 w-3.5" aria-hidden /> Reset to defaults
                        </button>
                        <button type="button" className={settingsPrimaryButtonClass} onClick={() => void save()} disabled={saving || !dirty}>
                            <Save className="h-3.5 w-3.5" aria-hidden /> {saving ? 'Saving…' : 'Save changes'}
                        </button>
                    </div>
                }
            />
            <h2 id="roles-permissions-heading" className="sr-only">
                Roles &amp; Permissions
            </h2>
            <div className="grid gap-4 px-4 py-4 sm:px-5 sm:py-5 lg:grid-cols-[220px_1fr]">
                {/* Role list */}
                <nav aria-label="Roles" className="flex flex-row flex-wrap gap-1 lg:flex-col">
                    {ROLES.map((r) => {
                        const v = views.find((x) => x.role === r);
                        const n = v ? overrideCount(v) : 0;
                        return (
                            <button
                                key={r}
                                type="button"
                                onClick={() => {
                                    if (r !== role && dirty && !window.confirm('Discard the unsaved changes for this role?')) return;
                                    setRole(r);
                                }}
                                aria-current={r === role ? 'true' : undefined}
                                className={`flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12.5px] ${r === role ? 'bg-emr-active text-emr-text dark:bg-primary/15 dark:text-white' : 'text-emr-muted hover:bg-emr-active/60 dark:text-gray-400'}`}
                            >
                                <RoleBadge role={r} />
                                {n ? <span className="rounded-full bg-amber-100 px-1.5 text-[10px] font-bold text-amber-800 dark:bg-amber-500/15 dark:text-amber-200">{n}</span> : null}
                            </button>
                        );
                    })}
                </nav>

                {/* Checklist */}
                <div className="min-w-0 space-y-3">
                    {loading || !view ? (
                        <div className="space-y-2">
                            {[0, 1, 2].map((i) => <div key={i} className="h-9 animate-pulse rounded bg-emr-border/40 dark:bg-white/10" />)}
                        </div>
                    ) : (
                        <>
                            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emr-border/80 px-3 py-2 dark:border-white/10">
                                <div className="text-[12px] text-emr-muted dark:text-gray-400">
                                    <span className="font-semibold text-emr-text dark:text-gray-100">{view.label}</span> · {draft.size} of {permissions.length} keys ·{' '}
                                    {grants.length ? <span className="text-emerald-700 dark:text-emerald-300">+{grants.length} granted</span> : null}
                                    {grants.length && revokes.length ? ' · ' : null}
                                    {revokes.length ? <span className="text-red-700 dark:text-red-300">−{revokes.length} revoked</span> : null}
                                    {!grants.length && !revokes.length ? 'registry defaults' : null}
                                </div>
                                {role === 'admin' ? (
                                    <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                                        <ShieldAlert className="h-3.5 w-3.5" aria-hidden /> Clinical attestations are locked for administrators (SEC-17)
                                    </span>
                                ) : null}
                            </div>

                            <label className="block">
                                <span className={settingsFieldLabelClass}>Reason for this hospital's overrides (recorded in the audit trail)</span>
                                <input className={INPUT} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Verbal orders are not permitted on this site" maxLength={500} />
                                {!grants.length && !revokes.length ? <span className="mt-0.5 block text-[11px] text-emr-muted dark:text-gray-400">Saved together with the role's overrides — grant or revoke a key first.</span> : null}
                            </label>

                            <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
                                {groups.map(([group, keys]) => (
                                    <fieldset key={group} className="rounded-md bg-emr-hover/30 px-2.5 py-2 dark:bg-white/[0.03]">
                                        <legend className={`${settingsSectionLabelClass} px-1`}>{group}</legend>
                                        <ul className="mt-1 space-y-0.5">
                                            {keys.map((k) => {
                                                const st = rowState(k);
                                                const isLocked = locked.has(k);
                                                return (
                                                    <li key={k}>
                                                        <label
                                                            className={`flex items-center gap-2 rounded px-1 py-0.5 text-[12px] ${isLocked ? 'cursor-not-allowed opacity-60' : 'cursor-pointer hover:bg-white/60 dark:hover:bg-white/[0.04]'}`}
                                                            title={isLocked ? 'An administrator account can never hold a clinical attestation key (SEC-17)' : k}
                                                        >
                                                            <input type="checkbox" className="accent-primary" checked={draft.has(k)} disabled={isLocked} onChange={() => toggle(k)} aria-label={k} />
                                                            <span className="min-w-0 flex-1 truncate text-emr-text dark:text-gray-200">{actionLabel(k)}</span>
                                                            {isLocked ? (
                                                                <Lock className="h-3 w-3 text-emr-muted" aria-hidden />
                                                            ) : st === 'granted' ? (
                                                                <span className="inline-flex items-center gap-0.5 rounded-full bg-emerald-100 px-1.5 text-[10px] font-bold text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-200"><Plus className="h-2.5 w-2.5" aria-hidden /> Granted</span>
                                                            ) : st === 'revoked' ? (
                                                                <span className="inline-flex items-center gap-0.5 rounded-full bg-red-100 px-1.5 text-[10px] font-bold text-red-800 dark:bg-red-500/15 dark:text-red-200"><Minus className="h-2.5 w-2.5" aria-hidden /> Revoked</span>
                                                            ) : defaults.has(k) ? (
                                                                <Check className="h-3 w-3 text-emr-muted/70" aria-hidden />
                                                            ) : null}
                                                        </label>
                                                    </li>
                                                );
                                            })}
                                        </ul>
                                    </fieldset>
                                ))}
                            </div>

                            {dirty ? (
                                <div className="rounded-lg border border-dashed border-primary/30 bg-white/60 px-3 py-2 text-[12px] dark:bg-black/20">
                                    <p className="font-semibold text-emr-text dark:text-gray-100">Unsaved changes</p>
                                    {grants.length ? <p className="text-emerald-700 dark:text-emerald-300">Grant: {grants.join(', ')}</p> : null}
                                    {revokes.length ? <p className="text-red-700 dark:text-red-300">Revoke: {revokes.join(', ')}</p> : null}
                                    {!grants.length && !revokes.length ? <p className="text-emr-muted">Back to the registry defaults.</p> : null}
                                    <div className="mt-1.5 flex gap-1.5">
                                        <button type="button" className={settingsGhostButtonClass} onClick={() => { setDraft(new Set(view.effective)); setReason(view.reason ?? ''); }}>Discard</button>
                                        <button type="button" className={settingsPrimaryButtonClass} onClick={() => void save()} disabled={saving}>{saving ? 'Saving…' : 'Save changes'}</button>
                                    </div>
                                </div>
                            ) : null}
                        </>
                    )}
                </div>
            </div>
        </section>
    );
});
