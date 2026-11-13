import { useEffect, useId, useRef, useState, type MouseEvent } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Dialog, Pagination, useLanguage, type TranslationKey } from "@alphatrade/shared";
import { RequestError } from "@alphatrade/shared/api";
import {
  createLocation,
  getLocations,
  patchLocation,
  type InventoryLocation,
  type LocationCreate,
} from "@/api/inventory";
import { readAdminQuery, updateAdminQuery, type AdminQueryUpdate } from "../adminDashboardQuery";
import { canRetainInventoryRead, denied, InventoryError } from "./inventoryUi";

const control =
  "min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-ink focus-visible:outline-2 focus-visible:outline-brand disabled:opacity-60";
const button =
  "min-h-11 rounded-xl border border-slate-300 px-4 py-2 text-sm font-semibold text-ink focus-visible:outline-2 focus-visible:outline-brand disabled:opacity-50";
const kinds = {
  warehouse: "locationWarehouse",
  zone: "locationZone",
  floor: "locationFloor",
  bin: "locationBin",
} as const;
const childKind = { warehouse: "zone", zone: "floor", floor: "bin" } as const;
const fieldMessages = {
  code: "locationCodeInvalid",
  name: "locationNameInvalid",
  ta: "locationNameInvalid",
  si: "locationNameInvalid",
  hierarchy: "locationParentInvalid",
} as const;
type LocationField = keyof typeof fieldMessages;
type LocationErrors = Partial<Record<LocationField, TranslationKey>>;

