'use client';

import { UserRole } from '@smart-fleet/shared';
import { Lock } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bdi,
  Button,
  DirectionalIcon,
  ErrorState,
  SkeletonBlock,
} from '@/components/primitives';
import {
  isAdminAbortError,
  listAdminPermissions,
  listAdminRoles,
  resolveAdminErrorMessage,
  updateAdminRolePermissions,
  type PermissionDto,
  type RoleSummaryDto,
} from '@/lib/admin-api';
import { cn } from '@/lib/cn';
import { AdminShellBoundary } from './AdminShell';
import { AdminFeedbackBanner } from './AdminUI';

function AdminRolesContent() {
  const [roles, setRoles] = useState<RoleSummaryDto[]>([]);
  const [permissions, setPermissions] = useState<PermissionDto[]>([]);
  const [selectedRoleId, setSelectedRoleId] = useState<string>('');
  const selectedRoleIdRef = useRef<string>('');
  const [draftPermissions, setDraftPermissions] = useState<Set<string>>(new Set());

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(
    null,
  );
  const [reloadNonce, setReloadNonce] = useState(0);

  const reload = useCallback(() => setReloadNonce((n) => n + 1), []);

  useEffect(() => {
    selectedRoleIdRef.current = selectedRoleId;
  }, [selectedRoleId]);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();

    async function load() {
      setLoading(true);
      setError(null);
      try {
        const [rolesRes, permsRes] = await Promise.all([
          listAdminRoles(controller.signal),
          listAdminPermissions(controller.signal),
        ]);
        if (!active) return;
        setRoles(rolesRes);
        setPermissions(permsRes);
        const initialRole =
          rolesRes.find((r) => r.id === selectedRoleIdRef.current) ?? rolesRes[0] ?? null;
        if (initialRole) {
          selectedRoleIdRef.current = initialRole.id;
          setSelectedRoleId(initialRole.id);
          setDraftPermissions(new Set(initialRole.permissions));
        } else {
          selectedRoleIdRef.current = '';
          setSelectedRoleId('');
          setDraftPermissions(new Set());
        }
      } catch (err) {
        if (!active || isAdminAbortError(err)) return;
        setError(resolveAdminErrorMessage(err, 'تعذر تحميل مصفوفة الأدوار والصلاحيات'));
      } finally {
        if (active) setLoading(false);
      }
    }

    void load();
    return () => {
      active = false;
      controller.abort();
    };
  }, [reloadNonce]);

  const selectedRole = useMemo(
    () => roles.find((r) => r.id === selectedRoleId) ?? null,
    [roles, selectedRoleId],
  );

  const groupedPermissions = useMemo(() => {
    const groups = new Map<string, PermissionDto[]>();
    for (const perm of permissions) {
      const list = groups.get(perm.resource) ?? [];
      list.push(perm);
      groups.set(perm.resource, list);
    }
    return Array.from(groups.entries());
  }, [permissions]);

  const handleSelectRole = (role: RoleSummaryDto) => {
    selectedRoleIdRef.current = role.id;
    setSelectedRoleId(role.id);
    setDraftPermissions(new Set(role.permissions));
    setFeedback(null);
  };

  const togglePermission = (code: string) => {
    if (selectedRole?.baseRole === UserRole.ADMIN && code === 'roles:manage') {
      return;
    }
    setDraftPermissions((prev) => {
      const next = new Set(prev);
      if (next.has(code)) {
        next.delete(code);
      } else {
        next.add(code);
      }
      return next;
    });
  };

  const handleSave = async () => {
    if (!selectedRole) return;
    setSaving(true);
    setFeedback(null);
    try {
      const updated = await updateAdminRolePermissions(
        selectedRole.id,
        Array.from(draftPermissions).sort(),
      );
      setRoles((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
      setDraftPermissions(new Set(updated.permissions));
      setFeedback({ type: 'success', message: `تم تحديث صلاحيات دور «${updated.nameAr}»` });
    } catch (err) {
      setFeedback({
        type: 'error',
        message: resolveAdminErrorMessage(err, 'تعذر حفظ صلاحيات الدور'),
      });
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return <SkeletonBlock variant="card" label="جارٍ تحميل الأدوار والصلاحيات" />;
  }

  if (error) {
    return <ErrorState title="تعذر تحميل الأدوار" description={error} onRetry={reload} />;
  }

  return (
    <div className="flex min-w-0 flex-col gap-5">
      <AdminFeedbackBanner feedback={feedback} onDismiss={() => setFeedback(null)} />

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-hairline bg-card p-4 shadow-control">
        <div className="flex flex-wrap gap-2">
          {roles.map((role) => {
            const active = role.id === selectedRole?.id;
            return (
              <button
                key={role.id}
                type="button"
                aria-pressed={active}
                onClick={() => handleSelectRole(role)}
                className={cn(
                  'inline-flex min-h-[44px] items-center gap-2 rounded-control border px-3.5 text-sm font-medium transition-colors duration-fast ease-standard',
                  active
                    ? 'border-accent-primary bg-accent-primary text-accent-primary-fg'
                    : 'border-hairline bg-raised text-primary hover:bg-card',
                )}
              >
                <span>{role.nameAr}</span>
                <Bdi ltr mono className="text-[13px] opacity-80">
                  ({role.permissions.length})
                </Bdi>
              </button>
            );
          })}
        </div>

        <Button
          variant="primary"
          size="md"
          disabled={!selectedRole || saving}
          onClick={() => void handleSave()}
        >
          {saving ? 'جارٍ الحفظ' : 'حفظ صلاحيات الدور'}
        </Button>
      </div>

      {selectedRole ? (
        <section
          aria-labelledby="role-perms-heading"
          className="flex flex-col gap-4 rounded-card border border-hairline bg-card p-5 shadow-card"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-hairline pb-3">
            <div>
              <h2 id="role-perms-heading" className="text-lg font-semibold text-primary">
                صلاحيات: {selectedRole.nameAr} (<Bdi ltr mono>{selectedRole.key}</Bdi>)
              </h2>
              {selectedRole.description ? (
                <p className="text-sm text-secondary">{selectedRole.description}</p>
              ) : null}
            </div>
            {selectedRole.baseRole === UserRole.ADMIN ? (
              <span className="inline-flex items-center gap-1.5 rounded-tag bg-raised px-2.5 py-1 text-[13px] font-medium text-secondary">
                <DirectionalIcon icon={Lock} size={14} />
                <span>صلاحية roles:manage محمية لمدير النظام</span>
              </span>
            ) : null}
          </div>

          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {groupedPermissions.map(([resource, perms]) => (
              <fieldset
                key={resource}
                className="flex flex-col gap-2 rounded-card border border-hairline bg-canvas p-4"
              >
                <legend className="px-1 text-sm font-semibold text-primary">
                  <Bdi ltr mono>
                    {resource}
                  </Bdi>
                </legend>
                {perms.map((perm) => {
                  const locked =
                    selectedRole.baseRole === UserRole.ADMIN && perm.code === 'roles:manage';
                  const checked = draftPermissions.has(perm.code);
                  return (
                    <label
                      key={perm.code}
                      className={cn(
                        'flex min-h-[44px] items-start gap-2 rounded-control px-2 py-1.5 text-sm',
                        locked ? 'cursor-not-allowed opacity-75' : 'cursor-pointer hover:bg-card',
                      )}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={locked}
                        aria-label={perm.code}
                        onChange={() => togglePermission(perm.code)}
                        className="mt-1"
                      />
                      <span className="flex min-w-0 flex-col">
                        <Bdi ltr mono className="font-medium text-primary">
                          {perm.code}
                        </Bdi>
                        {perm.description ? (
                          <span className="text-[13px] text-secondary">{perm.description}</span>
                        ) : null}
                      </span>
                    </label>
                  );
                })}
              </fieldset>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}

export function AdminRolesClient() {
  return (
    <AdminShellBoundary>
      <AdminRolesContent />
    </AdminShellBoundary>
  );
}
