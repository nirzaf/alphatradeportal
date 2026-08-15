import { useCallback, useEffect, useRef, useState } from "react";
import { IconButton, useLanguage } from "@alphatrade/shared";
import type { MediaAssetItem } from "@alphatrade/shared";
import {
  deleteMediaAsset,
  enhanceMediaAsset,
  getMediaAsset,
  listMediaAssets,
  reviewMediaEnhancement,
  syncCatalogMedia,
  updateMediaAsset,
  uploadMediaFiles,
} from "@/api/media";
import CameraCaptureModal from "./CameraCaptureModal";
import {
  Camera,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  Eye,
  FileImage,
  Filter,
  Grid,
  Image as ImageIcon,
  List,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  Upload,
  X,
} from "lucide-react";

export default function MediaSection() {
  const { t, formatDate } = useLanguage();

  const [items, setItems] = useState<MediaAssetItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [syncMessage, setSyncMessage] = useState("");
  const [isSyncing, setIsSyncing] = useState(false);
  const [search, setSearch] = useState("");
  const [mimeType, setMimeType] = useState("");
  const [sort, setSort] = useState<"newest" | "oldest" | "name" | "size">("newest");
  const [viewMode, setViewMode] = useState<"grid" | "list">("grid");
  const [page, setPage] = useState(1);
  const [totalCount, setTotalCount] = useState(0);

  // Inspector & selection state
  const [selectedAsset, setSelectedAsset] = useState<MediaAssetItem | null>(null);
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [editTitle, setEditTitle] = useState("");
  const [editAlt, setEditAlt] = useState("");
  const [isSavingDetails, setIsSavingDetails] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);

  // Enhancement state for inspector
  const [isEnhancing, setIsEnhancing] = useState(false);
  const [enhanceError, setEnhanceError] = useState("");

  // Uploading and camera states
  const [isUploading, setIsUploading] = useState(false);
  const [isDragOver, setIsDragOver] = useState(false);
  const [showCamera, setShowCamera] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const fetchAssets = useCallback(async (pageNum = 1) => {
    setLoading(true);
    setError("");
    try {
      const response = await listMediaAssets({
        page: pageNum,
        limit: 28,
        search: search.trim() || undefined,
        mimeType: mimeType || undefined,
        sort,
      });
      setItems(response.items);
      setTotalCount(response.totalCount);
      setPage(response.page);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("generalError"));
    } finally {
      setLoading(false);
    }
  }, [search, mimeType, sort, t]);

  useEffect(() => {
    void fetchAssets(1);
  }, [fetchAssets]);

  async function handleSyncCatalog() {
    setIsSyncing(true);
    setError("");
    try {
      const res = await syncCatalogMedia();
      if (res.ok) {
        setSyncMessage(t("syncedMediaSuccess", { count: res.syncedCount }));
        setTimeout(() => setSyncMessage(""), 4000);
        await fetchAssets(1);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : t("generalError"));
    } finally {
      setIsSyncing(false);
    }
  }

  useEffect(() => {
    if (!selectedAsset || !["queued", "processing"].includes(selectedAsset.enhancementStatus)) {
      return;
    }

    let isMounted = true;
    const controller = new AbortController();
    const refreshStatus = async () => {
      try {
        const updated = await getMediaAsset(selectedAsset.id, controller.signal);
        if (!isMounted) return;
        setSelectedAsset(current => current?.id === updated.id ? updated : current);
        setItems(current => current.map(item => item.id === updated.id ? updated : item));
        if (["ready", "approved"].includes(updated.enhancementStatus)) {
          setEnhanceError("");
        }
      } catch (err) {
        if (!isMounted || controller.signal.aborted) return;
        if (err instanceof DOMException && err.name === "AbortError") return;
        if (err instanceof Error && (err.name === "AbortError" || err.message.toLowerCase().includes("abort"))) return;
        setEnhanceError(err instanceof Error ? err.message : t("unableLoadImageEnhancements"));
      }
    };

    const interval = window.setInterval(() => void refreshStatus(), 2500);
    return () => {
      isMounted = false;
      controller.abort();
      window.clearInterval(interval);
    };
  }, [selectedAsset?.id, selectedAsset?.enhancementStatus, t]);

  function handleSelectAsset(asset: MediaAssetItem) {
    setSelectedAsset(asset);
    setEditTitle(asset.title || "");
    setEditAlt(asset.altText || "");
    setEnhanceError("");
    setCopiedUrl(false);
  }

  function handleCloseInspector() {
    setSelectedAsset(null);
  }

  function toggleMultiSelect(id: number, e: React.MouseEvent) {
    e.stopPropagation();
    setSelectedIds(curr =>
      curr.includes(id) ? curr.filter(item => item !== id) : [...curr, id]
    );
  }

  async function handleFileUpload(files: FileList | File[]) {
    const fileArray = Array.from(files);
    if (!fileArray.length) return;
    setIsUploading(true);
    setError("");
    try {
      const response = await uploadMediaFiles(fileArray);
      if (response.ok && response.items.length) {
        await fetchAssets(1);
        if (response.items[0]) {
          handleSelectAsset(response.items[0]);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : t("objectStorageUploadFailed"));
    } finally {
      setIsUploading(false);
      setIsDragOver(false);
    }
  }

  async function handleSaveDetails() {
    if (!selectedAsset) return;
    setIsSavingDetails(true);
    try {
      const updated = await updateMediaAsset(selectedAsset.id, {
        title: editTitle,
        alt_text: editAlt,
      });
      setSelectedAsset(updated);
      setItems(curr => curr.map(item => item.id === updated.id ? updated : item));
    } catch (err) {
      setError(err instanceof Error ? err.message : t("generalError"));
    } finally {
      setIsSavingDetails(false);
    }
  }

  async function handleDeleteAsset(id: number) {
    if (!window.confirm(t("deleteMediaConfirm"))) return;
    try {
      await deleteMediaAsset(id);
      if (selectedAsset?.id === id) {
        setSelectedAsset(null);
      }
      setSelectedIds(curr => curr.filter(i => i !== id));
      await fetchAssets(page);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("generalError"));
    }
  }

  async function handleBulkDelete() {
    if (!selectedIds.length) return;
    if (!window.confirm(t("deleteMediaConfirm"))) return;
    try {
      await Promise.all(selectedIds.map(id => deleteMediaAsset(id)));
      setSelectedIds([]);
      if (selectedAsset && selectedIds.includes(selectedAsset.id)) {
        setSelectedAsset(null);
      }
      await fetchAssets(page);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("generalError"));
    }
  }

  async function handleTriggerEnhance(id: number) {
    setIsEnhancing(true);
    setEnhanceError("");
    try {
      const updated = await enhanceMediaAsset(id);
      setSelectedAsset(updated);
      setItems(curr => curr.map(item => item.id === updated.id ? updated : item));
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      if (err instanceof Error && (err.name === "AbortError" || err.message.toLowerCase().includes("abort"))) return;
      setEnhanceError(err instanceof Error ? err.message : t("unableQueueImageEnhancements"));
    } finally {
      setIsEnhancing(false);
    }
  }

  async function handleReviewEnhance(id: number, decision: "approve" | "revert") {
    try {
      const updated = await reviewMediaEnhancement(id, decision);
      setSelectedAsset(updated);
      setItems(curr => curr.map(item => item.id === updated.id ? updated : item));
    } catch (err) {
      setEnhanceError(err instanceof Error ? err.message : t("unableReviewImageEnhancements"));
    }
  }

  function handleCopyUrl(url: string) {
    void navigator.clipboard.writeText(url).then(() => {
      setCopiedUrl(true);
      setTimeout(() => setCopiedUrl(false), 2000);
    });
  }

  function formatBytes(bytes: number): string {
    if (bytes === 0) return "0 B";
    const k = 1024;
    const sizes = ["B", "KB", "MB", "GB"];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + " " + sizes[i];
  }

  const totalPages = Math.ceil(totalCount / 28) || 1;

  return (
    <div
      className={`mediaGalleryWorkspace ${isDragOver ? "isDragOverTarget" : ""}`}
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragOver(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) {
          setIsDragOver(false);
        }
      }}
      onDrop={(e) => {
        e.preventDefault();
        setIsDragOver(false);
        if (e.dataTransfer.files) void handleFileUpload(e.dataTransfer.files);
      }}
    >
      <input
        ref={fileInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/avif"
        multiple
        style={{ display: "none" }}
        onChange={(e) => {
          if (e.target.files) void handleFileUpload(e.target.files);
        }}
      />

      {/* Header bar */}
      <div className="mediaGalleryHeader">
        <div>
          <h2>{t("mediaGallery")}</h2>
          <p>{t("manualImageEnhancementDesc")}</p>
        </div>

        <div className="mediaHeaderActions">
          {selectedIds.length > 0 && (
            <button
              type="button"
              className="dangerButton mediaBulkDeleteBtn"
              onClick={handleBulkDelete}
            >
              <Trash2 size={14} aria-hidden="true" /> {t("bulkDelete")} ({selectedIds.length})
            </button>
          )}

          <button
            type="button"
            className="secondaryAction mediaSyncHeaderBtn mediaHeaderIconButton"
            onClick={handleSyncCatalog}
            disabled={isSyncing}
            title={t("syncFromCatalog")}
            aria-label={t("syncFromCatalog")}
          >
            <RefreshCw size={16} className={isSyncing ? "spinning" : ""} aria-hidden="true" />
            <span className="srOnly">{isSyncing ? t("syncing") : t("syncFromCatalog")}</span>
          </button>

          <button
            type="button"
            className="secondaryAction mediaCameraHeaderBtn mediaHeaderIconButton"
            onClick={() => setShowCamera(true)}
            title={t("takePhoto")}
            aria-label={t("takePhoto")}
          >
            <Camera size={16} aria-hidden="true" />
            <span className="srOnly">{t("takePhoto")}</span>
          </button>

          <button
            type="button"
            className="primaryButton mediaUploadHeaderBtn"
            onClick={() => fileInputRef.current?.click()}
            disabled={isUploading}
          >
            <Upload size={15} aria-hidden="true" /> {isUploading ? t("uploading") : t("uploadFiles")}
          </button>
        </div>
      </div>

      {syncMessage && <div className="fieldSuccess" role="status" style={{ padding: "10px 14px", borderRadius: 8, background: "#ecfdf5", color: "#065f46", border: "1px solid #a7f3d0", fontSize: 13, fontWeight: 600 }}>{syncMessage}</div>}
      {error && <div className="fieldError" role="alert">{error}</div>}

      {/* Drag overlay notice */}
      {isDragOver && (
        <div className="mediaDragOverlayNotice" aria-hidden="true">
          <Upload size={48} />
          <span>{t("dropFilesToUpload")}</span>
        </div>
      )}

      {/* Toolbar */}
      <div className="mediaToolbar">
        <div className="mediaSearchGroup">
          <Search size={15} className="mediaSearchIcon" aria-hidden="true" />
          <input
            type="search"
            placeholder={t("mediaSearchPlaceholder")}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>

        <div className="mediaFilterGroup">
          <select
            value={mimeType}
            onChange={(e) => setMimeType(e.target.value)}
            aria-label={t("allFormats")}
          >
            <option value="">{t("allFormats")}</option>
            <option value="image/jpeg">JPEG</option>
            <option value="image/png">PNG</option>
            <option value="image/webp">WEBP</option>
            <option value="image/avif">AVIF</option>
          </select>

          <select
            value={sort}
            onChange={(e) => setSort(e.target.value as any)}
            aria-label={t("sortField")}
          >
            <option value="newest">{t("newestFirst")}</option>
            <option value="oldest">{t("oldestFirst")}</option>
            <option value="name">{t("sortByName")}</option>
            <option value="size">{t("sortBySize")}</option>
          </select>

          <div className="mediaViewToggle">
            <button
              type="button"
              className={viewMode === "grid" ? "active" : ""}
              onClick={() => setViewMode("grid")}
              title={t("gridView")}
              aria-label={t("gridView")}
            >
              <Grid size={15} aria-hidden="true" />
            </button>
            <button
              type="button"
              className={viewMode === "list" ? "active" : ""}
              onClick={() => setViewMode("list")}
              title={t("listView")}
              aria-label={t("listView")}
            >
              <List size={15} aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>

      {/* Main content grid or list */}
      <div className="mediaGalleryLayout">
        <div className="mediaGalleryGridContainer">
          {loading ? (
            <div className="mediaLoadingState">{t("loading")}…</div>
          ) : items.length === 0 ? (
            <div className="mediaEmptyState">
              <ImageIcon size={48} className="mediaEmptyIcon" aria-hidden="true" />
              <h3>{t("noMediaFound")}</h3>
              <p>{t("uploadFirstMedia")}</p>
              <div className="mediaEmptyActions">
                <button
                  type="button"
                  className="primaryButton"
                  onClick={() => fileInputRef.current?.click()}
                >
                  <Upload size={15} aria-hidden="true" /> {t("uploadFiles")}
                </button>
                <button
                  type="button"
                  className="secondaryAction"
                  onClick={() => setShowCamera(true)}
                >
                  <Camera size={15} aria-hidden="true" /> {t("takePhoto")}
                </button>
                <button
                  type="button"
                  className="secondaryAction"
                  onClick={handleSyncCatalog}
                  disabled={isSyncing}
                >
                  <RefreshCw size={15} className={isSyncing ? "spinning" : ""} aria-hidden="true" /> {isSyncing ? t("syncing") : t("syncFromCatalog")}
                </button>
              </div>
            </div>
          ) : viewMode === "grid" ? (
            <div className="mediaAssetGrid">
              {items.map((asset) => {
                const isSelected = selectedAsset?.id === asset.id;
                const isMultiSelected = selectedIds.includes(asset.id);
                const displayUrl = asset.enhancementStatus === "approved" && asset.enhancedUrl
                  ? asset.enhancedUrl
                  : asset.publicUrl;

                return (
                  <article
                    key={asset.id}
                    className={`mediaAssetCard ${isSelected ? "isInspected" : ""} ${isMultiSelected ? "isMultiSelected" : ""}`}
                    onClick={() => handleSelectAsset(asset)}
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") handleSelectAsset(asset);
                    }}
                  >
                    <div className="mediaCardThumbnail">
                      <img src={displayUrl} alt={asset.altText || asset.title || asset.filename} loading="lazy" />

                      <button
                        type="button"
                        className={`mediaCardSelectCheckbox ${isMultiSelected ? "checked" : ""}`}
                        onClick={(e) => toggleMultiSelect(asset.id, e)}
                        aria-label={t("selectMediaAsset")}
                      >
                        {isMultiSelected && <Check size={12} aria-hidden="true" />}
                      </button>

                      {asset.enhancedUrl && (
                        <span className="mediaCardAiPill" title={t("enhancedBadge")}>
                          <Sparkles size={11} aria-hidden="true" />
                          <span className="srOnly">{t("enhancedBadge")}</span>
                        </span>
                      )}

                      {asset.usageCount > 0 && (
                        <span className="mediaCardUsageBadge" title={t("usedInProducts", { count: asset.usageCount })}>
                          {t("usedInProducts", { count: asset.usageCount })}
                        </span>
                      )}
                    </div>

                    <div className="mediaCardInfo">
                      <strong className="mediaCardName" title={asset.filename}>
                        {asset.title || asset.filename}
                      </strong>
                      <span className="mediaCardMeta">
                        {asset.width && asset.height ? `${asset.width}×${asset.height} • ` : ""}
                        {formatBytes(asset.sizeBytes)}
                      </span>
                    </div>
                  </article>
                );
              })}
            </div>
          ) : (
            <div className="mediaAssetListTableWrapper">
              <table className="mediaAssetListTable">
                <thead>
                  <tr>
                    <th style={{ width: 36 }}></th>
                    <th style={{ width: 64 }}>{t("preview")}</th>
                    <th>{t("name")}</th>
                    <th>{t("dimensions")}</th>
                    <th>{t("fileSize")}</th>
                    <th>{t("aiStatus")}</th>
                    <th>{t("catalogUsage")}</th>
                    <th>{t("uploaded")}</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((asset) => {
                    const isSelected = selectedAsset?.id === asset.id;
                    const isMultiSelected = selectedIds.includes(asset.id);
                    const displayUrl = asset.enhancementStatus === "approved" && asset.enhancedUrl
                      ? asset.enhancedUrl
                      : asset.publicUrl;

                    return (
                      <tr
                        key={asset.id}
                        className={`${isSelected ? "isInspected" : ""} ${isMultiSelected ? "isMultiSelected" : ""}`}
                        onClick={() => handleSelectAsset(asset)}
                      >
                        <td onClick={(e) => toggleMultiSelect(asset.id, e)}>
                          <input
                            type="checkbox"
                            checked={isMultiSelected}
                            onChange={() => {}}
                          />
                        </td>
                        <td>
                          <img
                            src={displayUrl}
                            alt=""
                            className="mediaListTableThumb"
                            loading="lazy"
                          />
                        </td>
                        <td>
                          <strong>{asset.title || asset.filename}</strong>
                          <small>{asset.filename}</small>
                        </td>
                        <td>{asset.width && asset.height ? `${asset.width} × ${asset.height}` : "—"}</td>
                        <td>{formatBytes(asset.sizeBytes)}</td>
                        <td>
                          {asset.enhancedUrl ? (
                            <span className="dataStatus active">
                              <Sparkles size={11} aria-hidden="true" />
                              <span className="srOnly">{t("enhancedBadge")}</span>
                            </span>
                          ) : (
                            <span className="dataStatus disabled">{t("enhancementNotStarted")}</span>
                          )}
                        </td>
                        <td>
                          {asset.usageCount > 0 ? (
                            <span className="mediaUsageCountTag">
                              {t("usedInProducts", { count: asset.usageCount })}
                            </span>
                          ) : (
                            "—"
                          )}
                        </td>
                        <td>{formatDate(asset.createdAt)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {/* Pagination */}
          {totalPages > 1 && (
            <div className="mediaPagination">
              <button
                type="button"
                className="secondaryAction"
                disabled={page <= 1}
                onClick={() => void fetchAssets(page - 1)}
              >
                <ChevronLeft size={16} />
              </button>
              <span>
                {t("pageOfItems", { page, totalPages, count: totalCount })}
              </span>
              <button
                type="button"
                className="secondaryAction"
                disabled={page >= totalPages}
                onClick={() => void fetchAssets(page + 1)}
              >
                <ChevronRight size={16} />
              </button>
            </div>
          )}
        </div>

        {/* Side Inspector Drawer */}
        {selectedAsset && (
          <aside className="mediaInspectorDrawer" aria-label={t("mediaDetails")}>
            <div className="mediaInspectorHeader">
              <h3>{t("mediaDetails")}</h3>
              <button
                type="button"
                className="mediaInspectorCloseBtn"
                onClick={handleCloseInspector}
                aria-label={t("close")}
              >
                <X size={16} aria-hidden="true" />
              </button>
            </div>

            <div className="mediaInspectorBody">
              {/* Before/after preview keeps the original visible during review. */}
              <div className={`mediaInspectorPreviewBox ${selectedAsset.enhancedUrl ? "hasComparison" : ""}`}>
                <div className="mediaEnhancementComparison">
                  <figure>
                    <img
                      src={selectedAsset.publicUrl}
                      alt={selectedAsset.altText || selectedAsset.filename}
                    />
                    <figcaption>{t("originalImage")}</figcaption>
                  </figure>
                  {selectedAsset.enhancedUrl && (
                    <figure>
                      <img
                        src={selectedAsset.enhancedUrl}
                        alt={selectedAsset.altText || selectedAsset.filename}
                      />
                      <figcaption>{t("enhancedCandidate")}</figcaption>
                    </figure>
                  )}
                </div>
                {selectedAsset.enhancedUrl && (
                  <div className="mediaInspectorEnhanceBadge">
                    <Sparkles size={12} /> {t("enhancedBadge")}
                  </div>
                )}
              </div>

              {/* AI Enhancement panel inside inspector */}
              <div className="mediaInspectorAiBox">
                <div className="mediaInspectorAiHeader">
                  <div>
                    <strong>{t("imageEnhancement")}</strong>
                    <small>{t("imageEnhancementDesc")}</small>
                  </div>

                  <button
                    type="button"
                    className="imageEnhancementTrigger iconButtonControl"
                    disabled={isEnhancing || ["queued", "processing"].includes(selectedAsset.enhancementStatus)}
                    onClick={() => void handleTriggerEnhance(selectedAsset.id)}
                    title={t("enhanceWithAI")}
                  >
                    <Sparkles size={16} />
                  </button>
                </div>

                {isEnhancing && (
                  <div className="enhancementProgressPlaceholder" role="status">
                    <div className="enhancementProgressMeta">
                      <strong>{t("enhancementGenerating")}</strong>
                      <span>{t("enhancementStep", { step: 2 })}</span>
                    </div>
                    <div className="enhancementProgressTrack">
                      <span className="enhancementProgressBar enhancementProgressBar-2" />
                    </div>
                  </div>
                )}

                {enhanceError && <small className="fieldError">{enhanceError}</small>}

                <div className="mediaEnhancementStatus" role="status">
                  {selectedAsset.enhancementStatus === "queued" && t("enhancementQueued")}
                  {selectedAsset.enhancementStatus === "processing" && t("enhancementProcessing")}
                  {selectedAsset.enhancementStatus === "ready" && t("enhancementReady")}
                  {selectedAsset.enhancementStatus === "approved" && t("enhancementApproved")}
                  {selectedAsset.enhancementStatus === "failed" && t("enhancementFailed")}
                  {selectedAsset.enhancementStatus === "not_started" && t("enhancementNotStarted")}
                </div>

                {selectedAsset.enhancementStatus === "ready" && selectedAsset.enhancedUrl && (
                  <button
                    type="button"
                    className="primaryButton"
                    onClick={() => void handleReviewEnhance(selectedAsset.id, "approve")}
                  >
                    <Check size={14} /> {t("applyEnhancement")}
                  </button>
                )}

                {selectedAsset.enhancedUrl && (
                  <div className="mediaEnhanceReviewActions">
                    <button
                      type="button"
                      className="textLink danger"
                      onClick={() => void handleReviewEnhance(selectedAsset.id, "revert")}
                    >
                      {t("revertEnhancement")}
                    </button>
                  </div>
                )}
              </div>

              {/* Metadata list */}
              <dl className="mediaInspectorMetaList">
                <div>
                  <dt>{t("imageTitle")}</dt>
                  <dd>
                    <input
                      type="text"
                      value={editTitle}
                      onChange={(e) => setEditTitle(e.target.value)}
                      placeholder={t("titlePlaceholder")}
                    />
                  </dd>
                </div>

                <div>
                  <dt>{t("altText")}</dt>
                  <dd>
                    <input
                      type="text"
                      value={editAlt}
                      onChange={(e) => setEditAlt(e.target.value)}
                      placeholder={t("altTextPlaceholder")}
                    />
                  </dd>
                </div>

                <div>
                  <dt>{t("fileSize")}</dt>
                  <dd>{formatBytes(selectedAsset.sizeBytes)}</dd>
                </div>

                <div>
                  <dt>{t("dimensions")}</dt>
                  <dd>
                    {selectedAsset.width && selectedAsset.height
                      ? `${selectedAsset.width} × ${selectedAsset.height} px`
                      : "—"}
                  </dd>
                </div>

                <div>
                  <dt>{t("uploadedOn")}</dt>
                  <dd>{formatDate(selectedAsset.createdAt)}</dd>
                </div>

                {selectedAsset.usageCount > 0 && (
                  <div>
                    <dt>{t("usage")}</dt>
                    <dd>{t("usedInProducts", { count: selectedAsset.usageCount })}</dd>
                  </div>
                )}
              </dl>

              {/* Actions */}
              <div className="mediaInspectorActions">
                <button
                  type="button"
                  className="primaryButton"
                  disabled={isSavingDetails}
                  onClick={handleSaveDetails}
                >
                  {isSavingDetails ? t("saving") : t("saveDetails")}
                </button>

                <button
                  type="button"
                  className="secondaryAction"
                  onClick={() => handleCopyUrl(selectedAsset.enhancedUrl || selectedAsset.publicUrl)}
                >
                  {copiedUrl ? <Check size={14} /> : <Copy size={14} />}
                  {copiedUrl ? t("copiedToClipboard") : t("copyImageUrl")}
                </button>

                <button
                  type="button"
                  className="dangerButton"
                  onClick={() => void handleDeleteAsset(selectedAsset.id)}
                >
                  <Trash2 size={14} /> {t("deleteMedia")}
                </button>
              </div>
            </div>
          </aside>
        )}
      </div>

      {showCamera && (
        <CameraCaptureModal
          onClose={() => setShowCamera(false)}
          onCapture={(file) => void handleFileUpload([file])}
        />
      )}
    </div>
  );
}