type Props = { context: string; writable: boolean; onDirtyChange?: (dirty: boolean) => void };
export default function LocationsPanel({ context, writable, onDirtyChange }: Props) {
  const { t } = useLanguage();
  const route = useLocation();
  const navigate = useNavigate();
  const client = useQueryClient();
  const state = readAdminQuery(new URLSearchParams(route.search));
  const [search, setSearch] = useState(state.locationSearch);
  const [editor, setEditor] = useState<{
    node?: InventoryLocation;
    kind: LocationCreate["kind"];
  } | null>(null);
  const [forbidden, setForbidden] = useState(false);
  const editorTrigger = useRef<HTMLButtonElement | null>(null);
  const restoreEditorFocus = useRef(false);
  const closeEditor = () => {
    restoreEditorFocus.current = true;
    setEditor(null);
  };
  useEffect(() => {
    if (!editor && restoreEditorFocus.current) {
      restoreEditorFocus.current = false;
      if (editorTrigger.current?.isConnected) editorTrigger.current.focus();
    }
  }, [editor]);
  const prefix = ["admin", "inventory", context, "locations"] as const;
  const query = useQuery({
    queryKey: [...prefix, state.locationParent, state.locationSearch, state.locationPage],
    queryFn: ({ signal }) =>
      getLocations(
        { parent: state.locationParent, search: state.locationSearch, page: state.locationPage },
        signal,
      ),
    retry: false,
    gcTime: 0,
    enabled: !forbidden,
  });
  useEffect(() => setSearch(state.locationSearch), [state.locationSearch]);
  useEffect(() => {
    setEditor(null);
  }, [state.locationParent, state.locationSearch, state.locationPage]);
  useEffect(() => {
    const params = new URLSearchParams(route.search);
    const normalized = updateAdminQuery(params, {
      inventoryTab: undefined,
      locationParent: state.locationParent,
      locationPage: state.locationPage,
      locationSearch: state.locationSearch,
    });
    if (normalized !== params.toString())
      navigate(
        { pathname: route.pathname, search: normalized ? `?${normalized}` : "" },
        { replace: true },
      );
  }, [
    navigate,
    route.pathname,
    route.search,
    state.locationPage,
    state.locationParent,
    state.locationSearch,
  ]);
  const blocked = forbidden || denied(query.error);
  useEffect(() => {
    if (!blocked) return;
    setForbidden(true);
    setEditor(null);
    void client.cancelQueries({ queryKey: ["admin", "inventory", context] });
    client.removeQueries({ queryKey: ["admin", "inventory", context] });
  }, [blocked, client, context]);
  const data = canRetainInventoryRead(query.error) ? query.data : undefined;
  const parent = data?.parent;
  const nextKind = parent ? (parent.kind === "bin" ? null : childKind[parent.kind]) : "warehouse";
  const mayCreate =
    writable &&
    query.isSuccess &&
    !blocked &&
    nextKind &&
    (!parent || (parent.active && !parent.is_system_unallocated));
  const update = (values: Record<string, AdminQueryUpdate>) => {
    const search = updateAdminQuery(route.search, values);
    navigate({ pathname: route.pathname, search: search ? `?${search}` : "" });
  };
  const href = (parentId?: string) =>
    `?${updateAdminQuery(route.search, { locationParent: parentId, locationSearch: undefined, locationPage: 1 })}`;
  const follow = (event: MouseEvent<HTMLAnchorElement>, parentId?: string) => {
    if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    update({ locationParent: parentId, locationSearch: undefined, locationPage: 1 });
  };
  async function refreshNode(id: string): Promise<InventoryLocation | undefined> {
    const result = await query.refetch();
    if (denied(result.error)) setForbidden(true);
    if (result.error) return undefined;
    return (
      result.data?.rows.find((node) => node.id === id) ??
      (result.data?.parent?.id === id ? result.data.parent : undefined)
    );
  }
  if (blocked) return <p role="alert">{t("accessForbidden")}</p>;
  return (
    <section className="min-w-0 space-y-4" aria-label={t("inventoryLocations")}>
      <nav
        aria-label={t("locationHierarchy")}
        className="flex flex-wrap items-center gap-2 text-sm"
      >
        <a
          className={`${button} inline-flex items-center`}
          href={href()}
          onClick={(event) => follow(event)}
        >
          {t("locationRoots")}
        </a>
        {parent?.path.map((name, i) => (
          <a
            className={`${button} max-w-full break-words`}
            key={parent.path_ids[i]}
            href={href(parent.path_ids[i])}
            onClick={(event) => follow(event, parent.path_ids[i])}
            aria-current={i === parent.path.length - 1 ? "location" : undefined}
          >
            {name}
          </a>
        ))}
      </nav>
      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          update({ locationSearch: search.trim(), locationPage: 1 });
        }}
      >
        <label className="min-w-0 basis-full text-sm font-semibold sm:basis-64 sm:flex-1">
          {t("locationSearch")}
          <input
            className={`${control} mt-1`}
            value={search}
            maxLength={120}
            onChange={(event) => setSearch(event.target.value)}
          />
        </label>
        <button className={button} type="submit">
          {t("applyFilters")}
        </button>
        <button
          className={button}
          type="button"
          disabled={query.isFetching}
          onClick={() => void query.refetch()}
        >
          {t("refresh")}
        </button>
        {mayCreate && (
          <button
            className={button}
            type="button"
            onClick={(event) => {
              editorTrigger.current = event.currentTarget;
              setEditor({ kind: nextKind! });
            }}
          >
            {t("locationCreate")}
          </button>
        )}
      </form>
      {query.isPending && <p role="status">{t("loading")}</p>}
      <InventoryError error={query.error} stale={Boolean(data)} fallback="locationUnavailable" />
      {parent?.is_system_unallocated && (
        <p className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
          {t("locationVirtual")}
        </p>
      )}
      {parent && !parent.active && !parent.is_system_unallocated && (
        <p className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
          {t("locationParentInactive")}
        </p>
      )}
      {data && (
        <>
          {!query.isError && !data.rows.length && <p>{t("locationEmpty")}</p>}
          <ul className="grid min-w-0 gap-3 md:grid-cols-2">
            {data.rows.map((node) => (
              <li
                key={node.id}
                className="min-w-0 space-y-2 rounded-xl border border-slate-200 bg-white p-4"
              >
                <a
                  href={href(node.id)}
                  onClick={(event) => follow(event, node.id)}
                  className="inline-flex min-h-11 max-w-full items-center break-words font-bold text-ink underline underline-offset-4"
                >
                  {node.name}
                </a>
                <p className="break-words text-sm text-slate-600">
                  {node.code} · {t(kinds[node.kind])} · {t(node.active ? "active" : "archived")}
                </p>
                {node.is_system_unallocated && (
                  <p className="text-sm text-amber-950">{t("locationVirtual")}</p>
                )}
                {writable && !node.is_system_unallocated && (
                  <button
                    className={button}
                    type="button"
                    onClick={(event) => {
                      editorTrigger.current = event.currentTarget;
                      setEditor({ node, kind: node.kind });
                    }}
                  >
                    {t("edit")} <span className="sr-only">{node.name}</span>
                  </button>
                )}
              </li>
            ))}
          </ul>
          <Pagination
            page={state.locationPage}
            pageSize={25}
            totalCount={data.total_count}
            disabled={query.isFetching}
            onPageChange={(page) => update({ locationPage: page })}
          />
        </>
      )}
      {editor && (
        <LocationEditor
          key={editor.node?.id ?? "new"}
          kind={editor.kind}
          node={editor.node}
          parent={parent ?? undefined}
          onDirtyChange={onDirtyChange}
          refreshNode={refreshNode}
          onForbidden={() => setForbidden(true)}
          onClose={closeEditor}
          onSuccess={async () => {
            closeEditor();
            await client.invalidateQueries({ queryKey: prefix });
          }}
        />
      )}
    </section>
  );
}

