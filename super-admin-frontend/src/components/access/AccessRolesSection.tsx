import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import {
  AsyncButton,
  Pagination,
  SecurityStepUp,
  securityErrorKey,
  useEffectiveAccess,
} from "@alphatrade/shared";
import type { AccessRole, PermissionDefinition } from "@alphatrade/shared/api";
import {
  listAccessRoles,
  getAccessRole,
  getPermissionCatalog,
  createAccessRole,
  patchAccessRole,
  archiveAccessRole,
} from "@/api/access";
const field = "block w-full min-h-11 rounded-lg border border-slate-300 bg-white px-3";
export default function AccessRolesSection({
  onDirtyChange,
}: {
  onDirtyChange: (dirty: boolean) => void;
}) {
  const [params, setParams] = useSearchParams();
  const client = useQueryClient();
  const access = useEffectiveAccess();
  const page = Math.max(1, Number(params.get("rolePage")) || 1);
  const search = params.get("roleSearch") ?? "";
  const roleId = Number(params.get("roleId")) || null;
  const creating = params.get("roleMode") === "create";
  const cloning = params.get("roleMode") === "clone";
  const list = useQuery({
    queryKey: ["access-roles", access.principalKey, page, search, params.get("roleArchived")],
    queryFn: ({ signal }) =>
      listAccessRoles({ page, search, archived: params.get("roleArchived") === "true" }, signal),
    retry: false,
  });
  const catalog = useQuery({
    queryKey: ["permission-catalog", access.principalKey],
    queryFn: ({ signal }) => getPermissionCatalog(signal),
    retry: false,
  });
  const detail = useQuery({
    queryKey: ["access-role", access.principalKey, roleId],
    enabled: roleId !== null,
    queryFn: ({ signal }) => getAccessRole(roleId!, signal),
    retry: false,
    refetchOnWindowFocus: "always",
  });
  const [draft, setDraft] = useState<{
    name: string;
    description: string;
    persona: "admin" | "catalog_staff";
    permissions: string[];
    version: number | null;
  } | null>(null);
  const [reason, setReason] = useState("");
  const [permissionSearch, setPermissionSearch] = useState("");
  const [reviewed, setReviewed] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  const [stepUp, setStepUp] = useState(false);
  const [archive, setArchive] = useState(false);
  const scope = `${access.principalKey}:${roleId}:${creating}:${cloning}`;
  const currentScope = useRef(scope);
  currentScope.current = scope;
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => {
    busy.current = false;
    setPending(false);
    setDraft(null);
    setReason("");
    setReviewed(false);
    setError("");
    setNotice("");
    setStepUp(false);
    setArchive(false);
  }, [scope]);
  const dirty = draft !== null || Boolean(reason.trim()) || archive;
  useEffect(() => {
    onDirtyChange(dirty);
    return () => onDirtyChange(false);
  }, [dirty, onDirtyChange]);
  useEffect(() => {
    if (!dirty) return;
    const guard = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", guard);
    return () => window.removeEventListener("beforeunload", guard);
  }, [dirty]);
  const initial = detail.data;
  const form = draft ?? {
    name: cloning ? `${initial?.name ?? ""} copy` : (initial?.name ?? ""),
    description: initial?.description ?? "",
    persona: initial?.base_role ?? ("catalog_staff" as const),
    permissions: initial?.permissions ?? [],
    version: creating || cloning ? null : (initial?.version ?? null),
  };
  function change(value: Partial<typeof form>) {
    setDraft({ ...form, ...value });
    setReviewed(false);
    setNotice("");
  }
  function route(values: Record<string, string | undefined>) {
    if (dirty && !window.confirm("Discard unsaved access-role changes?")) return;
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(values)) {
      if (value === undefined) next.delete(key);
      else next.set(key, value);
    }
    onDirtyChange(false);
    setDraft(null);
    setReason("");
    setReviewed(false);
    setArchive(false);
    setError("");
    setParams(next);
  }
  const permissions = catalog.data?.items ?? [];
  const known = new Map(permissions.map((item) => [item.key, item]));
  const selected = new Set(form.permissions);
  const valid = form.permissions.every((key) => {
    const item = known.get(key);
    return (
      item &&
      item.personas.includes(form.persona) &&
      item.prerequisites.every((dependency) => selected.has(dependency))
    );
  });
  const immutable = !creating && !cloning && Boolean(initial?.is_system || initial?.archived_at);
  const stale = Boolean(
    draft && initial && !creating && !cloning && draft.version !== initial.version,
  );
  const changed =
    creating ||
    cloning ||
    archive ||
    Boolean(
      initial &&
      (form.name.trim() !== initial.name ||
        (form.description.trim() || null) !== initial.description ||
        JSON.stringify([...form.permissions].sort()) !==
          JSON.stringify([...initial.permissions].sort())),
    );
  async function save() {
    if (
      busy.current ||
      !changed ||
      immutable ||
      !valid ||
      !reviewed ||
      stale ||
      reason.trim().length < 10 ||
      !form.name.trim() ||
      !catalog.data
    )
      return;
    const operationScope = scope;
    busy.current = true;
    setPending(true);
    setError("");
    setNotice("");
    try {
      let saved: AccessRole;
      const body = {
        name: form.name.trim(),
        description: form.description.trim() || null,
        permissions: form.permissions,
        reason: reason.trim(),
      };
      if (archive && initial)
        saved = await archiveAccessRole(initial.id, {
          expected_version: form.version!,
          reason: reason.trim(),
        });
      else if (creating || cloning)
        saved = await createAccessRole({ ...body, base_role: form.persona });
      else saved = await patchAccessRole(initial!.id, { ...body, expected_version: form.version! });
      if (!alive.current || currentScope.current !== operationScope) return;
      setDraft(null);
      setReason("");
      setReviewed(false);
      setArchive(false);
      setNotice("Saved. Review the updated role below.");
      const next = new URLSearchParams(params);
      next.set("roleId", String(saved.id));
      next.delete("roleMode");
      onDirtyChange(false);
      setParams(next, { replace: true });
      await Promise.all([
        client.invalidateQueries({ queryKey: ["access-roles"] }),
        client.invalidateQueries({ queryKey: ["access-role"] }),
        client.invalidateQueries({ queryKey: ["effective-access"] }),
      ]);
    } catch (cause) {
      if (!alive.current || currentScope.current !== operationScope) return;
      setReviewed(false);
      const key = securityErrorKey(cause);
      setError(
        key === "accessNoChanges"
          ? "No access changes to save. Review the current values."
          : key === "accessConflict"
            ? "The role changed elsewhere. Your draft is preserved. Reload its version, then review again."
            : key === "accessStepUp"
              ? "Fresh email verification is required. Your draft is preserved."
              : key === "securityNotAuthorized"
                ? "This action is not authorized."
                : "The outcome is unconfirmed. Refresh and reconcile before submitting again.",
      );
      setStepUp(key === "accessStepUp");
    } finally {
      if (alive.current && currentScope.current === operationScope) {
        busy.current = false;
        setPending(false);
      }
    }
  }
  const editing = creating || roleId !== null;
  return (
    <section className="space-y-5 rounded-xl border border-border bg-white p-4 sm:p-6">
      <header className="flex flex-wrap justify-between gap-3">
        <div>
          <h2 className="text-xl font-extrabold">Access roles</h2>
          <p>
            Reusable business permissions. Portal personas and Super Admin elevation remain
            separate.
          </p>
        </div>
        <button
          className="min-h-11 border rounded-lg px-4 font-bold"
          onClick={() => route({ roleMode: "create", roleId: undefined })}
        >
          Create role
        </button>
      </header>
      <label className="block">
        Search roles
        <input
          className={field}
          value={search}
          onChange={(event) => route({ roleSearch: event.target.value, rolePage: undefined })}
        />
      </label>
      <label className="flex items-center gap-3 min-h-11">
        <input
          className="size-5"
          type="checkbox"
          checked={params.get("roleArchived") === "true"}
          onChange={(event) =>
            route({ roleArchived: event.target.checked ? "true" : undefined, rolePage: undefined })
          }
        />
        Show archived roles only
      </label>
      {list.isPending && <p role="status">Loading roles…</p>}
      {list.isError && (
        <p role="alert">
          Roles could not be loaded.{" "}
          <button className="min-h-11 underline" onClick={() => void list.refetch()}>
            Retry
          </button>
        </p>
      )}
      {list.data && (
        <>
          <ul className="space-y-2">
            {list.data.items.map((role) => (
              <li
                key={role.id}
                className="flex flex-wrap justify-between gap-3 border rounded-xl p-3"
              >
                <div>
                  <strong>{role.name}</strong>
                  <p>
                    {role.base_role} · Version {role.version} · Assigned users:{" "}
                    {role.assigned_user_count}
                  </p>
                  <p>
                    {role.is_system
                      ? "System default · immutable"
                      : role.archived_at
                        ? "Archived · immutable"
                        : "Custom role"}
                  </p>
                </div>
                <button
                  className="min-h-11 border rounded-lg px-4"
                  onClick={() => route({ roleId: String(role.id), roleMode: undefined })}
                >
                  View role
                </button>
              </li>
            ))}
          </ul>
          {!list.data.items.length && <p>No matching roles.</p>}
          <Pagination
            page={page}
            pageSize={list.data.limit}
            totalCount={list.data.total}
            onPageChange={(value) => route({ rolePage: String(value) })}
          />
        </>
      )}
      {notice && <p role="status">{notice}</p>}
      {editing && (
        <div className="space-y-4 border-t pt-5">
          {detail.isPending && !creating && <p role="status">Loading role…</p>}
          {detail.isError && !creating && (
            <p role="alert">
              Role unavailable.{" "}
              <button className="min-h-11 underline" onClick={() => void detail.refetch()}>
                Retry
              </button>
            </p>
          )}
          {(creating || initial) && (
            <>
              <h3 className="text-lg font-bold">
                {creating ? "New role" : cloning ? "Clone role" : initial?.name}
              </h3>
              {initial && !creating && !cloning && (
                <button
                  className="min-h-11 border rounded-lg px-4"
                  onClick={() => route({ roleMode: "clone" })}
                >
                  Clone as new role
                </button>
              )}
              {immutable && (
                <p role="status">This role is immutable. Clone it to create a custom role.</p>
              )}
              <fieldset
                disabled={pending || immutable || stepUp || detail.isError}
                className="space-y-4"
              >
                <label className="block">
                  Name
                  <input
                    className={field}
                    required
                    maxLength={80}
                    value={form.name}
                    onChange={(event) => change({ name: event.target.value })}
                  />
                </label>
                <label className="block">
                  Base persona
                  <select
                    className={field}
                    disabled={!creating && !cloning}
                    value={form.persona}
                    onChange={(event) =>
                      change({
                        persona: event.target.value as "admin" | "catalog_staff",
                        permissions: [],
                      })
                    }
                  >
                    <option value="catalog_staff">Catalog Staff</option>
                    <option value="admin">Admin</option>
                  </select>
                </label>
                <label className="block">
                  Description
                  <textarea
                    className={`${field} py-3`}
                    maxLength={300}
                    value={form.description}
                    onChange={(event) => change({ description: event.target.value })}
                  />
                </label>
                <label className="block">
                  Search permissions
                  <input
                    className={field}
                    value={permissionSearch}
                    onChange={(event) => setPermissionSearch(event.target.value)}
                  />
                </label>
                {catalog.isError && (
                  <p role="alert">Permission catalog unavailable. Saving is disabled.</p>
                )}
                <PermissionMatrix
                  items={permissions.filter((item) => item.personas.includes(form.persona))}
                  selected={selected}
                  search={permissionSearch}
                  onToggle={(key, checked) =>
                    change({
                      permissions: checked
                        ? [...form.permissions, key]
                        : form.permissions.filter((value) => value !== key),
                    })
                  }
                />
                {!valid && (
                  <p role="alert">
                    Unknown or incompatible permissions, or missing prerequisites. Review the
                    selection.
                  </p>
                )}
                <div className="rounded-xl border p-3">
                  <strong>
                    Change preview · Affected users:{" "}
                    {creating || cloning ? 0 : (initial?.assigned_user_count ?? 0)}
                  </strong>
                  <p>
                    Grant:{" "}
                    {form.permissions
                      .filter((key) => creating || cloning || !initial?.permissions.includes(key))
                      .join(", ") || "None"}
                  </p>
                  <p>
                    Revoke:{" "}
                    {creating || cloning
                      ? "None"
                      : initial?.permissions.filter((key) => !selected.has(key)).join(", ") ||
                        "None"}
                  </p>
                </div>
                <label className="block">
                  Reason (10–500 characters)
                  <textarea
                    className={`${field} py-3`}
                    minLength={10}
                    maxLength={500}
                    value={reason}
                    onChange={(event) => {
                      setReason(event.target.value);
                      setReviewed(false);
                    }}
                  />
                </label>
                {!creating && !cloning && !initial?.is_system && (
                  <label className="flex min-h-11 items-center gap-3">
                    <input
                      className="size-5"
                      type="checkbox"
                      checked={archive}
                      disabled={Boolean(initial?.assigned_user_count)}
                      onChange={(event) => {
                        setArchive(event.target.checked);
                        setReviewed(false);
                      }}
                    />
                    Archive role (requires zero assigned users)
                  </label>
                )}
                <label className="flex min-h-11 items-center gap-3">
                  <input
                    className="size-5"
                    type="checkbox"
                    checked={reviewed}
                    onChange={(event) => setReviewed(event.target.checked)}
                  />
                  I reviewed the permission changes and affected users.
                </label>
                <AsyncButton
                  pending={pending}
                  pendingLabel="Saving…"
                  disabled={
                    !changed ||
                    !valid ||
                    !reviewed ||
                    stale ||
                    !catalog.data ||
                    reason.trim().length < 10 ||
                    !form.name.trim()
                  }
                  onClick={() => void save()}
                >
                  {archive ? "Archive role" : "Save role"}
                </AsyncButton>
              </fieldset>
              {(stale || error) && (
                <div role="alert">
                  <p>{error || "A newer version is available. Your draft is preserved."}</p>
                  <button
                    className="min-h-11 underline"
                    onClick={async () => {
                      const result = await detail.refetch();
                      if (result.data) {
                        setDraft({ ...form, version: result.data.version });
                        setReviewed(false);
                        setError("");
                      }
                    }}
                  >
                    Reload current version and review draft
                  </button>
                </div>
              )}
              {stepUp && (
                <SecurityStepUp
                  onVerified={() => {
                    setStepUp(false);
                    setReviewed(false);
                    setError("");
                  }}
                />
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
}
export function PermissionMatrix({
  items,
  selected,
  search,
  onToggle,
}: {
  items: PermissionDefinition[];
  selected: Set<string>;
  search: string;
  onToggle: (key: string, checked: boolean) => void;
}) {
  const groups = Array.from(new Set(items.map((item) => item.key.split(".")[0])));
  return (
    <div className="space-y-4">
      {groups.map((group) => (
        <fieldset className="border rounded-xl p-3" key={group}>
          <legend className="px-2 font-bold">{group}</legend>
          {items
            .filter(
              (item) =>
                item.key.startsWith(`${group}.`) &&
                `${item.key} ${item.description}`.toLowerCase().includes(search.toLowerCase()),
            )
            .map((item) => (
              <label key={item.key} className="flex min-h-11 items-start gap-3 py-2">
                <input
                  className="mt-1 size-5 shrink-0"
                  type="checkbox"
                  checked={selected.has(item.key)}
                  onChange={(event) => onToggle(item.key, event.target.checked)}
                />
                <span>
                  <strong>{item.key}</strong> {item.new_capability && <span>· New capability</span>}
                  <span className="block">{item.description}</span>
                  {item.prerequisites.length > 0 && (
                    <small>Requires: {item.prerequisites.join(", ")}</small>
                  )}
                </span>
              </label>
            ))}
        </fieldset>
      ))}
    </div>
  );
}