type EditorProps = {
  kind: LocationCreate["kind"];
  node?: InventoryLocation;
  parent?: InventoryLocation;
  onDirtyChange?: (dirty: boolean) => void;
  onForbidden: () => void;
  onClose: () => void;
  onSuccess: () => Promise<void>;
  refreshNode: (id: string) => Promise<InventoryLocation | undefined>;
};
function LocationEditor({
  kind,
  node,
  parent,
  onDirtyChange,
  onForbidden,
  onClose,
  onSuccess,
  refreshNode,
}: EditorProps) {
  const { t } = useLanguage();
  const id = useId();
  const [name, setName] = useState(node?.name ?? "");
  const [code, setCode] = useState("");
  const [ta, setTa] = useState(node?.localized.ta ?? "");
  const [si, setSi] = useState(node?.localized.si ?? "");
  const [active, setActive] = useState(node?.active ?? true);
  const [version, setVersion] = useState(node?.version ?? 1);
  const [current, setCurrent] = useState<InventoryLocation | undefined>(node);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<TranslationKey | null>(null);
  const [fieldErrors, setFieldErrors] = useState<LocationErrors>({});
  const [refreshRequired, setRefreshRequired] = useState(false);
  const [discard, setDiscard] = useState(false);
  const sealed = useRef<LocationCreate | null>(null);
  const controller = useRef<AbortController | null>(null);
  const busy = useRef(false);
  const mounted = useRef(true);
  const nameInput = useRef<HTMLInputElement>(null);
  const focusAfterRefresh = useRef(false);
  const feedback = useRef<HTMLParagraphElement>(null);
  const focusField = useRef<LocationField | undefined>(undefined);
  useEffect(() => {
    if (pending) return;
    if (focusAfterRefresh.current) {
      focusAfterRefresh.current = false;
      nameInput.current?.focus();
    } else if (focusField.current) {
      document.getElementById(`${id}-${focusField.current}`)?.focus();
      focusField.current = undefined;
    } else if (error) feedback.current?.focus();
  }, [pending, error, fieldErrors, id]);
  const dirty = Boolean(
    pending ||
    sealed.current ||
    (node
      ? name !== node.name ||
        ta !== (node.localized.ta ?? "") ||
        si !== (node.localized.si ?? "") ||
        active !== node.active
      : name || code || ta || si),
  );
  useEffect(() => {
    onDirtyChange?.(dirty);
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    if (dirty) window.addEventListener("beforeunload", warn);
    return () => {
      onDirtyChange?.(false);
      window.removeEventListener("beforeunload", warn);
    };
  }, [dirty, onDirtyChange]);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      controller.current?.abort();
    };
  }, []);
  const validText = (value: string, required: boolean) =>
    (!required || Boolean(value.trim())) &&
    Array.from(value.trim()).length <= 120 &&
    !value.includes("\0");
  function showFieldErrors(errors: LocationErrors) {
    focusField.current = (Object.keys(fieldMessages) as LocationField[]).find(
      (field) => errors[field],
    );
    setFieldErrors(errors);
  }
  function editField(field: LocationField, update: (value: string) => void, value: string) {
    update(value);
    if (fieldErrors[field]) setFieldErrors({ ...fieldErrors, [field]: undefined });
  }
  function fieldAccessibility(field: LocationField) {
    return fieldErrors[field]
      ? { "aria-invalid": true, "aria-describedby": `${id}-${field}-error` }
      : {};
  }
  function fieldMessage(field: LocationField) {
    const message = fieldErrors[field];
    return message ? (
      <span id={`${id}-${field}-error`} role="alert" className="block text-sm text-red-700">
        {t(message)}
      </span>
    ) : null;
  }
  async function submit() {
    if (busy.current || refreshRequired) return;
    setError(null);
    const invalid: LocationErrors = {};
    if (!node && !/^[A-Z0-9_-]{1,40}$/.test(code.trim().toUpperCase()))
      invalid.code = fieldMessages.code;
    if (!validText(name, true)) invalid.name = fieldMessages.name;
    if (!validText(ta, false)) invalid.ta = fieldMessages.ta;
    if (!validText(si, false)) invalid.si = fieldMessages.si;
    if (Object.keys(invalid).length) {
      showFieldErrors(invalid);
      return;
    }
    busy.current = true;
    setPending(true);
    setFieldErrors({});
    const abort = new AbortController();
    controller.current = abort;
    const localized = {
      ...(ta.trim() ? { ta: ta.trim() } : {}),
      ...(si.trim() ? { si: si.trim() } : {}),
    };
    try {
      if (node)
        await patchLocation(
          node.id,
          { expected_version: version, name: name.trim(), localized, active },
          abort.signal,
        );
      else {
        sealed.current ??= {
          operation_id: crypto.randomUUID(),
          kind,
          parent_id: parent?.id ?? null,
          code: code.trim().toUpperCase(),
          name: name.trim(),
          localized,
        };
        await createLocation(sealed.current, abort.signal);
      }
      if (mounted.current && !abort.signal.aborted) await onSuccess();
    } catch (failure) {
      if (!mounted.current || abort.signal.aborted) return;
      if (denied(failure)) onForbidden();
      else {
        const request = failure instanceof RequestError ? failure : undefined;
        const fields: LocationErrors = {};
        for (const { field } of request?.fieldErrors ?? []) {
          if (Object.hasOwn(fieldMessages, field) && (field !== "code" || !node))
            fields[field as LocationField] = fieldMessages[field as LocationField];
        }
        const code = request?.code;
        if (code === "LOCATION_CODE_EXISTS" && !node) fields.code = "locationCodeExists";
        if (code === "LOCATION_PARENT_INVALID") fields.hierarchy = "locationParentInvalid";
        if (code === "LOCATION_PARENT_INACTIVE") fields.hierarchy = "locationParentInactive";
        if (Object.keys(fields).length) showFieldErrors(fields);
        else if (code === "LOCATION_IN_USE") setError("locationInUse");
        else if (code === "LOCATION_SYSTEM_PROTECTED") setError("locationVirtual");
        else if (code === "RESOURCE_NOT_FOUND") setError("inventoryReadNotFound");
        else if (code === "VERSION_CONFLICT") setError("locationConflict");
        else if (code === "OPERATION_CONFLICT") setError("locationOperationConflict");
        else if (request?.status === 409 || request?.status === 422) setError("locationInvalid");
        else setError("locationUncertain");
        if (node) setRefreshRequired(true);
        else if (request && [409, 422].includes(request.status)) sealed.current = null;
      }
    } finally {
      busy.current = false;
      if (mounted.current) setPending(false);
    }
  }
  async function refreshVersion() {
    if (!node || busy.current) return;
    busy.current = true;
    setPending(true);
    try {
      const fresh = await refreshNode(node.id);
      if (!mounted.current) return;
      if (fresh && !fresh.is_system_unallocated) {
        setCurrent(fresh);
        setVersion(fresh.version);
        setRefreshRequired(false);
        setError(null);
        setFieldErrors({});
        focusAfterRefresh.current = true;
      } else setError("locationUnavailable");
    } finally {
      busy.current = false;
      if (mounted.current) setPending(false);
    }
  }
  const close = () => {
    if (pending) return;
    if (dirty) setDiscard(true);
    else onClose();
  };
  return (
    <>
      <Dialog
        title={t(node ? "locationEdit" : "locationCreate")}
        closeLabel={t("close")}
        onClose={close}
      >
        <form
          className="min-w-0 space-y-4"
          aria-busy={pending}
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <p
            id={`${id}-hierarchy`}
            tabIndex={-1}
            aria-describedby={fieldErrors.hierarchy ? `${id}-hierarchy-error` : undefined}
            className="text-sm text-slate-600"
          >
            {t(kinds[kind])} · {node?.code ?? parent?.name ?? t("locationRoots")}
          </p>
          {fieldMessage("hierarchy")}
          <p className="text-sm text-slate-600">{t("locationFieldHelp")}</p>
          {!node && (
            <div>
              <label className="block text-sm font-semibold" htmlFor={`${id}-code`}>
                {t("locationCode")}
              </label>
              <input
                id={`${id}-code`}
                className={`${control} mt-1`}
                value={code}
                maxLength={40}
                disabled={pending || Boolean(sealed.current)}
                onChange={(event) => editField("code", setCode, event.target.value)}
                {...fieldAccessibility("code")}
                required
              />
              {fieldMessage("code")}
            </div>
          )}
          <div>
            <label className="block text-sm font-semibold" htmlFor={`${id}-name`}>
              {t("name")}
            </label>
            <input
              ref={nameInput}
              id={`${id}-name`}
              className={`${control} mt-1`}
              value={name}
              disabled={pending || Boolean(sealed.current)}
              onChange={(event) => editField("name", setName, event.target.value)}
              {...fieldAccessibility("name")}
              required
            />
            {fieldMessage("name")}
          </div>
          {(
            [
              ["ta", "locationTamil", ta, setTa],
              ["si", "locationSinhala", si, setSi],
            ] as const
          ).map(([field, label, value, update]) => (
            <div key={field}>
              <label className="block text-sm font-semibold" htmlFor={`${id}-${field}`}>
                {t(label)}
              </label>
              <input
                id={`${id}-${field}`}
                className={`${control} mt-1`}
                value={value}
                disabled={pending || Boolean(sealed.current)}
                onChange={(event) => editField(field, update, event.target.value)}
                {...fieldAccessibility(field)}
              />
              {fieldMessage(field)}
            </div>
          ))}
          {node && (
            <label className="flex min-h-11 items-center gap-3 text-sm font-semibold">
              <input
                type="checkbox"
                checked={active}
                disabled={pending}
                onChange={(event) => setActive(event.target.checked)}
              />
              {t("active")}
            </label>
          )}
          {node && current && (
            <p className="text-sm text-slate-600">
              {t("locationCurrent", {
                version: current.version,
                name: current.name,
                status: t(current.active ? "active" : "archived"),
              })}
            </p>
          )}
          {error && (
            <p
              ref={feedback}
              tabIndex={-1}
              role="alert"
              className="rounded-lg bg-red-50 p-3 text-sm text-red-800"
            >
              {t(error)}
            </p>
          )}
          {refreshRequired && (
            <button
              className={button}
              type="button"
              disabled={pending}
              onClick={() => void refreshVersion()}
            >
              {t("locationRefreshVersion")}
            </button>
          )}
          <div className="flex flex-wrap gap-3">
            <button className={button} type="submit" disabled={pending || refreshRequired}>
              {t(
                pending
                  ? "saving"
                  : sealed.current
                    ? "locationRetryExact"
                    : node
                      ? "saveChanges"
                      : "locationCreate",
              )}
            </button>
            <button className={button} type="button" disabled={pending} onClick={close}>
              {t("cancel")}
            </button>
          </div>
        </form>
      </Dialog>
      {discard && (
        <Dialog
          title={t("discardChanges")}
          closeLabel={t("close")}
          onClose={() => setDiscard(false)}
        >
          <p>{t("locationDiscard")}</p>
          <div className="mt-4 flex flex-wrap gap-3">
            <button className={button} type="button" onClick={() => setDiscard(false)}>
              {t("cancel")}
            </button>
            <button className={button} type="button" onClick={onClose}>
              {t("discardChanges")}
            </button>
          </div>
        </Dialog>
      )}
    </>
  );
}
